import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { isInscriptionId } from 'ni-protocol';
import { loadTemplate, templates, treeTarget } from '../src/index.js';

const text = (b) => new TextDecoder().decode(b);
/** A page without its comments: the webring box a template leaves there for people who want one isn't part of it. */
const uncommented = (html) => html.replace(/<!--[\s\S]*?-->/g, '');

test('loadTemplate("home"): files by tree path, with content types', () => {
  assert.deepEqual(templates(), ['fan', 'home', 'links', 'recipes']);
  const files = loadTemplate('home');
  assert.deepEqual(Object.keys(files), ['about.html', 'css/style.css', 'favicon.ico', 'guestbook.html', 'img/bg.gif', 'index.html']);
  assert.equal(files['index.html'].contentType, 'text/html;charset=utf-8');
  assert.equal(files['css/style.css'].contentType, 'text/css');
  assert.equal(files['img/bg.gif'].contentType, 'image/gif');
  assert.equal(files['favicon.ico'].contentType, 'image/x-icon');
  for (const f of Object.values(files)) assert.ok(f.body instanceof Uint8Array);
  assert.equal(text(files['img/bg.gif'].body.subarray(0, 6)), 'GIF89a');
  assert.throws(() => loadTemplate('nope'), /no template/);
});

for (const name of ['fan', 'home', 'links', 'recipes']) {
  test(`the ${name} template links only within itself and to names, and every relative link is in its tree`, () => {
    const files = loadTemplate(name);
    const tree = Object.fromEntries(Object.keys(files).map((p, i) => [p, `${'a'.repeat(64)}i${i}`]));
    for (const id of Object.values(tree)) assert.ok(isInscriptionId(id));
    const links = [];
    for (const [path, { body }] of Object.entries(files)) {
      if (path.endsWith('.html')) {
        for (const m of uncommented(text(body)).matchAll(/\s(?:href|src)="([^"]*)"/g)) links.push([path, m[1]]);
      } else if (path.endsWith('.css')) {
        for (const m of text(body).matchAll(/url\(([^)]*)\)/g)) links.push([path, m[1]]);
      }
    }
    assert.ok(links.length >= 3);
    for (const [from, url] of links) {
      if (url.startsWith('#') || url.startsWith('/ni/')) continue;
      assert.ok(!/^[a-z]+:|^\//i.test(url), `${from}: ${url} is absolute`);
      assert.ok(treeTarget(url, from, { tree }), `${from}: ${url} is not in the tree`);
    }
    const total = Object.values(files).reduce((n, f) => n + f.body.length, 0);
    assert.ok(total < 16_384, `${total} bytes`);
  });

  test(`the ${name} template is a page of its own: a title, a description, keywords and a favicon, no command line`, () => {
    const files = loadTemplate(name);
    assert.ok(files['favicon.ico'], 'favicon.ico');
    assert.deepEqual([...files['favicon.ico'].body.subarray(0, 4)], [0, 0, 1, 0], 'an ICO');
    for (const [path, { body }] of Object.entries(files)) {
      if (!path.endsWith('.html')) continue;
      const html = text(body);
      assert.match(html, /<title>[^<]+<\/title>/, `${path}: a title`);
      assert.match(html, /<meta name="description" content="[^"]+">/, `${path}: a description`);
      assert.match(html, /<meta name="keywords" content="[^"]+">/, `${path}: keywords`);
      assert.match(html, /<link rel="icon" href="favicon.ico">/, `${path}: the favicon`);
      assert.doesNotMatch(html, /\bni site\b|publish again with|command line|terminal/i, `${path}: no command-line wording`);
      // the app draws the webring bar: a template's own ring box is only a comment, for people who want one
      assert.doesNotMatch(uncommented(html), /WebRing|your webring here|\/ni\/ring\//, `${path}: no ring box of its own`);
      assert.doesNotMatch(html, /Last updated: on-chain/, `${path}: no made-up date`);
    }
  });
}

test('"Last updated" asks the mirror, and stays hidden without an answer', () => {
  for (const name of ['fan', 'home', 'links', 'recipes']) {
    const html = text(loadTemplate(name)['index.html'].body);
    assert.doesNotMatch(html, /counter|hits/, `${name}: no visitor counter (nothing counts visits)`);
    assert.match(html, /id="updated" hidden/, `${name}: the date starts hidden`);
    assert.match(html, /'\/r\/ni\/' \+ part/, `${name}: the recursive endpoints first`);
    assert.match(html, /s\.version\.height/, `${name}: the version's own block`);
  }
  assert.match(text(loadTemplate('home')['guestbook.html'].body), /'\/r\/ni\/guestbook\/' \+ who/);
});

/**
 * A page's script run on a gateway: a document with the page's own ids, `location`, and a `fetch` that answers the
 * paths in `answers` and 404s the rest (a plain ord gateway has neither /r/ni nor /ni/api). Gives the elements by id
 * and what was asked for.
 */
async function runOn(html, pathname, answers = {}) {
  const element = (id, hidden) => ({ id, hidden, textContent: '', children: [], href: '',
    appendChild(child) { this.children.push(child); return child; } });
  const byId = new Map([...html.matchAll(/<[a-z0-9]+ [^>]*\bid="([^"]+)"([^>]*)>/g)]
    .map(([, id, rest]) => [id, element(id, /\bhidden\b/.test(rest))]));
  const asked = [];
  const errors = [];
  const sandbox = {
    window: {}, location: { pathname, hostname: 'gateway.example' },
    document: { getElementById: (id) => byId.get(id) ?? null, createElement: (tag) => element(tag, false),
      createTextNode: (text) => ({ textContent: text }) },
    fetch: (url) => {
      asked.push(url);
      const body = answers[url.split('?')[0]];
      return Promise.resolve(body === undefined ? { ok: false, status: 404 } : { ok: true, status: 200, json: async () => body });
    },
    Promise, decodeURIComponent, String,
  };
  const onRejection = (reason) => errors.push(reason);
  process.on('unhandledRejection', onRejection);
  try {
    for (const [, script] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) vm.runInNewContext(script, sandbox);
    await new Promise((resolve) => setTimeout(resolve, 20));
  } finally {
    process.off('unhandledRejection', onRejection);
  }
  assert.deepEqual(errors, [], 'nothing thrown, nothing left unhandled');
  return { byId, asked };
}

test('on a gateway without The New Internet\'s index the guestbook and "Last updated" hide, with no errors', async () => {
  const id = `${'a'.repeat(64)}i0`;
  for (const name of ['fan', 'home', 'links', 'recipes']) {
    const files = loadTemplate(name);
    for (const page of ['index.html', 'guestbook.html'].filter((p) => files[p])) {
      const html = text(files[page].body);
      // opened as an inscription on a plain gateway (ordinalslite.com): the page can't tell whose site it is
      const plain = await runOn(html, `/content/${id}`);
      // served by name, but by a gateway that has neither /r/ni nor /ni/api
      const named = await runOn(html, `/ni/maya.ltc/${page}`);
      for (const { byId } of [plain, named]) {
        for (const box of ['entries', 'updated']) {
          if (byId.has(box)) assert.equal(byId.get(box).hidden, true, `${name}/${page}: #${box} stays hidden`);
        }
      }
      assert.ok(named.asked.every((url) => url.startsWith('/r/ni/') || url.startsWith('/ni/api/')), `${name}/${page}`);
      assert.ok(named.asked.some((url) => url.startsWith('/r/ni/')) && named.asked.some((url) => url.startsWith('/ni/api/')),
        `${name}/${page}: the recursive endpoint, then the mirror's`);
    }
  }
});

test('where a mirror answers, the guestbook shows its entries, or that nobody signed yet', async () => {
  const html = text(loadTemplate('home')['guestbook.html'].body);
  const book = (entries) => ({ '/r/ni/guestbook/maya.ltc': { entries } });
  const signed = await runOn(html, '/ni/maya.ltc/guestbook.html', book([{ name: 'bob.ltc', message: 'hi' }, { name: null, message: 'yo' }]));
  const box = signed.byId.get('entries');
  assert.equal(box.hidden, false);
  assert.equal(box.children.length, 2);
  assert.equal(box.children[0].children[0].children[0].href, '/ni/bob.ltc/');
  const empty = await runOn(html, '/ni/maya.ltc/guestbook.html', book([]));
  assert.equal(empty.byId.get('entries').hidden, false);
  assert.equal(empty.byId.get('entries').children[0].textContent, 'Nobody has signed yet. Be the first!');
});

test('the home template keeps its anchors and its starfield', () => {
  const files = loadTemplate('home');
  assert.ok(text(files['about.html'].body).includes('id="links"'), 'about.html has an in-page anchor');
  assert.ok(text(files['css/style.css'].body).includes('background: #000033 url(../img/bg.gif)'));
});
