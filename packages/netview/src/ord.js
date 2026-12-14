// ni-netview — what our index says: ord (inscriptions, runes, how far it has indexed) and the NI index (/ni/api:
// names, sites, webrings), and per block what happened on The New Internet.
//
// Neither index lists a block's ops, so they are found the way ni-indexer finds them (packages/indexer/src/sync.js):
// the block's inscriptions from ord, the JSON and plain-text ones read and parsed with ni-protocol's parseOp, and an
// inscription with a delegate left out (ord serves the delegate's body for it, and an op is its own body). Then the
// NI index has the last word on each: a name counts if it is the name's winning registration, a version if the site
// lists it, a `set` if its parent is the winning registration, a ring if the index knows it. Only blocks from the NI
// index's start height on are read for ops, at most MAX_CANDIDATES inscriptions each. The caches keep only the fields
// these use: a commit can list 1,000 paths, and a site answer every version.

import { parseOp } from 'ni-protocol';
import { keyed } from './cache.js';

const TIMEOUT = 10_000;
/** The JSON and plain-text inscriptions of a block read for ops; past this the block says how many were left. */
export const MAX_CANDIDATES = 200;
/** ord's pages of a block's inscription ids (100 each) read at most: a block with more shows 5,000+. */
const MAX_PAGES = 50;
const MAX_OP_BYTES = 1 << 20;
const OP_TYPES = new Set(['application/json', 'text/plain']);
/** Blocks after which nothing in a block can change any more (ni-core's FINAL_DEPTH). */
export const FINAL_DEPTH = 6;

class UpstreamError extends Error {}

const mediaType = (type) => (typeof type === 'string' ? type.split(';')[0].trim().toLowerCase() : '');

