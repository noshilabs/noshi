// ni — amounts and sizes for people: 1 LTC = 100,000,000 litoshis.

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

/** "10,496" */
export const formatLit = (n) => Number(n).toLocaleString('en-US');

/** "1.2 KB", "830 B" */
export function formatBytes(n) {
  if (n < 1000) return `${n} B`;
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)} KB`;
  return `${(n / 1_000_000).toFixed(2)} MB`;
}
