import { describe, expect, it, vi } from 'vitest';

// the app's data layer reads the address bar as it loads: these tests run without a browser
vi.stubGlobal('location', { hash: '', search: '', pathname: '/' });
vi.stubGlobal('addEventListener', () => {});
const { mostVisited, needsOtherFiles } = await import('./home');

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

describe('a new page with no picture', () => {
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
