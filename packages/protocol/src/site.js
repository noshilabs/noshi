// NI protocol v0: planning one new version of a site, before any key or network is involved. The wallet turns the
// plan into the commit and reveal transactions of PROTOCOL.md "Publishing": inscription 0 is the commit (child of the
// root), inscriptions 1, 2, … are the new files, which the tree names as i1, i2, ….

import { isInscriptionId, resolveRef } from './ids.js';
import { normalizePath, contentTypeFor } from './paths.js';
import { commitOp, encodeOp } from './ops.js';

const encoder = new TextEncoder();

function toBytes(body, what) {
  if (typeof body === 'string') return encoder.encode(body);
  if (body instanceof Uint8Array) return body;
  throw new TypeError(`${what} must be a Uint8Array or a string`);
}

/**
 * SHA-256 of a file's bytes as lowercase hex (strings are UTF-8 encoded), the key for headHashes and known.
 * @param {Uint8Array|string} bytes
 * @returns {Promise<string>}
 */
export async function sha256Hex(bytes) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', toBytes(bytes, 'bytes'));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function byCodePoint(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Plan the next version of a site: which files to inscribe, which to reuse, and the commit op. A version with HEAD's
 * files and other rings is a version too: only its commit is inscribed. The same files and rings are nothing to publish.
 *
 * A file is reused when HEAD has the same path with the same hash, or when `known` has its hash. `known` is keyed by
 * content alone, so only list inscriptions whose content type is the one these files would get. New files with the
 * same bytes and content type are inscribed once and share one ref.
 *
 * @param {object} args
 * @param {Object<string,{ body: Uint8Array|string, contentType?: string }>} args.files the whole site, by path
 * @param {object|null} [args.head] HEAD's commit op, null for the first version
 * @param {string|null} [args.headId] HEAD's inscription id (resolves its i<n> refs; becomes the new parent)
 * @param {Object<string,string>} [args.headHashes] sha256 hex of HEAD's files, by path
 * @param {Object<string,string>} [args.known] inscription id of files already on-chain, by sha256 hex
 * @param {string} [args.message]
 * @param {string[]} [args.rings]
 * @returns {Promise<{ inscriptions: object[], op: object, added: string[], changed: string[], removed: string[],
 *   reused: string[], bytes: number }>} added/changed/removed compare paths with HEAD; reused lists the paths whose
 *   file is already on-chain
 */
export async function planVersion({ files, head = null, headId = null, headHashes = {}, known = {}, message, rings } = {}) {
  if (files === null || typeof files !== 'object') throw new TypeError('files must be an object of { path: { body } }');

  let headTree = {};
  if (head !== null) {
    if (head?.op !== 'commit') throw new TypeError('head must be a commit op');
    if (!isInscriptionId(headId)) throw new TypeError('headId must be the inscription id of head');
    headTree = Object.fromEntries(Object.entries(head.tree).map(([p, ref]) => [p, resolveRef(ref, headId)]));
  }

  const paths = Object.keys(files).sort(byCodePoint);
  const tree = {};
  const reused = [];
  const fresh = []; // new file inscriptions, in tree order
  const freshRef = new Map(); // contentType + hash → ref, so identical new files are inscribed once

  for (const path of paths) {
    if (normalizePath(path) !== path) throw new RangeError(`"${path}" is not a valid path`);
    const file = files[path];
    if (file === null || typeof file !== 'object') throw new TypeError(`files["${path}"] must be { body, contentType? }`);
    const body = toBytes(file.body, `files["${path}"].body`);
    const contentType = file.contentType ?? contentTypeFor(path);
    if (typeof contentType !== 'string' || contentType === '') throw new TypeError(`files["${path}"].contentType must be a string`);
    const sha256 = await sha256Hex(body);

    let id = null;
    if (Object.hasOwn(headTree, path) && headTree[path] !== null && Object.hasOwn(headHashes, path) && headHashes[path] === sha256) {
      id = headTree[path];
    } else if (Object.hasOwn(known, sha256)) {
      if (!isInscriptionId(known[sha256])) throw new TypeError(`known["${sha256}"] must be an inscription id`);
      id = known[sha256];
    }
    if (id !== null) {
      tree[path] = id;
      reused.push(path);
      continue;
    }

    const key = `${contentType}\n${sha256}`;
    if (!freshRef.has(key)) {
      fresh.push({ role: 'file', path, contentType, body, sha256 });
      freshRef.set(key, `i${fresh.length}`);
    }
    tree[path] = freshRef.get(key);
  }

  const headPaths = Object.keys(headTree);
  const added = paths.filter((p) => !Object.hasOwn(headTree, p));
  const changed = paths.filter((p) => Object.hasOwn(headTree, p) && headTree[p] !== tree[p]);
  const removed = headPaths.filter((p) => !Object.hasOwn(files, p)).sort(byCodePoint);
  // other webrings with the same files are a version too (joining or leaving a ring): only its commit is inscribed
  const sameRings = JSON.stringify(head?.rings ?? []) === JSON.stringify(rings ?? []);
  if (head !== null && added.length === 0 && changed.length === 0 && removed.length === 0 && sameRings) {
    throw new Error('nothing to publish');
  }

  const op = commitOp({ tree, parent: head !== null ? headId : undefined, message, rings });
  const { contentType, body, metaprotocol } = encodeOp(op);
  const inscriptions = [{ role: 'commit', contentType, body, metaprotocol }, ...fresh];
  const bytes = inscriptions.reduce((sum, i) => sum + i.body.length, 0);
  return { inscriptions, op, added, changed, removed, reused, bytes };
}
