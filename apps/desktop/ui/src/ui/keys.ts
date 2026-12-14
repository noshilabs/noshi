// ni-desktop-ui — keyboard combos written once ("mod+k", "mod+enter", "/", "escape") and shown the platform's way:
// ⌘K on a Mac, Ctrl K elsewhere.

export const isMac: boolean =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

const LABELS: Record<string, [mac: string, other: string]> = {
  mod: ['⌘', 'Ctrl'],
  ctrl: ['⌃', 'Ctrl'],
  shift: ['⇧', 'Shift'],
  alt: ['⌥', 'Alt'],
  enter: ['↵', 'Enter'],
  escape: ['Esc', 'Esc'],
  up: ['↑', '↑'],
  down: ['↓', '↓'],
  left: ['←', '←'],
  right: ['→', '→'],
  backspace: ['⌫', 'Backspace'],
};

/** "mod+k" → ["⌘", "K"] */
export function comboKeys(combo: string): string[] {
  return combo.split('+').map((k) => {
    const l = LABELS[k];
    if (l) return isMac ? l[0] : l[1];
    return k.length === 1 ? k.toUpperCase() : k[0]!.toUpperCase() + k.slice(1);
  });
}

/** "⌘K", "Ctrl+K": for aria-keyshortcuts-like hints in text. */
export const comboText = (combo: string): string => comboKeys(combo).join(isMac ? '' : '+');

/** True when the event is this combo. */
export function matches(e: KeyboardEvent, combo: string): boolean {
  const parts = combo.toLowerCase().split('+');
  const key = parts.at(-1)!;
  const want = { mod: parts.includes('mod'), shift: parts.includes('shift'), alt: parts.includes('alt') };
  const mod = isMac ? e.metaKey : e.ctrlKey;
  if (mod !== want.mod || e.shiftKey !== want.shift || e.altKey !== want.alt) return false;
  const k = e.key.toLowerCase();
  return k === key || (key === 'enter' && k === 'enter') || (key === 'escape' && k === 'escape');
}

/** True while typing in a field, where single-key shortcuts must not fire. */
export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (el as HTMLInputElement).type;
    return !['checkbox', 'radio', 'button', 'submit', 'range'].includes(type);
  }
  // CodeMirror lives in a shadow root: the event target is its host
  return !!el.closest?.('.editor');
}
