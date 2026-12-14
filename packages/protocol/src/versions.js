// NI protocol v0: site versions. A site is a root inscription and its `commit` children; version n is the n-th valid
// commit in ord's child order (oldest first), and HEAD is the newest (PROTOCOL.md, commit).
//
// The pure functions work on a child list the caller already has (the indexer's database, a test). The fetch functions
// read the same list from any ord gateway's recursive endpoints, so a router inscribed as the root can find its own
// HEAD with relative URLs (base '').

import { isInscriptionId, resolveRef } from './ids.js';
import { normalizePath } from './paths.js';
import { parseOp } from './ops.js';

const POSITIVE_RE = /^[1-9][0-9]*$/;
const CONTENT_CONCURRENCY = 8;

/**
 * Valid commits among a root's children, numbered from 1.
 * @param {{ id: string, height: number, op: object|null }[]} children in ord's order (oldest first); op is a parseOp
 *   result, or null for children that are not ops
 * @returns {{ id: string, height: number, number: number, op: object }[]}
 */
export function listVersions(children) {
  const versions = [];
  for (const child of children) {
    if (child?.op?.op !== 'commit') continue;
    versions.push({ id: child.id, height: child.height, number: versions.length + 1, op: child.op });
  }
  return versions;
}

/**
 * The version a pin selects: none → HEAD, `v` → version v, `h` → the newest commit at or below block height h.
 * @param {{ id: string, height: number, op: object|null }[]} children as for listVersions
 * @param {{ v?: number, h?: number }} [pin]
 * @returns {{ id: string, height: number, number: number, op: object }|null}
 */
export function selectVersion(children, { v, h } = {}) {
  const versions = listVersions(children);
  if (v !== undefined) return Number.isSafeInteger(v) && v >= 1 ? versions[v - 1] ?? null : null;
  if (h !== undefined) {
    for (let i = versions.length - 1; i >= 0; i--) if (versions[i].height <= h) return versions[i];
    return null;
  }
  return versions.at(-1) ?? null;
}

function positive(digits) {
  if (!POSITIVE_RE.test(digits)) return null;
  const n = Number(digits);
  return Number.isSafeInteger(n) ? n : null;
}

/**
 * Read a pin as written after a site address: "@3" or "?v=3" (version 3), "@h3201515" or "?h=3201515" (the site at
 * that block height). Anything else, including zero, is no pin.
 * @param {string} text
 * @returns {{}|{ v: number }|{ h: number }}
 */
export function parsePin(text) {
  if (typeof text !== 'string') return {};
  const m = /^(?:@(h?)|\?([vh])=)([0-9]+)$/.exec(text);
  if (!m) return {};
  const n = positive(m[3]);
  if (n === null) return {};
  return (m[1] || m[2]) === 'h' ? { h: n } : { v: n };
}

/**
 * The inscription that serves a path in a commit. '' and paths ending in '/' are that folder's index.html.
 * @param {object} op a commit op
 * @param {string} commitId the commit's inscription id, for same-transaction refs
 * @param {string} path relative, as in the tree (no leading '/')
 * @returns {string|null} absolute id, or null when the path is invalid or not in the tree
 */
export function filePath(op, commitId, path) {
  if (op?.op !== 'commit' || typeof path !== 'string') return null;
  const p = normalizePath(path === '' || path.endsWith('/') ? path + 'index.html' : path);
  // own properties only: a path like "constructor" must not find Object.prototype's
  if (p === null || !Object.hasOwn(op.tree, p)) return null;
  return resolveRef(op.tree[p], commitId);
}

// --- reading a gateway ---

