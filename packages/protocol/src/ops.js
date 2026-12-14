// NI protocol v0: the ops (`name`, `set`, `commit`, `ring`, and a guestbook's `sign` and `guestbook`), parsed from
// inscription bodies and built for the wallet. A name is plain text, the name alone; the others are JSON. One
// validator per op does both jobs, so whatever the wallet can encode, every indexer parses back the same.
//
// Parsing never throws: an inscription that is not a valid op is simply not an op (null). Building throws, because a
// bad op there is a bug in the caller, and it must not reach the chain.

import { isInscriptionId, isRef } from './ids.js';
import { normalizeName, trimSpace } from './names.js';
import { normalizePath, MAX_TREE_ENTRIES } from './paths.js';

const OP_TYPES = new Set(['application/json', 'text/plain']);
const RECORD_KEY_RE = /^[a-z0-9_-]{1,32}$/;
const MAX_RECORDS = 64;
const MAX_RECORD_CHARS = 256;
const MAX_MESSAGE_CHARS = 1024;
const MAX_RINGS = 16;
const MAX_TITLE_CHARS = 128;
const MAX_MEMBERS = 1000;
const MAX_HIDE = 1000;
const SIGNERS = new Set(['anyone', 'names', 'nobody']);
// What a guestbook entry can't hold: control characters but the line feed, and the bidirectional controls. It is a
// stranger's text, shown as it is in terminals, lists and pages.
const UNSHOWN_RE = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;

/** The longest guestbook entry, in characters (code points). */
export const MAX_SIGN_CHARS = 280;

// fields each op may carry, in canonical order (after p and op)
const FIELDS = {
  name: ['name'],
  set: ['site', 'records'],
  commit: ['tree', 'parent', 'message', 'rings'],
  ring: ['title', 'members'],
  sign: ['site', 'name', 'message'],
  guestbook: ['hide', 'signers']
};

function isPlainObject(v) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

// String.prototype.isWellFormed is recent (2023), and older browsers still open inscribed pages
function isWellFormed(s) {
  if (typeof s.isWellFormed === 'function') return s.isWellFormed();
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = s.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      return false;
    }
  }
  return true;
}

// Lengths count code points, as Rust's chars().count() does, so an indexer in any language draws the line in the same
// place. Lone surrogates are refused: they cannot be UTF-8 encoded, so such a string never round-trips.
function checkText(v, what, min, max) {
  if (typeof v !== 'string') throw new TypeError(`${what} must be a string`);
  if (!isWellFormed(v)) throw new RangeError(`${what} contains a lone surrogate`);
  let n = 0;
  for (const _ of v) n++;
  if (n < min || n > max) throw new RangeError(`${what} must be ${min}–${max} characters`);
  return v;
}

function checkId(v, what) {
  if (!isInscriptionId(v)) throw new RangeError(`${what} must be an inscription id (<txid>i<n>)`);
  return v;
}

function checkObject(v, what) {
  if (!isPlainObject(v)) throw new TypeError(`${what} must be an object`);
  return v;
}

function checkArray(v, what, max) {
  if (!Array.isArray(v)) throw new TypeError(`${what} must be an array`);
  if (v.length > max) throw new RangeError(`${what} has more than ${max} entries`);
  return v;
}

