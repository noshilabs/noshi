// ni-desktop-ui — the window's state outside the route. The components (Browser, Names, Sites, Wallet, Agents), which
// screen belongs to which, and where each one was last, so switching back returns there, as Communicator's windows
// did. The browser's session: the places browsed in this window, which Back and Forward walk (not the app's screens);
// whether Page Info is open; what the page on screen is doing (the status bar's "Done: bob.ltc v5"); Reload and Stop
// for it. And two choices kept on this computer: the personal toolbar, and whose webring What's Cool shows.

import { useSyncExternalStore } from 'react';
import { type Places, stepPlaces } from '../lib/browsing';
import type { ActionName } from '../ui/icons/actions';
import { browsePath } from './browse';
import { currentRoute, navigate, type Route } from './router';
import { store } from './status';

// ---------------------------------------------------------------- components

export type Component = 'browser' | 'names' | 'sites' | 'wallet' | 'agents';

export interface ComponentInfo {
  id: Component;
  label: string;
  icon: ActionName;
  /** Its first screen. */
  path: string;
  /** Window > its name. */
  key: string;
  hint: string;
}

export const COMPONENTS: readonly ComponentInfo[] = [
  { id: 'browser', label: 'Browser', icon: 'browser', path: '/', key: 'mod+1', hint: 'Visit names, sites and webrings' },
  { id: 'names', label: 'Names', icon: 'names', path: '/names', key: 'mod+2', hint: 'The names you hold, and claiming new ones' },
  { id: 'sites', label: 'Sites', icon: 'sites', path: '/sites', key: 'mod+3', hint: 'Make your sites and publish them' },
  { id: 'wallet', label: 'Wallet', icon: 'wallet', path: '/wallet', key: 'mod+4', hint: 'Your coins: add, send and receive' },
  { id: 'agents', label: 'Agents', icon: 'agents', path: '/agents', key: 'mod+5', hint: 'Requests from agents, what they may spend, and what they did' },
];

/** The component a screen belongs to; null for Preferences and the developer pages. */
export function componentOf(route: Pick<Route, 'parts'>): Component | null {
  switch (route.parts[0]) {
    case undefined:
    case 'browse':
      return 'browser';
    case 'names':
      return 'names';
    case 'sites':
    case 'inscribe':
      return 'sites';
    case 'wallet':
    case 'activity':
      return 'wallet';
    case 'agents':
      return 'agents';
    default:
      return null;
  }
}

/** Where each component was last: its route, with the query. */
const lastSeen = new Map<Component, string>();

