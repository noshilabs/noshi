// ni-desktop-ui — the browser's plain rules, apart from React: the places a window has browsed (what Back and Forward
// walk), what Go to completes as you type, bookmarks (where one points, its folders, a Cool Links page from them), and
// the network's news in words (What's New!, and each block's ops as netview says them).

import type { Bookmark, FeedEntry, Name, NetOp, NetworkHit, Target, Visit } from '../backend/types';
import { TOOLBAR_FOLDER } from '../backend/types';
import type { ActionName } from '../ui/icons/actions';
import { plural } from './format';
import { isInscriptionId, shortId } from './ids';
import { formatLocation, parseLocation } from './location';

// ---------------------------------------------------------------- the places of a window

export interface Places {
  entries: string[];
  index: number;
}

export const MAX_PLACES = 100;

/**
 * The places after the window shows `location`. `moving`: the entry Back, Forward or their lists went to. `ours`: the
 * app went there itself (a link, Go to, Home), so it is a new place even when it is the one before or after; the
 * window's own Back and Forward (the web's buttons, a swipe) land on a neighbor instead.
 */
export function stepPlaces(p: Places, location: string, { moving = null, ours = true }: { moving?: number | null; ours?: boolean } = {}): Places {
  const { entries, index } = p;
  if (moving !== null && entries[moving] === location) return { entries, index: moving };
  if (entries[index] === location) return p;
  if (!ours && index > 0 && entries[index - 1] === location) return { entries, index: index - 1 };
  if (!ours && entries[index + 1] === location) return { entries, index: index + 1 };
  const next = [...entries.slice(0, index + 1), location].slice(-MAX_PLACES);
  return { entries: next, index: next.length - 1 };
}

// ---------------------------------------------------------------- Go to's completion

export interface Suggestion {
  location: string;
  title: string;
  icon: ActionName;
  /** Where it comes from: "Recent", "Bookmark", "Your name", or the index's word for it. */
  from: string;
}

const HIT_ICON: Record<NetworkHit['kind'], ActionName> = { site: 'sites', name: 'names', ring: 'webring', free: 'claim' };
const HIT_WORD: Record<NetworkHit['kind'], string> = { site: 'Site', name: 'Name', ring: 'Webring', free: 'Free' };

/** Places that fit what is typed: recent ones, bookmarks and your names first (the best fits first), then the index's. */
export function completions(typed: string, { visits, marks, names, hits, limit = 8 }: {
  visits?: Visit[] | undefined; marks?: Bookmark[] | undefined; names?: Name[] | undefined; hits?: NetworkHit[] | undefined; limit?: number;
}): Suggestion[] {
  const q = typed.trim().toLowerCase();
  if (!q) return [];
  const score = (location: string, title: string) => {
    const l = location.toLowerCase();
    const t = title.toLowerCase();
    if (l.startsWith(q)) return 3;
    if (t.split(/\W+/).some((w) => w.startsWith(q))) return 2;
    return l.includes(q) || t.includes(q) ? 1 : 0;
  };
  const local = [
    ...(visits ?? []).map((v) => ({ location: v.location, title: v.title, icon: bookmarkIcon(v.location), from: 'Recent' })),
    ...(marks ?? []).map((m) => ({ location: m.location, title: m.title, icon: 'bookmark' as const, from: 'Bookmark' })),
    ...(names ?? []).map((n) => ({ location: n.name, title: n.name, icon: 'names' as const, from: 'Your name' })),
  ].map((s) => ({ ...s, score: score(s.location, s.title) })).filter((s) => s.score > 0);
  const out: Suggestion[] = [];
  const seen = new Set<string>();
  const add = (s: Suggestion) => {
    if (seen.has(s.location) || out.length >= limit) return;
    seen.add(s.location);
    out.push({ location: s.location, title: s.title, icon: s.icon, from: s.from });
  };
  for (const want of [3, 2, 1]) for (const s of local) if (s.score === want) add(s);
  for (const h of hits ?? []) add({ location: h.location, title: h.title, icon: HIT_ICON[h.kind], from: HIT_WORD[h.kind] });
  return out;
}

// ---------------------------------------------------------------- bookmarks

/** Where a bookmark of a page points: its name's page without a version pin, so it follows the newest. */
export function bookmarkLocation(t: Target): string {
  if (t.name && (t.kind === 'site' || t.kind === 'file')) return formatLocation(t.name, t.path ?? 'index.html');
  return t.location;
}

