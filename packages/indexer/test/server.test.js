// The /ni/* gateway over the fixture chain: the API, and files streamed from ord with its headers.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { fakeOrd } from './fake-ord.js';
import { buildChain, START, ALICE } from './fixture.js';
import { makeOrd, openDb, makeSync, makeResolver, serve, widenCsp } from '../src/index.js';

const c = buildChain();
let fake;
let ord;
let db;
let server;
let base;

// node:http, not fetch: the tests need the encoded bytes and both CSP headers as sent
function get(path, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(base + path, { method, headers }, async (res) => {
      const chunks = [];
      for await (const chunk of res) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      const csp = [];
      for (let i = 0; i < res.rawHeaders.length; i += 2) {
        if (res.rawHeaders[i].toLowerCase() === 'content-security-policy') csp.push(res.rawHeaders[i + 1]);
      }
      resolve({ status: res.statusCode, headers: res.headers, csp, body, text: body.toString(),
        json: () => JSON.parse(body.toString()) });
    });
    req.on('error', reject);
    req.end();
  });
}

before(async () => {
  fake = await fakeOrd(c.blocks);
  ord = makeOrd(fake.url);
  db = openDb(':memory:');
  await makeSync({ ord, db, chain: 'regtest', start: START }).run({ once: true });
  server = await serve({ db, ord, resolver: makeResolver({ db, ord }), chain: 'regtest', start: START }, { port: 0 });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.closeAllConnections();
  server.close();
  ord.close();
  await fake.close();
});

test('GET /ni/api/status', async () => {
  const r = await get('/ni/api/status');
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-type'], 'application/json');
  assert.deepEqual(r.json(), { chain: 'regtest', start: START, height: 5, ord_height: 5, ops: 12, names: 3, sites: 1,
    rings: 1, signs: 0 });
});

test('GET /ni/api/name/<name>: normalized; errors are JSON', async () => {
  const r = await get('/ni/api/name/%20ALICE.ltc');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json(), {
    name: 'alice.ltc',
    registration: { id: c.regA.id, number: 1, height: 2, owner: ALICE },
    set: { id: c.setA2.id, number: 20, height: 5, site: c.root.id, records: { ltc: ALICE } },
  });
  const missing = await get('/ni/api/name/nobody.ltc');
  assert.equal(missing.status, 404);
  assert.deepEqual(missing.json(), { error: 'name not registered' });
  assert.equal((await get('/ni/api/nope')).json().error, 'not found');
});

test('GET /ni/api/site/<root>[?v|?h]', async () => {
  const head = (await get(`/ni/api/site/${c.root.id}`)).json();
  assert.equal(head.version.id, c.commit2.id);
  assert.equal(head.version.number, 2);
  assert.equal(head.versions.length, 2);
  assert.equal((await get(`/ni/api/site/${c.root.id}?v=1`)).json().version.tree['about.html'], c.v1About.id);
  assert.equal((await get(`/ni/api/site/${c.root.id}?h=4`)).json().version.id, c.commit1.id);
  assert.equal((await get(`/ni/api/site/${c.root.id}?v=0`)).status, 400);
  assert.equal((await get(`/ni/api/site/${c.root.id}?v=9`)).status, 404);
  assert.equal((await get('/ni/api/site/xyz')).status, 404);
});

test('GET /ni/api/ring/<id> and /ni/api/owner/<address>', async () => {
  const ring = (await get(`/ni/api/ring/${c.ring.id}`)).json();
  assert.equal(ring.title, 'Ring 2');
  assert.deepEqual(ring.sites.map((s) => s.member), ['alice.ltc', 'nobody.ltc']);
  assert.deepEqual(ring.members.map((m) => m.site), [c.root.id]);
  assert.equal((await get(`/ni/api/ring/${ring.number}`)).json().id, c.ring.id);
  assert.equal((await get(`/ni/api/ring/${c.ringUpdate.id}`)).status, 404);
  const owner = (await get(`/ni/api/owner/${ALICE}`)).json();
  assert.deepEqual(owner.names.map((n) => n.name), ['alice.ltc', 'zip.ltc']);
  assert.deepEqual(owner.sites, [c.root.id]);
  assert.equal((await get('/ni/api/owner/bad!address')).status, 400);
});