function byCodePoint(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function checkName(v) {
  if (typeof v !== 'string') throw new TypeError('name must be a string');
  const name = normalizeName(v);
  if (name === null) throw new RangeError(`"${v}" is not a valid name (label.tld, not an ICANN TLD)`);
  return name;
}

function checkRecords(v) {
  const keys = Object.keys(checkObject(v, 'records'));
  if (keys.length > MAX_RECORDS) throw new RangeError(`records has more than ${MAX_RECORDS} keys`);
  // Object.fromEntries defines own properties, so a "__proto__" key stays data instead of becoming a prototype
  return Object.fromEntries(keys.map((key) => {
    if (!RECORD_KEY_RE.test(key)) throw new RangeError(`record key "${key}" must match ${RECORD_KEY_RE}`);
    return [key, checkText(v[key], `records.${key}`, 0, MAX_RECORD_CHARS)];
  }));
}

function checkTree(v) {
  const keys = Object.keys(checkObject(v, 'tree'));
  if (keys.length < 1 || keys.length > MAX_TREE_ENTRIES) throw new RangeError(`tree must have 1–${MAX_TREE_ENTRIES} entries`);
  const entries = new Map();
  for (const key of keys) {
    const path = normalizePath(key);
    if (path === null) throw new RangeError(`"${key}" is not a valid path`);
    if (entries.has(path)) throw new RangeError(`path "${path}" appears twice`);
    if (!isRef(v[key])) throw new RangeError(`tree["${key}"] must be an inscription id or i<n>`);
    entries.set(path, v[key]);
  }
  return Object.fromEntries([...entries].sort((a, b) => byCodePoint(a[0], b[0])));
}

function checkMembers(v) {
  return checkArray(v, 'members', MAX_MEMBERS).map((m, i) => {
    if (isInscriptionId(m)) return m;
    const name = normalizeName(m);
    if (name === null) throw new RangeError(`members[${i}] must be a name or an inscription id`);
    return name;
  });
}

function checkSignMessage(v) {
  checkText(v, 'message', 1, MAX_SIGN_CHARS);
  if (UNSHOWN_RE.test(v)) {
    throw new RangeError('message must be plain text: no control characters but line feeds, no bidirectional controls');
  }
  return v;
}

function checkHide(v) {
  return checkArray(v, 'hide', MAX_HIDE).map((h, i) => {
    if (isInscriptionId(h)) return h;
    const name = normalizeName(h);
    if (name === null) throw new RangeError(`hide[${i}] must be a sign's inscription id or a name`);
    return name;
  });
}

function checkSigners(v) {
  if (!SIGNERS.has(v)) throw new RangeError('signers must be "anyone", "names" or "nobody"');
  return v;
}

// field → validator returning the normalized value; undefined means absent and is only allowed for optional fields
const CHECK = {
  name: { name: checkName },
  set: {
    site: (v) => checkId(v, 'site'),
    records: checkRecords
  },
  commit: {
    tree: checkTree,
    parent: (v) => checkId(v, 'parent'),
    message: (v) => checkText(v, 'message', 0, MAX_MESSAGE_CHARS),
    rings: (v) => checkArray(v, 'rings', MAX_RINGS).map((id, i) => checkId(id, `rings[${i}]`))
  },
  ring: {
    title: (v) => checkText(v, 'title', 1, MAX_TITLE_CHARS),
    members: checkMembers
  },
  sign: {
    site: (v) => checkId(v, 'site'),
    name: checkName,
    message: checkSignMessage
  },
  guestbook: {
    hide: checkHide,
    signers: checkSigners
  }
};
const OPTIONAL = {
  set: new Set(['records']),
  commit: new Set(['parent', 'message', 'rings']),
  sign: new Set(['name']),
  guestbook: new Set(['hide', 'signers'])
};

// The one place an op is validated and normalized; keys come out in canonical order.
function build(op, fields) {
  const out = { p: 'ni', op };
  for (const field of FIELDS[op]) {
    const v = fields[field];
    if (v === undefined) {
      if (OPTIONAL[op]?.has(field)) continue;
      throw new TypeError(`${op} op needs ${field}`);
    }
    out[field] = CHECK[op][field](v);
  }
  return out;
}

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** The largest op, decoded: 1 MiB. A full commit (1,000 paths) is about a third of that. */
export const MAX_OP_BYTES = 1 << 20;

/** The deepest JSON an op may be: the op object is level 1, so `[[1]]` inside it reaches level 3. */
export const MAX_JSON_DEPTH = 32;

// JSON.parse lets through what strict parsers (serde_json among them) refuse: an escaped lone surrogate ("\ud800"),
// a number too big for a double (1e400, which becomes Infinity) and very deep nesting. Refused here too, anywhere in
// the op, unknown fields included, so every implementation accepts exactly the same ops.
function strictJson(v, level) {
  if (typeof v === 'string') return isWellFormed(v);
  if (typeof v === 'number') return Number.isFinite(v);
  if (v === null || typeof v !== 'object') return true;
  if (level > MAX_JSON_DEPTH) return false;
  if (Array.isArray(v)) return v.every((x) => strictJson(x, level + 1));
  return Object.keys(v).every((k) => isWellFormed(k) && strictJson(v[k], level + 1));
}

/** The metaprotocol of NI's ops (ord's tag 7). */
export const METAPROTOCOL = 'ni';

function mediaType(contentType) {
  return typeof contentType === 'string' ? trimSpace(contentType.split(';')[0]).toLowerCase() : '';
}

/**
 * Parse an inscription as an NI op. A text/plain body that is one name and nothing else is that name's registration;
 * any other op is JSON.
 * @param {Uint8Array|string} body the inscription's content
 * @param {string} contentType application/json or text/plain, parameters allowed
 * @returns {object|null} the normalized op (unknown fields dropped), or null when it is not a valid op
 */
export function parseOp(body, contentType) {
  if (!OP_TYPES.has(mediaType(contentType))) return null;
  let text;
  if (typeof body === 'string') {
    text = body;
    if (text.length > MAX_OP_BYTES || new TextEncoder().encode(text).length > MAX_OP_BYTES) return null;
  } else if (body instanceof Uint8Array) {
    if (body.length > MAX_OP_BYTES) return null;
    try {
      // a BOM is kept (and then fails JSON.parse) rather than skipped: strict parsers elsewhere refuse it too
      text = decoder.decode(body);
    } catch {
      return null;
    }
  } else {
    return null;
  }
  if (!isWellFormed(text)) return null;
  if (mediaType(contentType) === 'text/plain') {
    const name = normalizeName(text);
    if (name !== null) return { p: 'ni', op: 'name', name };
  }
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isPlainObject(obj) || !strictJson(obj, 1)) return null;
  // a name is never JSON
  if (obj.p !== 'ni' || typeof obj.op !== 'string' || obj.op === 'name' || !Object.hasOwn(FIELDS, obj.op)) return null;
  // JSON has no undefined, so a null field is present and invalid rather than absent
  for (const field of FIELDS[obj.op]) if (obj[field] === null) return null;
  try {
    return build(obj.op, obj);
  } catch {
    return null;
  }
}