/** Could it be an op: JSON or plain text by its own type, bound, no delegate of another type (ni-indexer's rule). */
function isCandidate(info) {
  if (!OP_TYPES.has(mediaType(info.content_type))) return false;
  if (info.charms?.includes('unbound')) return false;
  return info.effective_content_type == null || info.effective_content_type === info.content_type;
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * @param {object} deps
 * @param {string} [deps.ord] ord's URL
 * @param {string} [deps.indexer] the NI index's URL (our ord fork serves /ni/api/ too)
 * @param {Function} [deps.fetch]
 */
export function makeIndexes({ ord, indexer, fetch = globalThis.fetch }) {
  // JSON or null on 404; anything else throws. Never HTML: an index that answers HTML is not one.
  async function json(base, path, init = {}) {
    let res;
    try {
      res = await fetch(base + path, { ...init, signal: AbortSignal.timeout(TIMEOUT),
        headers: { Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}) } });
    } catch {
      throw new UpstreamError('not answering');
    }
    if (res.status === 404) return null;
    if (!res.ok) throw new UpstreamError(`HTTP ${res.status}`);
    if (!/^application\/json\b/i.test(res.headers.get('content-type') ?? '')) throw new UpstreamError('not JSON');
    return res.json();
  }

  /** ord's /status, as the page needs it, or { up: false } */
  async function ordStatus() {
    if (!ord) return { up: false };
    try {
      const s = await json(ord, '/status');
      if (!s) return { up: false };
      return { up: true, chain: s.chain, height: s.height ?? null, inscriptions: s.inscriptions ?? null,
        runes: s.rune_index ? (s.runes ?? null) : null, sats: Boolean(s.sat_index), addresses: Boolean(s.address_index) };
    } catch {
      return { up: false };
    }
  }

  /**
   * The NI index's /ni/api/status: { up, chain, start, height, names, sites, rings, signs, ops }; a count it doesn't
   * keep is null (our ord fork and ni-indexer keep them all since 2026-10-31).
   */
  async function niStatus() {
    if (!indexer) return { up: false };
    try {
      const s = await json(indexer, '/ni/api/status');
      if (!s || (typeof s.start !== 'number' && typeof s.height !== 'number')) return { up: false };
      return { up: true, chain: s.chain, start: typeof s.start === 'number' ? s.start : 0, height: s.height ?? null, names: s.names ?? null,
        sites: s.sites ?? null, rings: s.rings ?? null, signs: s.signs ?? null, ops: s.ops ?? null };
    } catch {
      return { up: false };
    }
  }

  /** What judge reads of an op: a commit's file count rather than its tree, a ring's member count. */
  function slim(op) {
    if (!op) return null;
    switch (op.op) {
      case 'name': return { op: 'name', name: op.name };
      case 'set': return { op: 'set', site: op.site };
      case 'commit': return { op: 'commit', message: op.message ?? null, files: Object.keys(op.tree).length };
      case 'ring': return { op: 'ring', title: op.title, members: op.members.length };
      default: return { op: op.op };
    }
  }

  /** ord's view of an inscription's body as an op (slim), or null. Bodies don't change, so these are kept. */
  const ops = new Map();
  async function opOf(id, contentType) {
    if (ops.has(id)) return ops.get(id);
    let op = null;
    const res = await fetch(`${ord}/content/${id}`, { signal: AbortSignal.timeout(TIMEOUT) }).catch(() => null);
    if (!res) throw new UpstreamError('not answering');
    if (res.ok) {
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length <= MAX_OP_BYTES) op = slim(parseOp(bytes, contentType ?? res.headers.get('content-type')));
    } else if (res.status !== 404) {
      throw new UpstreamError(`HTTP ${res.status}`);
    }
    ops.set(id, op);
    if (ops.size > 20_000) ops.delete(ops.keys().next().value);
    return op;
  }

  /** Whether an inscription has a delegate, from /r/inscription (POST /inscriptions doesn't say). Kept. */
  const delegated = keyed(async (id) => {
    const r = await json(ord, `/r/inscription/${id}`);
    if (!r) throw new UpstreamError('no such inscription');
    return r.delegate != null;
  }, { max: 20_000 });

  async function info(id) {
    const [one] = (await json(ord, '/inscriptions', { method: 'POST', body: JSON.stringify([id]) })) ?? [];
    return one ?? null;
  }

  // The NI index's answers, briefly kept (many ops of a block ask the same), with only what judge reads
  const ni = keyed(async (path) => {
    const r = await json(indexer, `/ni/api/${path}`);
    if (!r) return null;
    if (path.startsWith('name/')) return { registration: { id: r.registration?.id ?? null } };
    if (path.startsWith('site/')) return { versions: (r.versions ?? []).map((v) => ({ id: v.id, number: v.number })) };
    return { id: r.id ?? null };
  }, { max: 2000, ttl: 5000 });

  // What the index says of one op
  async function judge(id, inscription, op) {
    const parent = inscription.parents?.[0] ?? null;
    if (op.op === 'name') {
      const name = await ni(`name/${encodeURIComponent(op.name)}`);
      const counts = name?.registration?.id === id;
      return { kind: 'name', id, name: op.name, counts };
    }
    if (op.op === 'set') {
      const reg = parent && (await info(parent));
      const nameOp = reg && (await opOf(parent, reg.content_type));
      if (nameOp?.op !== 'name') return { kind: 'set', id, name: null, counts: false };
      const name = await ni(`name/${encodeURIComponent(nameOp.name)}`);
      return { kind: 'set', id, name: nameOp.name, site: op.site ?? null,
        counts: name?.registration?.id === parent };
    }
    if (op.op === 'commit') {
      const site = parent && (await ni(`site/${parent}`));
      const version = site?.versions?.find((v) => v.id === id) ?? null;
      return { kind: 'commit', id, root: parent, version: version?.number ?? null,
        message: op.message ?? null, files: op.files, counts: Boolean(version) };
    }
    if (op.op === 'ring') {
      // A ring op that is a child of a ring is that ring's new member list
      const up = parent && (await info(parent));
      const parentOp = up && (await opOf(parent, up.content_type));
      const ring = parentOp?.op === 'ring' ? parent : id;
      const known = await ni(`ring/${ring}`);
      return { kind: 'ring', id, ring, update: ring !== id, title: op.title ?? null,
        members: op.members, counts: Boolean(known) };
    }
    return null;
  }

  // ord's part of a block, fixed by the block's hash once ord has it: its inscription ids, and the ones that could
  // be ops (read only for blocks the NI index reads)
  const inscriptionsOf = keyed(async (key) => {
    const [height, hash] = key.split(':');
    // ord on the same chain as the node at this height, or mid-reorg: read again later
    if ((await json(ord, `/r/blockhash/${height}`)) !== hash) return { pending: true };
    const ids = [];
    let more = true;
    for (let page = 0; more && page < MAX_PAGES; page++) {
      const r = await json(ord, `/inscriptions/block/${height}/${page}`);
      if (!r || !Array.isArray(r.ids)) throw new UpstreamError('no inscriptions list');
      ids.push(...r.ids);
      more = Boolean(r.more);
    }
    return { pending: false, ids, more };
  }, { max: 300, ttl: (v) => (v.pending ? 2000 : Infinity) });

  const candidatesOf = keyed(async (key) => {
    const { ids } = await inscriptionsOf(key);
    const infos = [];
    for (let i = 0; i < ids.length; i += 100) {
      const part = ids.slice(i, i + 100);
      const r = await json(ord, '/inscriptions', { method: 'POST', body: JSON.stringify(part) });
      if (!Array.isArray(r) || r.length !== part.length) throw new UpstreamError('bad inscriptions answer');
      infos.push(...r);
    }
    return infos.filter(isCandidate).map((i) => ({ id: i.id, content_type: i.content_type, parents: i.parents ?? [] }));
  }, { max: 100 });

  /**
   * One block on The New Internet: its inscriptions (ord) and its ops (the NI index's verdict on each).
   *   { inscriptions, ops, active, pending, more, final }
   * `pending`: ord or the index hasn't reached the block yet; `active`: the NI index reads this block (it runs, and
   * the block is at or above its start); `more`: candidates left unread past MAX_CANDIDATES; `final`: nothing here
   * can change any more.
   * @param {{ height: number, hash: string }} block
   * @param {{ ord: object, ni: object }} status from ordStatus and niStatus
   */
  async function block({ height, hash }, status) {
    const out = { inscriptions: null, ops: [], active: false, pending: false, more: 0, final: false };
    if (!status.ord.up || status.ord.height == null || status.ord.height < height) {
      out.pending = status.ord.up;
      return out;
    }
    const key = `${height}:${hash}`;
    const ids = await inscriptionsOf(key);
    if (ids.pending) {
      out.pending = true;
      return out;
    }
    out.inscriptions = ids.ids.length;
    if (ids.more) out.inscriptionsMore = true;
    const n = status.ni;
    out.active = n.up && height >= n.start;
    if (!out.active) {
      // Below the start nothing ever counts; without an index, it may start later
      out.final = n.up;
      return out;
    }
    if (n.height == null || n.height < height) {
      out.pending = true;
      return out;
    }
    const candidates = await candidatesOf(key);
    out.more = Math.max(0, candidates.length - MAX_CANDIDATES);
    const found = await mapLimit(candidates.slice(0, MAX_CANDIDATES), 4, async (inscription) => {
      const op = await opOf(inscription.id, inscription.content_type);
      if (!op || (await delegated(inscription.id))) return null;
      return judge(inscription.id, inscription, op);
    });
    out.ops = found.filter(Boolean);
    out.final = n.height >= height + FINAL_DEPTH;
    return out;
  }

  return { ordStatus, niStatus, block };
}
