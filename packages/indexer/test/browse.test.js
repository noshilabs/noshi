// What the browser asks of the index, against a fake ord: guestbooks, the feed, webrings and their links, random
// sites, search, the pages that say why nothing is there, visit counts and site hosts. The same chain and the same
// answers as our ord fork's tests (packages/ord/ord/src/index/ni/tests.rs, browse()).

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeOrd, ins, blockTime } from './fake-ord.js';
import {
  makeOrd, openDb, makeSync, makeResolver, makeBrowser, makeHits, network, parseSitesDomain, serve, htmlTitle,
  pageText, searchWords, BadCursor, SANDBOX_CSP,
} from '../src/index.js';
import { matched, wordsOf } from '../src/text.js';

const name = (n, extra = {}) => ins({ op: { p: 'ni', op: 'name', name: n }, ...extra });

// 2 alice.ltc   3 bob.ltc   4 the root   5 version 1   6 alice.ltc → the root   7 a ring of alice.ltc and bob.ltc
// 8 version 2, in the ring   9 bob.ltc signs   10 an anonymous sign   11 a sign claiming alice.ltc
// 12 the rules: the anonymous sign hidden   13 the ring now only alice.ltc
function buildChain() {
  const alice = name('alice.ltc');
  const bob = name('bob.ltc');
  const site = ins({ body: '<!doctype html><title>Alice&apos;s  Aquarium</title><h1>Fish!</h1>' });
  const commit = (message, rings) => ({ p: 'ni', op: 'commit', tree: { 'index.html': site.id }, message,
    ...(rings ? { rings } : {}) });
  const v1 = ins({ parents: [site.id], op: commit('first') });
  const set = ins({ parents: [alice.id], op: { p: 'ni', op: 'set', site: site.id } });
  const ring = ins({ op: { p: 'ni', op: 'ring', title: 'Fish Tanks', members: ['alice.ltc', 'bob.ltc'] } });
  const v2 = ins({ parents: [site.id], op: commit('second', [ring.id]) });
  const sign = (extra, message) => ({ p: 'ni', op: 'sign', site: site.id, ...extra, message });
  const named = ins({ parents: [bob.id], op: sign({ name: 'bob.ltc' }, 'Hi Alice!') });
  const anonymous = ins({ op: sign({}, 'Nice fish') });
  const fake = ins({ op: sign({ name: 'alice.ltc' }, 'I am Alice') });
  const rules = ins({ parents: [site.id], op: { p: 'ni', op: 'guestbook', hide: [anonymous.id] } });
  const update = ins({ parents: [ring.id], op: { p: 'ni', op: 'ring', title: 'Fish Tanks 2', members: ['alice.ltc'] } });
  const blocks = [[], [], [alice], [bob], [site], [v1], [set], [ring], [v2], [named], [anonymous], [fake], [rules],
    [update]];
  return { blocks, alice, bob, site, v1, v2, ring, update, named, anonymous, fake, rules };
}

const c = buildChain();
let fake;
let ord;
let db;
let browser;
const servers = [];

async function start(opts = {}) {
  const server = await serve({ db, ord, resolver: makeResolver({ db, ord }), chain: 'regtest', start: 0, ...opts },
    { port: 0 });
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  // node:http, not fetch: fetch won't send a Host header of our choosing
  const get = (path, { method = 'GET', headers = {} } = {}) => new Promise((resolve, reject) => {
    const req = http.request(base + path, { method, headers }, async (res) => {
      const chunks = [];
      for await (const chunk of res) chunks.push(chunk);
      const text = Buffer.concat(chunks).toString();
      resolve({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) });
    });
    req.on('error', reject);
    req.end();
  });
  get.base = base;
  return get;
}

before(async () => {
  fake = await fakeOrd(c.blocks);
  ord = makeOrd(fake.url);
  db = openDb(':memory:');
  await makeSync({ ord, db, chain: 'regtest', start: 0 }).run({ once: true });
  browser = makeBrowser({ db, ord, resolver: makeResolver({ db, ord }) });
});
after(async () => {
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
  ord.close();
  await fake.close();
});

