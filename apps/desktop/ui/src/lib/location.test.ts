import { describe, expect, it } from 'vitest';
import { formatLocation, parseLocation, siblingLocation, sitePath, viewSource } from './location';

const ID = `${'ab'.repeat(32)}i0`;

describe('Go to input', () => {
  it('reads a name, a file of its site and a pinned version', () => {
    expect(parseLocation('bob.ltc')).toEqual({ kind: 'name', name: 'bob.ltc', path: 'index.html', pin: null, hash: '' });
    expect(parseLocation(' Bob.LTC/about.html ')).toMatchObject({ name: 'bob.ltc', path: 'about.html' });
    expect(parseLocation('bob.ltc@2/')).toMatchObject({ name: 'bob.ltc', path: 'index.html', pin: { version: 2 } });
    expect(parseLocation('bob.ltc@h24100/photos/')).toMatchObject({ path: 'photos/index.html', pin: { height: 24100 } });
    expect(parseLocation('bob.ltc/about.html#links')).toMatchObject({ path: 'about.html', hash: '#links' });
  });

  it('takes ni:// and the gateway\'s /ni/ links as the same place', () => {
    expect(parseLocation('ni://bob.ltc/about.html')).toMatchObject({ kind: 'name', name: 'bob.ltc', path: 'about.html' });
    expect(parseLocation('/ni/bob.ltc/')).toMatchObject({ kind: 'name', name: 'bob.ltc', path: 'index.html' });
    expect(parseLocation(`/ni/ring/${ID}/next?from=maya.ltc`)).toEqual({ kind: 'ring-link', ring: ID, step: 'next', from: 'maya.ltc' });
  });

  it('knows ids, numbers, addresses, about pages and the old web', () => {
    expect(parseLocation(ID)).toEqual({ kind: 'id', id: ID, path: null });
    expect(parseLocation(`${ID}/about.html`)).toEqual({ kind: 'id', id: ID, path: 'about.html' });
    expect(parseLocation('#428')).toEqual({ kind: 'number', number: 428 });
    expect(parseLocation(`rltc1p${'q'.repeat(58)}`)).toMatchObject({ kind: 'address' });
    expect(parseLocation('about:')).toEqual({ kind: 'about', page: 'home' });
    expect(parseLocation('about:new')).toEqual({ kind: 'about', page: 'new' });
    expect(parseLocation('https://example.com/')).toEqual({ kind: 'web', url: 'https://example.com/' });
  });

  it('searches for words, and for anything that is no place', () => {
    expect(parseLocation('pixel')).toEqual({ kind: 'search', query: 'pixel' });
    expect(parseLocation('cooking with cats')).toEqual({ kind: 'search', query: 'cooking with cats' });
    expect(parseLocation('bob.ltc/../secret')).toEqual({ kind: 'search', query: 'bob.ltc/../secret' });
  });
});

describe('the location the bar shows', () => {
  it('drops index.html, and keeps the slash of a pinned version', () => {
    expect(formatLocation('bob.ltc')).toBe('bob.ltc');
    expect(formatLocation('bob.ltc', 'about.html')).toBe('bob.ltc/about.html');
    expect(formatLocation('bob.ltc', 'index.html', { version: 2 })).toBe('bob.ltc@2/');
    expect(formatLocation('bob.ltc', 'photos/index.html', { height: 24100 })).toBe('bob.ltc@h24100/photos/');
  });

  it('finds a sibling file in the same version', () => {
    expect(siblingLocation('bob.ltc@2/', 'about.html')).toBe('bob.ltc@2/about.html');
    expect(siblingLocation('bob.ltc/about.html', 'index.html')).toBe('bob.ltc');
    expect(siblingLocation(ID, 'about.html')).toBe(`${ID}/about.html`);
  });

  it('reads folders as their index', () => {
    expect(sitePath('')).toBe('index.html');
    expect(sitePath('/photos/')).toBe('photos/index.html');
    expect(sitePath('a b')).toBe(null);
  });

  it('reads view-source: as the page whose source is shown', () => {
    expect(viewSource('view-source:bob.ltc/about.html')).toBe('bob.ltc/about.html');
    expect(viewSource(' VIEW-SOURCE:bob.ltc@2/ ')).toBe('bob.ltc@2/');
    expect(viewSource('bob.ltc')).toBe(null);
  });
});
