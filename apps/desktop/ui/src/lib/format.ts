// ni-desktop-ui — amounts, rates, sizes and times for people. Amounts are integer litoshis everywhere (the core's
// shape, 1 LTC = 100,000,000 litoshis) and only become decimals here. Wording follows packages/builder/src/format.js.

export const LIT_PER_LTC = 100_000_000;
/** All the litecoin there will ever be: no amount can be bigger. */
export const MAX_LTC = 84_000_000;

export type Unit = 'ltc' | 'lit';

const MINUS = '−';

function assertLit(lit: number): void {
  if (!Number.isSafeInteger(lit)) throw new RangeError(`${lit} is not a whole number of litoshis`);
}

/** "0.04791320": exact, always 8 decimals, so a column of amounts lines up. */
export function formatLtc(lit: number): string {
  assertLit(lit);
  const sign = lit < 0 ? MINUS : '';
  const n = Math.abs(lit);
  const whole = Math.floor(n / LIT_PER_LTC);
  const frac = String(n % LIT_PER_LTC).padStart(8, '0');
  return `${sign}${whole.toLocaleString('en-US')}.${frac}`;
}

/** "0.0479132": exact, trailing zeros dropped ("1" for one LTC). */
export function formatLtcShort(lit: number): string {
  return formatLtc(lit).replace(/\.?0+$/, '');
}

/**
 * An amount in a few digits, for sentences and the header ("0.0317 settling", "about 0.00013 LTC"): four decimals
 * from 0.01 LTC up, else two significant digits. Never for what a spend costs: those are always exact.
 */
export function formatLtcAbout(lit: number): string {
  assertLit(lit);
  const n = Math.abs(lit) / LIT_PER_LTC;
  if (n === 0) return '0';
  const text = n >= 0.01 ? n.toFixed(4) : n.toFixed(Math.min(8, 1 - Math.floor(Math.log10(n))));
  return `${lit < 0 ? MINUS : ''}${text.replace(/\.?0+$/, '')}`;
}

/**
 * An amount split for display: the significant part and the trailing zeros, which the interface shows dimmed, so
 * the digits that matter stand out while the decimal points still line up.
 */
export function splitLtc(lit: number): { significant: string; zeros: string } {
  const full = formatLtc(lit);
  const significant = full.replace(/0+$/, '');
  const trimmed = significant.endsWith('.') ? significant.slice(0, -1) : significant;
  return { significant: trimmed, zeros: full.slice(trimmed.length) };
}

/**
 * What an amount is worth in dollars, roughly, for real-money reviews: "about $0.01", "about $1.42", "about $1,240",
 * "less than a cent". Never instead of the amount: beside it.
 */
export function formatUsd(lit: number, usdPerLtc: number): string {
  assertLit(lit);
  const usd = (Math.abs(lit) / LIT_PER_LTC) * usdPerLtc;
  if (usd < 0.005) return 'less than a cent';
  if (usd < 1000) return `about $${usd.toFixed(2)}`;
  return `about $${Math.round(usd).toLocaleString('en-US')}`;
}

/** "4,791,320" */
export function formatLit(lit: number): string {
  assertLit(lit);
  return lit < 0 ? MINUS + Math.abs(lit).toLocaleString('en-US') : lit.toLocaleString('en-US');
}

/** "0.0479132 LTC" or "4,791,320 lit". */
export function formatAmount(lit: number, unit: Unit = 'ltc'): string {
  return unit === 'ltc' ? `${formatLtcShort(lit)} LTC` : `${formatLit(lit)} lit`;
}

/**
 * Litoshis from what someone typed, in LTC ("0.01", ".5", "1,000.25") or litoshis ("10,000").
 * @throws Error with a sentence that can be shown under the field
 */
