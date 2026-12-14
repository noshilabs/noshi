// The TypeScript ports checked against the JavaScript reference packages they come from, on the same inputs: the
// QR encoder and diff (packages/builder), names and paths (packages/protocol), and the router's URL rules
// (packages/sites). When a reference changes, these fail until the port follows.

import { describe, expect, it } from 'vitest';
// @ts-expect-error: plain JavaScript, no types
import * as refQr from '../../../../../packages/builder/src/qr.js';
// @ts-expect-error: plain JavaScript, no types
import * as refDiff from '../../../../../packages/builder/src/diff.js';
// @ts-expect-error: plain JavaScript, no types
import * as refNames from '../../../../../packages/protocol/src/names.js';
// @ts-expect-error: plain JavaScript, no types
import * as refPaths from '../../../../../packages/protocol/src/paths.js';
// @ts-expect-error: plain JavaScript, no types
import * as refRouter from '../../../../../packages/sites/router/router.js';
import { diffLines, diffTrees, foldDiff } from './diff';
import { normalizeName } from './names';
import { contentTypeFor, normalizePath } from './paths';
import { joinPath, rewriteCss, rewriteSrcset, splitUrl, treeTarget } from './preview';
import { qrEncode } from './qr';

describe('QR codes match packages/builder', () => {
  const texts = [
    'litecoin:rltc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr',
    'litecoin:ltc1qg82s6n5yrvr5nszhxqyfk6z8ahd2wkq0a8yfnu?amount=0.0105',
    'a',
    'x'.repeat(150),
  ];
  for (const text of texts) {
    it(`encodes ${text.slice(0, 24)}… the same way`, () => {
      const ours = qrEncode(text);
      const theirs = refQr.qrEncode(text);
      expect(ours.version).toBe(theirs.version);
      expect(ours.mask).toBe(theirs.mask);
      expect(ours.modules).toEqual(theirs.modules);
    });
  }
});

describe('diffs match packages/builder', () => {
  it('diffs trees the same way', () => {
    const a = { 'index.html': 'x1', 'about.html': 'x2', 'css/style.css': 'x3' };
    const b = { 'index.html': 'y1', 'about.html': 'x2', 'img/me.gif': 'y4' };
    expect(diffTrees(a, b)).toEqual(refDiff.diffTrees(a, b));
  });

  it('diffs lines the same way', () => {
    const a = 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nten';
    const b = 'one\ntwo\n3\nfour\nfive\nsix\nseven\neight\nnine\nten\neleven';
    const ours = diffLines(a, b).map(({ op, text }) => ({ op, text }));
    expect(ours).toEqual(refDiff.diffLines(a, b));
    const folded = foldDiff(diffLines(a, b), 1).map((l) => ('skipped' in l ? l : { op: l.op, text: l.text }));
    expect(folded).toEqual(refDiff.foldDiff(refDiff.diffLines(a, b), 1));
  });

  it('numbers the lines on both sides', () => {
    const lines = diffLines('a\nb\nc', 'a\nc\nd');
    expect(lines.map((l) => [l.op, l.a, l.b])).toEqual([[' ', 1, 1], ['-', 2, null], [' ', 3, 2], ['+', null, 3]]);
  });
});

describe('names and paths match packages/protocol', () => {
  const names = ['alice.ltc', ' Alice.LTC ', 'bob.com', 'a.b', '-a.ltc', 'a-.ltc', 'blog.alice.ltc', 'xn--bcher-kva.ltc',
    'ali ce.ltc', 'Kelvin.ltc', 'a'.repeat(63) + '.ltc', 'a'.repeat(64) + '.ltc', '', 'noTld'];
  for (const n of names) {
    it(`normalizes "${n.slice(0, 20)}" the same way`, () => expect(normalizeName(n)).toBe(refNames.normalizeName(n)));
  }
  const paths = ['index.html', 'css/style.css', '/index.html', 'a/../b', './a', 'a b.html', 'img/me.GIF', 'x?y', 'é.html'];
  for (const p of paths) {
    it(`reads the path "${p}" the same way`, () => {
      expect(normalizePath(p)).toBe(refPaths.normalizePath(p));
      expect(contentTypeFor(p)).toBe(refPaths.contentTypeFor(p));
    });
  }
});

const gifOnly = (u: string) => (u.endsWith('.gif') ? 'data:image/gif;base64,AAAA' : null);
const upper = (u: string) => u.toUpperCase();

describe('preview URLs match the router in packages/sites', () => {
  const tree = { 'index.html': 'i0', 'about.html': 'i1', 'css/style.css': 'i2', 'img/bg.gif': 'i3', 'blog/index.html': 'i4' };
  const paths = new Set(Object.keys(tree));
  const cases: [string, string][] = [
    ['about.html', 'index.html'], ['about.html#links', 'index.html'], ['../img/bg.gif', 'css/style.css'],
    ['img/bg.gif?x=1', 'index.html'], ['blog/', 'index.html'], ['../index.html', 'blog/index.html'],
    ['https://example.com/', 'index.html'], ['/content/abc', 'index.html'], ['#top', 'about.html'],
    ['../../x', 'index.html'], ['missing.html', 'index.html'], ['', 'index.html'],
  ];
  for (const [url, from] of cases) {
    it(`resolves "${url}" from ${from} the same way`, () => {
      expect(treeTarget(url, from, paths)).toEqual(refRouter.treeTarget(url, from, { tree }));
    });
  }

  it('joins and splits the same way', () => {
    for (const [rel, from] of [['a/b/../c', 'x/y.html'], ['..', 'x/y.html'], ['.', 'index.html']] as const) {
      expect(joinPath(from, rel)).toBe(refRouter.joinPath(from, rel));
    }
    expect(splitUrl('a/b.html?x=1#h')).toEqual(refRouter.splitUrl('a/b.html?x=1#h'));
  });

  it('rewrites CSS and srcset the same way', () => {
    const css = 'body { background: url(../img/bg.gif) } @import "a.css"; .x { background: url( "q.png" ) }';
    expect(rewriteCss(css, gifOnly)).toBe(refRouter.rewriteCss(css, gifOnly));
    const srcset = 'a.png 1x, b.png 2x';
    expect(rewriteSrcset(srcset, upper)).toBe(refRouter.rewriteSrcset(srcset, upper));
  });
});
