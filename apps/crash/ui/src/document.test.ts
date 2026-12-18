import { describe, expect, it } from 'vitest';
import { documentUrl, isRecursivePage, isSiteRouter } from './document';

const id = 'a'.repeat(64) + 'i12';
const script = 'e'.repeat(64) + 'i37';
const dependency = '<script defer src="/content/' + script + '"></script>';

describe('recursive HTML documents', () => {
  it('preserves the document id, not the dependency id or a fabricated origin', () => {
    for (const body of [dependency, '<html data-recursive>', '<script>fetch("/r/blockheight")</script>',
      '<link href=/content/' + script + ' rel=stylesheet>', "<SCRIPT SRC='/content/" + script + "'></SCRIPT>"]) {
      expect(isRecursivePage(id, body)).toBe(true);
    }
    expect(documentUrl(id, true)).toBe('https://index.noshi.cc/content/' + id);
    expect(documentUrl(id, false, 'nisite://i--test/index.html')).toBe('nisite://i--test/content/' + id);
    expect(documentUrl(id, false, 'http://nisite.test/')).toBe('http://nisite.test/content/' + id);
    expect(documentUrl(id, false, 'https://untrusted.example/')).toBeNull();
    expect(documentUrl(id, false)).toBeNull();
  });

  it('recognizes root loaders independently of an ordinary HTML document', () => {
    expect(isSiteRouter('<body data-ni-router="1">')).toBe(true);
    expect(isSiteRouter('<body data-ni-routerish>')).toBe(false);
    expect(isSiteRouter('<p>data-ni-router</p>')).toBe(false);
  });

  it('keeps site assets with their tree, drafts offline and other origins out', () => {
    for (const body of [dependency + '<script src="./script.js"></script>',
      dependency + '<link rel="stylesheet" href="assets/ui.css">', '<body data-ni-router>' + dependency,
      '<script src="https://example.org/content/' + script + '"></script>',
      '<script src="//other.example/index.js"></script>', '<p>hello</p>', '<img src="/content/' + script + '">']) {
      expect(isRecursivePage(id, body)).toBe(false);
    }
    for (const bad of ['index.html', '../' + id, id + '?x', id + '#p', '', id + '/']) {
      expect(isRecursivePage(bad, dependency)).toBe(false);
      expect(documentUrl(bad, true)).toBeNull();
    }
  });
});