export function parseAmount(text: string, unit: Unit): number {
  const t = String(text).trim().replace(/[,_\s]/g, '');
  if (!t) throw new Error('Enter an amount.');
  if (unit === 'lit') {
    if (!/^\d+$/.test(t)) throw new Error('Litoshis are whole numbers, like 10000.');
    const lit = Number(t);
    if (!Number.isSafeInteger(lit) || lit > MAX_LTC * LIT_PER_LTC) throw new Error('That is more than all the LTC there is.');
    if (lit <= 0) throw new Error('Enter an amount above zero.');
    return lit;
  }
  const m = /^(\d*)(?:\.(\d*))?$/.exec(t);
  if (!m || (m[1] === '' && !m[2])) throw new Error('Enter an amount in LTC, like 0.01.');
  const frac = m[2] ?? '';
  if (frac.length > 8) throw new Error('LTC has 8 decimals at most.');
  const whole = Number(m[1] || '0');
  if (whole > MAX_LTC) throw new Error('That is more than all the LTC there is.');
  const lit = whole * LIT_PER_LTC + Number(frac.padEnd(8, '0'));
  if (lit <= 0) throw new Error('Enter an amount above zero.');
  return lit;
}

/** The same amount written in another unit, for the unit switch of an amount field ("" stays ""). */
export function convertAmountText(text: string, from: Unit, to: Unit): string {
  if (from === to || !text.trim()) return text;
  try {
    const lit = parseAmount(text, from);
    return to === 'ltc' ? formatLtcShort(lit) : String(lit);
  } catch {
    return text;
  }
}

/** "2 lit/vB", "1.5 lit/vB" */
export function formatFeeRate(rate: number): string {
  const r = Math.round(rate * 100) / 100;
  return `${r.toLocaleString('en-US')} lit/vB`;
}

/** "154 vB" */
export const formatVsize = (vsize: number): string => `${vsize.toLocaleString('en-US')} vB`;

/** "830 B", "1.2 KB", "1.47 MB" (decimal units, as the floppy meter counts) */
export function formatBytes(n: number): string {
  if (n < 1000) return `${n} B`;
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)} KB`;
  return `${(n / 1_000_000).toFixed(2)} MB`;
}

/** "4,812" */
export const formatHeight = (h: number): string => h.toLocaleString('en-US');

/** "under a minute", "about a minute", "about 2½ minutes" (a Litecoin block), "about 5 minutes", "about 2 hours" */
export function aboutTime(seconds: number): string {
  if (seconds < 50) return 'under a minute';
  const min = Math.round(seconds / 60);
  // under ten minutes, to the half minute: Litecoin's block is two and a half
  const halves = Math.round(seconds / 30);
  if (halves < 20 && halves % 2 === 1 && halves > 2) return `about ${(halves - 1) / 2}½ minutes`;
  if (min <= 1) return 'about a minute';
  if (min < 90) return `about ${min} minutes`;
  const h = Math.round(min / 60);
  return `about ${h} hours`;
}

/** How long `blocks` blocks take at `blockSeconds` each, in words. */
export const aboutBlocks = (blocks: number, blockSeconds: number): string =>
  aboutTime(Math.max(1, blocks) * blockSeconds);

/** "~40 s", "~3 min", "~1 h 10 min": compact, for tables and step labels. */
export function shortDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `~${Math.max(1, s)} s`;
  const min = Math.round(s / 60);
  if (min < 60) return `~${min} min`;
  const h = Math.floor(min / 60);
  const rest = min % 60;
  return rest ? `~${h} h ${rest} min` : `~${h} h`;
}

/** "just now", "3 min ago", "2 h ago", "yesterday", "4 days ago", then a date. */
export function relativeTime(iso: string, now: number = Date.now()): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const s = Math.round((now - t) / 1000);
  if (s < -15) {
    const ahead = -s;
    if (ahead < 60) return 'in a moment';
    if (ahead < 3600) return `in ${Math.round(ahead / 60)} min`;
    return `in ${Math.round(ahead / 3600)} h`;
  }
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  const days = Math.floor(s / 86_400);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** "Oct 31, 2026, 09:41:07": a full local time, for tooltips and the audit log. */
export function formatDateTime(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  return new Date(t).toLocaleString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false,
  });
}

/** "09:41:07" */
export function formatClock(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  return new Date(t).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

/** "1 file", "3 files" */
export const plural = (n: number, one: string, many = `${one}s`): string =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** A payment link for wallets: litecoin:<address>?amount=<LTC>. */
export function paymentUri(address: string, lit?: number): string {
  return lit && lit > 0 ? `litecoin:${address}?amount=${formatLtcShort(lit)}` : `litecoin:${address}`;
}
