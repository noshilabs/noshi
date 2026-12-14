import { describe, expect, it } from 'vitest';
import type { Menu } from './menus';
import { accelerator, menuSpec } from './native-menu';

describe('the menus, for the system\'s menu bar', () => {
  it('reads the keys a menu shows as the system takes them', () => {
    expect(accelerator('⌘K')).toBe('CmdOrCtrl+K');
    expect(accelerator('⇧⌘H')).toBe('CmdOrCtrl+Shift+H');
    expect(accelerator('⌥⌘I')).toBe('CmdOrCtrl+Alt+I');
    expect(accelerator('⌃⌘F')).toBe('CmdOrCtrl+Ctrl+F');
    expect(accelerator('⌘[')).toBe('CmdOrCtrl+[');
    expect(accelerator('⌘←')).toBe('CmdOrCtrl+Left');
    expect(accelerator('⌘↵')).toBe('CmdOrCtrl+Enter');
    expect(accelerator('F5')).toBe('F5');
    // a key alone would take the letter from every text field; nothing to go by is no keys
    expect(accelerator('K')).toBeNull();
    expect(accelerator('⌘')).toBeNull();
    expect(accelerator('')).toBeNull();
    expect(accelerator('⌘Space bar')).toBeNull();
  });

  it('gives each item an id that finds what it runs, and keeps lines, headings and states', () => {
    const ran: string[] = [];
    const menus: Menu[] = [
      { label: 'noshi', app: true, items: [{ label: 'About noshi', run: () => ran.push('about') }] },
      {
        label: 'Ring', items: [
          { heading: 'Occult' },
          { label: 'Next Site', keys: '⌘]', run: () => ran.push('next') },
          '-',
          { label: 'Hide the Bar', checked: true, disabled: true, run: () => ran.push('hide') },
        ],
      },
    ];
    const { spec, runs } = menuSpec(menus);
    expect(spec).toEqual([
      { label: 'noshi', app: true, items: [{ kind: 'item', id: '0.0', label: 'About noshi', accelerator: null, disabled: false, checked: null }] },
      {
        label: 'Ring', app: false, items: [
          { kind: 'heading', label: 'Occult' },
          { kind: 'item', id: '1.1', label: 'Next Site', accelerator: 'CmdOrCtrl+]', disabled: false, checked: null },
          { kind: 'separator' },
          { kind: 'item', id: '1.3', label: 'Hide the Bar', accelerator: null, disabled: true, checked: true },
        ],
      },
    ]);
    runs.get('1.1')!();
    runs.get('0.0')!();
    expect(ran).toEqual(['next', 'about']);
    expect(runs.has('1.0')).toBe(false);
  });
});