test('status counts sites, rings and signs', () => {
  assert.deepEqual(db.counts(), { ops: 11, names: 2, sites: 1, rings: 1, signs: 3 });
});

test('a guestbook as its rules leave it', async () => {
  const book = await browser.guestbook('Alice.ltc');
  assert.equal(book.site, c.site.id);
  assert.equal(book.name, 'alice.ltc');
  assert.deepEqual(book.rules, { id: c.rules.id, signers: 'anyone', hide: [c.anonymous.id] });
  // newest first; a name counts only from a child of its winning registration
  assert.deepEqual(book.entries, [
    { id: c.fake.id, height: 11, time: blockTime(11), name: null, message: 'I am Alice' },
    { id: c.named.id, height: 9, time: blockTime(9), name: 'bob.ltc', message: 'Hi Alice!' },
  ]);
  assert.deepEqual([book.count, book.hidden, book.more], [2, 1, false]);

  const page = await browser.guestbook(c.site.id, { limit: 1 });
  assert.equal(page.name, null);
  assert.deepEqual([page.entries[0].id, page.more], [c.fake.id, true]);
  const next = await browser.guestbook(c.site.id, { limit: 1, before: c.fake.id });
  assert.deepEqual([next.entries[0].id, next.more], [c.named.id, false]);
  await assert.rejects(browser.guestbook('alice.ltc', { before: c.bob.id }), BadCursor);
  assert.equal(await browser.guestbook('bob.ltc'), null);
  assert.equal(await browser.guestbook(`${'1'.repeat(64)}i0`), null);
  const empty = await browser.guestbook(c.bob.id);
  assert.deepEqual([empty.entries.length, empty.count], [0, 0]);
});

// Every rule the owner has, on a chain of its own: names only, a name hidden, a sign from a registration that lost,
// rules from someone who doesn't hold the root, and the defaults put back
test('a guestbook\'s rules: names only, names hidden, and only the root\'s own', async () => {
  const alice = name('alice.ltc');
  const late = name('alice.ltc');
  const bob = name('bob.ltc');
  const site = ins({ body: '<title>Rules</title>' });
  const v1 = ins({ parents: [site.id], op: { p: 'ni', op: 'commit', tree: { 'index.html': site.id } } });
  const set = ins({ parents: [alice.id], op: { p: 'ni', op: 'set', site: site.id } });
  const sign = (parents, extra, message) => ins({ parents, op: { p: 'ni', op: 'sign', site: site.id, ...extra,
    message } });
  const lost = sign([late.id], { name: 'alice.ltc' }, 'from the registration that lost');
  const proved = sign([bob.id], { name: 'bob.ltc' }, 'bob, proved');
  const anonymous = sign([], {}, 'nobody in particular');
  const second = sign([late.id, bob.id], { name: 'bob.ltc' }, 'bob, from his second parent');
  const notOwner = ins({ op: { p: 'ni', op: 'guestbook', signers: 'nobody' } });
  const rules = ins({ parents: [site.id], op: { p: 'ni', op: 'guestbook', hide: ['bob.ltc'], signers: 'names' } });
  const chain = await fakeOrd([[], [alice], [late], [bob], [site], [v1], [set], [lost], [proved], [anonymous],
    [second], [notOwner], [rules]]);
  const client = makeOrd(chain.url);
  try {
    const index = openDb(':memory:');
    const sync = () => makeSync({ ord: client, db: index, chain: 'regtest', start: 0 }).run({ once: true });
    await sync();
    const own = makeBrowser({ db: index, ord: client, resolver: makeResolver({ db: index, ord: client }) });
    const closed = await own.guestbook('alice.ltc');
    assert.deepEqual(closed.rules, { id: rules.id, signers: 'names', hide: ['bob.ltc'] });
    assert.deepEqual([closed.entries, closed.count, closed.hidden], [[], 0, 4]);

    chain.add([ins({ parents: [site.id], op: { p: 'ni', op: 'guestbook' } })]);
    await sync();
    const open = await own.guestbook('alice.ltc');
    assert.equal(open.rules.signers, 'anyone');
    assert.deepEqual([open.count, open.hidden], [4, 0]);
    assert.deepEqual(open.entries.map((e) => [e.id, e.name]), [[second.id, 'bob.ltc'], [anonymous.id, null],
      [proved.id, 'bob.ltc'], [lost.id, null]]);

    // closed: nobody's sign counts
    chain.add([ins({ parents: [site.id], op: { p: 'ni', op: 'guestbook', signers: 'nobody' } })]);
    await sync();
    const shut = await own.guestbook(site.id);
    assert.deepEqual([shut.rules.signers, shut.entries, shut.count, shut.hidden], ['nobody', [], 0, 4]);
  } finally {
    client.close();
    await chain.close();
  }
});

