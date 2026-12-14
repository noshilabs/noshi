// crash-ui — menus as an OS draws them: a thin bar of titles, each opening a list. Click a title (or press it with
// the keyboard) to open; with one open, pointing at another title opens that one instead. ← and → move between menus,
// ↑ and ↓ within one (skipping what's dimmed), ↵ or Space chooses, Esc closes and hands the focus back to the title,
// Home and End jump. Roles and states follow WAI-ARIA's menubar pattern, so screen readers announce it as one.

import { type KeyboardEvent, useEffect, useRef, useState } from 'react';

export interface MenuItem {
  label: string;
  /** Shown at the right, as the OS does: "⌘K". The key itself is the shell's (useHotkey). */
  keys?: string;
  disabled?: boolean;
  checked?: boolean;
  run: () => void;
}

/** An item, a line between groups, or a group's small heading. */
export type MenuEntry = MenuItem | '-' | { heading: string };

export interface Menu {
  /** The title in the bar. */
  label: string;
  /** The app's own menu: its name, in bold, as the OS shows it. */
  app?: boolean;
  items: MenuEntry[];
}

const isItem = (e: MenuEntry): e is MenuItem => typeof e === 'object' && 'run' in e;

/** A menu's items in groups: lines split them, and a heading names the group it starts. */
function groups(entries: MenuEntry[]): { heading: string | null; items: MenuItem[] }[] {
  const out: { heading: string | null; items: MenuItem[] }[] = [{ heading: null, items: [] }];
  for (const e of entries) {
    const last = out[out.length - 1]!;
    if (e === '-') out.push({ heading: null, items: [] });
    else if (isItem(e)) last.items.push(e);
    else if (last.items.length) out.push({ heading: e.heading, items: [] });
    else last.heading = e.heading;
  }
  return out.filter((g) => g.items.length);
}

/** "⇧⌘H" as aria-keyshortcuts says it: "Shift+Meta+H". */
const ariaKeys = (keys: string): string =>
  [...keys].map((c) => ({ '⌘': 'Meta', '⇧': 'Shift', '⌃': 'Control', '⌥': 'Alt' })[c] ?? c).join('+');