/** `name` op: register a name (inscribed as the name alone, in plain text). Throws on an invalid name. */
export function nameOp(name) {
  return build('name', { name });
}

/** `set` op (a child of the registration): point a name at a site root or any inscription. */
export function setOp({ site, records } = {}) {
  return build('set', { site, records });
}

/**
 * `commit` op (a child of the site root): one version of a site.
 * @param {{ tree: Object<string,string>, parent?: string, message?: string, rings?: string[] }} fields tree values
 *   are absolute ids or same-transaction refs `i<n>`
 */
export function commitOp({ tree, parent, message, rings } = {}) {
  return build('commit', { tree, parent, message, rings });
}

/** `ring` op: a webring, or (as a child of the ring) its new member list. */
export function ringOp({ title, members } = {}) {
  return build('ring', { title, members });
}

/**
 * `sign` op: a visitor's entry in a site's guestbook.
 * @param {{ site: string, name?: string, message: string }} fields site is the site's root id; with name, the entry is
 *   signed as that name, and the inscription must be a child of the name's registration to prove it
 */
export function signOp({ site, name, message } = {}) {
  return build('sign', { site, name, message });
}

/**
 * `guestbook` op (a child of the site root): its owner's rules for the guestbook; the newest one wins.
 * @param {{ hide?: string[], signers?: 'anyone'|'names'|'nobody' }} fields hide lists signs' ids and names
 */
export function guestbookOp({ hide, signers } = {}) {
  return build('guestbook', { hide, signers });
}

/**
 * Canonical bytes of an op, ready to inscribe: a name alone as plain text, or compact JSON with keys in spec order and
 * tree paths sorted, so the same op always costs the same and hashes the same.
 * @param {object} op an op from parseOp or the builders
 * @returns {{ contentType: 'text/plain;charset=utf-8'|'application/json', body: Uint8Array, metaprotocol?: 'ni' }}
 *   metaprotocol (ord's tag 7) on every op but a name, which is a plain-text inscription like `.sats` and `.lits`
 *   names. Reading never asks for the tag: an op without it counts the same.
 */
export function encodeOp(op) {
  if (!isPlainObject(op)) throw new TypeError('op must be an object');
  if (op.p !== 'ni') throw new RangeError('op.p must be "ni"');
  if (typeof op.op !== 'string' || !Object.hasOwn(FIELDS, op.op)) throw new RangeError(`unknown op "${op.op}"`);
  // an unknown field here is most likely a typo ("mesage") that would otherwise vanish without a trace
  for (const key of Object.keys(op)) {
    if (key !== 'p' && key !== 'op' && !FIELDS[op.op].includes(key)) throw new TypeError(`${op.op} op has no field "${key}"`);
  }
  const built = build(op.op, op);
  if (built.op === 'name') return { contentType: 'text/plain;charset=utf-8', body: new TextEncoder().encode(built.name) };
  return { contentType: 'application/json', body: new TextEncoder().encode(JSON.stringify(built)), metaprotocol: METAPROTOCOL };
}
