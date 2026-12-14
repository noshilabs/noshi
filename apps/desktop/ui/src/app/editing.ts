// ni-desktop-ui — the Edit menu's commands: Undo, Redo, Cut, Copy, Paste and Select All, sent where the person is
// working. A screen that keeps its own history (Composer: one for the page as it looks and its source) takes them
// while it is on screen; anywhere else they act on the field that had the focus before the menu opened, the way the
// browser's own keys (⌘Z, ⌘X, ⌘C, ⌘V, ⌘A) do there.

import { useEffect, useLayoutEffect, useRef } from 'react';

export type EditCommand = 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll';

export interface EditTarget {
  /** Does the command; false leaves it to the field with the focus. */
  run: (c: EditCommand) => boolean | Promise<boolean>;
  /** Whether Undo and Redo have anything to do now. */
  can?: (c: 'undo' | 'redo') => boolean;
}

let target: EditTarget | null = null;
let focused: HTMLElement | null = null;

const editable = (el: Element | null): el is HTMLElement =>
  !!el && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el as HTMLElement).isContentEditable);

// the field that last had the focus (inside the code editor's shadow root too), for when a menu has taken it
if (typeof document !== 'undefined') {
  document.addEventListener('focusin', (e) => {
    const el = (e.composedPath()[0] ?? e.target) as Element | null;
    if (editable(el)) focused = el;
  }, true);
}

/** While a screen is on screen, the Edit menu's commands are its own. */
export function useEditTarget(t: EditTarget): void {
  const ref = useRef(t);
  useLayoutEffect(() => {
    ref.current = t;
  });
  useEffect(() => {
    const mine: EditTarget = { run: (c) => ref.current.run(c), can: (c) => ref.current.can?.(c) ?? true };
    target = mine;
    return () => {
      if (target === mine) target = null;
    };
  }, []);
}

/** Whether Undo or Redo has something to do where the person is working (the menu greys it out otherwise). */
export const canEdit = (c: 'undo' | 'redo'): boolean => target?.can?.(c) ?? true;

/** An Edit menu command, where the person is working. */
export async function editCommand(c: EditCommand): Promise<void> {
  if (target && (await target.run(c))) return;
  const el = focused;
  if (!el || !el.isConnected) return;
  el.focus();
  if (c === 'paste') {
    // a page may paste only what the person hands it: the system asks, or says no
    try {
      document.execCommand('insertText', false, await navigator.clipboard.readText());
    } catch {
      // nothing to paste, or not allowed: ⌘V still works
    }
    return;
  }
  document.execCommand(c);
}