function gateway(rootId, { base = '', fetch = globalThis.fetch } = {}) {
  if (!isInscriptionId(rootId)) throw new TypeError('rootId must be an inscription id');
  if (typeof fetch !== 'function') throw new TypeError('no fetch available; pass opts.fetch');
  base = String(base).replace(/\/+$/, '');

  async function get(path) {
    const res = await fetch(base + path);
    if (!res.ok) throw new Error(`GET ${base + path}: HTTP ${res.status}`);
    return res;
  }

  // ord pages children 100 at a time, oldest first; a page past the end is empty with more = false
  async function page(n) {
    const res = await get(`/r/children/${rootId}/inscriptions${n === 0 ? '' : `/${n}`}`);
    const json = await res.json();
    if (!json || !Array.isArray(json.children)) throw new Error(`bad children page ${n} for ${rootId}`);
    return { children: json.children, more: json.more === true };
  }

  // A missing or unreadable child is an error, not "not a commit": skipping it would renumber every later version.
  async function child({ id, height }) {
    const res = await get(`/content/${id}`);
    const body = new Uint8Array(await res.arrayBuffer());
    return { id, height, op: parseOp(body, res.headers.get('content-type')) };
  }

  return { page, child };
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

async function fetchChildren(gw) {
  const all = [];
  for (let n = 0; ; n++) {
    const { children, more } = await gw.page(n);
    all.push(...children);
    if (!more) break;
  }
  return mapLimit(all, CONTENT_CONCURRENCY, gw.child);
}

/**
 * Every version of a site, read from an ord gateway (all children pages, then each child's content).
 * @param {string} rootId the site root
 * @param {{ base?: string, fetch?: typeof fetch }} [opts] base is the gateway origin, '' for same-origin (inside an
 *   inscribed page)
 * @returns {Promise<{ id: string, height: number, number: number, op: object }[]>}
 */
export async function fetchVersions(rootId, opts = {}) {
  return listVersions(await fetchChildren(gateway(rootId, opts)));
}

// The last children page, in O(log pages) requests: double until a page is past the end, then bisect.
async function lastPage(gw) {
  let lo = { n: 0, page: await gw.page(0) }; // always a page with more after it, once past this line
  if (!lo.page.more) return lo;
  let hi = null; // a page past the end
  for (let n = 1; hi === null; n *= 2) {
    const page = await gw.page(n);
    if (!page.more && page.children.length > 0) return { n, page };
    if (page.more) lo = { n, page };
    else hi = n;
  }
  while (hi - lo.n > 1) {
    const n = Math.floor((lo.n + hi) / 2);
    const page = await gw.page(n);
    if (!page.more && page.children.length > 0) return { n, page };
    if (page.more) lo = { n, page };
    else hi = n;
  }
  // only reached when children were added between requests; lo is still a full page of them
  return lo;
}

/**
 * One version of a site, with as few requests as possible: HEAD and `h` pins walk the children newest first and stop
 * at the first valid commit; a `v` pin walks oldest first and stops at the v-th.
 * @param {string} rootId
 * @param {{ v?: number, h?: number }} [pin]
 * @param {{ base?: string, fetch?: typeof fetch, count?: boolean }} [opts] the version's number is only known after
 *   reading every older child, so for HEAD and h it is null unless count is true (which reads them all)
 * @returns {Promise<{ id: string, height: number, number: number|null, op: object }|null>}
 */
export async function fetchVersion(rootId, pin = {}, opts = {}) {
  const gw = gateway(rootId, opts);
  const { v, h } = pin;
  if (opts.count) return selectVersion(await fetchChildren(gw), pin);

  if (v !== undefined) {
    if (!Number.isSafeInteger(v) || v < 1) return null;
    let seen = 0;
    for (let n = 0; ; n++) {
      const { children, more } = await gw.page(n);
      for (const c of children) {
        const { op } = await gw.child(c);
        if (op?.op === 'commit' && ++seen === v) return { id: c.id, height: c.height, number: v, op };
      }
      if (!more) return null;
    }
  }

  let { n, page } = await lastPage(gw);
  for (;;) {
    for (let i = page.children.length - 1; i >= 0; i--) {
      const c = page.children[i];
      if (h !== undefined && !(c.height <= h)) continue;
      const { op } = await gw.child(c);
      if (op?.op === 'commit') return { id: c.id, height: c.height, number: null, op };
    }
    if (n === 0) return null;
    page = await gw.page(--n);
  }
}
