import { describe, expect, it } from 'vitest';
import type { Bookmark, FeedEntry, Target } from '../backend/types';
import {
  bookmarkFolders, bookmarkIcon, bookmarkLocation, completions, coolLinksPage, feedWho, feedWords, gatewayLink, opWords,
  type Places, stepPlaces,
} from './browsing';
import { shortId } from './ids';

const RING = `${'cd'.repeat(32)}i0`;
const mark = (location: string, title: string, folder: string | null = null, follow = false): Bookmark =>
  ({ id: location, location, title, folder, follow, createdAt: '2026-10-31T00:00:00Z' });

const walk = (steps: [string, { moving?: number; ours?: boolean }?][]) =>
  steps.reduce<Places>((p, [l, o]) => stepPlaces(p, l, o), { entries: [], index: -1 });

describe('the places of a window', () => {
  it('adds each new place, and Back and Forward move along them', () => {
    const p = walk([['about:home'], ['bob.ltc'], ['carol.ltc']]);
    expect(p).toEqual({ entries: ['about:home', 'bob.ltc', 'carol.ltc'], index: 2 });
    const back = stepPlaces(p, 'bob.ltc', { moving: 1 });
    expect(back.index).toBe(1);
    // going somewhere new from there drops what was ahead
    expect(stepPlaces(back, 'pixel.ltc')).toEqual({ entries: ['about:home', 'bob.ltc', 'pixel.ltc'], index: 2 });
  });

  it("takes the window's own Back to a neighbor, and the app's own link to the same place as a new one", () => {
    const p = walk([['about:home'], ['bob.ltc']]);
    expect(stepPlaces(p, 'about:home', { ours: false })).toEqual({ entries: ['about:home', 'bob.ltc'], index: 0 });
    expect(stepPlaces(p, 'about:home', { ours: true })).toEqual({ entries: ['about:home', 'bob.ltc', 'about:home'], index: 2 });
    expect(stepPlaces(p, 'bob.ltc')).toBe(p);
  });

  it('keeps the last hundred', () => {
    const p = walk(Array.from({ length: 130 }, (_, i): [string] => [`s${i}.ltc`]));
    expect(p.entries).toHaveLength(100);
    expect(p.entries[0]).toBe('s30.ltc');
    expect(p.index).toBe(99);
  });
});

describe("Go to's completion", () => {
  it('offers recent places, bookmarks and your names first, the best fit first, then the index', () => {
    const list = completions('re', {
      visits: [{ location: 'carol.ltc', title: 'Carol Re-Charts', at: '' }],
      marks: [mark('recipes.ltc', "Grandma Rosa's Recipe Box")],
      names: [{ name: 'alice.ltc' } as never],
      hits: [{ kind: 'free', location: 're.ltc', title: 're.ltc is free', detail: 'Nobody lives here yet' }],
    });
    expect(list.map((s) => [s.location, s.from])).toEqual([['recipes.ltc', 'Bookmark'], ['carol.ltc', 'Recent'], ['re.ltc', 'Free']]);
    expect(completions('  ', { marks: [mark('bob.ltc', 'Bob')] })).toEqual([]);
  });

  it('lists a place once, and at most eight', () => {
    const visits = Array.from({ length: 12 }, (_, i) => ({ location: `bob${i}.ltc`, title: 'Bob', at: '' }));
    expect(completions('bob', { visits, marks: [mark('bob0.ltc', 'Bob')] })).toHaveLength(8);
  });
});

describe('bookmarks', () => {
  it('follow a name\'s newest version, unless it is one version', () => {
    const t = { kind: 'site', location: 'bob.ltc@2/about.html', name: 'bob.ltc', path: 'about.html' } as Target;
    expect(bookmarkLocation(t)).toBe('bob.ltc/about.html');
    expect(bookmarkLocation({ kind: 'ring', location: RING } as Target)).toBe(RING);
  });

  it('come in folders, the personal toolbar first', () => {
    const f = bookmarkFolders([mark('a.ltc', 'A'), mark('b.ltc', 'B', 'Reading'), mark('c.ltc', 'C', 'Personal Toolbar')]);
    expect(f.map((x) => x.folder)).toEqual(['Personal Toolbar', 'Reading', null]);
    expect(bookmarkIcon(RING)).toBe('webring');
    expect(bookmarkIcon('about:network')).toBe('network');
    expect(bookmarkIcon('view-source:bob.ltc')).toBe('source');
  });

  it('make a Cool Links page that works on any mirror', () => {
    expect(gatewayLink('bob.ltc')).toBe('/ni/bob.ltc/');
    expect(gatewayLink('bob.ltc@2/')).toBe('/ni/bob.ltc@2/');
    expect(gatewayLink('bob.ltc/about.html')).toBe('/ni/bob.ltc/about.html');
    expect(gatewayLink(RING)).toBe(`/ni/ring/${RING}/list`);
    expect(gatewayLink('about:cool')).toBe(null);
    const page = coolLinksPage('Maya <3', [mark('bob.ltc', "Bob's <Bait>"), mark('about:cool', 'Cool')], true);
    expect(page).toContain('<li><a href="/ni/bob.ltc/">Bob&#39;s &#60;Bait&#62;</a> <small>(bob.ltc)</small></li>'.replace('&#39;', "'"));
    expect(page).toContain('<title>Cool Links: Maya &#60;3</title>');
    expect(page).toContain('<link rel="stylesheet" href="style.css">');
    expect(page).not.toContain('about:cool');
  });
});

describe('the network in words', () => {
  it("says What's New! plainly", () => {
    const e = { id: '1', name: 'bob.ltc', title: "Bob's", note: 'New MIDI file', height: 1, at: '' };
    expect(feedWords({ ...e, kind: 'version', version: 5 } as FeedEntry)).toBe('version 5: “New MIDI file”');
    expect(feedWords({ ...e, kind: 'ring', ring: { id: RING, title: 'Area 51' } } as FeedEntry)).toBe('joined Area 51');
    expect(feedWords({ ...e, kind: 'guestbook', from: 'dave.ltc', note: 'Hi!' } as FeedEntry)).toBe('guestbook signed by dave.ltc: “Hi!”');
  });

  it('names a site without a name by its title, never by its root', () => {
    const e = { id: '2', kind: 'site', name: RING, title: 'Lab notes', note: null, height: 1, at: '' } as FeedEntry;
    expect(feedWho(e)).toBe('Lab notes');
    expect(feedWords(e)).toBe('new site');
    expect(feedWho({ ...e, title: null })).toBe(shortId(RING));
    expect(feedWho({ ...e, name: 'bob.ltc' })).toBe('bob.ltc');
  });

  it("says a block's ops as netview does", () => {
    expect(opWords({ kind: 'name', id: RING, name: 'alice.ltc', counts: true })).toBe('alice.ltc was claimed');
    expect(opWords({ kind: 'name', id: RING, name: 'alice.ltc', counts: false })).toBe("A claim for alice.ltc that doesn't count: someone was first");
    expect(opWords({ kind: 'commit', id: RING, root: RING, version: 1, message: null, files: 4, counts: true })).toBe('A new site was published (4 files)');
    expect(opWords({ kind: 'commit', id: RING, root: RING, version: 2, message: 'add guestbook', files: 1, counts: true })).toBe('A site was updated to version 2: “add guestbook”');
    expect(opWords({ kind: 'ring', id: RING, ring: RING, update: false, title: 'Area 51', members: 3, counts: true })).toBe('A new webring, “Area 51”, with 3 members');
  });
});
