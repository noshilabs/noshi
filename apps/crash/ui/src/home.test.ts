import { describe, expect, it, vi } from 'vitest';

// the app's data layer reads the address bar as it loads: these tests run without a browser
vi.stubGlobal('location', { hash: '', search: '', pathname: '/' });
vi.stubGlobal('addEventListener', () => {});
const { needsSiteTree } = await import('./document');
const { mostVisited, needsOtherFiles, pageCards } = await import('./home');

describe('the site that is on first', () => {
  const names = ['scry.ltc', 'ward.ltc', 'sigil.ltc'];

  it('is the one of them you went to most, whatever page of it', () => {
    expect(mostVisited(['ward.ltc', 'scry.ltc', 'WARD.ltc/about.html', 'ward.ltc#top', 'scry.ltc?x=1'], names)).toBe('ward.ltc');
  });

  it('is none of them when none was visited twice, or only others were', () => {
    expect(mostVisited(['ward.ltc', 'scry.ltc'], names)).toBeNull();
    expect(mostVisited(['bob.ltc', 'bob.ltc', 'about:rings', 'about:rings'], names)).toBeNull();
    expect(mostVisited([], names)).toBeNull();
  });
});

describe('external scripts in the self-contained preview', () => {
  it('is one whose script is another file; inline scripts and data: URLs draw from the page alone', () => {
    expect(needsOtherFiles('<script src="noshi-gpu.js"></script>')).toBe(true);
    expect(needsOtherFiles("<SCRIPT defer src='/content/abc123i0'></SCRIPT>")).toBe(true);
    expect(needsOtherFiles('<script type=module src=game.js></script>')).toBe(true);
    expect(needsOtherFiles('<script>let src = "x.js";</script><p>hi</p>')).toBe(false);
    expect(needsOtherFiles('<script src="data:text/javascript,1"></script>')).toBe(false);
    expect(needsOtherFiles('<img src="cat.gif">')).toBe(false);
    expect(needsOtherFiles(null)).toBe(false);
  });
});

describe('New pages', () => {
  it('holds an early book entry, a demo script and a bare router until the site is indexed', () => {
    expect(needsSiteTree('<button><img src="ursa-major.jpg" alt="Plate 9"></button>')).toBe(true);
    expect(needsSiteTree("<IMG width=300 SRC = '../plates/Plate 9.jpg'>")).toBe(true);
    expect(needsSiteTree('<script type=module src=scene.js></script>')).toBe(true);
    expect(needsSiteTree('<body data-ni-router="1">')).toBe(true);
  });

  it('preserves self-contained and directly recursive HTML', () => {
    expect(needsSiteTree('<img src="/content/abc123i0"><script src="/content/abc123i1"></script>')).toBe(false);
    expect(needsSiteTree('<img src="data:image/png;base64,AAAA"><script>let src="x";</script>')).toBe(false);
    expect(needsSiteTree('<img data-src="plate.jpg"><img src="">')).toBe(false);
    expect(needsSiteTree(null)).toBe(false);
  });

  const site = { name: 'demo.ltc', title: 'Demo', at: null };
  const target = { kind: 'site', ids: { root: 'loader', file: 'index' }, location: site.name, yours: false, editable: false, claimable: false, behind: 0, height: 1 } as const;
  const files = ['index', 'single', 'loader'].map((id) => ({
    id, number: 1, type: 'text/html', kind: 'code' as const, bytes: 10, height: 1, time: 1,
  }));

  it('opens the complete site once and preserves standalone HTML in either file order', () => {
    for (const batch of [files, [...files].reverse()]) {
      expect(pageCards(batch, [site], [target])).toEqual([{ file: batch[0], site }, { file: files[1] }]);
    }
  });

  it('opens an interior page with its site assets and keeps the independent page visible', () => {
    const linked = { ...target, tree: { 'index.html': 'index', 'cars.html': 'single' } };
    expect(pageCards(files, [site], [linked])[1]?.location).toBe('demo.ltc/cars.html');
  });

  it('keeps raw files available if site resolution fails', () => {
    expect(pageCards(files, [site], [undefined])).toEqual(files.map((file) => ({ file })));
  });
});