test('the feed, newest first', async () => {
  const feed = await browser.feed();
  assert.deepEqual(feed.items.map((i) => [i.kind, i.id]), [['ring', c.update.id], ['version', c.v2.id],
    ['ring', c.ring.id], ['site', c.v1.id]]);
  assert.deepEqual(feed.items[0], { kind: 'ring', id: c.update.id, height: 13, time: blockTime(13), ring: c.ring.id,
    update: true, title: 'Fish Tanks 2', members: 1 });
  assert.deepEqual(feed.items[1], { kind: 'version', id: c.v2.id, height: 8, time: blockTime(8), site: c.site.id,
    version: 2, message: 'second', names: ['alice.ltc'], title: "Alice's Aquarium" });
  assert.equal(feed.more, false);
  const page = await browser.feed({ limit: 2 });
  assert.deepEqual([page.items.length, page.more], [2, true]);
  const older = await browser.feed({ limit: 2, before: c.v2.id });
  assert.deepEqual([older.items.length, older.more], [2, false]);
  assert.equal((await browser.feed({ before: '7' })).items.length, 1);
  await assert.rejects(browser.feed({ before: 'x' }), BadCursor);
  // an inscription that isn't an op isn't an item
  await assert.rejects(browser.feed({ before: c.site.id }), BadCursor);
  // the feed reads its own index backwards: no sort of every commit and ring below the cursor
  const plan = db.plan('feed').join('\n');
  assert.match(plan, /USING INDEX ops_feed/);
  assert.doesNotMatch(plan, /TEMP B-TREE/);
  assert.doesNotMatch(db.plan('shownBelow').join('\n'), /TEMP B-TREE/);
});

test('rings and a site\'s neighbors', async () => {
  assert.deepEqual(browser.rings(), { rings: [{ id: c.ring.id, number: 5, height: 7, title: 'Fish Tanks 2',
    members: 1, updated: 13 }], more: false });
  assert.deepEqual(browser.rings({ before: '5' }), { rings: [], more: false });
  assert.deepEqual(browser.rings({ limit: 1 }).more, false);
  for (const bad of ['x', '-0x1', c.site.id]) assert.throws(() => browser.rings({ before: bad }), BadCursor);
  assert.deepEqual(await browser.siteRings(c.site.id), { site: c.site.id, rings: [{ id: c.ring.id, number: 5,
    title: 'Fish Tanks 2', members: 1, member: true, prev: 'alice.ltc', next: 'alice.ltc' }] });
  assert.equal(await browser.siteRings(c.bob.id), null);
  const { live } = await browser.ringLive('5');
  assert.equal(live.length, 1);
  assert.equal(browser.ringPosition(live, 'ALICE.ltc'), 0);
  assert.equal(browser.ringPosition(live, c.site.id), 0);
  assert.equal(browser.ringPosition(live, 'bob.ltc'), -1);
});