export function MenuBar({ menus, label }: { menus: Menu[]; label: string }) {
  const [open, setOpen] = useState<number | null>(null);
  const [at, setAt] = useState(-1);
  const titles = useRef<(HTMLButtonElement | null)[]>([]);
  const bar = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);

  // A click anywhere else closes the menu
  useEffect(() => {
    if (open === null) return;
    const away = (e: PointerEvent) => {
      if (!bar.current?.contains(e.target as Node)) setOpen(null);
    };
    addEventListener('pointerdown', away, true);
    return () => removeEventListener('pointerdown', away, true);
  }, [open]);

  // The focus follows the highlighted item, so the keyboard and a screen reader are where the eye is
  useEffect(() => {
    if (open === null) return;
    const items = list.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]');
    (at >= 0 ? items?.[at] : list.current)?.focus();
  }, [open, at]);

  const enabled = (m: number) => menus[m]!.items.filter(isItem).map((i, n) => (i.disabled ? -1 : n)).filter((n) => n >= 0);
  const show = (m: number, first: 'first' | 'last' | 'none' = 'none') => {
    const e = enabled(m);
    setOpen(m);
    setAt(first === 'first' ? (e[0] ?? -1) : first === 'last' ? (e[e.length - 1] ?? -1) : -1);
  };
  const close = (refocus = true) => {
    const m = open;
    setOpen(null);
    if (refocus && m !== null) titles.current[m]?.focus();
  };
  const choose = (item: MenuItem) => {
    if (item.disabled) return;
    setOpen(null);
    item.run();
  };

  const onTitleKey = (m: number) => (e: KeyboardEvent) => {
    const k = e.key;
    if (k === 'ArrowRight' || k === 'ArrowLeft') {
      e.preventDefault();
      const n = (m + (k === 'ArrowRight' ? 1 : -1) + menus.length) % menus.length;
      if (open !== null) show(n, 'first');
      else titles.current[n]?.focus();
    } else if (k === 'ArrowDown' || k === 'Enter' || k === ' ') {
      e.preventDefault();
      show(m, 'first');
    } else if (k === 'ArrowUp') {
      e.preventDefault();
      show(m, 'last');
    }
  };

  const onListKey = (e: KeyboardEvent) => {
    if (open === null) return;
    const items = menus[open]!.items.filter(isItem);
    const e2 = enabled(open);
    const i = e2.indexOf(at);
    const k = e.key;
    if (k === 'ArrowDown') setAt(e2[(i + 1) % e2.length] ?? -1);
    else if (k === 'ArrowUp') setAt(e2[(i - 1 + e2.length) % e2.length] ?? -1);
    else if (k === 'Home') setAt(e2[0] ?? -1);
    else if (k === 'End') setAt(e2[e2.length - 1] ?? -1);
    else if (k === 'ArrowRight' || k === 'ArrowLeft') show((open + (k === 'ArrowRight' ? 1 : -1) + menus.length) % menus.length, 'first');
    else if (k === 'Escape') close();
    else if (k === 'Tab') close(false);
    else if (k === 'Enter' || k === ' ') {
      const item = items[at];
      if (item) choose(item);
    } else if (k.length === 1 && /\S/.test(k)) {
      // the first item starting with the letter typed, after the one highlighted
      const after = [...e2.slice(i + 1), ...e2.slice(0, i + 1)];
      const hit = after.find((n) => items[n]!.label.toLowerCase().startsWith(k.toLowerCase()));
      if (hit !== undefined) setAt(hit);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div className="cr-menubar" role="menubar" aria-label={label} ref={bar}>
      {menus.map((m, mi) => {
        let n = -1;
        return (
          <div key={m.label} className="cr-menu">
            <button
              ref={(el) => { titles.current[mi] = el; }}
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={open === mi}
              tabIndex={mi === 0 || open === mi ? 0 : -1}
              className={`cr-menu__title ${m.app ? 'cr-menu__title--app' : ''} ${open === mi ? 'is-open' : ''}`}
              onPointerDown={(e) => { e.preventDefault(); if (open === mi) close(false); else show(mi); }}
              onPointerEnter={() => open !== null && open !== mi && show(mi)}
              onKeyDown={onTitleKey(mi)}
            >
              {m.label}
            </button>
            {open === mi && (
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
              <div className="cr-menu__list" role="menu" aria-label={m.label} ref={list} tabIndex={-1} onKeyDown={onListKey}>
                {groups(m.items).map((g, gi) => (
                  <div key={gi} role="none">
                    {gi > 0 && <hr className="cr-menu__sep" />}
                    {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role */}
                    <div role="group" aria-label={g.heading ?? undefined}>
                      {g.heading && <div className="cr-menu__heading" aria-hidden="true">{g.heading}</div>}
                      {g.items.map((entry) => {
                        n += 1;
                        const index = n;
                        return (
                          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
                          <div
                            key={index}
                            role={entry.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
                            aria-checked={entry.checked}
                            aria-disabled={entry.disabled || undefined}
                            aria-keyshortcuts={entry.keys ? ariaKeys(entry.keys) : undefined}
                            tabIndex={-1}
                            className={`cr-menu__item ${at === index ? 'is-on' : ''}`}
                            onPointerMove={() => !entry.disabled && at !== index && setAt(index)}
                            onPointerUp={() => choose(entry)}
                          >
                            <span className="cr-menu__check" aria-hidden="true">{entry.checked ? '✓' : ''}</span>
                            <span className="cr-menu__label">{entry.label}</span>
                            {entry.keys && <kbd className="cr-menu__keys" aria-hidden="true">{entry.keys}</kbd>}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
