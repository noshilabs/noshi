// ni-wallet — ord inscription envelopes: build them (through micro-ordinals) and parse them back the way ord does.
//
// Envelope (ord 0.29.1, src/inscriptions/inscription.rs):
//   OP_FALSE OP_IF "ord" (tag value)* OP_0 body-chunks OP_ENDIF       every push ≤ 520 bytes
// Tags, in the order ord's own builder writes them: 1 content type, 9 content encoding, 7 metaprotocol, 3 parent
// (one per parent), 11 delegate, 2 pointer, 5 metadata and 17 properties (both CBOR, the tag repeated for every
// 520-byte chunk), 19 property encoding. micro-ordinals writes known tags in key order and then its "unknown"
// pairs, so tags 5, 17 and 19 go through unknown pairs: they come last anyway, and that way metadata stays the
// caller's exact CBOR bytes instead of being re-encoded.
//
// The parser is our own, written after ord's envelope.rs, so verification doesn't trust the library that built the
// script: it reads raw pushes, keeps ord's pushnum/stutter flags and applies ord's field rules.

import * as btc from '@scure/btc-signer';
import * as ordinals from 'micro-ordinals';
import { hex } from '@scure/base';
import { encodeProperties } from './properties.js';
import { idFromBytes, isInscriptionId, leTrimmed } from './ids.js';

const MAX_PUSH = 520;
const TAG = { contentType: 1, pointer: 2, parent: 3, metadata: 5, metaprotocol: 7, contentEncoding: 9, delegate: 11,
  rune: 13, properties: 17, propertyEncoding: 19 };
const utf8 = new TextEncoder();
const fromUtf8 = new TextDecoder();

function chunks(bytes) {
  const out = [];
  for (let i = 0; i < bytes.length; i += MAX_PUSH) out.push(bytes.subarray(i, i + MAX_PUSH));
  return out;
}

function assertText(value, what) {
  if (typeof value !== 'string' || value.length === 0) throw new Error(`${what} must be a non-empty string`);
  if (utf8.encode(value).length > MAX_PUSH) throw new Error(`${what} is longer than ${MAX_PUSH} bytes`);
}

/**
 * The tag-17 bytes for an inscription's `properties`: a { gallery, title, traits } object (encoded like ord does)
 * or bytes the caller encoded (and maybe compressed) itself. Null when there is nothing to write.
 */
export function propertiesBytes(properties) {
  if (properties == null) return null;
  if (properties instanceof Uint8Array) return properties.length ? properties : null;
  return encodeProperties(properties);
}

/**
 * micro-ordinals tags for one inscription.
 * @param {{ contentType?: string, contentEncoding?: string, metaprotocol?: string, parents?: string[],
 *   delegate?: string, pointer?: number|bigint, metadata?: Uint8Array, properties?: object|Uint8Array,
 *   propertyEncoding?: string }} inscription
 * @returns {object} tags for micro-ordinals' p2tr_ord_reveal, keys in ord's order
 */
export function toTags(inscription) {
  const i = inscription || {};
  const tags = {};
  if (i.contentType != null) {
    assertText(i.contentType, 'Content type');
    tags.contentType = i.contentType;
  }
  if (i.contentEncoding != null) {
    assertText(i.contentEncoding, 'Content encoding');
    tags.contentEncoding = i.contentEncoding;
  }
  if (i.metaprotocol != null) {
    assertText(i.metaprotocol, 'Metaprotocol');
    tags.metaprotocol = i.metaprotocol;
  }
  const parents = i.parents ?? [];
  if (!Array.isArray(parents)) throw new Error('parents must be an array of inscription ids');
  for (const p of parents) if (!isInscriptionId(p)) throw new Error(`Invalid parent id: ${p}`);
  if (new Set(parents).size !== parents.length) throw new Error('A parent is listed twice');
  if (parents.length) tags.parent = [...parents];
  if (i.delegate != null) {
    if (!isInscriptionId(i.delegate)) throw new Error(`Invalid delegate id: ${i.delegate}`);
    tags.delegate = i.delegate;
  }
  const unknown = [];
  if (i.pointer != null) {
    const p = BigInt(i.pointer);
    if (p < 0n || p >= 1n << 64n) throw new Error(`Invalid pointer: ${i.pointer}`);
    // ord writes pointer 0 as an empty value; micro-ordinals would write [0]. Both read as 0, but we match ord.
    unknown.push([Uint8Array.of(TAG.pointer), leTrimmed(p)]);
  }
  if (i.metadata != null) {
    if (!(i.metadata instanceof Uint8Array)) throw new Error('metadata must be CBOR bytes (Uint8Array)');
    for (const c of chunks(i.metadata)) unknown.push([Uint8Array.of(TAG.metadata), c]);
  }
  const props = propertiesBytes(i.properties);
  if (props) for (const c of chunks(props)) unknown.push([Uint8Array.of(TAG.properties), c]);
  if (i.propertyEncoding != null) {
    if (!props) throw new Error('propertyEncoding needs properties');
    assertText(i.propertyEncoding, 'Property encoding');
    unknown.push([Uint8Array.of(TAG.propertyEncoding), utf8.encode(i.propertyEncoding)]);
  }
  if (unknown.length) tags.unknown = unknown;
  return tags;
}