test('random sites and search', async () => {
  assert.deepEqual(await browser.random(), { site: c.site.id, name: 'alice.ltc', names: ['alice.ltc'], version: 2,
    height: 8 });
  assert.equal(await browser.random(['alice.ltc']), null);
  assert.equal(await browser.random([c.site.id]), null);
  const ali = await browser.search('ali');
  assert.deepEqual(ali.names, [{ name: 'alice.ltc', site: c.site.id }]);
  assert.deepEqual(ali.sites, [{ site: c.site.id, names: ['alice.ltc'], title: "Alice's Aquarium", description: null,
    version: 2, match: 'title' }]);
  assert.deepEqual((await browser.search('ob')).names, [{ name: 'bob.ltc', site: null }]);
  assert.deepEqual((await browser.search('aqua')).names, []);
  assert.deepEqual((await browser.search('fish')).rings, [{ id: c.ring.id, number: 5, title: 'Fish Tanks 2',
    members: 1 }]);
  assert.equal(searchWords('  Pixel '), 'pixel');
  assert.equal(searchWords(' '), null);
  assert.equal(searchWords('a'.repeat(65)), null);
});

test('what a missing page is', async () => {
  assert.deepEqual(await browser.missing('carol.ltc', {}), { kind: 'free', name: 'carol.ltc' });
  assert.deepEqual(await browser.missing('bob.ltc', {}), { kind: 'no-site', name: 'bob.ltc', owner: 'rltc1qowner',
    height: 3 });
  assert.deepEqual(await browser.missing('alice.ltc', { v: 9 }), { kind: 'no-version' });
  assert.deepEqual(await browser.missing('alice.ltc', {}), { kind: 'no-file' });
  assert.deepEqual(await browser.missing('nonsense', {}), { kind: 'not-a-name' });
  assert.deepEqual(await browser.missing(`${'1'.repeat(64)}i0`, {}), { kind: 'unknown' });
});

// The same page and the same words as the fork's tests (browse.rs, descriptions_and_keywords and
// search_reads_titles_then_words)
test('descriptions and keywords as our ord fork reads them', () => {
  const text = (body) => pageText('text/html', new TextEncoder().encode(body));
  const page = text("<head><META CONTENT='Pies &amp; dumplings,\n  from my kitchen' Name=Description>" +
    '<meta name="keywords" content="recipes, cooking"><meta name=description content=second></head>');
  assert.deepEqual(page, { title: null, description: 'Pies & dumplings, from my kitchen',
    keywords: 'recipes, cooking' });
  const tricky = text('<metadata name=description content=no><meta name=keywords name=description content="a > b" ' +
    'content=c/>');
  assert.deepEqual([tricky.description, tricky.keywords], [null, 'a > b']);
  assert.equal(text('<meta name="description" content="   "><meta name=description content=x>').description, null);
  assert.equal([...text(`<meta name=description content="${'é'.repeat(300)}">`).description].length, 256);
  assert.deepEqual(pageText('text/plain', new TextEncoder().encode('<meta name=description content=x>')),
    { title: null, description: null, keywords: null });
  const ruth = { title: "Grandma Ruth's Recipes", description: 'Home cooking: pies, dumplings & the cookies',
    keywords: 'baking, family-dinner' };
  const find = (q) => matched(ruth, q, wordsOf(q));
  assert.deepEqual(["ruth's rec", 'cooking', 'cook pie', 'dinner', 'ooking', 'cooking baking', '--'].map(find),
    ['title', 'description', 'description', 'keywords', null, null, null]);
  assert.deepEqual(wordsOf('Café, NI-browser 2.0'), ['café', 'ni', 'browser', '2', '0']);
});

