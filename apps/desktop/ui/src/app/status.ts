// ni-desktop-ui — two small pieces of the chrome's state: the status bar's hint (what a toolbar button or menu does,
// while the pointer is on it, as browsers of the time showed a link's address) and whether the app is working on
// something right now (a plan being made or confirmed), which spins the throbber with operations in flight.

import { useEffect, useSyncExternalStore } from 'react';

/** A value outside React that components can follow (useSyncExternalStore). */
export function store<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(v: T) {
      if (Object.is(v, value)) return;
      value = v;
      for (const l of listeners) l();
    },
    subscribe(cb: () => void) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
  };
}

const hint = store<string | null>(null);
const busy = store(0);

/** Shows `text` in the status bar until it is cleared (null). */
export const setHint = (text: string | null): void => hint.set(text);
export const useHint = (): string | null => useSyncExternalStore(hint.subscribe, hint.get);

// a button that took the window somewhere else is gone from under the pointer, and never hears it leave
if (typeof window !== 'undefined') addEventListener('hashchange', () => setHint(null));

/** Props that show a hint in the status bar while the pointer or the focus is on an element. */
export function hintProps(text: string) {
  return {
    onPointerEnter: () => setHint(text),
    onPointerLeave: () => setHint(null),
    onFocus: () => setHint(text),
    onBlur: () => setHint(null),
  };
}

/** Counts the component as working while `active` is true. */
export function useBusyWhile(active: boolean): void {
  useEffect(() => {
    if (!active) return undefined;
    busy.set(busy.get() + 1);
    return () => busy.set(Math.max(0, busy.get() - 1));
  }, [active]);
}

export const useWorking = (): boolean => useSyncExternalStore(busy.subscribe, busy.get) > 0;
