// ni-desktop-ui — a repeat mint, as UniSat's: how many times a mint may be repeated, and about what it costs, while
// the form is filled in. ni-core plans the real transactions and checks every limit again (plan_rune_mint_repeat,
// plan_ltc20_mint_repeat), and the review sheet shows the exact cost; this is only for the form's own hints.

import { compareDecimal, isDecimal, isZeroDecimal, mulDecimal } from './decimal';

/** The most mints of a rune one plan makes (ni-core's runes::MOST_MINTS): 24 a block, so a hundred over five. */
export const MOST_RUNE_MINTS = 100;
/** The most LTC-20 mints one batch inscribes (ni-core's ltc20::MOST_MINTS), UniSat's repeat mint's 1,000. */
export const MOST_LTC20_MINTS = 1000;
/** How many transactions go out at once (ni-core's CHAIN_TXS): a node takes no longer a chain of unconfirmed ones. */
export const AT_ONCE = 24;
/** The postage each output holding what is minted keeps (ni-core's DEFAULT_POSTAGE). */
export const POSTAGE = 10_000;
/** A rune mint as ni-core lays it out: a taproot coin in; the runes' output, change and the runestone out. */
export const RUNE_MINT_VSIZE = 175;
/** An LTC-20 batch, as ni-core plans it: the commit and the reveal's own part, then about this much for each mint. */
export const LTC20_BATCH_VSIZE = 246;
export const LTC20_MINT_VSIZE = 67;

/** How many times, as typed: empty is once, else a whole number from 1 to `most`; null when it isn't one. */
export function repeatOf(text: string, most: number): number | null {
  const t = text.trim();
  if (t === '') return 1;
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= most ? n : null;
}

/** What is wrong with a count as typed, in words; null when it is one. `left`: why `most` is less than the limit. */
export function repeatProblem(text: string, most: number, why?: string): string | null {
  if (repeatOf(text, most) !== null) return null;
  if (most < 1) return 'Nothing is left to mint.';
  return `A whole number from 1 to ${most.toLocaleString('en-US')}${why ? `: ${why}` : ''}.`;
}

/**
 * How many LTC-20 mints of `amount` the index would credit something each, with `left` still to mint: it takes them
 * in order, each up to what is left, so every one but the last must find some (the last may get less); at most
 * `most`. 0 when the amount isn't one or nothing is left.
 */
export function ltc20MintsLeft(amount: string, left: string, most: number = MOST_LTC20_MINTS): number {
  if (!isDecimal(amount) || isZeroDecimal(amount) || !isDecimal(left) || isZeroDecimal(left)) return 0;
  const fits = (n: number) => compareDecimal(mulDecimal(amount, String(n - 1)), left) < 0;
  if (fits(most)) return most;
  let [lo, hi] = [1, most];
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(mid)) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** About what a repeat costs, in litoshis: the postage (exact) and the network fees at `rate` (about). */
export interface MintsCost {
  postage: number;
  fee: number;
  total: number;
}

const cost = (postage: number, vsize: number, rate: number): MintsCost => {
  const fee = Math.ceil(vsize * rate);
  return { postage, fee, total: postage + fee };
};

/** `n` rune mints, a transaction each. */
export const runeMintsCost = (n: number, rate: number): MintsCost => cost(n * POSTAGE, n * RUNE_MINT_VSIZE, rate);

/** `n` LTC-20 mints in one commit and one reveal. */
export const ltc20MintsCost = (n: number, rate: number): MintsCost =>
  cost(n * POSTAGE, LTC20_BATCH_VSIZE + n * LTC20_MINT_VSIZE, rate);
