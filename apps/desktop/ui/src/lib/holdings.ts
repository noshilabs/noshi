// ni-desktop-ui — what the wallet holds, by name instead of by hash (usability 2026-10-31, item 22): a coin is
// "alice.ltc" or "Home page, version 3 and 4 files", an inscription is "img/me.gif, in Home page, version 3". The
// outpoints and ids stay one click away (copy), for whoever needs them.

import type { Coin, HeldInscription, InscriptionId, Outpoint } from '../backend/types';
import { plural } from './format';

/** "Home page v3" → "Home page, version 3"; other labels as they are. */
export function versionWords(label: string): string {
  const m = /^(.*) v(\d+)$/.exec(label);
  return m ? `${m[1]}, version ${m[2]}` : label;
}

/** An inscription's name, and what it is part of when it is a file of a version ("in Home page, version 3"). */
export function inscriptionName(i: HeldInscription, all: readonly HeldInscription[]): { name: string; part: string | null } {
  switch (i.role) {
    case 'version':
      return { name: versionWords(i.label), part: null };
    case 'site':
      return { name: i.label, part: 'its home, which always shows the newest version' };
    case 'file': {
      const version = all.find((x) => x.role === 'version' && x.outpoint === i.outpoint);
      return { name: i.label, part: version ? `in ${versionWords(version.label)}` : null };
    }
    default:
      return { name: i.label, part: null };
  }
}

/** What a coin holds, in words: a name, a version and its files, runes, or plain LTC (its label, if it has one). */
export function coinName(c: Coin, held: ReadonlyMap<InscriptionId, HeldInscription>): string {
  if (c.kind === 'rune') return c.runes.map((r) => `${r.amount} ${r.name}`).join(', ') || 'Runes';
  if (c.kind === 'plain') return c.label ?? 'LTC';
  const known = c.inscriptions.map((id) => held.get(id)).filter((x): x is HeldInscription => !!x);
  const name = known.find((x) => x.role === 'name');
  if (name) return c.inscriptions.length > 1 ? `${name.label} and ${plural(c.inscriptions.length - 1, 'other inscription')}` : name.label;
  const version = known.find((x) => x.role === 'version');
  const files = known.filter((x) => x.role === 'file').length;
  if (version) return files ? `${versionWords(version.label)} and ${plural(files, 'file')}` : versionWords(version.label);
  const first = known[0];
  if (!first) return plural(c.inscriptions.length, 'inscription');
  const rest = c.inscriptions.length - 1;
  return rest > 0 ? `${first.label} and ${plural(rest, 'other')}` : first.label;
}

/** The inscriptions by id, for coinName. */
export const byId = (all: readonly HeldInscription[] | undefined): Map<InscriptionId, HeldInscription> =>
  new Map((all ?? []).map((i) => [i.id, i]));

/** "712fb18e…1ee8:1" → its transaction's short id and the output, for the small print. */
export const outpointShort = (o: Outpoint): string => {
  const [tx, vout] = o.split(':');
  return tx && vout !== undefined ? `${tx.slice(0, 8)}…:${vout}` : o;
};
