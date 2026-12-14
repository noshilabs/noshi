// crash-ui — a token's amounts and name as Files shows them: exact decimal text grouped to read, a share of the most
// there can be, a name as people write it. Pure, so it is tested alone (amounts.test.ts).

/** A decimal amount with its whole part grouped by thousands, as written. */
export function grouped(amount: string): string {
  const [whole, part] = amount.split('.');
  const digits = (whole ?? '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return part ? `${digits}.${part}` : digits;
}

/** How much of the most there can be exists, as a whole percent (a sliver above 0 shows as under 1%); null when
 *  either is no number. Only for showing: the amounts themselves are kept exact. */
export function share(minted: string, supply: string): string | null {
  const m = Number(minted);
  const s = Number(supply);
  if (!Number.isFinite(m) || !Number.isFinite(s) || s <= 0) return null;
  const p = (m / s) * 100;
  if (p >= 100) return '100%';
  if (p > 0 && p < 1) return 'under 1%';
  return `${Math.floor(p)}%`;
}

/** A token's name as people write it: a rune's spaced name, an LTC-20's tick in capitals. */
export const shown = (t: { standard: 'rune' | 'ltc20'; name: string }): string => (t.standard === 'ltc20' ? t.name.toUpperCase() : t.name);