/** A bookmark's icon, by what its location is. */
export function bookmarkIcon(location: string): ActionName {
  if (location.startsWith('about:network')) return 'network';
  if (location.startsWith('about:')) return 'guide';
  if (location.startsWith('view-source:')) return 'source';
  if (location.startsWith('guestbook:')) return 'guestbook';
  if (/^[0-9a-f]{64}i\d+$/.test(location) || /^ring:\d+$/.test(location)) return 'webring';
  return 'sites';
}

/** Bookmarks in folders: the personal toolbar's first, then the others by name, then the loose ones. */
export function bookmarkFolders(marks: Bookmark[]): { folder: string | null; marks: Bookmark[] }[] {
  const names = [...new Set(marks.map((m) => m.folder).filter((f): f is string => !!f))]
    .sort((a, b) => (a === TOOLBAR_FOLDER ? -1 : b === TOOLBAR_FOLDER ? 1 : a.localeCompare(b)));
  return [...names.map((folder) => ({ folder: folder as string | null, marks: marks.filter((m) => m.folder === folder) })),
    { folder: null, marks: marks.filter((m) => !m.folder) }].filter((f) => f.marks.length > 0);
}

/** A bookmark's link on any mirror: /ni/bob.ltc/, /ni/bob.ltc@2/, /ni/bob.ltc/about.html, a webring's list. */
export function gatewayLink(location: string): string | null {
  const p = parseLocation(location);
  if (p.kind === 'name') return `/ni/${location}${location.includes('/') ? '' : '/'}`;
  if (p.kind === 'id') return `/ni/ring/${p.id}/list`;
  return null;
}

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** links.html: the bookmarks as a hotlist, the way homepages had them. */
export function coolLinksPage(siteTitle: string, marks: Bookmark[], styled: boolean): string {
  const rows = marks.flatMap((m) => {
    const href = gatewayLink(m.location);
    return href ? [`<li><a href="${esc(href)}">${esc(m.title)}</a>${m.title !== m.location ? ` <small>(${esc(m.location)})</small>` : ''}</li>`] : [];
  });
  return `<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 3.2 Final//EN">
<html>
<head>
<meta charset="utf-8">
<title>Cool Links: ${esc(siteTitle)}</title>
${styled ? '<link rel="stylesheet" href="style.css">\n' : ''}</head>
<body>
<h1>My Cool Links</h1>
<p>Sites I like on The New Internet. Visit them and sign their guestbooks!</p>
<ul>
${rows.join('\n')}
</ul>
<p><a href="index.html">&lt;&lt; Back to my home page</a></p>
</body>
</html>
`;
}

// ---------------------------------------------------------------- the network's news, in words

/** What's New!, in a few words: "version 5: “New MIDI file”", "new site: …", "joined Area 51". */
/** Who a What's New! line is about: the name, or a site with none by its title (else its root, short). */
export function feedWho(e: Pick<FeedEntry, 'name' | 'title'>): string {
  return isInscriptionId(e.name) ? e.title ?? shortId(e.name) : e.name;
}

export function feedWords(e: FeedEntry): string {
  switch (e.kind) {
    case 'site':
      return `new site${e.title && !isInscriptionId(e.name) ? `: ${e.title}` : ''}`;
    case 'version':
      return `version ${e.version}${e.note ? `: “${e.note}”` : ''}`;
    case 'ring':
      return `joined ${e.ring?.title ?? 'a webring'}`;
    case 'guestbook':
      return `guestbook signed by ${e.from ?? 'Anonymous'}${e.note ? `: “${e.note}”` : ''}`;
  }
}

const quoted = (m: string | null): string => (m ? `: “${m}”` : '');

/** An op in a block, in netview's words (ni-core's NiOp::words). */
export function opWords(op: NetOp): string {
  switch (op.kind) {
    case 'name':
      return op.counts ? `${op.name} was claimed` : `A claim for ${op.name} that doesn't count: someone was first`;
    case 'set':
      return op.counts && op.name ? `${op.name} now points to a site` : "A pointer from someone who doesn't hold the name";
    case 'commit':
      if (!op.counts) return "A version of a site that doesn't count";
      return op.version === 1 ? `A new site was published (${plural(op.files, 'file')})${quoted(op.message)}`
        : `A site was updated to version ${op.version ?? '?'}${quoted(op.message)}`;
    case 'ring': {
      if (!op.counts) return "A webring the index doesn't know";
      const title = op.title ? `“${op.title}”` : 'A webring';
      return op.update ? `The webring ${title} changed: ${plural(op.members, 'member')}` : `A new webring, ${title}, with ${plural(op.members, 'member')}`;
    }
  }
}
