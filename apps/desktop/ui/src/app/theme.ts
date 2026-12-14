// ni-desktop-ui — the look: Platinum (Mac OS 8), Graphite (the same desktop drawn for today: the system's own type,
// flat bars, hairlines, soft shadows and line icons; light or dark) or Classic (the Windows era). Graphite, light,
// unless another is picked. Kept on <html data-look> and in localStorage for public/theme.js, which sets
// it before the first paint and takes ?theme= too. Graphite is Platinum with data-finish="graphite" (and
// data-scheme="dark"): Platinum's rules apply, its tokens are overridden. The other looks have no dark mode.

import { useSyncExternalStore } from 'react';
import { isMac } from '../ui/keys';

export type Look = 'platinum' | 'graphite' | 'graphite-dark' | 'classic';
export type LookChoice = Look | 'auto';

const KEY = 'ni.look';

export const LOOKS: readonly Look[] = ['platinum', 'graphite', 'graphite-dark', 'classic'];
export const LOOK_CHOICES: readonly LookChoice[] = ['auto', ...LOOKS];

export const LOOK_LABEL: Record<LookChoice, string> = {
  platinum: 'Platinum',
  graphite: 'Graphite',
  'graphite-dark': 'Graphite Dark',
  classic: 'Classic',
  auto: 'Automatic',
};

/** Beside a look's name in View > Appearance. */
export const LOOK_NOTE: Record<Look, string> = { platinum: 'Mac OS 8', graphite: 'today, light', 'graphite-dark': 'today, dark', classic: 'Windows' };

/** Graphite, light or dark: the looks with line icons. */
export const isGraphite = (look: Look): boolean => look === 'graphite' || look === 'graphite-dark';

const isLook = (v: unknown): v is Look => LOOKS.includes(v as Look);

/** The look on <html>: Graphite is Platinum with a finish. */
function apply(look: Look): void {
  const root = document.documentElement;
  root.setAttribute('data-look', isGraphite(look) ? 'platinum' : look);
  if (isGraphite(look)) root.setAttribute('data-finish', 'graphite');
  else root.removeAttribute('data-finish');
  if (look === 'graphite-dark') root.setAttribute('data-scheme', 'dark');
  else root.removeAttribute('data-scheme');
}

/** What a choice means: the same rule as public/theme.js. Automatic is Graphite on every platform. */
export function resolveLook(choice: string | null | undefined, _mac: boolean): Look {
  return isLook(choice) ? choice : 'graphite';
}

function readChoice(): LookChoice {
  let asked: string | null = null;
  try {
    asked = new URLSearchParams(location.search).get('theme');
  } catch {
    // no location: tests
  }
  if (isLook(asked) || asked === 'auto') return asked;
  try {
    const v = localStorage.getItem(KEY);
    return isLook(v) ? v : 'auto';
  } catch {
    return 'auto';
  }
}

let state: { choice: LookChoice; look: Look } = (() => {
  const choice = readChoice();
  return { choice, look: resolveLook(choice, isMac) };
})();
const listeners = new Set<() => void>();
if (typeof document !== 'undefined' && !document.documentElement.hasAttribute('data-look')) {
  apply(state.look);
}

/** Switches the look now and remembers it. */
export function setLook(choice: LookChoice): void {
  try {
    localStorage.setItem(KEY, choice);
  } catch {
    // private mode: the look still applies, it just isn't remembered
  }
  state = { choice, look: resolveLook(choice, isMac) };
  apply(state.look);
  for (const l of listeners) l();
}

/** The choice (Automatic, Platinum, Graphite, Graphite Dark, Classic) and the look it gives. */
export function useLook(): { choice: LookChoice; look: Look } {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
}
