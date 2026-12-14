// ni-desktop-ui — routes in the URL's hash (#/names/alice.ltc?tab=records), so the same build works from a file,
// under any path on the playground and in Tauri, with no server rewrites.

import { useSyncExternalStore } from 'react';

export interface Route {
  /** "/names/alice.ltc" */
  path: string;
  /** ["names", "alice.ltc"] */
  parts: string[];
  query: URLSearchParams;
}

function parse(hash: string): Route {
  const raw = hash.replace(/^#/, '') || '/';
  const q = raw.indexOf('?');
  const p = q < 0 ? raw : raw.slice(0, q);
  const path = p.startsWith('/') ? p : `/${p}`;
  return {
    path,
    parts: path.split('/').filter(Boolean).map((s) => decodeURIComponent(s)),
    query: new URLSearchParams(q < 0 ? '' : raw.slice(q + 1)),
  };
}

let current = parse(location.hash);
const listeners = new Set<() => void>();
const notify = () => {
  current = parse(location.hash);
  for (const l of listeners) l();
};
addEventListener('hashchange', notify);

/** The route now, outside React. */
export const currentRoute = (): Route => current;

export function useRoute(): Route {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
  );
}

/** "#/names/claim?name=zed.ltc" for a path and query. */
export function href(path: string, query?: Record<string, string | number | null | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) if (v !== null && v !== undefined && v !== '') q.set(k, String(v));
  const s = q.toString();
  return `#${path}${s ? `?${s}` : ''}`;
}

/** The route the app itself went to last, not yet taken: the window's own Back and Forward leave it unset. */
let navigated = false;
export function takeNavigated(): boolean {
  const was = navigated;
  navigated = false;
  return was;
}

export function navigate(path: string, query?: Record<string, string | number | null | undefined>, { replace = false } = {}): void {
  const h = href(path, query);
  if (h === location.hash) return;
  navigated = true;
  if (replace) {
    history.replaceState(null, '', h);
    notify();
  } else {
    location.hash = h.slice(1);
  }
}

/** Changes the query of the current route in place (tabs, filters, selection). */
export function setQuery(patch: Record<string, string | number | null | undefined>, { replace = true } = {}): void {
  const q: Record<string, string> = Object.fromEntries(current.query.entries());
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === undefined || v === '') delete q[k];
    else q[k] = String(v);
  }
  navigate(current.path, q, { replace });
}

/** The encoded path segment for a name or id. */
export const seg = (s: string): string => encodeURIComponent(s);
