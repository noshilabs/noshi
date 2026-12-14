import { describe, expect, it, vi } from 'vitest';

// the app's data layer reads the address bar as it loads: these tests run without a browser
vi.stubGlobal('location', { hash: '', search: '', pathname: '/' });
vi.stubGlobal('addEventListener', () => {});
const { kindWords, operationAction, readDismissed } = await import('./actions');

const store = (value: string | null) => ({ getItem: () => value });

describe('the action center', () => {
  it('says a kind in words', () => {
    expect(kindWords('site.publish')).toBe('Site publish');
    expect(kindWords('name.claim')).toBe('Name claim');
    expect(kindWords('')).toBe('Something');
  });

  it('shows what is on its way, asks for a look at what went wrong, and leaves out what is done', () => {
    const shown: string[] = [];
    const op = (state: string, more: object = {}) =>
      operationAction({ id: 'op1', kind: 'site.publish', state, ...more } as never, (id) => shown.push(id));
    for (const state of ['signed', 'committed', 'revealed']) {
      expect(op(state)).toMatchObject({ id: 'op:op1', title: 'Site publish', body: 'On its way: waiting for a block.', act: 'Show', needsYou: false });
    }
    expect(op('planned')).toMatchObject({ body: 'Ready to send.', needsYou: false });
    expect(op('failed', { error: 'The fee was too low', name: 'bob.ltc' }))
      .toMatchObject({ title: 'Site publish: bob.ltc', body: 'The fee was too low', act: 'Look', needsYou: true });
    expect(op('stuck')).toMatchObject({ body: 'It did not go through. Have a look.', needsYou: true });
    for (const state of ['confirmed', 'final']) expect(op(state)).toBeNull();
    op('signed')!.run();
    expect(shown).toEqual(['op1']);
  });

  it('reads what was dismissed, and nothing from a store that is missing or spoiled', () => {
    expect(readDismissed(store('["request:1","op:2"]'))).toEqual(['request:1', 'op:2']);
    expect(readDismissed(store('["a", 3, null, "b"]'))).toEqual(['a', 'b']);
    expect(readDismissed(store('{"a":1}'))).toEqual([]);
    expect(readDismissed(store('not json'))).toEqual([]);
    expect(readDismissed(store(null))).toEqual([]);
    expect(readDismissed(null)).toEqual([]);
  });
});
