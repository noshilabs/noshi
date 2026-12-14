// ni-desktop-ui — a rune send's runestone, measured while the form is filled in: ord's encoding (Runestone::encipher),
// so a send to several warns before ni-core refuses one past 83 bytes. The core builds the real one and checks it
// again; this is only for the form's own hints.

import { decimalsOf, isDecimal } from './decimal';

/** The most a runestone may be, as a node relays it (ni-core's etch::MAX_RUNESTONE). */
export const MAX_RUNESTONE = 83;

/** ord's tags (runestone/tag.rs): the pointer, and the body the edicts follow. */
const POINTER = 22n;
const BODY = 0n;

/** A LEB128 varint's length in bytes, as ord writes every number of a runestone. */
function varintBytes(n: bigint): number {
  let bytes = 1;
  for (let v = n >> 7n; v > 0n; v >>= 7n) bytes += 1;
  return bytes;
}

/** "12.5" of a rune with 2 decimals → 1250n: an amount in the rune's smallest unit; null when it isn't one. */
export function runeUnits(amount: string, decimals: number): bigint | null {
  const text = amount.trim();
  if (!isDecimal(text) || decimalsOf(text) > decimals) return null;
  const [whole = '0', fraction = ''] = text.split('.');
  return BigInt(`${whole}${fraction.slice(0, decimals).padEnd(decimals, '0')}`);
}

/**
 * The bytes of the runestone ni-core's plan_rune_send_batch writes for `amounts` (each in the smallest unit) of the
 * rune `id` ("840000:3"): the pointer to output 1, the body's tag, then an edict each, to outputs 2, 3, … in turn, all
 * behind OP_RETURN, OP_13 and one push. Null for an id that isn't one.
 */
export function sendRunestoneBytes(id: string, amounts: readonly bigint[]): number | null {
  const at = /^(\d+):(\d+)$/.exec(id.trim());
  if (!at) return null;
  const [block, tx] = [BigInt(at[1]!), BigInt(at[2]!)];
  let payload = varintBytes(POINTER) + varintBytes(1n);
  if (amounts.length) {
    payload += varintBytes(BODY);
    amounts.forEach((amount, k) => {
      // ord's deltas: the first edict's rune from 0:0, every other's from the same rune, so 0 and 0
      payload += k === 0 ? varintBytes(block) + varintBytes(tx) : 2;
      payload += varintBytes(amount) + varintBytes(BigInt(k + 2));
    });
  }
  // the push's own length: one byte up to 75, OP_PUSHDATA1 and one up to 255
  return 2 + (payload <= 75 ? 1 : payload <= 255 ? 2 : 3) + payload;
}

/** How many more recipients, of one unit each (the least an edict takes), still fit beside `amounts`. */
export function recipientsLeft(id: string, amounts: readonly bigint[]): number {
  let more = 0;
  while (more < 100 && (sendRunestoneBytes(id, [...amounts, ...Array<bigint>(more + 1).fill(1n)]) ?? Infinity) <= MAX_RUNESTONE) more += 1;
  return more;
}