/**
 * The reveal tapscript: <xOnlyPubkey> OP_CHECKSIG, then one envelope per inscription.
 * An inscription without a body still gets the body tag (micro-ordinals always writes it), so ord reads an empty
 * body rather than none; that only matters for delegates, whose content comes from the delegate anyway.
 * @param {Uint8Array|string} xOnlyPubkey 32 bytes (or 64 hex chars)
 * @param {object[]} inscriptions as in toTags(), plus body?: Uint8Array
 * @returns {Uint8Array}
 */
export function revealScript(xOnlyPubkey, inscriptions) {
  const pub = typeof xOnlyPubkey === 'string' ? hex.decode(xOnlyPubkey) : xOnlyPubkey;
  if (!Array.isArray(inscriptions) || !inscriptions.length) throw new Error('A reveal needs at least one inscription');
  const items = inscriptions.map((ins) => {
    const body = ins.body ?? new Uint8Array();
    if (!(body instanceof Uint8Array)) throw new Error('body must be a Uint8Array');
    return { tags: toTags(ins), body };
  });
  return ordinals.p2tr_ord_reveal(pub, items).script;
}

// ---------------------------------------------------------------------------
// Parsing (after ord's src/inscriptions/envelope.rs)
// ---------------------------------------------------------------------------

// Script instructions as { push: Uint8Array } or { op: number }; throws on a truncated push like rust-bitcoin does
function instructions(script) {
  const out = [];
  for (let pos = 0; pos < script.length;) {
    const op = script[pos++];
    let len = -1;
    if (op <= 0x4b) len = op;
    else if (op === 0x4c || op === 0x4d || op === 0x4e) {
      const n = op === 0x4c ? 1 : op === 0x4d ? 2 : 4;
      if (pos + n > script.length) throw new Error('truncated push');
      len = 0;
      for (let i = n - 1; i >= 0; i--) len = len * 256 + script[pos + i];
      pos += n;
    }
    if (len < 0) {
      out.push({ op });
      continue;
    }
    if (pos + len > script.length) throw new Error('truncated push');
    out.push({ push: script.subarray(pos, pos + len) });
    pos += len;
  }
  return out;
}

const OP_IF = 0x63;
const OP_ENDIF = 0x68;
const isEmptyPush = (ins) => ins?.push?.length === 0;
const isOrd = (ins) => ins?.push?.length === 3 && fromUtf8.decode(ins.push) === 'ord';

function rawEnvelopes(script) {
  const ins = instructions(script);
  const envelopes = [];
  let stuttered = false;
  for (let i = 0; i < ins.length; i++) {
    if (!isEmptyPush(ins[i])) continue;
    // from_instructions: OP_IF, then "ord", else maybe a stutter (another OP_FALSE right after)
    if (ins[i + 1]?.op !== OP_IF) {
      stuttered = isEmptyPush(ins[i + 1]);
      continue;
    }
    if (!isOrd(ins[i + 2])) {
      stuttered = isEmptyPush(ins[i + 2]);
      i += 1;
      continue;
    }
    const payload = [];
    let pushnum = false;
    let j = i + 3;
    let done = false;
    for (; j < ins.length; j++) {
      const x = ins[j];
      if (x.op === OP_ENDIF) {
        // ord leaves its stutter flag alone after a complete envelope
        envelopes.push({ payload, pushnum, stutter: stuttered });
        done = true;
        break;
      }
      if (x.push) payload.push(x.push);
      else if (x.op === 0x4f) {
        pushnum = true;
        payload.push(Uint8Array.of(0x81));
      } else if (x.op >= 0x51 && x.op <= 0x60) {
        pushnum = true;
        payload.push(Uint8Array.of(x.op - 0x50));
      } else break;
    }
    if (!done) stuttered = false;
    i = j;
  }
  return envelopes;
}

const concat = (parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
};

