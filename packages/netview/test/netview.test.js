// netview's API, live updates and page against a fake node, ord and NI index (test/fakes.js): what each route says,
// what the index's verdict is on each op, how little the node is asked, and what the page is allowed to load.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve, mount, makeNetview, makeEvents, makeRpc, RPC_CALLS, projectBlock, version, readNode } from '../src/index.js';
import { build } from '../tools/build.mjs';
import { makeWorld, hashOf, IDS, TXID } from './fakes.js';

const BIN = fileURLToPath(new URL('../bin/ni-netview.js', import.meta.url));
const dist = mkdtempSync(join(tmpdir(), 'ni-netview-dist-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let world;
let server;
let base;

before(async () => {
  build(dist);
  world = makeWorld();
  server = await serve({ rpc: world.rpc, ord: 'http://ord.fake', indexer: 'http://ni.fake', fetch: world.fetch, dist,
    ttl: 1000, explorer: 'https://explorer.example' }, { port: 0 });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.closeAllConnections();
  server.close();
  rmSync(dist, { recursive: true, force: true });
});

const get = async (path) => {
  const res = await fetch(base + path);
  return { status: res.status, headers: res.headers, body: await res.json() };
};

test('/api/node: chain, version, heights, sync, a peer count (never addresses), uptime, MWEB', async () => {
  const { status, body, headers } = await get('/api/node');
  assert.equal(status, 200);
  assert.equal(headers.get('access-control-allow-origin'), '*');
  assert.deepEqual({ ...body, updated: 0 }, {
    state: 'synced', chain: 'main', network: 'mainnet', version: 'Litecoin Core 0.21.5.8', height: 112, headers: 112,
    sync: 100, reindexing: false, peers: 10, peersIn: 0, peersOut: 10, uptime: 584_056, sizeOnDisk: 269_032_442_571,
    mweb: { active: true, since: 100, status: 'active' },
    tip: { hash: hashOf(112), height: 112, mediantime: 1_793_400_000 + 112 * 150 - 600 }, updated: 0,
  });
  assert.doesNotMatch(JSON.stringify(body), /203\.0\.113/, 'no address of the node or its peers');
  assert.equal(version('/Satoshi:25.0.0/'), 'Satoshi 25.0.0');
});

test('the node starting, reindexing, catching up, down', async () => {
  const w = makeWorld();
  const view = (extra = {}) => makeNetview({ rpc: w.rpc, fetch: w.fetch, ...extra });
  w.warming = true;
  assert.deepEqual(await view().node().then(({ updated, ...n }) => n), { state: 'starting', message: 'Loading block index…' });
  w.warming = false;
  // Headers level with blocks, an old chain, peers, up for a while: a reindex from disk
  Object.assign(w, { ibd: true, headers: 112, progress: 0.42, mediantime: 1_500_000_000 });
  let n = await view().node();
  assert.equal(n.state, 'reindexing');
  assert.equal(n.reindexing, true);
  assert.equal(n.sync, 42);
  // The same without peers: still waiting for them, so syncing
  w.peers = 0;
  assert.equal((await view().node()).state, 'syncing');
  // Headers ahead of blocks: downloading from peers
  Object.assign(w, { peers: 8, headers: 3_000_000 });
  n = await view().node();
  assert.equal(n.state, 'syncing');
  assert.equal(n.reindexing, false);
  // Down: a 502 in plain words, no URL
  const down = makeWorld();
  down.down = true;
  const s = await serve({ rpc: down.rpc, fetch: down.fetch, dist }, { port: 0 });
  const res = await fetch(`http://127.0.0.1:${s.address().port}/api/node`);
  assert.equal(res.status, 502);
  assert.deepEqual(await res.json(), { error: 'the node is not answering' });
  s.close();
});

test('/api/mempool: size, fees, a histogram, the projected next block, estimates', async () => {
  const { body } = await get('/api/mempool');
  assert.equal(body.txs, 3);
  assert.equal(body.vsize, 2_000_000);
  assert.equal(body.minFee, 1);
  assert.equal(body.blocks, 2);
  assert.equal(body.totalFee, 141 + 141 + 14_100 + 282_000 + 12 * 200_000);
  assert.deepEqual(body.estimates, { 1: 0.997, 3: 0.5, 6: null });
  const bucket = (from) => body.histogram.find((b) => b.from === from);
  assert.deepEqual(bucket(1), { from: 1, to: 2, txs: 2, vsize: 282 });
  assert.deepEqual(bucket(2), { from: 2, to: 3, txs: 12, vsize: 1_200_000 });
  assert.deepEqual(bucket(100), { from: 100, to: 150, txs: 1, vsize: 141 });
  assert.deepEqual(bucket(1000), { from: 1000, to: null, txs: 1, vsize: 141 });
  // The dear one first, the child with its parent's rate (50.5), then as many big ones as fit: 9 of 12
  assert.equal(body.next.txs, 1 + 1 + 9 + 2);
  assert.deepEqual(body.next.feeRange, [1, 2000]);
  assert.ok(body.next.weight <= 4_000_000 - 4000);
});

test('projectBlock: by package rate, within the weight and MWEB limits', () => {
  const tx = (rate, vsize, mweb = 0) => ({ weight: vsize * 4, vsize, fee: rate * vsize, rate, packageRate: rate, mweb });
  const p = projectBlock([tx(1, 500_000), tx(5, 600_000), tx(3, 300_000), tx(9, 100, 20_000), tx(8, 100, 2000)]);
  assert.equal(p.txs, 3, 'the 5 and the 3 fill it; the MWEB-heavy 9 and the 8 fit only one of the two');
  assert.deepEqual(p.feeRange, [3, 9]);
  assert.equal(projectBlock([]).medianFee, null);
});

test('/api/blocks: newest first, with fees, MWEB and what happened on The New Internet', async () => {
  const { body } = await get('/api/blocks?count=3');
  assert.equal(body.tip, 112);
  assert.deepEqual(body.blocks.map((b) => b.height), [112, 111, 110]);
  const [b112, b111, b110] = body.blocks;
  assert.deepEqual(b111.fees, { min: 1, max: 1995, median: 5, percentiles: [1, 2, 5, 5, 12], avg: 14, total: 2_017_921 });
  assert.deepEqual(b111.mweb, { kernels: 2, inputs: 1, outputs: 2, pool: 52_000_000_111_000, change: 1500 });
  assert.equal(b111.size, 184_043);
  assert.equal(b111.prev, hashOf(110));
  assert.deepEqual(b111.ni.ops, [
    { kind: 'name', id: IDS.reg, name: 'alice.ltc', counts: true },
    { kind: 'commit', id: IDS.v1, root: IDS.root, version: 1, message: 'first', files: 1, counts: true },
    { kind: 'ring', id: IDS.ring, ring: IDS.ring, update: false, title: 'Area 51', members: 2, counts: true },
  ]);
  assert.equal(b111.ni.inscriptions, 4);
  assert.equal(b111.ni.active, true);
  // 112: a claim that lost, a pointer, version 2 (sent as text/plain), a ring update; an ltc-20 mint, an unbound op
  // and an op that is its delegate's body are not ops
  assert.deepEqual(b112.ni.ops, [
    { kind: 'name', id: IDS.lost, name: 'alice.ltc', counts: false },
    { kind: 'set', id: IDS.set, name: 'alice.ltc', site: IDS.root, counts: true },
    { kind: 'commit', id: IDS.v2, root: IDS.root, version: 2, message: '<b>two</b>', files: 1, counts: true },
    { kind: 'ring', id: IDS.update, ring: IDS.ring, update: true, title: 'Area 51', members: 3, counts: true },
  ]);
  assert.equal(b112.ni.inscriptions, 7);
  assert.equal(b112.ni.final, false, 'six blocks may still change a name');
  assert.deepEqual(b110.ni, { inscriptions: 0, ops: [], active: true, pending: false, more: 0, final: false });
  for (const bad of ['0', '31x', 'abc', '-1']) assert.equal((await get(`/api/blocks?count=${bad}`)).status, 400, bad);
  assert.equal((await get('/api/blocks?count=500')).body.blocks.length, 30, 'at most 30');
  assert.equal((await get('/api/blocks')).body.blocks.length, 8);
});

test('blocks below the NI start, or past ord or the index, say so', async () => {
  const w = makeWorld({ ordHeight: 111, niHeight: 110 });
  const nv = makeNetview({ rpc: w.rpc, ord: 'http://ord.fake', indexer: 'http://ni.fake', fetch: w.fetch });
  const { blocks } = await nv.blocks(10);
  const ni = (h) => blocks.find((b) => b.height === h).ni;
  assert.deepEqual(ni(112), { inscriptions: null, ops: [], active: false, pending: true, more: 0, final: false });
  assert.equal(ni(111).pending, true, 'ord has it, the NI index not yet');
  assert.equal(ni(111).inscriptions, 4);
  assert.deepEqual(ni(104), { inscriptions: 0, ops: [], active: false, pending: false, more: 0, final: true });
  // No NI index at all (mainnet today): inscriptions are counted, no ops
  const bare = makeWorld({ niHeight: null });
  const b = await makeNetview({ rpc: bare.rpc, ord: 'http://ord.fake', fetch: bare.fetch }).blocks(2);
  assert.deepEqual(b.blocks[1].ni, { inscriptions: 4, ops: [], active: false, pending: false, more: 0, final: false });
  assert.ok(!bare.fetches.some((f) => f.includes('/content/')), 'no content read without an index');
});

test('/api/block: by height or hash, transactions 25 a page, MWEB peg-ins and peg-outs', async () => {
  const { body } = await get('/api/block/111');
  assert.equal(body.hash, hashOf(111));
  assert.equal(body.confirmations, 2);
  assert.deepEqual(body.mweb.pegins, { count: 1, amount: 150_000_000 });
  assert.deepEqual(body.mweb.pegouts, { count: 1, amount: 492_138_593 });
  // Ops are marked on their reveal: the name (tx 2), version 1 (tx 3) and the ring (tx 4); tx 1 is the site's root
  assert.deepEqual(body.transactions.items.map((tx) => [tx.kind, tx.ops ?? 0]), [['coinbase', 0], [null, 0], ['pegin', 1],
    [null, 1], [null, 1], [null, 0], ['hogex', 0]]);
  assert.deepEqual(body.transactions.items[1], { txid: TXID(1), kind: null, size: 222, vsize: 141, weight: 561, ins: 1,
    outs: 2, value: 30_000_000 });
  assert.equal(body.ni.ops.length, 3);
  const byHash = await get(`/api/block/${hashOf(112)}?page=2`);
  assert.deepEqual([byHash.body.height, byHash.body.transactions.page, byHash.body.transactions.pages,
    byHash.body.transactions.items.length], [112, 2, 2, 7]);
  assert.equal((await get('/api/block/112?page=3')).status, 404);
  assert.equal((await get('/api/block/999')).status, 404);
  assert.equal((await get(`/api/block/${'ab'.repeat(32)}`)).status, 404);
  for (const bad of ['xyz', '12a', `${'ab'.repeat(31)}`, '111?page=0']) {
    assert.equal((await get(`/api/block/${bad}`)).status, 400, bad);
  }
});

test('/api/index: ord and the NI index with their lag; counts the index keeps, null for the rest', async () => {
  const { body } = await get('/api/index');
  assert.deepEqual(body.ord, { up: true, chain: 'mainnet', height: 112, inscriptions: 26_848_557, runes: 684, sats: true,
    addresses: true, lag: 0 });
  assert.deepEqual(body.ni, { up: true, chain: 'mainnet', start: 105, height: 112, names: 1, sites: 1, rings: 1,
    signs: null, ops: 7, lag: 0 });
  const w = makeWorld({ niHeight: null });
  w.ordDown = true;
  const ix = await makeNetview({ rpc: w.rpc, ord: 'http://ord.fake', fetch: w.fetch }).index();
  assert.deepEqual([ix.ord, ix.ni], [{ up: false }, { up: false }]);
});

test('shared: 50 visitors at once cost the node one read of each, and only the calls listed for rpcwhitelist', async () => {
  const w = makeWorld();
  const s = await serve({ rpc: w.rpc, ord: 'http://ord.fake', fetch: w.fetch, dist, ttl: 2000 }, { port: 0 });
  const at = `http://127.0.0.1:${s.address().port}`;
  await Promise.all(Array.from({ length: 50 }, () => fetch(`${at}/api/node`).then((r) => r.json())));
  await Promise.all(Array.from({ length: 50 }, () => fetch(`${at}/api/mempool`).then((r) => r.json())));
  await Promise.all(Array.from({ length: 50 }, () => fetch(`${at}/api/blocks?count=4`).then((r) => r.json())));
  const count = (m) => w.calls.filter((c) => c === m).length;
  assert.equal(count('getblockchaininfo'), 1);
  assert.equal(count('getrawmempool'), 1);
  assert.equal(count('getblockheader'), 4);
  assert.equal(count('getblockstats'), 4);
  // Blocks don't change: asking again reads nothing new
  await fetch(`${at}/api/blocks?count=4`);
  assert.equal(count('getblockheader'), 4);
  await fetch(`${at}/api/block/112`);
  await fetch(`${at}/api/index`);
  assert.deepEqual([...new Set(w.calls)].filter((m) => !RPC_CALLS.includes(m)), []);
  s.close();
});

// Reads server-sent events into a list until stopped
function listen(url, headers = {}) {
  const events = [];
  const comments = [];
  const ctl = new AbortController();
  const done = (async () => {
    const res = await fetch(url, { signal: ctl.signal, headers });
    events.status = res.status;
    events.type = res.headers.get('content-type');
    if (res.status !== 200) return;
    let buf = '';
    for await (const chunk of res.body) {
      buf += Buffer.from(chunk).toString();
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (block.startsWith(':')) comments.push(block);
        const event = /^event: (.*)$/m.exec(block)?.[1];
        const data = /^data: (.*)$/m.exec(block)?.[1];
        if (event) events.push({ event, data: JSON.parse(data) });
      }
    }
  })().catch(() => {});
  return { events, comments, stop: () => ctl.abort(), done };
}

test('/api/events: the state on connect, a new block when it comes, heartbeats, capped, no RPC per listener', async () => {
  const w = makeWorld({ tip: 111 });
  const s = await serve({ rpc: w.rpc, ord: 'http://ord.fake', indexer: 'http://ni.fake', fetch: w.fetch, dist,
    ttl: 100, events: { interval: 100, heartbeat: 150, maxClients: 3, maxPerVisitor: 2 } }, { port: 0 });
  const url = `http://127.0.0.1:${s.address().port}/api/events`;
  const a = listen(url);
  await sleep(400);
  assert.equal(a.events.type, 'text/event-stream; charset=utf-8');
  const first = (list, event) => list.find((e) => e.event === event)?.data;
  assert.equal(first(a.events, 'node').height, 111);
  assert.equal(first(a.events, 'blocks').blocks[0].height, 111);
  assert.equal(first(a.events, 'mempool').txs, 3);
  assert.equal(first(a.events, 'index').ord.height, 111);
  // A second listener gets the same at once, without asking the node again
  const calls = w.calls.length;
  const b = listen(url);
  await sleep(50);
  assert.ok(first(b.events, 'node') && first(b.events, 'blocks'));
  // Over the cap per visitor: refused, the JSON still answers
  const c = listen(url);
  await sleep(50);
  assert.equal(c.events.status, 503);
  // A block: both hear it
  Object.assign(w, { tip: 112, ordHeight: 112, niHeight: 112 });
  await sleep(400);
  const last = (list) => list.filter((e) => e.event === 'blocks').at(-1).data;
  assert.equal(last(a.events).blocks[0].height, 112);
  assert.equal(last(b.events).blocks[0].height, 112);
  assert.equal(last(a.events).blocks[0].ni.ops.length, 4);
  assert.ok(a.comments.length >= 1, 'heartbeats');
  // The loop reads the same whether one or two listen: not more than one round's worth per tick
  const perTick = (w.calls.length - calls) / 8;
  assert.ok(perTick < 12, `${perTick} calls a tick`);
  a.stop();
  b.stop();
  await sleep(100);
  const idle = w.calls.length;
  await sleep(300);
  assert.equal(w.calls.length, idle, 'nobody listens: the node is left alone');
  s.closeAllConnections();
  s.close();
});

test('/api/events: a read that fails while another is still awaited is an error event, not the end of the process', async () => {
  const w = makeWorld({ niHeight: null });
  const rpc = { call: (method, ...params) => (method === 'getrawmempool' ?
    Promise.reject(new Error(`${method}: the node timed out`)) : w.rpc.call(method, ...params)) };
  // ord answers a little later, so the loop is still awaiting the blocks when the mempool fails
  const slow = async (...args) => {
    await sleep(30);
    return w.fetch(...args);
  };
  const s = await serve({ rpc, ord: 'http://ord.fake', fetch: slow, dist, ttl: 100, events: { interval: 100 } },
    { port: 0 });
  const a = listen(`http://127.0.0.1:${s.address().port}/api/events`);
  await sleep(600);
  assert.deepEqual(a.events.find((e) => e.event === 'mempool')?.data, { error: 'the node timed out' });
  assert.equal(a.events.find((e) => e.event === 'blocks')?.data.blocks[0].height, 112);
  a.stop();
  s.closeAllConnections();
  s.close();
});

test('the page: strict CSP, nothing inline, its own files with their types, the API base filled in', async () => {
  const res = await fetch(`${base}/`);
  const html = await res.text();
  assert.equal(res.headers.get('content-type'), 'text/html;charset=utf-8');
  const csp = res.headers.get('content-security-policy');
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self';/);
  assert.match(csp, /style-src 'self';/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.doesNotMatch(csp, /unsafe/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.match(html, /<html lang="en" data-api="\/api" data-explorer="https:\/\/explorer.example">/);
  assert.doesNotMatch(html, /<script(?![^>]*src=)/);
  assert.doesNotMatch(html, /\sstyle=|<style/);
  for (const [path, type] of [['/netview.js', 'text/javascript;charset=utf-8'], ['/netview.css', 'text/css;charset=utf-8'],
    ['/tokens.css', 'text/css;charset=utf-8'], ['/icons/claim-16.svg', 'image/svg+xml'], ['/favicon.svg', 'image/svg+xml']]) {
    const r = await fetch(base + path);
    assert.equal(r.status, 200, path);
    assert.equal(r.headers.get('content-type'), type, path);
    assert.match(r.headers.get('content-security-policy'), /default-src 'none'/, path);
  }
  // The app's tokens, as they are
  assert.match(await (await fetch(`${base}/tokens.css`)).text(), /--face: #d4d0c8/);
  for (const path of ['/../package.json', '/%2e%2e/package.json', '/icons/../../src/server.js', '/nope.html', '/api/nope']) {
    assert.equal((await fetch(base + path)).status, 404, path);
  }
  assert.equal((await fetch(`${base}/api/node`, { method: 'POST' })).status, 405);
});

test("mount: the playground's /network/ and /api/network/*, and nothing else", async () => {
  const w = makeWorld({ mweb: false });
  const handle = mount({ page: '/network', api: '/api/network', rpc: w.rpc, ord: 'http://ord.fake', fetch: w.fetch, dist });
  const s = http.createServer(async (req, res) => {
    if (!(await handle(req, res))) res.writeHead(418).end('not netview');
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${s.address().port}`;
  const redirect = await fetch(`${at}/network?theme=classic`, { redirect: 'manual' });
  assert.equal(redirect.status, 301);
  assert.equal(redirect.headers.get('location'), '/network/?theme=classic');
  assert.match(await (await fetch(`${at}/network/`)).text(), /data-api="\/api\/network"/);
  assert.equal((await fetch(`${at}/network/netview.js`)).status, 200);
  const node = await (await fetch(`${at}/api/network/node`)).json();
  assert.deepEqual(node.mweb, { active: false, since: null, status: 'defined' });
  for (const path of ['/', '/api/node', '/networks', '/api/networkx', '/status']) {
    assert.equal((await fetch(at + path)).status, 418, path);
  }
  s.close();
  handle.close();
});

test('rpc: the cookie read again after the node restarts; errors carry no login or URL', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ni-netview-cookie-'));
  const cookie = join(dir, '.cookie');
  writeFileSync(cookie, '__cookie__:first\n');
  let expected = 'first';
  const seen = [];
  const node = http.createServer((req, res) => {
    const login = Buffer.from(String(req.headers.authorization).split(' ')[1] ?? '', 'base64').toString();
    seen.push(login);
    if (login !== `__cookie__:${expected}`) return res.writeHead(401).end();
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ result: 7, error: null, id: 1 }));
  });
  await new Promise((r) => node.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${node.address().port}/`;
  const rpc = makeRpc(url, { cookie });
  assert.equal(await rpc.call('uptime'), 7);
  // The node restarted with a new cookie
  writeFileSync(cookie, '__cookie__:second\n');
  expected = 'second';
  assert.equal(await rpc.call('uptime'), 7);
  assert.deepEqual(seen, ['__cookie__:first', '__cookie__:first', '__cookie__:second']);
  expected = 'third';
  const err = await rpc.call('uptime').catch((e) => e);
  assert.match(err.message, /^uptime: HTTP 401/);
  node.closeAllConnections();
  node.close();
  const gone = await makeRpc(url, { user: 'u', password: 'secret' }).call('getblockcount').catch((e) => e);
  assert.equal(gone.message, 'getblockcount: the node is not answering');
  assert.doesNotMatch(gone.message, /secret|127\.0\.0\.1/);
  rmSync(dir, { recursive: true, force: true });
});

test('bin: no login on the command line; the login from the env is used and never logged', async () => {
  const refused = spawn(process.execPath, [BIN, '--rpc', 'http://user:pw@127.0.0.1:1/']);
  let err = '';
  refused.stderr.on('data', (d) => (err += d));
  assert.equal(await new Promise((r) => refused.on('exit', r)), 2);
  assert.match(err, /put no login in --rpc/);

  const logins = [];
  const node = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    logins.push(String(req.headers.authorization));
    const { method } = JSON.parse(body);
    const result = method === 'getblockchaininfo' ? { chain: 'regtest', blocks: 5 } : null;
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ result, error: null }));
  });
  await new Promise((r) => node.listen(0, '127.0.0.1', r));
  const child = spawn(process.execPath, [BIN, '--rpc', `http://127.0.0.1:${node.address().port}`, '--port', '0'],
    { env: { PATH: process.env.PATH, NI_RPC_USER: 'netview', NI_RPC_PASS: 'hunter2-secret' } });
  let log = '';
  child.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 100 && !/serving http/.test(log); i++) await sleep(50);
  child.kill();
  node.close();
  assert.match(log, /node: regtest, block 5/);
  assert.match(log, /serving http:\/\/127\.0\.0\.1:\d+\//);
  assert.doesNotMatch(log, /hunter2/);
  assert.equal(logins[0], `Basic ${Buffer.from('netview:hunter2-secret').toString('base64')}`);
});

test('a mempool past 30,000 transactions: only its totals, never each entry', async () => {
  const w = makeWorld();
  w.mempoolSize = 30_001;
  const m = await makeNetview({ rpc: w.rpc, fetch: w.fetch }).mempool();
  assert.deepEqual([m.txs, m.histogram, m.next, m.totalFee], [30_001, null, null, null]);
  assert.deepEqual(m.estimates, { 1: 0.997, 3: 0.5, 6: null });
  assert.equal(m.minFee, 1);
  assert.ok(!w.calls.includes('getrawmempool'));
});

test('reindexing: headers or blocks holding still for half an hour while the other moves', async () => {
  const w = makeWorld();
  let t = Date.parse('2026-10-31T12:00:00Z');
  const view = makeNetview({ rpc: w.rpc, fetch: w.fetch, now: () => t, ttl: 1 });
  // a reindex's second half: blocks climb toward headers that stay put, on a chain far from today's
  Object.assign(w, { ibd: true, headers: 3_000_000, mediantime: 1_600_000_000, tip: 112 });
  assert.equal((await view.node()).state, 'syncing');
  t += 31 * 60_000;
  w.tip = 113;
  assert.equal((await view.node()).state, 'reindexing');
  // headers moving again (the network's blocks reach it): a sync from peers
  t += 60_000;
  w.headers = 3_000_001;
  assert.equal((await view.node()).state, 'syncing');
  // its first half: headers climb while blocks stay at the start
  const first = makeWorld();
  let u = t;
  const fresh = makeNetview({ rpc: first.rpc, fetch: first.fetch, now: () => u, ttl: 1 });
  Object.assign(first, { ibd: true, headers: 500, tip: 0, mediantime: 1_317_972_665 });
  await fresh.node();
  u += 31 * 60_000;
  first.headers = 900_000;
  assert.equal((await fresh.node()).state, 'reindexing');
  // nothing moving at all: waiting, not reindexing
  const stuck = makeWorld();
  const idle = makeNetview({ rpc: stuck.rpc, fetch: stuck.fetch, now: () => u, ttl: 1 });
  Object.assign(stuck, { ibd: true, headers: 3_000_000, mediantime: 1_600_000_000 });
  await idle.node();
  u += 31 * 60_000;
  assert.equal((await idle.node()).state, 'syncing');
});

test('a block off the main chain has -1 confirmations', async () => {
  const w = makeWorld();
  const view = makeNetview({ rpc: w.rpc, fetch: w.fetch });
  assert.equal((await view.block('111')).confirmations, 2);
  // block 111 replaced by another at the same height: the old one is stale
  const real = w.rpc.call;
  w.rpc.call = (method, ...params) => (method === 'getblockhash' && params[0] === 111 ?
    Promise.resolve('ab'.repeat(32)) : real(method, ...params));
  const stale = makeNetview({ rpc: w.rpc, fetch: w.fetch });
  assert.equal((await stale.block(hashOf(111))).confirmations, -1);
});

test('old blocks asked one after another wait in a queue of their own: the live view still answers', async () => {
  const w = makeWorld();
  const real = w.rpc.call;
  let release;
  const held = new Promise((r) => (release = r));
  // the node takes its time over block 104's header, the first old block asked for
  w.rpc.call = async (method, ...params) => {
    if (method === 'getblockheader' && params[0] === hashOf(104)) await held;
    return real(method, ...params);
  };
  const view = makeNetview({ rpc: w.rpc, fetch: w.fetch });
  const asked = [104, 103, 102, 101, 100, 99, 98, 97, 96, 95, 94, 93, 92].map((h) =>
    view.block(String(h)).then(() => 'ok', (err) => (err.busy ? 'busy' : err.message)));
  await sleep(50);
  // the live view isn't held up by them
  assert.equal((await view.node()).height, 112);
  assert.equal((await view.blocks(3)).blocks.length, 3);
  release();
  const results = await Promise.all(asked);
  assert.ok(results.includes('busy'), results.join());
  assert.ok(results.filter((r) => r === 'ok').length >= 1, results.join());
});

test('events: past the buffered bytes allowed for all listeners, the slowest are dropped', async () => {
  const value = { height: 1, data: 'x'.repeat(1000) };
  const fakeView = { node: async () => value, blocks: async () => value, mempool: async () => value,
    index: async () => value };
  const events = makeEvents(fakeView, { interval: 60_000, maxBuffered: 10_000 });
  const listener = (waiting) => {
    const res = { writableLength: waiting, destroyed: false, writeHead() {}, write() {}, end() {}, on() {},
      destroy() {
        this.destroyed = true;
      } };
    events.add({ socket: { setTimeout() {} } }, res, `v${waiting}`);
    return res;
  };
  const fast = listener(0);
  const slow = listener(9_000);
  const slower = listener(20_000);
  await events.tick();
  assert.deepEqual([fast.destroyed, slow.destroyed, slower.destroyed], [false, false, true]);
  events.close();
});

test('readNode: MWEB from getdeploymentinfo on Litecoin Core 24, which has no softforks', async () => {
  const on = await readNode(makeWorld({ core24: true, mweb: true }).rpc);
  assert.deepEqual(on.mweb, { active: true, since: 100, status: 'active' });
  assert.equal(on.state, 'synced');
  const none = await readNode(makeWorld({ core24: true, mweb: false }).rpc);
  assert.equal(none.mweb, null);
  // 0.21: softforks, and getdeploymentinfo is never asked
  const w = makeWorld({ mweb: true });
  assert.deepEqual((await readNode(w.rpc)).mweb, { active: true, since: 100, status: 'active' });
  assert.ok(!w.calls.includes('getdeploymentinfo'));
  assert.ok(RPC_CALLS.includes('getdeploymentinfo'));
});

test('/api/index: accepts ord fork /ni/api/status without a start field', async () => {
  const w = makeWorld();
  const baseFetch = w.fetch;
  const fetchNoStart = async (url, init) => {
    if (String(url).endsWith('/ni/api/status')) {
      return {
        status: 200,
        ok: true,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ chain: 'mainnet', height: 112, ord_height: 112, ops: 500, names: 120, sites: 2, rings: 1, signs: 0 }),
      };
    }
    return baseFetch(url, init);
  };
  const view = makeNetview({ rpc: w.rpc, ord: 'http://ord.fake', indexer: 'http://ni.fake', fetch: fetchNoStart });
  const idx = await view.index();
  assert.equal(idx.ni.up, true);
  assert.equal(idx.ni.start, 0);
  assert.equal(idx.ni.names, 120);
  assert.equal(idx.ni.ops, 500);
});
