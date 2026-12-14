import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isAbsoluteUrl, joinPath, splitUrl, pageUrl, resolveUrl, rewriteCss, rewriteSrcset, readPin, readPath, listing,
} from '../src/index.js';

const id = (n) => `${String(n).repeat(64)}i0`;
const tree = {
  'index.html': id(1), 'about.html': id(2), 'css/style.css': id(3), 'img/bg.gif': id(4), 'blog/index.html': id(5),
  'blog/post.html': id(6), 'a&b+c.html': id(7),
};
const site = { tree, pin: {} };

test('joinPath resolves . and .. against the file\'s folder; folders are index.html', () => {
  assert.equal(joinPath('index.html', 'about.html'), 'about.html');
  assert.equal(joinPath('blog/post.html', '../img/bg.gif'), 'img/bg.gif');
  assert.equal(joinPath('blog/post.html', './index.html'), 'blog/index.html');
  assert.equal(joinPath('blog/post.html', '.'), 'blog/index.html');
  assert.equal(joinPath('blog/post.html', '..'), 'index.html');
  assert.equal(joinPath('index.html', 'blog/'), 'blog/index.html');
  assert.equal(joinPath('index.html', '../about.html'), null);
  assert.equal(joinPath('blog/post.html', '../../about.html'), null);
});

test('splitUrl separates path, query and fragment', () => {
  assert.deepEqual(splitUrl('a.html?x=1#y?z'), { path: 'a.html', query: 'x=1', hash: '#y?z' });
  assert.deepEqual(splitUrl('#top'), { path: '', query: '', hash: '#top' });
  assert.deepEqual(splitUrl('?q'), { path: '', query: 'q', hash: '' });
});

test('absolute URLs are left alone', () => {
  for (const u of ['https://x.com/a.html', 'HTTP://x', '/content/abc', '//cdn.x/a.js', '#top',
    'data:image/gif;base64,R0', 'blob:https://x/1', 'mailto:me@x', 'javascript:void(0)']) {
    assert.ok(isAbsoluteUrl(u), u);
    assert.equal(resolveUrl(u, 'index.html', site), null, u);
  }
});

test('pages become ?p=, files /content/<id>, with the pin, query and fragment carried', () => {
  assert.equal(resolveUrl('about.html', 'index.html', site), '?p=about.html');
  assert.equal(resolveUrl('about.html#links', 'index.html', site), '?p=about.html#links');
  assert.equal(resolveUrl('about.html?x=1#y', 'index.html', site), '?p=about.html&x=1#y');
  assert.equal(resolveUrl('about.html', 'index.html', { tree, pin: { v: 3 } }), '?v=3&p=about.html');
  assert.equal(resolveUrl('about.html#a', 'index.html', { tree, pin: { h: 540 } }), '?h=540&p=about.html#a');
  assert.equal(resolveUrl('../about.html', 'blog/post.html', site), '?p=about.html');
  assert.equal(resolveUrl('./', 'blog/post.html', site), '?p=blog/index.html');
  assert.equal(resolveUrl('blog/', 'index.html', site), '?p=blog/index.html');
  assert.equal(resolveUrl('?page=2', 'blog/post.html', site), '?p=blog/post.html&page=2');
  assert.equal(resolveUrl(' img/bg.gif?v=2 ', 'index.html', site), `/content/${id(4)}?v=2`);
  assert.equal(resolveUrl('../img/bg.gif', 'css/style.css', site, true), `/content/${id(4)}`);
  assert.equal(resolveUrl('about.html', 'index.html', site, true), `/content/${id(2)}`, 'in CSS a page is a file');
  assert.equal(resolveUrl('a&b+c.html', 'index.html', site), '?p=a%26b%2Bc.html');
  assert.equal(new URLSearchParams(pageUrl({}, 'a&b+c.html').slice(1)).get('p'), 'a&b+c.html');
});

test('anything not in the tree is left alone, including climbing above the root', () => {
  assert.equal(resolveUrl('nope.html', 'index.html', site), null);
  assert.equal(resolveUrl('../about.html', 'index.html', site), null);
  assert.equal(resolveUrl('img/', 'index.html', site), null);
  assert.equal(resolveUrl('constructor', 'index.html', site), null);
  assert.equal(resolveUrl('', 'index.html', site), null);
});

test('rewriteCss: url() with and without quotes, and @import', () => {
  const fix = (u) => resolveUrl(u, 'css/style.css', site, true);
  const g = `/content/${id(4)}`;
  const c = `/content/${id(3)}`;
  assert.equal(rewriteCss('body{background:url(../img/bg.gif)}', fix), `body{background:url(${g})}`);
  assert.equal(rewriteCss("a{b:url('../img/bg.gif')}", fix), `a{b:url('${g}')}`);
  assert.equal(rewriteCss('a{b:URL( "../img/bg.gif" )}', fix), `a{b:url("${g}")}`);
  assert.equal(rewriteCss('@import "style.css";', fix), `@import "${c}";`);
  assert.equal(rewriteCss("@import 'style.css' screen;", fix), `@import '${c}' screen;`);
  assert.equal(rewriteCss('@import url(style.css);', fix), `@import url(${c});`);
  const keep = 'a{b:url(data:image/gif;base64,R0lG)} c{d:url("https://x/y.png")} e{f:url(nope.png)} @import "x.css";';
  assert.equal(rewriteCss(keep, fix), keep);
});

test('rewriteSrcset keeps descriptors and leaves absolute candidates', () => {
  const fix = (u) => resolveUrl(u, 'index.html', site);
  assert.equal(rewriteSrcset('img/bg.gif 1x, https://x/y.png 2x,img/bg.gif  640w', fix),
    `/content/${id(4)} 1x, https://x/y.png 2x,/content/${id(4)}  640w`);
  const data = 'data:image/png;base64,AAAA,BBBB 2x';
  assert.equal(rewriteSrcset(data, fix), data);
});

test('readPin and readPath read the router URL', () => {
  assert.deepEqual(readPin(''), {});
  assert.deepEqual(readPin('?p=about.html'), {});
  assert.deepEqual(readPin('?v=2&p=about.html'), { v: 2 });
  assert.deepEqual(readPin('?h=540'), { h: 540 });
  assert.deepEqual(readPin('?v=1&h=540'), { v: 1 });
  assert.equal(readPin('?v=0'), null);
  assert.equal(readPin('?v=abc'), null);
  assert.equal(readPin('?h='), null);
  assert.equal(readPath(''), 'index.html');
  assert.equal(readPath('?p='), 'index.html');
  assert.equal(readPath('?p=about.html&v=1'), 'about.html');
  assert.equal(readPath('?p=blog/'), 'blog/index.html');
  assert.equal(readPath('?p=%2Fabout.html'), 'about.html');
});

test('listing links pages through the router and files to /content', () => {
  const html = listing({ tree, pin: { v: 2 } }, ['about.html', 'img/bg.gif']);
  assert.ok(html.includes('href="?v=2&#38;p=about.html"'));
  assert.ok(html.includes(`href="/content/${id(4)}"`));
});