function pointerOf(value) {
  if (!value) return null;
  if (value.subarray(8).some((b) => b !== 0)) return null;
  let p = 0n;
  for (let i = Math.min(8, value.length) - 1; i >= 0; i--) p = (p << 8n) | BigInt(value[i]);
  return p <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(p) : p;
}

function parseEnvelope({ payload, pushnum, stutter }) {
  const bodyAt = payload.findIndex((p, i) => i % 2 === 0 && p.length === 0);
  const fieldsEnd = bodyAt === -1 ? payload.length : bodyAt;
  const fields = new Map(); // tag (hex) → values
  let incompleteField = false;
  for (let i = 0; i < fieldsEnd; i += 2) {
    if (i + 1 >= fieldsEnd) {
      incompleteField = true;
      break;
    }
    const key = hex.encode(payload[i]);
    if (!fields.has(key)) fields.set(key, []);
    fields.get(key).push(payload[i + 1]);
  }
  const duplicateField = [...fields.values()].some((v) => v.length > 1);
  const key = (tag) => hex.encode(Uint8Array.of(tag));
  // Tag::take: chunked tags concatenate every value; the others take the first and leave the rest behind
  const take = (tag, chunked = false) => {
    const values = fields.get(key(tag));
    if (!values || !values.length) return null;
    if (chunked) {
      fields.delete(key(tag));
      return concat(values);
    }
    const first = values.shift();
    if (!values.length) fields.delete(key(tag));
    return first;
  };
  const text = (bytes) => (bytes ? fromUtf8.decode(bytes) : null);
  const contentEncoding = take(TAG.contentEncoding);
  const contentType = take(TAG.contentType);
  const delegate = take(TAG.delegate);
  const metadata = take(TAG.metadata, true);
  const metaprotocol = take(TAG.metaprotocol);
  const parents = fields.get(key(TAG.parent)) ?? [];
  fields.delete(key(TAG.parent));
  const pointer = take(TAG.pointer);
  const properties = take(TAG.properties, true);
  const propertyEncoding = take(TAG.propertyEncoding);
  take(TAG.rune);
  const unrecognizedEvenField = [...fields.keys()].some((k) => k.length >= 2 && parseInt(k.slice(0, 2), 16) % 2 === 0);
  return {
    contentType: text(contentType),
    contentEncoding: text(contentEncoding),
    metaprotocol: text(metaprotocol),
    // ord's parents() and delegate() drop values that aren't valid ids
    parents: parents.map(idFromBytes).filter(Boolean),
    delegate: delegate ? idFromBytes(delegate) : null,
    pointer: pointerOf(pointer),
    metadata,
    properties,
    propertyEncoding: text(propertyEncoding),
    body: bodyAt === -1 ? null : concat(payload.slice(bodyAt + 1)),
    pushnum,
    stutter,
    duplicateField,
    incompleteField,
    unrecognizedEvenField,
  };
}

// rust-bitcoin's Witness::tapscript: drop an annex (last item starting 0x50), then the script is second to last
function tapscriptOf(witness) {
  if (!witness || witness.length < 2) return null;
  const items = witness.length >= 2 && witness[witness.length - 1][0] === 0x50 ? witness.slice(0, -1) : witness;
  return items.length >= 2 ? items[items.length - 2] : null;
}

/**
 * Every inscription envelope in a transaction, in ord's order (input by input), each with the id ord gives it.
 * @param {string|Uint8Array|import('@scure/btc-signer').Transaction} tx raw hex or bytes, or a finalized Transaction
 * @returns {{ id: string, input: number, offset: number, contentType: string|null, body: Uint8Array|null,
 *   parents: string[], pointer: number|bigint|null, ... }[]}
 */
export function parseRevealTx(tx) {
  let bytes;
  if (typeof tx === 'string') bytes = hex.decode(tx);
  else if (tx instanceof Uint8Array) bytes = tx;
  else if (tx && typeof tx.toBytes === 'function') bytes = tx.toBytes(true, true);
  else throw new TypeError('Expected a transaction (hex, bytes or btc-signer Transaction)');
  const raw = btc.RawTx.decode(bytes);
  const txid = btc.Transaction.fromRaw(bytes, { allowUnknownOutputs: true, allowUnknownInputs: true,
    disableScriptCheck: true }).id;
  const out = [];
  (raw.witnesses ?? []).forEach((witness, input) => {
    const script = tapscriptOf(witness);
    if (!script) return;
    let envelopes;
    try {
      envelopes = rawEnvelopes(script);
    } catch {
      return; // ord skips an input whose script doesn't parse
    }
    envelopes.forEach((e, offset) => out.push({ id: `${txid}i${out.length}`, input, offset, ...parseEnvelope(e) }));
  });
  return out;
}
