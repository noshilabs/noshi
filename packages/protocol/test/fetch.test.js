// fetchVersions and fetchVersion against a fake ord gateway with ord's page size and paging rules.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchVersions, fetchVersion, encodeOp, commitOp, nameOp } from '../src/index.js';

const ROOT = '1'.repeat(64) + 'i0';
const PAGE = 100;
const txid = (n) => n.toString(16).padStart(64, '0');

// 250 children over three pages. Every 10th is a valid commit at height 1000 + i; the others are a name op, an HTML
// page, broken JSON or an invalid commit, and must all be skipped. Child 249 is junk, so HEAD is child 240.
function makeChildren(count = 250) {
  const kids = [];
  for (let i = 0; i < count; i++) {
    const id = txid(i + 1) + 'i0';
    let content;
    if (i % 10 === 0) content = encodeOp(commitOp({ tree: { 'index.html': 'i1' }, message: `v${i / 10 + 1}` }));
    else if (i % 10 === 1) content = encodeOp(nameOp('alice.ltc'));
    else if (i % 10 === 2) content = { contentType: 'text/html;charset=utf-8', body: new TextEncoder().encode('<html>') };
    else if (i % 10 === 3) content = { contentType: 'application/json', body: new TextEncoder().encode('{"p":"ni","op":"commit","tree":{}}') };
    else content = { contentType: 'text/plain', body: new TextEncoder().encode('{nope') };
    kids.push({ id, height: 1000 + i, content });
  }
  return kids;
}

function fakeGateway(kids, base = 'https://ord.test') {
  const log = [];
  async function fetch(url) {
    log.push(url);
    assert.ok(url.startsWith(base), url);
    const path = url.slice(base.length);
    let m = /^\/r\/children\/([0-9a-f]{64}i0)\/inscriptions(?:\/(\d+))?$/.exec(path);
    if (m) {
      assert.equal(m[1], ROOT);
      const page = Number(m[2] ?? 0);
      const children = kids.slice(page * PAGE, page * PAGE + PAGE)
        .map(({ id, height }) => ({ charms: [], fee: 1, height, id, number: 1, output: 'x:0', sat: null, satpoint: 'x:0:0', timestamp: 0 }));
      return Response.json({ children, more: kids.length > (page + 1) * PAGE, page });
    }
    m = /^\/content\/(.+)$/.exec(path);
    const kid = m && kids.find((k) => k.id === m[1]);
    if (kid) return new Response(kid.content.body, { headers: { 'content-type': kid.content.contentType } });
    return new Response('not found', { status: 404 });
  }
  return { fetch, log, base };
}

const contentFetches = (log) => log.filter((u) => u.includes('/content/')).length;
const pageFetches = (log) => log.filter((u) => u.includes('/r/children/')).length;

test('fetchVersions reads every page and numbers the valid commits', async () => {
  const gw = fakeGateway(makeChildren());
  const versions = await fetchVersions(ROOT, { base: gw.base + '/', fetch: gw.fetch });
  assert.equal(versions.length, 25);
  assert.deepEqual(versions.map((v) => v.number), Array.from({ length: 25 }, (_, i) => i + 1));
  assert.equal(versions[0].id, txid(1) + 'i0');
  assert.equal(versions[24].id, txid(241) + 'i0');
  assert.equal(versions[24].height, 1240);
  assert.equal(versions[24].op.message, 'v25');
  assert.equal(pageFetches(gw.log), 3);
  assert.equal(gw.log[0], `${gw.base}/r/children/${ROOT}/inscriptions`);
  assert.equal(gw.log[1], `${gw.base}/r/children/${ROOT}/inscriptions/1`);
  assert.equal(contentFetches(gw.log), 250);
});

test('fetchVersion: HEAD reads the last page and stops at the newest commit', async () => {
  const gw = fakeGateway(makeChildren());
  const v = await fetchVersion(ROOT, {}, { base: gw.base, fetch: gw.fetch });
  assert.equal(v.id, txid(241) + 'i0');
  assert.equal(v.number, null);
  assert.equal(v.op.message, 'v25');
  assert.equal(contentFetches(gw.log), 10); // children 249 down to 240
  assert.ok(pageFetches(gw.log) <= 4);
});

test('fetchVersion: HEAD with count gives the number', async () => {
  const gw = fakeGateway(makeChildren());
  const v = await fetchVersion(ROOT, {}, { base: gw.base, fetch: gw.fetch, count: true });
  assert.equal(v.id, txid(241) + 'i0');
  assert.equal(v.number, 25);
});

test('fetchVersion: h pin skips newer children without reading them', async () => {
  const gw = fakeGateway(makeChildren());
  // height 1155 is child 155; the newest commit at or below it is child 150 (version 16)
  const v = await fetchVersion(ROOT, { h: 1155 }, { base: gw.base, fetch: gw.fetch });
  assert.equal(v.id, txid(151) + 'i0');
  assert.equal(v.height, 1150);
  assert.equal(contentFetches(gw.log), 6); // children 155 down to 150
  const counted = await fetchVersion(ROOT, { h: 1155 }, { base: gw.base, fetch: gw.fetch, count: true });
  assert.equal(counted.number, 16);
  assert.equal(await fetchVersion(ROOT, { h: 999 }, { base: gw.base, fetch: gw.fetch }), null);
});

test('fetchVersion: v pin walks oldest first and stops at the v-th commit', async () => {
  const gw = fakeGateway(makeChildren());
  const v = await fetchVersion(ROOT, { v: 12 }, { base: gw.base, fetch: gw.fetch });
  assert.equal(v.id, txid(111) + 'i0');
  assert.equal(v.number, 12);
  assert.equal(contentFetches(gw.log), 111);
  assert.equal(pageFetches(gw.log), 2);
  assert.equal(await fetchVersion(ROOT, { v: 26 }, { base: gw.base, fetch: gw.fetch }), null);
  assert.equal(await fetchVersion(ROOT, { v: 0 }, { base: gw.base, fetch: gw.fetch }), null);
});

test('last page search works for any page count', async () => {
  for (const count of [0, 1, 99, 100, 101, 200, 201, 301, 401, 801, 1001]) {
    const kids = makeChildren(count);
    const gw = fakeGateway(kids);
    const head = await fetchVersion(ROOT, {}, { base: gw.base, fetch: gw.fetch });
    const commits = kids.filter((_, i) => i % 10 === 0);
    assert.equal(head?.id ?? null, commits.at(-1)?.id ?? null, `${count} children`);
  }
});

test('same-origin base and errors', async () => {
  const kids = makeChildren(5);
  const gw = fakeGateway(kids, '');
  assert.equal((await fetchVersion(ROOT, {}, { fetch: gw.fetch })).id, kids[0].id);
  assert.equal(gw.log[0], `/r/children/${ROOT}/inscriptions`);
  await assert.rejects(fetchVersions('nope', { fetch: gw.fetch }), TypeError);
  // a child whose content cannot be read fails the whole read instead of renumbering versions
  const broken = fakeGateway([{ id: txid(9) + 'i0', height: 1, content: null }]);
  const fetch404 = async (url) => (url.includes('/content/') ? new Response('', { status: 404 }) : broken.fetch(url));
  await assert.rejects(fetchVersions(ROOT, { base: broken.base, fetch: fetch404 }), /HTTP 404/);
});