test('a ring\'s sites and join requests, and search by words', async () => {
  const alice = name('alice.ltc');
  const site = ins({ body: '<title>Ruth</title><meta name="description" content="Home cooking &amp; pies">' +
    "<meta name=keywords content='recipes, baking'>" });
  const commit = (root, rings) => ins({ parents: [root.id], op: { p: 'ni', op: 'commit',
    tree: { 'index.html': root.id }, ...(rings ? { rings } : {}) } });
  const set = ins({ parents: [alice.id], op: { p: 'ni', op: 'set', site: site.id } });
  const ring = ins({ op: { p: 'ni', op: 'ring', title: 'Kitchen', members: ['alice.ltc'] } });
  const other = ins({ body: '<title>Second</title>' });
  const chain = await fakeOrd([[], [alice], [site], [commit(site)], [set], [ring], [commit(site, [ring.id])], [other],
    [commit(other, [ring.id])], [commit(other, [ring.id])]]);
  const client = makeOrd(chain.url);
  try {
    const index = openDb(':memory:');
    const sync = () => makeSync({ ord: client, db: index, chain: 'regtest', start: 0 }).run({ once: true });
    await sync();
    const own = makeBrowser({ db: index, ord: client, resolver: makeResolver({ db: index, ord: client }) });
    const r = await own.ring(ring.id);
    assert.deepEqual([r.title, r.updated, r.update], ['Kitchen', 5, null]);
    assert.deepEqual(r.members, [{ site: site.id, name: 'alice.ltc', title: 'Ruth' }]);
    // asking since its first version that lists the ring, however many versions after it do
    assert.deepEqual(r.asking, [{ site: other.id, name: null, title: 'Second', since: 8 }]);
    assert.deepEqual(r.sites, [{ member: 'alice.ltc', site: site.id, listed: true }]);
    assert.equal((await own.ring(String(r.number))).id, ring.id);
    assert.deepEqual((await own.search('cooking')).sites, [{ site: site.id, names: ['alice.ltc'], title: 'Ruth',
      description: 'Home cooking & pies', version: 2, match: 'description' }]);
    assert.equal((await own.search('bak')).sites[0].match, 'keywords');
    assert.equal((await own.search('ruth')).sites[0].match, 'title');
    chain.add([commit(other)]);
    await sync();
    assert.deepEqual((await own.ring(ring.id)).asking, []);
  } finally {
    client.close();
    await chain.close();
  }
});

test('titles as our ord fork reads them', () => {
  const t = (body) => htmlTitle('text/html;charset=utf-8', new TextEncoder().encode(body));
  assert.equal(t("<html><head><TITLE>Bob's  Bait\n Shop</title>"), "Bob's Bait Shop");
  assert.equal(t('<title lang=en>Fish &amp; Chips &#38; &#x26; &lt;3&nbsp;!</title>'), 'Fish & Chips & & <3 !');
  assert.equal(t('<titles>no</titles><title>yes</title>'), 'yes');
  assert.equal(t('<title>&#0; &#xD800; &AMP; &bogus;</title>'), '&#0; &#xD800; &AMP; &bogus;');
  assert.equal(t('<title>a‮b\u0007c</title>'), 'a b c');
  assert.equal(t('<title>   </title>'), null);
  assert.equal(t('<title>never closed'), null);
  assert.equal(t(`<title>${'a'.repeat(127)} b</title>`), 'a'.repeat(127));
  assert.equal(htmlTitle('text/plain', new TextEncoder().encode('<title>x</title>')), null);
});

