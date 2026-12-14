// ni-desktop-ui — token amounts as exact decimal text (a rune's in its own units, an LTC-20's as its message carries
// it): read, compared, added and taken away in BigInt at a common scale, never through a float, which would round a
// supply of 21,000,000 with 18 decimals. The core checks every amount again before anything is planned; these are for
// the screens' own hints (too many decimals, more than you hold) and for the demo.

/** Digits, and a fraction after one point: how an amount is written. */
const PLAIN = /^\d+(\.\d+)?$/;

/** An amount as people and messages write it: digits and a fraction, at most 64 characters (the index's own limit). */
export const isDecimal = (text: string): boolean => text.length <= 64 && PLAIN.test(text);

/** How many digits after the point say something (trailing zeros don't). */
export function decimalsOf(text: string): number {
  const [, fraction = ''] = text.split('.');
  return fraction.replace(/0+$/, '').length;
}

const fractionOf = (text: string): number => (text.split('.')[1] ?? '').length;

function scaled(text: string, scale: number): bigint {
  const [whole = '0', fraction = ''] = text.split('.');
  return BigInt(`${whole}${fraction.padEnd(scale, '0')}`);
}

function unscaled(value: bigint, scale: number): string {
  const digits = value.toString().padStart(scale + 1, '0');
  if (scale === 0) return digits;
  const whole = digits.slice(0, -scale);
  const fraction = digits.slice(-scale).replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
}

/** -1, 0 or 1, as a is less than, equal to or more than b. */
export function compareDecimal(a: string, b: string): -1 | 0 | 1 {
  const scale = Math.max(fractionOf(a), fractionOf(b));
  const [x, y] = [scaled(a, scale), scaled(b, scale)];
  return x < y ? -1 : x > y ? 1 : 0;
}

export function addDecimal(a: string, b: string): string {
  const scale = Math.max(fractionOf(a), fractionOf(b));
  return unscaled(scaled(a, scale) + scaled(b, scale), scale);
}

/** a less b, never below 0. */
export function subDecimal(a: string, b: string): string {
  const scale = Math.max(fractionOf(a), fractionOf(b));
  const left = scaled(a, scale) - scaled(b, scale);
  return unscaled(left < 0n ? 0n : left, scale);
}

/** a times a whole number (a rune's supply: what each mint gets, times the cap). */
export function mulDecimal(a: string, times: string): string {
  const scale = fractionOf(a);
  return unscaled(scaled(a, scale) * BigInt(times), scale);
}

export const isZeroDecimal = (text: string): boolean => /^0*(\.0*)?$/.test(text);

/** The whole part grouped by thousands, the fraction as written: "21,000,000", "1,250.5". */
export function groupDecimal(text: string): string {
  const [whole = '0', fraction] = text.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction ? `${grouped}.${fraction}` : grouped;
}

/**
 * What is wrong with an amount typed for a token, in words; null when it is fine. `decimals`: how many the token
 * has; `most`: how much there is to give (what you hold, a mint's limit), when there is a most.
 */
export function amountProblem(text: string, decimals: number, most?: string | null): string | null {
  const amount = text.trim();
  if (!amount) return null;
  if (!isDecimal(amount)) return 'Digits, and a fraction after a point.';
  if (isZeroDecimal(amount)) return 'More than 0.';
  if (decimalsOf(amount) > decimals) return decimals === 0 ? 'Whole units only: it has no decimals.' : `At most ${decimals} decimals.`;
  if (most && compareDecimal(amount, most) > 0) return `At most ${groupDecimal(most)}.`;
  return null;
}
