// ni-desktop-ui — what people type in Go to, and the location the bar shows: a name, a file of its site, a version pinned by number or block, ni:// and /ni/ links, a webring by its
// number (ring:428) and its links, inscription ids and numbers, addresses, about: pages, the old web, or words to search
// for. The core resolves the same input with ni-protocol's names, paths and pins; the mock and the interface read it
// with this.

import { addressNetwork, isInscriptionId } from './ids';
import { normalizeName } from './names';
import { normalizePath } from './paths';

/** A version pinned by its number (`@2`) or by a block (`@h24100`: the version that was newest then). */
export interface Pin {
  version?: number;
  height?: number;
}

export type RingStep = 'next' | 'prev' | 'random' | 'list';

export type Parsed =
  | { kind: 'name'; name: string; path: string; pin: Pin | null; hash: string }
  | { kind: 'id'; id: string; path: string | null }
  | { kind: 'number'; number: number }
  /** A webring by its inscription's number: "ring:428", as the bar shows a ring's page. */
  | { kind: 'ring'; number: number }
  | { kind: 'address'; address: string }
  | { kind: 'ring-link'; ring: string; step: RingStep; from: string | null }
  | { kind: 'about'; page: string }
  | { kind: 'web'; url: string }
  | { kind: 'search'; query: string };

const PIN_RE = /^(.*?)@(?:(\d{1,9})|h(\d{1,9}))$/i;
const RING_RE = /^ring\/([0-9a-f]{64}i\d+)\/(next|prev|random|list)\/?(?:\?(.*))?$/i;

/** A path in a site as typed: "" and folders ("photos/") are their index.html; null when it can't be a path. */
export function sitePath(raw: string): string | null {
  const p = raw.replace(/^\/+/, '');
  const full = p === '' || p.endsWith('/') ? `${p}index.html` : p;
  return normalizePath(full);
}

/** Go to's input, read: what kind of place it is and its parts. Anything that is no place is a search. */
export function parseLocation(input: string): Parsed {
  const t = String(input ?? '').trim();
  if (/^https?:\/\//i.test(t)) return { kind: 'web', url: t };
  const about = /^about:([a-z]*)$/i.exec(t);
  if (about) return { kind: 'about', page: about[1]!.toLowerCase() || 'home' };
  // ni://bob.ltc/… and the gateway's /ni/bob.ltc/… are the same place as bob.ltc/…
  const rest = t.replace(/^ni:\/\//i, '').replace(/^\/ni\//i, '');
  const ring = RING_RE.exec(rest);
  if (ring) {
    const from = new URLSearchParams(ring[3] ?? '').get('from');
    return { kind: 'ring-link', ring: ring[1]!.toLowerCase(), step: ring[2]!.toLowerCase() as RingStep, from: from ? normalizeName(from) : null };
  }
  const number = /^#(\d{1,12})$/.exec(rest);
  if (number) return { kind: 'number', number: Number(number[1]) };
  const ringNumber = /^ring:(\d{1,12})$/i.exec(rest);
  if (ringNumber) return { kind: 'ring', number: Number(ringNumber[1]) };
  if (/^[a-z0-9]+$/i.test(rest) && addressNetwork(rest)) return { kind: 'address', address: rest.toLowerCase() };
  const h = rest.indexOf('#');
  const hash = h >= 0 ? rest.slice(h) : '';
  const beforeHash = h >= 0 ? rest.slice(0, h) : rest;
  const q = beforeHash.indexOf('?');
  const bare = q >= 0 ? beforeHash.slice(0, q) : beforeHash;
  const slash = bare.indexOf('/');
  const head = slash < 0 ? bare : bare.slice(0, slash);
  const tail = slash < 0 ? '' : bare.slice(slash + 1);
  if (isInscriptionId(head.toLowerCase())) {
    return { kind: 'id', id: head.toLowerCase(), path: slash < 0 ? null : sitePath(tail) };
  }
  if (!/\s/.test(bare) && head.includes('.')) {
    const pinned = PIN_RE.exec(head);
    const name = normalizeName(pinned ? pinned[1]! : head);
    const path = sitePath(tail);
    if (name && path) {
      const pin = pinned ? (pinned[2] ? { version: Number(pinned[2]) } : { height: Number(pinned[3]) }) : null;
      return { kind: 'name', name, path, pin, hash };
    }
  }
  return { kind: 'search', query: t };
}

/** "bob.ltc", "bob.ltc/about.html", "bob.ltc@2/", "bob.ltc@h24100/photos/": where the bar says you are. */
export function formatLocation(name: string, path = 'index.html', pin: Pin | null = null): string {
  const base = `${name}${pin?.version ? `@${pin.version}` : pin?.height ? `@h${pin.height}` : ''}`;
  const shown = path === 'index.html' ? '' : path.endsWith('/index.html') ? path.slice(0, -'index.html'.length) : path;
  if (!shown) return pin ? `${base}/` : base;
  return `${base}/${shown}`;
}

/** The location of a site's file in the same version as `from` (a link inside a site). */
export function siblingLocation(from: string, path: string): string {
  const p = parseLocation(from);
  if (p.kind === 'name') return formatLocation(p.name, path, p.pin);
  if (p.kind === 'id') return path === 'index.html' ? p.id : `${p.id}/${path}`;
  return path;
}

/** "view-source:bob.ltc/about.html" → "bob.ltc/about.html": the page whose source is shown; null for any other. */
export function viewSource(location: string): string | null {
  const m = /^view-source:(.+)$/i.exec(location.trim());
  return m ? m[1]!.trim() : null;
}

/** "guestbook:bob.ltc" → "bob.ltc": the site whose guestbook the browser shows (its own page); null for any other. */
export function guestbookOf(location: string): string | null {
  const m = /^guestbook:(.+)$/i.exec(location.trim());
  return m ? m[1]!.trim() : null;
}

/** The page a location shows or is about: its source and its guestbook are the browser's own views of it. */
export const innerPage = (location: string): string => viewSource(location) ?? guestbookOf(location) ?? location;

/** The name in a location, if it has one ("bob.ltc@2/about.html" → "bob.ltc"). */
export function locationName(location: string): string | null {
  const p = parseLocation(location);
  return p.kind === 'name' ? p.name : null;
}