/** Remembers the route on screen as its component's place. */
export function noteRoute(route: Route): void {
  const c = componentOf(route);
  if (c) lastSeen.set(c, location.hash.replace(/^#/, '') || '/');
}

/** Where a component opens: where it was last, else its first screen. */
export function componentHref(id: Component): string {
  return `#${lastSeen.get(id) ?? COMPONENTS.find((c) => c.id === id)!.path}`;
}

/** Switches to a component: where it was last, or its first screen when it is already on screen. */
export function openComponent(id: Component): void {
  const info = COMPONENTS.find((c) => c.id === id)!;
  const here = componentOf(currentRoute()) === id;
  const to = here ? info.path : lastSeen.get(id) ?? info.path;
  const q = to.indexOf('?');
  navigate(q < 0 ? to : to.slice(0, q), q < 0 ? undefined : Object.fromEntries(new URLSearchParams(to.slice(q + 1))));
}

// ---------------------------------------------------------------- the places browsed in this window

const places = store<Places>({ entries: [], index: -1 });
/** The entry Back or Forward is on its way to. */
let moving: number | null = null;

export const usePlaces = (): Places => useSyncExternalStore(places.subscribe, places.get);

/**
 * Keeps the session in step with the location on screen: a new place, or a step back or forward. `ours`: the app went
 * there (a link, Go to, Home), so it is a new place even when it is the one before.
 */
export function notePlace(location: string, ours = true): void {
  const to = moving;
  moving = null;
  places.set(stepPlaces(places.get(), location, { moving: to, ours }));
}

/** The page on screen has a better address (its canonical one): the session keeps that one instead. */
export function replacePlace(location: string): void {
  const { entries, index } = places.get();
  if (index < 0 || entries[index] === location) return;
  const next = [...entries];
  next[index] = location;
  places.set({ entries: next, index });
}

/** On a page of the browser (a draft isn't one: Back from it returns to the page it was opened on). */
export const isBrowsing = (route: Pick<Route, 'parts' | 'query'>): boolean => componentOf(route) === 'browser' && !route.query.get('draft');
const onBrowser = () => isBrowsing(currentRoute());

/**
 * Back's place: the one before this in the browser; from another component, the page you left (Back returns to the
 * browser). -1 when there is none.
 */
export function backIndex(p: Places = places.get(), browsing = onBrowser()): number {
  return browsing ? p.index - 1 : p.index;
}

export function forwardIndex(p: Places = places.get(), browsing = onBrowser()): number {
  return browsing && p.index + 1 < p.entries.length ? p.index + 1 : -1;
}

/** Goes to a place of the session (Back, Forward, or one picked from their lists). */
export function goToPlace(i: number): void {
  const { entries } = places.get();
  const location = entries[i];
  if (location === undefined) return;
  moving = i;
  navigate(browsePath(location));
}

export const goBack = (): void => {
  const i = backIndex();
  if (i >= 0) goToPlace(i);
};

export const goForward = (): void => {
  const i = forwardIndex();
  if (i >= 0) goToPlace(i);
};

// ---------------------------------------------------------------- the page on screen

/** What the page in the browser is doing, for the status bar. */
export interface PageStatus {
  text: string;
  busy: boolean;
}

const pageStatus = store<PageStatus | null>(null);
export const setPageStatus = (s: PageStatus | null): void => pageStatus.set(s);
export const usePageStatus = (): PageStatus | null => useSyncExternalStore(pageStatus.subscribe, pageStatus.get);

export type BrowserCommand = 'reload' | 'reload-hard' | 'stop';
const commands = new Set<(c: BrowserCommand) => void>();

/** Reload or Stop the page on screen (the toolbar, the menus, ⌘R and Esc). */
export function browserCommand(c: BrowserCommand): void {
  for (const fn of commands) fn(c);
}

/** The page's handler for Reload and Stop; returns its removal. */
export function onBrowserCommand(fn: (c: BrowserCommand) => void): () => void {
  commands.add(fn);
  return () => {
    commands.delete(fn);
  };
}

const info = store(false);
export const useInfoOpen = (): boolean => useSyncExternalStore(info.subscribe, info.get);
export const setInfoOpen = (open: boolean): void => info.set(open);
export const toggleInfo = (): void => info.set(!info.get());

// ---------------------------------------------------------------- choices kept on this computer

function remembered(key: string, fallback: string | null) {
  let initial = fallback;
  try {
    initial = localStorage.getItem(key) ?? fallback;
  } catch {
    // private mode, or no storage: the choice holds until the window closes
  }
  const s = store<string | null>(initial);
  return {
    use: (): string | null => useSyncExternalStore(s.subscribe, s.get),
    get: s.get,
    set(v: string | null) {
      s.set(v);
      try {
        if (v === null) localStorage.removeItem(key);
        else localStorage.setItem(key, v);
      } catch {
        // as above
      }
    },
  };
}

const toolbar = remembered('ni.personalToolbar', '1');
/** View > Show Personal Toolbar. */
export const usePersonalToolbar = (): boolean => toolbar.use() !== '0';
export const setPersonalToolbar = (on: boolean): void => toolbar.set(on ? '1' : '0');

const home = remembered('ni.home', null);
/** Home's page (Preferences > Browser): the start page, your own site or any name. null: the start page. */
export const useHomePage = (): string | null => home.use();
export const homePage = (): string | null => home.get();
export const setHomePage = (location: string | null): void => home.set(location);

const curator = remembered('ni.coolRing', null);
/** The webring What's Cool! shows; null: the default curator's. */
export const useCoolRing = (): string | null => curator.use();
export const setCoolRing = (ring: string | null): void => curator.set(ring);

const followSeen = remembered('ni.followSeen', null);
/** When the news of followed sites was last looked at (ms), for the status bar's "bob.ltc published version 5". */
export const useFollowSeen = (): number => Number(followSeen.use() ?? 0);
export const markFollowSeen = (at = Date.now()): void => followSeen.set(String(at));
