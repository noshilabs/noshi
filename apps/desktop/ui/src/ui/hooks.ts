// ni-desktop-ui — small hooks: keyboard shortcuts, media queries, a ticking clock, copy to the clipboard.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { isTyping, matches } from './keys';

/**
 * Calls `handler` on `combo` anywhere in the window. Single keys ("/", "?") don't fire while typing; combos with
 * mod do. The newest handler of a combo wins, so a sheet's ⌘↵ beats the page's; while a dialog is open only
 * handlers registered with `inDialog` fire (the dialog handles Esc itself).
 */
interface Entry {
  id: number;
  inDialog: boolean;
  fn: (e: KeyboardEvent) => void;
}
const stacks = new Map<string, Entry[]>();
let seq = 0;
let installed = false;

function install(): void {
  if (installed) return;
  installed = true;
  window.addEventListener('keydown', (e) => {
    // Already handled: a dialog's default button, the editor's own keys
    if (e.defaultPrevented) return;
    const dialogOpen = document.querySelector('dialog[open]') !== null;
    for (const [combo, stack] of stacks) {
      if (!stack.length || !matches(e, combo)) continue;
      if (!combo.includes('mod') && isTyping(e.target)) continue;
      const entry = [...stack].reverse().find((x) => !dialogOpen || x.inDialog);
      if (!entry) continue;
      entry.fn(e);
      return;
    }
  });
}

export function useHotkey(
  combo: string,
  handler: (e: KeyboardEvent) => void,
  { enabled = true, inDialog = false }: { enabled?: boolean; inDialog?: boolean } = {},
): void {
  const ref = useRef(handler);
  useLayoutEffect(() => {
    ref.current = handler;
  });
  useEffect(() => {
    if (!enabled) return undefined;
    install();
    const id = ++seq;
    const stack = stacks.get(combo) ?? [];
    stack.push({ id, inDialog, fn: (e) => ref.current(e) });
    stacks.set(combo, stack);
    return () => {
      const s = stacks.get(combo) ?? [];
      stacks.set(combo, s.filter((x) => x.id !== id));
    };
  }, [combo, enabled, inDialog]);
}

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = matchMedia(query);
      m.addEventListener('change', cb);
      return () => m.removeEventListener('change', cb);
    },
    () => matchMedia(query).matches,
    () => false,
  );
}

/** True at phone width: the toolbar shows icons only, columns stack and the inspector covers the page. */
export const useNarrow = (): boolean => useMediaQuery('(max-width: 760px)');

/** The time, every `ms`. */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

async function writeClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.className = 'sr-only';
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
}

/** copy(text) and whether it was just copied (for a second and a half). */
export function useCopy(): { copied: boolean; copy: (text: string) => void } {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const copy = useCallback((text: string) => {
    void writeClipboard(text).then(() => {
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1500);
    });
  }, []);
  return { copied, copy };
}

/** The value, once it has stopped changing for `ms`. */
export function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}
