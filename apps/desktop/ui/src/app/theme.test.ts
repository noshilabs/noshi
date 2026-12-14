// The look: what a choice means on a platform, and public/theme.js (which runs before the first paint, outside the
// bundle) deciding the same way, with ?theme= winning and being remembered.

import { describe, expect, it } from 'vitest';
import SCRIPT from '../../public/theme.js?raw';
import { resolveLook } from './theme';

/** Runs public/theme.js against a fake window: the address's query, the saved choice, the platform. */
function themeJs({ search = '', saved = null as string | null, mac = false }) {
  const store = new Map<string, string>(saved ? [['ni.look', saved]] : []);
  let look: string | null = null;
  // The script's globals, handed in as parameters of a function made from its text
  const run = new Function('location', 'URLSearchParams', 'localStorage', 'navigator', 'document', SCRIPT);
  run(
    { search },
    URLSearchParams,
    { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) },
    { platform: mac ? 'MacIntel' : 'Win32', userAgent: '' },
    { documentElement: { setAttribute: (_name: string, v: string) => (look = v) } },
  );
  return { look, saved: store.get('ni.look') ?? null };
}

describe('the look', () => {
  it('is Graphite on every platform, unless one is picked', () => {
    expect(resolveLook('auto', true)).toBe('graphite');
    expect(resolveLook('auto', false)).toBe('graphite');
    expect(resolveLook(null, true)).toBe('graphite');
    expect(resolveLook('classic', true)).toBe('classic');
    expect(resolveLook('platinum', false)).toBe('platinum');
    expect(resolveLook('dark', false)).toBe('graphite');
  });

  it('is decided the same way before the first paint', () => {
    for (const saved of [null, 'auto', 'platinum', 'classic', 'dark']) {
      for (const mac of [true, false]) {
        // Graphite is on <html> as Platinum with a finish
        expect(themeJs({ saved, mac }).look).toBe(resolveLook(saved, mac).replace(/^graphite.*/, 'platinum'));
      }
    }
  });

  it('takes ?theme= over the saved choice, and remembers it', () => {
    expect(themeJs({ search: '?mock=fast&theme=classic', saved: 'platinum', mac: true })).toEqual({ look: 'classic', saved: 'classic' });
    expect(themeJs({ search: '?theme=auto', saved: 'classic', mac: true })).toEqual({ look: 'platinum', saved: 'auto' });
    expect(themeJs({ search: '?theme=platinum', saved: 'classic' })).toEqual({ look: 'platinum', saved: 'platinum' });
    expect(themeJs({ search: '?theme=purple', saved: 'classic', mac: true })).toEqual({ look: 'classic', saved: 'classic' });
  });

  it('has Graphite as Platinum with a finish', () => {
    expect(resolveLook('graphite', false)).toBe('graphite');
    // the last attribute the script sets is data-look
    expect(themeJs({ saved: 'graphite' }).look).toBe('platinum');
    expect(themeJs({ search: '?theme=graphite' })).toEqual({ look: 'platinum', saved: 'graphite' });
    expect(resolveLook('graphite-dark', true)).toBe('graphite-dark');
    expect(themeJs({ search: '?theme=graphite-dark' })).toEqual({ look: 'platinum', saved: 'graphite-dark' });
  });
});
