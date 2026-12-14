import { describe, expect, it } from 'vitest';
import { FrameFollower, frameUrl } from './frames';

const hint = (path: string) => ({ location: `bob.ltc/${path}`.replace(/\/index\.html$/, ''), url: `nisite://bob-ltc/${path}` });

describe('the site frame, from the hook\'s hints (finding 7)', () => {
  it('stays on the page the app sent it to, whatever its iframe counter loads', () => {
    const f = new FrameFollower();
    f.expect('nisite://bob-ltc/');
    f.hint(hint('index.html'));
    f.hint(hint('counter.html'));
    expect(f.loaded(1)).toBeNull();
    // a link in the page: its own hint first, then its counter's
    f.hint(hint('about.html'));
    f.hint(hint('counter.html'));
    expect(f.loaded(1)).toEqual(hint('about.html'));
  });

  it('never takes a counter that reloaded by itself for the page', () => {
    const f = new FrameFollower();
    f.expect('nisite://bob-ltc/');
    f.hint(hint('index.html'));
    f.hint(hint('counter.html'));
    f.loaded(1);
    // the counter reloads (no load of the frame's own follows), then a link goes to a page with no frames
    f.hint(hint('counter.html'));
    f.hint(hint('plain.html'));
    expect(f.loaded(0)).toEqual(hint('plain.html'));
    // and to a page whose one frame loads nothing from the site (no hint of its own)
    f.hint(hint('counter.html'));
    f.hint(hint('blank-frame.html'));
    expect(f.loaded(1)).toEqual(hint('blank-frame.html'));
    // the frame going to the counter page itself: it was a frame inside a page, so the bar stays put
    f.hint(hint('counter.html'));
    expect(f.loaded(0)).toBeNull();
  });

  it("follows a frameset's page, not the frames in it, and a link out of it", () => {
    const f = new FrameFollower();
    f.expect('nisite://bob-ltc/frames.html');
    f.hint(hint('frames.html'));
    f.hint(hint('menu.html'));
    f.hint(hint('main.html'));
    expect(f.loaded(2)).toBeNull();
    // the menu's link opens a page in the main frame: no load of the site frame's own follows
    f.hint(hint('page2.html'));
    // a link with target=_top replaces the frameset
    f.hint(hint('other.html'));
    expect(f.loaded(0)).toEqual(hint('other.html'));
  });

  it('compares pages without their query, fragment or index.html, and Windows\'s URL as the hook names it', () => {
    expect(frameUrl('nisite://bob-ltc/index.html?x=1#top')).toBe('nisite://bob-ltc/');
    expect(frameUrl('nisite://bob-ltc/@2/about.html')).toBe('nisite://bob-ltc/@2/about.html');
    expect(frameUrl('http://nisite.bob-ltc/about.html?x=1')).toBe('nisite://bob-ltc/about.html');
  });
});
