// ni-builder — amounts, sizes and short ids for people: 1 LTC = 100,000,000 litoshis. The same wording as the ni
// CLI's format.js (packages/skill), which this can't import (it is a Node package).

const LTC = /^(0|[1-9][0-9]{0,7})(?:\.([0-9]{1,8}))?$/;

/**
 * Litoshis from an LTC amount written in decimal ("0.01", "2.5").
 * @param {string} text
 * @returns {number}
 */
export function parseLtc(text) {
  const m = LTC.exec(String(text).trim());
  if (!m) throw new Error(`"${text}" is not an LTC amount (like 0.01)`);
  const lit = Number(m[1]) * 1e8 + Number((m[2] ?? '').padEnd(8, '0'));
  if (!Number.isSafeInteger(lit) || lit <= 0) throw new Error(`"${text}" is not a positive amount`);
  return lit;
}

/** "0.00010496" for 10496 litoshis. */
export function formatLtc(lit) {
  const n = BigInt(lit);
  const whole = n / 100_000_000n;
  const frac = (n % 100_000_000n).toString().padStart(8, '0');
  return `${whole}.${frac}`;
}

/** "0.000105" for 10496 litoshis: LTC rounded up to `digits` decimals, trailing zeros dropped (QR amounts). */
export function roundUpLtc(lit, digits = 6) {
  const step = 10 ** (8 - digits);
  return formatLtc(Math.ceil(lit / step) * step).replace(/\.?0+$/, '');
}

/** "10,496" */
export const formatLit = (n) => Number(n).toLocaleString('en-US');

/** "1.2 KB", "830 B" */
export function formatBytes(n) {
  if (n < 1000) return `${n} B`;
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)} KB`;
  return `${(n / 1_000_000).toFixed(2)} MB`;
}

/** "rltc1p5c…kedrcr": the start and end of a long id or address. */
export function short(s, head = 8, tail = 6) {
  const t = String(s ?? '');
  return t.length <= head + tail + 1 ? t : `${t.slice(0, head)}…${t.slice(-tail)}`;
}

/** A payment link for wallets: litecoin:<address>?amount=<LTC>, amount rounded up. */
export function paymentUri(address, lit) {
  return lit > 0 ? `litecoin:${address}?amount=${roundUpLtc(lit)}` : `litecoin:${address}`;
}

/** "about a minute", "about 5 minutes": how long `blocks` blocks take at `seconds` each. */
export function aboutTime(blocks, seconds) {
  const s = Math.max(1, blocks) * seconds;
  if (s < 50) return 'under a minute';
  const min = Math.round(s / 60);
  return min <= 1 ? 'about a minute' : `about ${min} minutes`;
}

/** "just now", "5 minutes ago", "yesterday", "3 days ago", then the date: when a block's time was, as people say it.
 * @param {number} time unix seconds
 * @param {number} [now] unix seconds */
export function ago(time, now = Date.now() / 1000) {
  const s = Math.max(0, now - time);
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} minutes ago`;
  if (s < 86400) return Math.round(s / 3600) === 1 ? 'an hour ago' : `${Math.round(s / 3600)} hours ago`;
  const days = Math.floor(s / 86400);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(time * 1000).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
}