test('the gateway: the API, ring links and pages', async () => {
  const get = await start();
  const book = (await get('/ni/api/guestbook/alice.ltc?limit=1')).json();
  assert.deepEqual([book.entries[0].id, book.more], [c.fake.id, true]);
  assert.equal((await get(`/r/ni/guestbook/${c.site.id}?before=${c.fake.id}`)).json().entries[0].id, c.named.id);
  // what the templates ask for themselves: a name's site, and a version's block
  assert.equal((await get('/r/ni/name/alice.ltc')).json().set.site, c.site.id);
  assert.deepEqual((await get(`/r/ni/site/${c.site.id}?v=1`)).json(), (await get(`/ni/api/site/${c.site.id}?v=1`)).json());
  assert.equal((await get(`/r/ni/site/${c.site.id}?v=0`)).status, 400);
  assert.equal((await get('/ni/api/guestbook/alice.ltc?limit=0')).status, 400);
  assert.equal((await get('/ni/api/guestbook/alice.ltc?before=x')).status, 400);
  assert.equal((await get('/ni/api/guestbook/bob.ltc')).status, 404);
  assert.equal((await get('/ni/api/new?limit=1')).json().more, true);
  assert.equal((await get('/ni/api/new?before=nope')).status, 400);
  assert.equal((await get('/ni/api/rings')).json().rings[0].id, c.ring.id);
  assert.deepEqual((await get('/ni/api/rings?limit=1')).json().more, false);
  assert.deepEqual((await get('/ni/api/rings?before=5')).json(), { rings: [], more: false });
  assert.equal((await get('/ni/api/rings?before=x')).status, 400);
  assert.equal((await get('/ni/api/ring/5')).json().id, c.ring.id);
  assert.deepEqual((await get(`/ni/api/site/${c.site.id}`)).json().names, ['alice.ltc']);
  assert.equal((await get(`/ni/api/site/${c.site.id}/rings`)).json().rings[0].member, true);
  assert.equal((await get('/ni/api/random?not=bob.ltc')).json().name, 'alice.ltc');
  assert.equal((await get('/ni/api/random?not=alice.ltc')).status, 404);
  assert.equal((await get('/ni/api/search?q=+Aquarium+')).json().sites[0].site, c.site.id);
  assert.equal((await get('/ni/api/search?q=')).status, 400);

  for (const which of ['next', 'prev', 'random']) {
    for (const ring of [c.ring.id, '5']) {
      const r = await get(`/ni/ring/${ring}/${which}?from=alice.ltc`);
      assert.equal(r.status, 302, which);
      assert.equal(r.headers.location, '/ni/alice.ltc/');
    }
  }
  const list = await get(`/ni/ring/${c.ring.id}/list`);
  assert.match(list.text, /<li><a href="\/ni\/alice\.ltc\/">alice\.ltc<\/a><\/li>/);
  assert.match(list.text, /The Fish Tanks 2 webring/);
  assert.equal((await get(`/ni/ring/${c.site.id}/next`)).status, 404);
  assert.equal((await get('/ni/random')).headers.location, '/ni/alice.ltc/');

  for (const [path, status, says] of [['/ni/carol.ltc/', 'free', 'ni name register carol.ltc'],
    ['/ni/bob.ltc/', 'no-site', 'belongs to'], ['/ni/alice.ltc/nope.html', 'no-file', 'There&#39;s no page at'],
    ['/ni/alice.ltc@9/', 'no-version', 'alice.ltc has no version 9.']]) {
    const r = await get(path);
    assert.equal(r.status, 404, path);
    assert.match(r.text, new RegExp(`<meta name="ni-status" content="${status}">`), path);
    assert.ok(r.text.includes(says), path);
  }
});

test('visits count a browser\'s navigations', async () => {
  const get = await start({ hits: makeHits() });
  const visit = { 'Sec-Fetch-Dest': 'document', 'User-Agent': 'netscape' };
  // an inscription that is no one's site is served, and not counted
  assert.equal((await get(`/ni/${c.bob.id}/`, { headers: visit })).status, 200);
  assert.equal((await get(`/ni/api/hits/${c.bob.id}`)).json().views, 0);
  assert.equal((await get('/ni/alice.ltc/', { headers: visit })).status, 200);
  // not navigations: a script's fetch, a prefetch, the app's own requests; and a reload at once
  await get('/ni/alice.ltc/', { headers: { 'Sec-Fetch-Dest': 'empty' } });
  await get('/ni/alice.ltc/', { headers: { 'Sec-Fetch-Dest': 'document', 'Sec-Purpose': 'prefetch' } });
  await get('/ni/alice.ltc/');
  await get('/ni/alice.ltc/', { headers: visit });
  const hits = (await get('/ni/api/hits/alice.ltc')).json();
  assert.deepEqual({ ...hits, since: typeof hits.since }, { site: c.site.id, name: 'alice.ltc', views: 1, visitors: 1,
    today: { views: 1, visitors: 1 }, since: 'string' });
  // the app reports a visit only when its user opts in: POST; a page of another origin can't
  const post = (headers) => get('/ni/api/hits/alice.ltc', { method: 'POST', headers });
  for (const origin of ['https://evil.example', 'null', 'http://127.0.0.1:1']) {
    assert.equal((await post({ 'User-Agent': 'ni-app', Origin: origin })).status, 403, origin);
  }
  const posted = await post({ 'User-Agent': 'ni-app' });
  assert.equal(posted.json().visitors, 2);
  assert.equal((await post({ 'User-Agent': 'own page', Origin: get.base })).json().visitors, 3);
  assert.equal((await get(`/r/ni/hits/${c.site.id}`)).json().views, 3);
  assert.equal((await get('/ni/api/hits/carol.ltc')).status, 404);
  assert.equal((await (await start())('/ni/api/hits/alice.ltc')).status, 404);
});

