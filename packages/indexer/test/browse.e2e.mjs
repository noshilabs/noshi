// End to end on a regtest chain seeded by tools/seed-playground.mjs: what the browser asks, answered by our ord fork
// and by ni-indexer (indexing the same chain from block 0 through the fork's ord API), compared answer for answer:
// guestbooks (two under their owner's rules), the feed page by page, webrings by id and number with their sites and
// join requests, ring links, sites and the names pointing at them, random sites, search by names, titles and words,
// missing pages and visit counts.
//
//   NI_REGTEST_FORK=<the fork's URL> NI_SEED_MANIFEST=<seed-playground.mjs --out file> node --test test/browse.e2e.mjs
//
// Skipped unless both are set. The two indexes differ on purpose in one rule, which registration of a name wins
// (README, Rules), and the chain has other tests' names; so names are compared only among the seeded ones.

import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeOrd, openDb, makeSync, makeResolver, makeHits, serve } from '../src/index.js';

const { NI_REGTEST_FORK: FORK, NI_SEED_MANIFEST: MANIFEST } = process.env;

function request(base, path, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(base + path, { method, headers }, async (res) => {
      const chunks = [];
      for await (const chunk of res) chunks.push(chunk);
      const text = Buffer.concat(chunks).toString();
      resolve({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) });
    });
    req.on('error', reject);
    req.end();
  });
}

