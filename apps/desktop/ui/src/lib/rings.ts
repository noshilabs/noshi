// ni-desktop-ui — a webring before it is made or changed: its title as the protocol takes it (PROTOCOL.md, ring),
// whether a ring already has that title, and a site to list in it. Titles aren't unique: a ring is its inscription,
// and the older one is found first.

import { isInscriptionId } from './ids';
import { normalizeName } from './names';

export const RING_TITLE_MAX = 128;
/** The most sites a ring lists (PROTOCOL.md, ring; ni-core's MOST_RING_MEMBERS). */
export const RING_MEMBERS_MAX = 1000;

/** Why a webring can't have this title, or null. Counted in code points, as the protocol counts. */
export function ringTitleProblem(title: string): string | null {
  const n = [...title.trim()].length;
  if (n === 0) return 'Give the webring a title.';
  if (n > RING_TITLE_MAX) return `That's ${n} characters: a title holds ${RING_TITLE_MAX}.`;
  return null;
}

/** A ring that already has this title (whatever its case), or null. */
export function sameTitle<R extends { title: string }>(rings: readonly R[], title: string): R | null {
  const want = title.trim().toLowerCase();
  return rings.find((r) => r.title.toLowerCase() === want) ?? null;
}

/** A site as a ring lists it: a name, normalized, or a site's id; null when it is neither. */
export function ringMember(text: string): string | null {
  const t = text.trim();
  return isInscriptionId(t) ? t : normalizeName(t);
}

/** Why a ring can't add this site, or null. `listed`: what the ring lists now. */
export function ringMemberProblem(text: string, listed: readonly string[]): string | null {
  if (!text.trim()) return "Type the site's name.";
  const member = ringMember(text);
  if (!member) return 'A site goes by a name, like maya.ltc, or by its id.';
  if (listed.includes(member)) return `${member} is already listed.`;
  return null;
}

/**
 * Whether a change of yours to a webring isn't in a block yet. A ring's next version is its whole title and list,
 * written from what the mirror shows now: one made before the last is in a block would leave that one's change out.
 */
export function ringChangeOnItsWay(ops: readonly { kind: string; state: string }[]): boolean {
  return ops.some((o) => (o.kind === 'ring.update' || o.kind === 'ring.create')
    && (o.state === 'planned' || o.state === 'signed' || o.state === 'committed' || o.state === 'revealed'));
}

/**
 * A keeper's whole list once it adds the sites asking, oldest first, as `noshi ring keep` does: those already listed
 * stay, and what doesn't fit under the 1,000 a ring lists is left out, for a suburb ring ("Main Street Porch").
 */
export function keepList(listed: readonly string[], asking: readonly string[]): { members: string[]; adds: string[]; leftOut: string[] } {
  const members = [...listed];
  const adds: string[] = [];
  const leftOut: string[] = [];
  for (const site of asking) {
    if (members.includes(site)) continue;
    if (members.length < RING_MEMBERS_MAX) {
      members.push(site);
      adds.push(site);
    } else {
      leftOut.push(site);
    }
  }
  return { members, adds, leftOut };
}

/** A resolved root takes precedence over a name that could have been repointed. */
export function listsSite(rows: { site?: string; name: string }[], draft: { root: string | null; name: string | null }): boolean {
  return rows.some((m) => m.site && draft.root ? m.site === draft.root : m.name === draft.name || m.name === draft.root);
}