test('a visitor counts once every ten seconds and at most a hundred times a day', () => {
  const hits = makeHits();
  const t0 = Date.parse('2026-10-31T10:00:00Z');
  assert.equal(hits.count('s', '10.0.0.1', 'firefox', t0), true);
  assert.equal(hits.count('s', '10.0.0.1', 'firefox', t0 + 5_000), false);
  assert.equal(hits.count('s', '10.0.0.1', 'firefox', t0 + 10_000), true);
  assert.equal(hits.count('s', '10.0.0.2', 'firefox', t0 + 11_000), true);
  assert.deepEqual(hits.get('s', t0 + 12_000), { views: 3, visitors: 2, today: { views: 3, visitors: 2 },
    since: '2026-10-31' });
  // the next day the same visitor is new again
  assert.equal(hits.count('s', '10.0.0.1', 'firefox', Date.parse('2026-11-01T00:00:01Z')), true);
  assert.deepEqual(hits.get('s', Date.parse('2026-11-01T08:00:00Z')).today, { views: 1, visitors: 1 });
  const capped = makeHits();
  let counted = 0;
  for (let i = 0; i < 150; i++) if (capped.count('s', 'a', '', t0 + i * 11_000)) counted++;
  assert.equal(counted, 100);
});

test('one address adds three visitors to a site a day, whatever it sends', () => {
  const hits = makeHits();
  const t0 = Date.parse('2026-10-31T10:00:00Z');
  let counted = 0;
  for (let i = 0; i < 5000; i++) if (hits.count('site-a', '203.0.113.7', `ua-${i}`, t0 + i)) counted++;
  assert.equal(counted, 3);
  assert.equal(hits.get('site-a', t0 + 5000).visitors, 3);
  // the three keep counting their views; another site has its own three
  assert.equal(hits.count('site-a', '203.0.113.7', 'ua-1', t0 + 20_000), true);
  assert.equal(hits.count('site-b', '203.0.113.7', 'ua-4', t0 + 20_001), true);
  // IPv6 counts by its /64; IPv4 written as IPv6 is IPv4
  const v6 = [['2001:db8:1:2::1', 'a'], ['2001:db8:1:2:ffff::9', 'b'], ['2001:db8:1:2::3', 'c'],
    ['2001:db8:1:2::4', 'd']];
  assert.deepEqual(v6.map(([address, agent]) => hits.count('site-c', address, agent, t0 + 30_000)),
    [true, true, true, false]);
  assert.equal(hits.count('site-c', '2001:db8:1:3::1', 'd', t0 + 30_000), true);
  assert.deepEqual(['::ffff:198.51.100.1', '198.51.100.1', '198.51.100.1', '::ffff:198.51.100.1']
    .map((address, i) => hits.count('site-d', address, `ua-${i}`, t0 + 30_000)), [true, true, true, false]);
  assert.deepEqual(['2001:DB8:0:0:1::5', '::ffff:10.1.2.3', '::1', '10.0.0.1', 'what'].map(network),
    ['2001:db8:0:0::/64', '10.1.2.3', '0:0:0:0::/64', '10.0.0.1', 'what']);
});

