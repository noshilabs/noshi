import { describe, expect, it, vi } from 'vitest';

// the app's data layer reads the address bar as it loads: these tests run without a browser
vi.stubGlobal('location', { hash: '', search: '', pathname: '/' });
vi.stubGlobal('addEventListener', () => {});
const { unoffered } = await import('./omnibox');

const most = { visits: 4, rings: 3 };

describe('the box’s places', () => {
  // as "demo" found it on the demo network: the search's hit, and the same ring in the list of webrings
  const hit = { kind: 'ring' as const, location: 'ring:437', title: 'Demoscene webring', detail: '10 sites · ring:437' };
  const demoscene = { id: 'ab12i0', title: 'Demoscene' };

  it('offers a webring the search found once', () => {
    expect(unoffered([hit], [], [demoscene], most).rings).toEqual([]);
    // the list has it when the search hasn't answered yet
    expect(unoffered([], [], [demoscene], most).rings).toEqual([demoscene]);
  });

  it('offers a ring you went to once, by its place or its title', () => {
    const went = { location: 'ring:437', title: 'Demoscene webring' };
    expect(unoffered([hit], [went], [demoscene], most)).toEqual({ visits: [], rings: [] });
    expect(unoffered([], [went], [demoscene], most)).toEqual({ visits: [went], rings: [] });
    expect(unoffered([], [{ location: 'ab12i0', title: 'ab12i0' }], [demoscene], most).rings).toEqual([]);
  });

  it('keeps the others, and only so many', () => {
    const area = { id: 'cd34i0', title: 'Area 51' };
    const visits = ['a', 'b', 'c', 'd', 'e', 'f'].map((n) => ({ location: `${n}.ltc`, title: n }));
    const left = unoffered([hit], visits, [demoscene, area], most);
    expect(left.visits.map((v) => v.location)).toEqual(['a.ltc', 'b.ltc', 'c.ltc', 'd.ltc']);
    expect(left.rings).toEqual([area]);
    // a place you went to past the few shown keeps nothing from being offered
    expect(unoffered([], [...visits, { location: 'ring:9', title: 'Area 51 webring' }], [area], most).rings).toEqual([area]);
  });
});