describe('the browser\'s answers, from our ord fork and ni-indexer', { skip: !(FORK && MANIFEST) &&
  'set NI_REGTEST_FORK and NI_SEED_MANIFEST' }, () => {
  const seed = MANIFEST && JSON.parse(readFileSync(MANIFEST, 'utf8'));
  const dir = mkdtempSync(join(tmpdir(), 'ni-browse-e2e-'));
  const report = {};
  const seeded = (name) => typeof name === 'string' && name.endsWith(`.${seed.tld}`);
  let ord;
  let db;
  let server;
  let indexer;
  const both = async (path, opts) => [await request(FORK, path, opts), await request(indexer, path, opts)];
  const json = async (path) => {
    const [a, b] = await both(path);
    assert.equal(a.status, 200, `fork ${path}: ${a.text}`);
    assert.equal(b.status, 200, `indexer ${path}: ${b.text}`);
    return [a.json(), b.json()];
  };

  before(async () => {
    ord = makeOrd(FORK);
    db = openDb(join(dir, 'index.db'));
    const t0 = performance.now();
    const sync = makeSync({ ord, db, chain: 'regtest', start: 0 });
    await sync.run({ once: true });
    report.index = { seconds: +((performance.now() - t0) / 1000).toFixed(1), height: db.tip().height, ...db.counts() };
    server = await serve({ db, ord, resolver: makeResolver({ db, ord }), chain: 'regtest', start: 0,
      hits: makeHits() }, { port: 0 });
    indexer = `http://127.0.0.1:${server.address().port}`;
  });

  after(() => {
    server?.closeAllConnections();
    server?.close();
    ord?.close();
    db?.close();
    rmSync(dir, { recursive: true, force: true });
    console.log(JSON.stringify({ e2e: report }));
  });

  test('status: the same height, and the same sites, rings, signs and ops', async () => {
    const [fork, ni] = await json('/ni/api/status');
    assert.equal(fork.height, ni.height, 'both at the tip (nothing mined meanwhile)');
    for (const key of ['sites', 'rings', 'signs', 'ops']) assert.equal(fork[key], ni[key], key);
    assert.ok(fork.sites >= Object.keys(seed.sites).length);
    assert.ok(fork.rings >= Object.keys(seed.rings).length);
    assert.ok(fork.signs >= seed.signs.length);
    report.status = fork;
  });

  test('guestbooks: every seeded site\'s, the same in both, with the names that signed and its owner\'s rules',
    async () => {
    let entries = 0;
    for (const [name, site] of Object.entries(seed.sites)) {
      const [fork, ni] = await json(`/ni/api/guestbook/${name}?limit=1000`);
      assert.deepEqual(fork, ni, name);
      assert.equal(fork.site, site.root);
      const rules = seed.rules?.[name] ?? { id: null, signers: 'anyone', hide: [] };
      assert.deepEqual(fork.rules, rules, name);
      const signs = seed.signs.filter((s) => s.site === name);
      const shown = signs.filter((s) => (rules.signers === 'anyone' || s.from !== null) && !rules.hide.includes(s.id));
      assert.deepEqual([fork.count, fork.hidden], [shown.length, signs.length - shown.length], name);
      for (const sign of signs) {
        const entry = fork.entries.find((e) => e.id === sign.id);
        assert.equal(Boolean(entry), shown.includes(sign), `${sign.id} in ${name}`);
        if (!entry) continue;
        assert.equal(entry.name, sign.from, sign.id);
        assert.equal(entry.message, sign.message);
        assert.ok(entry.time > 1_600_000_000);
      }
      entries += fork.entries.length;
      // a page at a time
      const [a, b] = await json(`/r/ni/guestbook/${site.root}?limit=1`);
      assert.deepEqual(a, b);
      if (fork.count > 1) assert.equal(a.more, true);
    }
    report.guestbook_entries = entries;
    report.guestbook_rules = Object.keys(seed.rules ?? {}).length;
    assert.ok(report.guestbook_rules >= 1, 'the seed has an owner\'s rules');
  });

  test('the feed: new sites, versions and rings, item for item', async () => {
    const [fork, ni] = await json('/ni/api/new?limit=200');
    const strip = (item) => ({ ...item, names: item.names?.filter(seeded) });
    assert.deepEqual(fork.items.map(strip), ni.items.map(strip));
    const ours = fork.items.filter((i) => Object.values(seed.sites).some((s) => s.versions.includes(i.id)) ||
      Object.values(seed.rings).includes(i.ring));
    const versions = Object.values(seed.sites).reduce((n, s) => n + s.versions.length, 0);
    assert.equal(ours.filter((i) => i.kind !== 'ring').length, versions);
    assert.equal(ours.filter((i) => i.kind === 'site').length, Object.keys(seed.sites).length);
    assert.ok(ours.filter((i) => i.kind !== 'ring').every((i) => i.title && i.names.some(seeded)));
    const [page, page2] = await json(`/ni/api/new?limit=5&before=${fork.items[4].id}`);
    assert.deepEqual(page.items[0], fork.items[5]);
    assert.deepEqual(page, page2);
    // by height, as ni-core pages it: everything below the height, newest first
    const height = fork.items[Math.min(10, fork.items.length - 1)].height;
    const [byHeight, byHeight2] = await json(`/ni/api/new?limit=200&before=${height}`);
    assert.deepEqual(byHeight.items.map(strip), byHeight2.items.map(strip));
    const below = fork.items.filter((i) => i.height < height).map((i) => i.id);
    assert.deepEqual(byHeight.items.map((i) => i.id).slice(0, below.length), below);
    report.feed = { items: fork.items.length, seeded: ours.length, first: fork.items[0]?.kind };
  });

  test('webrings: the list page by page, each ring by id and number, each site\'s rings, and the ring links',
    async () => {
    const [fork, ni] = await json('/ni/api/rings?limit=1000');
    for (const id of Object.values(seed.rings)) {
      assert.deepEqual(fork.rings.find((r) => r.id === id), ni.rings.find((r) => r.id === id), id);
      const [a, b] = await json(`/ni/api/ring/${id}`);
      assert.deepEqual(a, b, id);
      assert.ok(a.sites.every((s) => s.listed), `every member of ${a.title} lists it back`);
      assert.deepEqual(a.members.map((m) => m.name), a.sites.map((s) => s.member));
      assert.ok(a.members.every((m) => m.title), a.title);
      assert.deepEqual(a.asking, [], `nobody asks to join ${a.title}`);
      const [c, d] = await json(`/ni/api/ring/${a.number}`);
      assert.deepEqual(c, a, `${a.title} by number`);
      assert.deepEqual(d, a, `${a.title} by number, on the indexer`);
    }
    // a page at a time, by id and by number
    const [first, first2] = await json('/ni/api/rings?limit=2');
    assert.deepEqual(first, first2);
    for (const before of [first.rings[1].id, first.rings[1].number]) {
      const [next, next2] = await json(`/ni/api/rings?limit=2&before=${before}`);
      assert.deepEqual(next, next2);
      assert.deepEqual(next.rings[0], fork.rings[2]);
    }
    for (const [name, site] of Object.entries(seed.sites)) {
      const [a, b] = await json(`/ni/api/site/${site.root}/rings`);
      assert.deepEqual(a, b, name);
      assert.deepEqual(a.rings.map((r) => r.id), site.rings);
      assert.ok(a.rings.every((r) => r.member && r.prev && r.next && Number.isInteger(r.number)), name);
      const ring = a.rings[0];
      for (const which of ['next', 'prev']) {
        for (const at of [ring.id, ring.number]) {
          const [x, y] = await both(`/ni/ring/${at}/${which}?from=${name}`);
          assert.equal(x.status, 302);
          assert.equal(x.headers.location, y.headers.location);
          assert.equal(x.headers.location, `/ni/${ring[which]}/`);
        }
      }
      const [info, info2] = await json(`/ni/api/site/${site.root}`);
      assert.deepEqual(info, info2, name);
      assert.ok(info.names.includes(name), name);
    }
    const list = await both(`/ni/ring/${Object.values(seed.rings)[0]}/list`);
    assert.equal(list[0].status, 200);
    assert.equal(list[0].text.match(/<li>/g).length, list[1].text.match(/<li>/g).length);
    report.rings = Object.keys(seed.rings).length;
  });

  test('random: a site with a version and a name, in both; /ni/random goes there', async () => {
    for (const base of [FORK, indexer]) {
      for (let i = 0; i < 5; i++) {
        const r = (await request(base, '/ni/api/random')).json();
        const site = (await request(base, `/ni/api/site/${r.site}`)).json();
        assert.equal(site.version.number, r.version);
        assert.ok(r.names.includes(r.name));
      }
      const go = await request(base, '/ni/random');
      assert.equal(go.status, 302);
      assert.match(go.headers.location, /^\/ni\/[^/]+\/$/);
    }
    const all = Object.keys(seed.sites);
    const [a] = await json(`/ni/api/random?not=${all.slice(1).join(',')}`);
    assert.ok(a.site);
  });

  test('search: names, titles, words and rings, the same in both', async () => {
    const keep = (r) => ({ ...r, names: r.names.filter((n) => seeded(n.name)),
      sites: r.sites.filter((s) => s.names.some(seeded)).map((s) => ({ ...s, names: s.names.filter(seeded) })) });
    const [byTld, byTld2] = await json(`/ni/api/search?q=.${seed.tld}&limit=100`);
    assert.deepEqual(keep(byTld), keep(byTld2));
    assert.equal(byTld.names.length, Object.keys(seed.sites).length);
    const [byTitle, byTitle2] = await json('/ni/api/search?q=Observatory');
    assert.deepEqual(keep(byTitle), keep(byTitle2));
    assert.ok(byTitle.sites.some((s) => s.names.includes(`stardust.${seed.tld}`) && s.match === 'title'));
    // words of a description, and of keywords
    const [byWords, byWords2] = await json('/ni/api/search?q=cooking');
    assert.deepEqual(keep(byWords), keep(byWords2));
    const recipes = byWords.sites.find((s) => s.names.includes(`grandmaruth.${seed.tld}`));
    assert.equal(recipes?.match, 'description');
    for (const q of ['chess', 'cats', 'video+games', 'cook+pie', 'zzzz']) {
      const [a, b] = await json(`/ni/api/search?q=${q}`);
      assert.deepEqual(keep(a), keep(b), q);
    }
    const [byRing, byRing2] = await json('/ni/api/search?q=area+51');
    assert.deepEqual(byRing.rings.filter((r) => Object.values(seed.rings).includes(r.id)),
      byRing2.rings.filter((r) => Object.values(seed.rings).includes(r.id)));
    report.search = { names: byTld.names.length, sites: byTitle.sites.length, words: byWords.sites.length,
      rings: byRing.rings.length };
  });

  test('missing pages say why, the same in both', async () => {
    const free = `nobody${Date.now() % 1e6}.${seed.tld}`;
    const first = Object.keys(seed.sites)[0];
    for (const [path, status] of [[`/ni/${free}/`, 'free'], [`/ni/${first}/nope.html`, 'no-file'],
      [`/ni/${first}@99/`, 'no-version'], ['/ni/nonsense/', 'not-a-name']]) {
      const [a, b] = await both(path);
      for (const r of [a, b]) {
        assert.equal(r.status, 404, path);
        assert.match(r.text, new RegExp(`<meta name="ni-status" content="${status}">`), path);
      }
    }
  });

  test('visits: a browser\'s navigations counted alike, the app\'s fetches not at all', async () => {
    // one address adds at most 3 visitors to a site a day: a site nobody visited today, so runs can repeat
    let name;
    for (const seeded of Object.keys(seed.sites).reverse()) {
      if ((await request(FORK, `/ni/api/hits/${seeded}`)).json().today.visitors === 0) {
        name = seeded;
        break;
      }
    }
    assert.ok(name, 'a seeded site nobody visited today');
    const nav = { 'Sec-Fetch-Dest': 'document', 'User-Agent': `e2e-${Date.now()}` };
    const before = await json(`/ni/api/hits/${name}`);
    await both(`/ni/${name}/`, { headers: nav });
    await both(`/ni/${name}/`, { headers: nav }); // a reload at once
    await both(`/ni/${name}/about.html`);          // the app, or a script: no Sec-Fetch-Dest
    const [a, b] = await json(`/ni/api/hits/${name}`);
    assert.equal(a.views - before[0].views, 1);
    assert.equal(b.views - before[1].views, 1);
    assert.equal(a.visitors - before[0].visitors, 1);
    assert.deepEqual([a.site, a.name], [b.site, b.name]);
    const posted = await both(`/ni/api/hits/${name}`, { method: 'POST', headers: { 'User-Agent': 'ni-app-opted-in' } });
    assert.equal(posted[0].json().views, a.views + 1);
    assert.equal(posted[1].json().views, b.views + 1);
    // a page of another origin can't report a visit
    const foreign = await both(`/ni/api/hits/${name}`, { method: 'POST',
      headers: { 'User-Agent': 'ni-app-opted-in', Origin: 'https://elsewhere.example' } });
    assert.deepEqual(foreign.map((r) => r.status), [403, 403]);
    // an inscription that is no one's site is served, and not counted
    const sign = seed.signs[0].id;
    await both(`/ni/${sign}/`, { headers: nav });
    const [x, y] = await json(`/ni/api/hits/${sign}`);
    assert.deepEqual([x.views, y.views], [0, 0]);
    report.hits = { fork: posted[0].json(), indexer: posted[1].json() };
  });
});
