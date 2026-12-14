// ni-wallet — ord gallery properties (envelope tag 17), byte-compatible with ord 0.29.1's src/properties.rs.
//
// minicbor with integer map keys, definite lengths, and fields left out when they hold their default:
//   Properties { 0: [Item] (omitted if empty), 1: Attributes (omitted if default), 2: packed txids (packed form) }
//   Item       { 0: id bytes (inline form), 1: Attributes (omitted if default), 2: index (packed form, omitted if 0) }
//   Attributes { 0: title (omitted if none), 1: Traits (omitted if empty) }
//   Traits     { name: bool | integer | null | text, ... }
// The packed form moves every item's 32-byte txid into one byte string, which wins when items share txids or carry
// few attributes. Like ord, 'auto' encodes both and keeps the shorter (inline on a tie). Brotli (tag 19) is left
// to the caller: pass already compressed bytes and propertyEncoding: 'br' to the envelope.

import { encode, decode } from './cbor.js';
import { idToBytes, idFromBytes, parseInscriptionId, txidBytes } from './ids.js';
import { hex } from '@scure/base';

const I64_MIN = -(1n << 63n);
const I64_MAX = (1n << 63n) - 1n;

function traitEntries(traits) {
  if (traits == null) return [];
  const entries = traits instanceof Map ? [...traits] : Array.isArray(traits) ? traits : Object.entries(traits);
  const names = new Set();
  for (const [name, value] of entries) {
    if (typeof name !== 'string') throw new Error('Trait names must be strings');
    if (names.has(name)) throw new Error(`Duplicate trait "${name}"`);
    names.add(name);
    const ok = value === null || typeof value === 'boolean' || typeof value === 'string' ||
      (typeof value === 'number' && Number.isSafeInteger(value)) ||
      (typeof value === 'bigint' && value >= I64_MIN && value <= I64_MAX);
    if (!ok) throw new Error(`Trait "${name}" must be a boolean, an integer, null or a string`);
  }
  return entries;
}

// Attributes as a CBOR map, or null when they are the default (ord skips them then)
function attributes(title, traits) {
  if (title != null && typeof title !== 'string') throw new Error('A title must be a string');
  const entries = traitEntries(traits);
  if (title == null && entries.length === 0) return null;
  const m = new Map();
  if (title != null) m.set(0, title);
  if (entries.length) m.set(1, new Map(entries));
  return m;
}

function inlineCbor(items, attrs) {
  const top = new Map();
  if (items.length) {
    top.set(0, items.map(({ id, attrs: a }) => {
      const m = new Map([[0, idToBytes(id)]]);
      if (a) m.set(1, a);
      return m;
    }));
  }
  if (attrs) top.set(1, attrs);
  return encode(top);
}

function packedCbor(items, attrs) {
  const top = new Map();
  if (items.length) {
    top.set(0, items.map(({ id, attrs: a }) => {
      const m = new Map();
      if (a) m.set(1, a);
      const { index } = parseInscriptionId(id);
      if (index !== 0) m.set(2, index);
      return m;
    }));
  }
  if (attrs) top.set(1, attrs);
  if (items.length) {
    const txids = new Uint8Array(items.length * 32);
    items.forEach(({ id }, i) => txids.set(txidBytes(parseInscriptionId(id).txid), i * 32));
    top.set(2, txids);
  }
  return encode(top);
}

/**
 * Encodes gallery properties for tag 17.
 * @param {{ gallery?: { id: string, title?: string, traits?: object }[], title?: string, traits?: object }} props
 *   traits: a plain object, a Map or [name, value] pairs; values are booleans, integers, null or strings
 * @param {{ form?: 'auto'|'inline'|'packed' }} [opts]
 * @returns {Uint8Array|null} null when there is nothing to encode (ord then writes no tag)
 */
export function encodeProperties({ gallery = [], title, traits } = {}, { form = 'auto' } = {}) {
  if (!['auto', 'inline', 'packed'].includes(form)) throw new Error(`Unknown properties form "${form}"`);
  if (!Array.isArray(gallery)) throw new Error('A gallery must be an array');
  const items = gallery.map((item) => {
    parseInscriptionId(item?.id);
    return { id: item.id, attrs: attributes(item.title, item.traits) };
  });
  const attrs = attributes(title, traits);
  if (!items.length && !attrs) return null;
  if (form === 'inline') return inlineCbor(items, attrs);
  if (form === 'packed') return packedCbor(items, attrs);
  const inline = inlineCbor(items, attrs);
  const packed = packedCbor(items, attrs);
  return packed.length < inline.length ? packed : inline;
}

const isMap = (v) => v instanceof Map;

function decodeTraits(v) {
  if (!isMap(v)) throw new Error('traits must be a map');
  const out = {};
  for (const [name, value] of v) {
    if (typeof name !== 'string') throw new Error('trait names must be text');
    if (Object.hasOwn(out, name)) throw new Error(`duplicate trait ${name}`);
    const ok = value === null || typeof value === 'boolean' || typeof value === 'string' ||
      typeof value === 'number' || (typeof value === 'bigint' && value >= I64_MIN && value <= I64_MAX);
    if (!ok) throw new Error(`trait ${name} has an unsupported type`);
    out[name] = value;
  }
  return out;
}

function decodeAttributes(v) {
  if (!isMap(v)) throw new Error('attributes must be a map');
  const title = v.get(0) ?? null;
  if (title !== null && typeof title !== 'string') throw new Error('title must be text');
  return { title, traits: v.has(1) ? decodeTraits(v.get(1)) : {} };
}

const empty = () => ({ gallery: [], title: null, traits: {} });

/**
 * Decodes tag-17 bytes the way ord's Properties::from_cbor does: anything malformed yields empty properties, packed
 * txids fill in item ids in order, and a gallery with any item left without an id is dropped.
 * @param {Uint8Array} bytes
 * @returns {{ gallery: { id: string, title: string|null, traits: object }[], title: string|null, traits: object }}
 */
export function decodeProperties(bytes) {
  let top;
  try {
    top = decode(bytes);
    if (!isMap(top)) return empty();
    const raw = top.get(0) ?? [];
    if (!Array.isArray(raw)) return empty();
    const items = raw.map((m) => {
      if (!isMap(m)) throw new Error('item must be a map');
      let id = null;
      if (m.has(0)) {
        id = idFromBytes(m.get(0));
        if (!id) throw new Error('invalid inscription id');
      }
      const index = m.get(2) ?? 0;
      if (!Number.isSafeInteger(index) || index < 0 || index > 0xffffffff) throw new Error('invalid index');
      const a = m.has(1) ? decodeAttributes(m.get(1)) : { title: null, traits: {} };
      return { id, index, ...a };
    });
    const { title, traits } = top.has(1) ? decodeAttributes(top.get(1)) : { title: null, traits: {} };
    const txids = top.get(2) ?? new Uint8Array();
    if (!(txids instanceof Uint8Array)) return empty();
    for (let i = 0; i < items.length && (i + 1) * 32 <= txids.length; i++) {
      items[i].id = `${hex.encode(txids.slice(i * 32, i * 32 + 32).reverse())}i${items[i].index}`;
    }
    const gallery = items.some((item) => !item.id) ? [] : items.map((item) => ({ id: item.id, title: item.title,
      traits: item.traits }));
    return { gallery, title, traits };
  } catch {
    return empty();
  }
}