test('/ni/<x> → 301 to /ni/<x>/, query kept', async () => {
  const r = await get('/ni/alice.ltc?a=1');
  assert.equal(r.status, 301);
  assert.equal(r.headers.location, '/ni/alice.ltc/?a=1');
  assert.equal((await get('/ni/alice.ltc@1')).headers.location, '/ni/alice.ltc@1/');
});

test('files: ord\'s content and headers, CSP widened to /ni/, HEAD revalidated by ETag', async () => {
  const r = await get('/ni/alice.ltc/');
  assert.equal(r.status, 200);
  assert.equal(r.text, '<a href="about.html">about</a>');
  assert.equal(r.headers['content-type'], 'text/html;charset=utf-8');
  assert.equal(r.headers['content-length'], String(r.body.length));
  assert.equal(r.csp.length, 2);
  assert.equal(r.csp[0], "default-src 'self' 'unsafe-eval' 'unsafe-inline' data: blob:");
  assert.match(r.csp[1], /^default-src \*:\*\/content\/ \*:\*\/ni\/ \*:\*\/blockheight /);
  // a name can point elsewhere later, so it is revalidated, not cached as immutable
  assert.equal(r.headers['cache-control'], 'no-cache');
  assert.equal(r.headers.etag, `W/"${c.v1Index.id}"`);
  const again = await get('/ni/alice.ltc/', { headers: { 'If-None-Match': r.headers.etag } });
  assert.equal(again.status, 304);

  assert.equal((await get('/ni/alice.ltc/about.html')).text, '<p>version two</p>');
  assert.equal((await get('/ni/alice.ltc@1/about.html')).text, '<p>version one</p>');
  assert.equal((await get('/ni/alice.ltc@h4/about.html')).text, '<p>version one</p>');
  const pinned = await get(`/ni/${c.root.id}@1/about.html`);
  assert.equal(pinned.text, '<p>version one</p>');
  assert.equal(pinned.headers['cache-control'], 'public, max-age=1209600, immutable');
  assert.equal((await get(`/ni/${c.root.id}/about.html`)).text, '<p>version two</p>');
  const head = await get('/ni/alice.ltc/about.html', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.body.length, 0);
});

test('files: Accept-Encoding forwarded, Content-Encoding passed through; 406 passed through', async () => {
  const r = await get('/ni/alice.ltc/z.txt', { headers: { 'Accept-Encoding': 'gzip, br' } });
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-encoding'], 'br');
  assert.equal(r.headers.vary, 'Accept-Encoding');
  assert.deepEqual(r.body, c.zipFile);
  assert.equal((await get('/ni/alice.ltc/z.txt', { headers: { 'Accept-Encoding': 'gzip' } })).status, 406);
});

test('not found: a small HTML page that says why; other methods 405', async () => {
  for (const [path, status] of [['/ni/alice.ltc/missing.html', 'no-file'], ['/ni/nobody.ltc/', 'free'],
    ['/ni/alice.ltc@0/', 'unknown'], ['/ni/alice.ltc@9/', 'no-version'], ['/ni/', 'unknown'], ['/elsewhere', 'unknown'],
    [`/ni/${c.regA.id}/x.html`, 'no-file'], [`/ni/${c.regA.id}@1/`, 'no-file'], ['/ni/nonsense/', 'not-a-name']]) {
    const r = await get(path);
    assert.equal(r.status, 404, path);
    assert.match(r.headers['content-type'], /^text\/html/);
    assert.match(r.text, new RegExp(`<meta name="ni-status" content="${status}">`), path);
  }
  assert.match((await get('/ni/nobody.ltc/')).text, /Nobody lives at nobody\.ltc yet\..*ni name register nobody\.ltc/s);
  assert.equal((await get('/ni/alice.ltc/', { method: 'POST' })).status, 405);
  // an inscription with no versions serves itself at its own address, as a name's pinned site would
  assert.equal((await get(`/ni/${c.regA.id}/`)).json().name, 'alice.ltc');
});

test('widenCsp: every /content/ source gets a /ni/ twin', () => {
  assert.equal(widenCsp('default-src https://x.org/content/ https://x.org/r/'),
    'default-src https://x.org/content/ https://x.org/ni/ https://x.org/r/');
  assert.equal(widenCsp("default-src 'self'"), "default-src 'self'");
});