test('flooding one site never stops the counts of another', () => {
  const t0 = Date.parse('2026-10-31T10:00:00Z');
  const address = (i) => `10.${i >> 16}.${(i >> 8) & 255}.${i & 255}`;
  // past 100,000 new visitors a day the flooded site counts no one new; everyone else still counts
  const hits = makeHits();
  for (let i = 0; i < 100_010; i++) hits.count('site-a', address(i), 'flood', t0);
  assert.equal(hits.get('site-a', t0).today.visitors, 100_000);
  assert.equal(hits.count('site-b', '198.51.100.1', 'firefox', t0), true);
  // with little memory the older hashes go, and still nobody else's count stops
  const small = makeHits({ keep: 1000 });
  for (let i = 0; i < 5000; i++) small.count('site-a', address(i), 'flood', t0);
  assert.equal(small.count('site-b', '198.51.100.1', 'firefox', t0), true);
  assert.equal(small.get('site-b', t0).visitors, 1);
  assert.ok(small.kept().visitors <= 1000);
});

test('counts are saved off the request\'s way, whole, and without anyone in them', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ni-hits-'));
  try {
    const file = join(dir, 'hits.json');
    const hits = makeHits({ file });
    const t0 = Date.parse('2026-10-31T10:00:00Z');
    assert.equal(hits.count('s', '10.0.0.1', '', t0), true);
    assert.equal(existsSync(file), false);
    await hits.save();
    assert.equal(existsSync(`${file}.partial`), false);
    const text = readFileSync(file, 'utf8');
    assert.ok(!text.includes('10.0.0'), text);
    assert.equal(makeHits({ file }).get('s', t0).views, 1);
    hits.flush();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('site hosts give each name its own origin', async () => {
  const get = await start({ sites: parseSitesDomain('sites.test') });
  const alice = { Host: 'alice-ltc.sites.test' };
  const moved = await get('/ni/alice.ltc/about.html?x=1');
  assert.equal(moved.status, 302);
  assert.equal(moved.headers.location, 'https://alice-ltc.sites.test/about.html?x=1');
  assert.equal((await get('/ni/alice.ltc@1/')).status, 200);
  assert.equal((await get(`/ni/${c.site.id}/`)).status, 200);

  const home = await get('/', { headers: alice });
  assert.equal(home.status, 200);
  assert.equal(home.headers['content-security-policy'], "default-src 'self' 'unsafe-eval' 'unsafe-inline' data: blob:");
  assert.match(home.text, /Alice&apos;s/);
  // ord's recursion there, sandboxed: an inscription opened there gets an empty origin of its own
  for (const path of [`/content/${c.site.id}`, `/r/inscription/${c.site.id}`]) {
    const r = await get(path, { headers: alice });
    assert.equal(r.status, 200, path);
    assert.equal(r.headers['content-security-policy'], 'default-src https://alice-ltc.sites.test/content/ ' +
      `https://alice-ltc.sites.test/r/ 'unsafe-eval' 'unsafe-inline' data: blob:, ${SANDBOX_CSP}`, path);
  }
  assert.equal((await get('/ni/api/status', { headers: alice })).status, 200);
  assert.equal((await get('/ni/alice.ltc@1/', { headers: alice })).status, 200);
  const bob = await get('/ni/bob.ltc/guestbook.html', { headers: alice });
  assert.equal(bob.headers.location, 'https://bob-ltc.sites.test/guestbook.html');
  const blocks = await get('/blocks', { headers: alice });
  assert.equal(blocks.status, 404);
  assert.match(blocks.text, /content="no-file"/);
  assert.match((await get('/.ni/frame', { headers: alice })).text, /<iframe id="site" src="\/"/);
  assert.equal((await get('/', { headers: { Host: 'a-b-c.sites.test' } })).status, 404);
  assert.equal((await get(`/ni/ring/${c.ring.id}/next`)).headers.location, 'https://alice-ltc.sites.test/');
});
