// ni-builder — what the "Find your name" box says about a name: free, taken, or yours.

import { normalizeName } from 'ni-protocol';

/** The TLD a bare word gets: "alice" → "alice.ltc". */
export const DEFAULT_TLD = 'ltc';

/**
 * A name as typed, made canonical: trimmed, lowercased, ".ltc" added to a bare word.
 * @param {string} text
 * @returns {string|null} null when it can't be a name (see PROTOCOL.md, `name`)
 */
export function cleanName(text) {
  const t = String(text ?? '').trim().toLowerCase();
  if (!t) return null;
  return normalizeName(t.includes('.') ? t : `${t}.${DEFAULT_TLD}`);
}

/**
 * @param {object|null} found /ni/api/name/<name>, null when it isn't registered
 * @param {{ mine?: string[] }} opts mine: this wallet's addresses
 * @returns {{ state: 'available'|'taken'|'yours', owner?: string, site?: string|null, registration?: string }} a
 *   name's first inscription holds it, so a registered name is someone's for good
 */
export function nameStatus(found, { mine = [] } = {}) {
  if (!found?.registration) return { state: 'available' };
  const owner = found.registration.owner ?? null;
  const base = { owner, site: found.set?.site ?? null, registration: found.registration.id,
    records: found.set?.records ?? null };
  return { state: owner && mine.includes(owner) ? 'yours' : 'taken', ...base };
}

/**
 * Names close to one that is taken, to look up next: "alice.ltc" → myalice.ltc, alice1.ltc, thealice.ltc,
 * alicehq.ltc. Only ones that are names themselves.
 * @param {string} name canonical, from cleanName()
 * @returns {string[]}
 */
export function nearbyNames(name) {
  const dot = name.lastIndexOf('.');
  const [label, tld] = [name.slice(0, dot), name.slice(dot + 1)];
  return [`my${label}`, `${label}1`, `the${label}`, `${label}hq`]
    .map((l) => normalizeName(`${l}.${tld}`)).filter((n) => n && n !== name);
}

/**
 * The name index's rows, from /ni/api/names (newest first, with when) or, on an index without that list, from a
 * search (no when; sorted by name).
 * @param {{ names?: object[] }|null} page
 * @returns {{ name: string, id: string|null, time: number|null, site: string|null }[]}
 */
export function indexRows(page) {
  return (page?.names ?? []).map((n) => ({ name: n.name, id: n.id ?? null, time: n.time ?? null,
    site: n.site ?? null }));
}

/** The rows whose name has every word of q in it (case ignored). */
export function filterNames(rows, q) {
  const words = String(q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  return words.length ? rows.filter((r) => words.every((w) => r.name.includes(w))) : rows;
}
