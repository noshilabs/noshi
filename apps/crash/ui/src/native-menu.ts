// crash-ui — the shell's menus in the system's own menu bar, where the system has one for the app (macOS; the Rust
// side decides: apps/desktop/src-tauri/src/menu.rs). The list is the shell's (shell.tsx, useMenus), sent whenever it
// changes; an item chosen up there comes back by its id and runs what the same item runs in the shell's own bar. On
// Windows and Linux, and in a plain browser, nothing is sent and the shell draws its menus itself, as before.

import { useEffect, useRef, useState } from 'react';
import { usePlatform } from '@ni/app/platform';
import type { Menu, MenuEntry } from './menus';

type ItemSpec =
  | { kind: 'item'; id: string; label: string; accelerator: string | null; disabled: boolean; checked: boolean | null }
  | { kind: 'separator' }
  | { kind: 'heading'; label: string };
interface MenuSpec { label: string; app: boolean; items: ItemSpec[] }

const MODIFIERS: Record<string, string> = { '⌘': 'CmdOrCtrl', '⇧': 'Shift', '⌥': 'Alt', '⌃': 'Ctrl' };
const NAMED: Record<string, string> = { '←': 'Left', '→': 'Right', '↑': 'Up', '↓': 'Down', '↵': 'Enter', '⎋': 'Escape', '⌫': 'Backspace', '⇥': 'Tab' };

/**
 * The keys a menu shows ("⇧⌘H") as the system reads an accelerator ("CmdOrCtrl+Shift+H"): on Windows and Linux ⌘ is
 * Ctrl. Null for what isn't keys the system can give a menu item: no key, a key with no modifier (it would take the
 * letter from every text field) unless it is a function key, or words.
 */
export function accelerator(keys: string): string | null {
  const held: string[] = [];
  let rest = keys.trim();
  while (rest && MODIFIERS[rest[0]!]) {
    held.push(MODIFIERS[rest[0]!]!);
    rest = rest.slice(1);
  }
  const key = NAMED[rest] ?? (/^F\d{1,2}$/.test(rest) ? rest : rest.length === 1 ? rest.toUpperCase() : null);
  if (!key || (held.length === 0 && !/^F\d{1,2}$/.test(key))) return null;
  // the order the system writes them in, the command key first
  const order = ['CmdOrCtrl', 'Ctrl', 'Alt', 'Shift'];
  return [...order.filter((m) => held.includes(m)), key].join('+');
}

const isItem = (e: MenuEntry): e is Exclude<MenuEntry, '-' | { heading: string }> => typeof e === 'object' && 'run' in e;

/** The menus as the Rust side takes them, and what each item's id runs. */
export function menuSpec(menus: Menu[]): { spec: MenuSpec[]; runs: Map<string, () => void> } {
  const runs = new Map<string, () => void>();
  const spec = menus.map((menu, m): MenuSpec => ({
    label: menu.label,
    app: !!menu.app,
    items: menu.items.map((entry, i): ItemSpec => {
      if (entry === '-') return { kind: 'separator' };
      if (!isItem(entry)) return { kind: 'heading', label: entry.heading };
      const id = `${m}.${i}`;
      runs.set(id, entry.run);
      return {
        kind: 'item', id, label: entry.label, accelerator: entry.keys ? accelerator(entry.keys) : null,
        disabled: !!entry.disabled, checked: entry.checked ?? null,
      };
    }),
  }));
  return { spec, runs };
}

/**
 * Keeps the system's menu bar the same as `menus`. True once the system has taken them: the shell then leaves its
 * own menus out of its bar.
 */
export function useNativeMenu(menus: Menu[]): boolean {
  const { nativeMenu } = usePlatform();
  const [native, setNative] = useState(false);
  const { spec, runs } = menuSpec(menus);
  // what an item runs is the newest render's, whenever it is chosen
  const latest = useRef(runs);
  useEffect(() => { latest.current = runs; });
  // sent again only when what the system would show has changed
  const sent = JSON.stringify(spec);
  useEffect(() => {
    if (!nativeMenu) return;
    let live = true;
    const give = () => nativeMenu.set(JSON.parse(sent) as MenuSpec[]).then((taken) => { if (live) setNative(taken); }, () => { if (live) setNative(false); });
    void give();
    // the system has one menu bar for every window of the app: the window that comes to the front gives it its own
    addEventListener('focus', give);
    return () => { live = false; removeEventListener('focus', give); };
  }, [nativeMenu, sent]);
  useEffect(() => {
    if (!nativeMenu) return;
    const stop = nativeMenu.listen((id) => latest.current.get(id)?.());
    return () => { void stop.then((off) => off()); };
  }, [nativeMenu, latest]);
  return native;
}
