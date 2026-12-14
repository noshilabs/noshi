// ni-desktop-ui — getting around the new internet from anywhere in the app: the browser's route for a location
// (#/browse/bob.ltc/about.html; the start page, about:home, is #/), Go to, and Surf! (a random site that has something
// on it, never one of yours). Every View live, Visit, Surf and Go to opens a site here, inside the app; nothing links
// out to a mirror.

import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { BackendError } from '../backend/types';
import { locationName } from '../lib/location';
import { useToast } from '../ui/toast';
import { useBackend } from './backend';
import { qk } from './data';
import { href, navigate, type Route } from './router';

const PREFIX = '/browse/';

/** The browser's start page: what the window opens with, and Home unless Preferences > Browser says otherwise. */
export const START = 'about:home';

/** A location as a route path: readable slashes, @ and :, everything else encoded (so "?" and "#" stay its own). */
export function browsePath(location: string): string {
  const l = location.trim();
  if (l.toLowerCase() === START || l.toLowerCase() === 'about:') return '/';
  return PREFIX + encodeURIComponent(l).replace(/%2F/gi, '/').replace(/%40/g, '@').replace(/%3A/gi, ':');
}

/** The location on screen, when the route is the browser's (#/ is the start page). */
export function routeLocation(route: Route): string | null {
  if (route.parts.length === 0) return START;
  if (route.parts[0] !== 'browse') return null;
  try {
    return decodeURIComponent(route.path.slice(PREFIX.length));
  } catch {
    return route.path.slice(PREFIX.length);
  }
}

export const browseHref = (location: string, query?: Record<string, string | number | null | undefined>): string =>
  href(browsePath(location), query);

export function browseTo(location: string, opts: { replace?: boolean; query?: Record<string, string | number | null | undefined> } = {}): void {
  navigate(browsePath(location), opts.query, { replace: opts.replace ?? false });
}

/** Surf!: somewhere random with something on it, never yours nor `here`; within a webring when given. */
export function useSurf(): { surf: (o?: { here?: string | null; ring?: string }) => Promise<void>; busy: boolean } {
  const backend = useBackend();
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const surf = async ({ here, ring }: { here?: string | null; ring?: string } = {}) => {
    setBusy(true);
    try {
      const name = here ? locationName(here) ?? here : null;
      const pick = await backend.random({ not: name ? [name] : [], ...(ring ? { ring } : {}) });
      if (pick) {
        void qc.invalidateQueries({ queryKey: qk.visits });
        browseTo(pick);
      } else {
        toast({ title: 'Nowhere new to surf to', body: 'Every site here is yours or the one on screen. Make one more!', tone: 'info', icon: 'surf' });
      }
    } catch (e) {
      toast({ title: "Can't surf right now", body: BackendError.from(e).message, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  return { surf, busy };
}
