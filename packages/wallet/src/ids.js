// ni-wallet — inscription ids and outpoints, and the byte form ord uses for ids inside envelopes and CBOR.
//
// ord (src/inscriptions/inscription_id.rs): the txid's 32 bytes in internal order (the reverse of the hex shown in
// explorers), then the index as little-endian with trailing zero bytes stripped, so `<txid>i0` is exactly 32 bytes.

import { hex } from '@scure/base';

const ID = /^([0-9a-f]{64})i(0|[1-9][0-9]{0,9})$/;
const TXID = /^[0-9a-f]{64}$/;
const U32_MAX = 0xffffffff;

/** True for a canonical `<64 hex>i<index>` inscription id (lowercase, decimal index without padding). */
export function isInscriptionId(id) {
  const m = typeof id === 'string' && ID.exec(id);
  return !!m && Number(m[2]) <= U32_MAX;
}

/** True for a 64-character lowercase hex txid. */
export function isTxid(txid) {
  return typeof txid === 'string' && TXID.test(txid);
}

/**
 * Splits an inscription id.
 * @param {string} id
 * @returns {{ txid: string, index: number }}
 */
export function parseInscriptionId(id) {
  if (!isInscriptionId(id)) throw new Error(`Invalid inscription id: ${id}`);
  const [txid, index] = id.split('i');
  return { txid, index: Number(index) };
}

/** Little-endian bytes of a non-negative integer with trailing zero bytes stripped (0 → empty). */
export function leTrimmed(n) {
  let v = BigInt(n);
  if (v < 0n) throw new RangeError(`Expected a non-negative integer, got ${n}`);
  const out = [];
  while (v > 0n) {
    out.push(Number(v & 0xffn));
    v >>= 8n;
  }
  return Uint8Array.from(out);
}

/** The 32 internal-order bytes of a txid. */
export function txidBytes(txid) {
  if (!isTxid(txid)) throw new Error(`Invalid txid: ${txid}`);
  return hex.decode(txid).reverse();
}

/**
 * An inscription id as ord writes it in a tag value or a CBOR byte string.
 * @param {string} id
 * @returns {Uint8Array}
 */
export function idToBytes(id) {
  const { txid, index } = parseInscriptionId(id);
  const tail = leTrimmed(index);
  const out = new Uint8Array(32 + tail.length);
  out.set(txidBytes(txid));
  out.set(tail, 32);
  return out;
}

/**
 * Reads an id the way ord's InscriptionId::from_value does: 32 to 36 bytes, and a trailing zero byte only in the
 * fixed four-byte index form. Returns null for anything else.
 * @param {Uint8Array} bytes
 * @returns {string|null}
 */
export function idFromBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 32 || bytes.length > 36) return null;
  const tail = bytes.subarray(32);
  if (tail.length && tail.length !== 4 && tail[tail.length - 1] === 0) return null;
  let index = 0;
  for (let i = tail.length - 1; i >= 0; i--) index = index * 256 + tail[i];
  return `${hex.encode(bytes.slice(0, 32).reverse())}i${index}`;
}
