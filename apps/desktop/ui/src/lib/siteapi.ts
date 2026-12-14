// ni-desktop-ui — what a site's page asks its own mirror, answered from what the app already knows, for the sandboxed
// preview: it has no network, so a page's fetch of /r/ni/… or /ni/api/… (PROTOCOL.md, Resolution) is answered from
// this map, in the mirror's own JSON, and anything else it asks for fails quietly. With it the starter templates'
// "Last updated" and guestbook lists work in the demo and in a draft's preview as they do on a mirror; their visit
// counter has no answer here, so it stays hidden. In the desktop app a published page asks the core itself.

import type { Guestbook, Target } from '../backend/types';

/** What the page is told about itself, as the router tells it on any ord gateway (window.ni): its site and version. */
export interface SiteSelf {
  name: string | null;
  root: string | null;
  /** The version shown when it is pinned (2, or "h24100"); null for the newest. */
  version: number | string | null;
  /** A small picture of the page (a thumbnail): a page that animates may draw once and stop. */
  still?: boolean;
}

export interface SiteApi {
  self: SiteSelf;
  /** path (with its query, when it has one) → the JSON a mirror answers */
  answers: Record<string, unknown>;
}

const seconds = (at: string): number => Math.floor(Date.parse(at) / 1000);

/** The mirror's guestbook JSON (PROTOCOL.md, Resolution) from the app's Guestbook. */
export function guestbookJson(book: Guestbook): unknown {
  return {
    site: book.site, name: book.name, rules: book.rules,
    entries: book.entries.map((e) => ({ id: e.id, height: e.height, time: seconds(e.at), name: e.from, message: e.text })),
    count: book.count, hidden: book.hidden, more: book.more,
  };
}

/** The answers for a site's page: its name, its site with every version, and its guestbook's newest page. */
export function siteApi(t: Target, book?: Guestbook | null): SiteApi | null {
  const root = t.ids.root ?? null;
  if (!root || !t.version) return null;
  const answers: Record<string, unknown> = {};
  const both = (part: string, json: unknown) => {
    answers[`/r/ni/${part}`] = json;
    answers[`/ni/api/${part}`] = json;
  };
  const history = t.history ?? [];
  const versions = history.map((v) => ({ id: v.commit, number: v.number, height: v.height, message: v.message }));
  const version = (n: number) => {
    const v = history.find((x) => x.number === n);
    return v ? { id: v.commit, number: v.number, height: v.height, message: v.message, rings: t.rings ?? [] } : null;
  };
  const head = history.at(-1);
  if (head) both(`site/${root}`, { root, owner: t.owner?.address ?? null, versions, version: version(head.number) });
  for (const v of history) {
    both(`site/${root}?v=${v.number}`, { root, owner: t.owner?.address ?? null, versions, version: version(v.number) });
  }
  if (t.name) {
    both(`name/${t.name}`, {
      name: t.name, registration: { id: t.ids.registration ?? null, owner: t.owner?.address ?? null },
      set: { site: root, records: {} },
    });
  }
  if (book) {
    for (const who of new Set([t.name, root].filter((x): x is string => !!x))) both(`guestbook/${who}`, guestbookJson(book));
  }
  return {
    self: { name: t.name ?? null, root, version: t.pinned && t.version ? t.version.number : null },
    answers,
  };
}
