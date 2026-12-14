// ni-desktop-ui — an agent's publish against what the site is now (usability 2026-10-31, M10): the files its version
// would add, replace, put back or remove, compared with the site's newest version, so an out-of-date request shows
// what Approve would undo before anyone approves it.

import type { InscriptionId, Plan } from '../backend/types';

export type PathChange = { path: string; change: 'adds' | 'replaces' | 'puts back' | 'removes' };

/**
 * What a publish plan's version would change against `head` (path → inscription id of the site's newest version):
 * a file it inscribes anew replaces yours or adds one, a file it reuses from an older version puts that copy back,
 * and a file it leaves out is removed. Files it keeps as they are aren't listed. Sorted by path.
 */
export function planChanges(plan: Plan, head: Readonly<Record<string, InscriptionId>>): PathChange[] {
  const out: PathChange[] = [];
  const paths = new Set<string>();
  for (const r of plan.reused) {
    paths.add(r.path);
    if (head[r.path] === r.id) continue;
    out.push({ path: r.path, change: head[r.path] ? 'puts back' : 'adds' });
  }
  for (const i of plan.inscriptions) {
    if (!i.path) continue;
    paths.add(i.path);
    out.push({ path: i.path, change: head[i.path] ? 'replaces' : 'adds' });
  }
  for (const p of Object.keys(head)) if (!paths.has(p)) out.push({ path: p, change: 'removes' });
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
