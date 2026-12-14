// The playground's HTTP surface against a fake ord, indexer and node: what is passed on, what never is, and the
// esplora subset read back through ni-wallet's own makeEsplora.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeEsplora, makeOrd, RpcError } from 'ni-wallet';
import { mount } from 'ni-netview';
import { serve, contentFetch, FaucetError } from '../src/index.js';

const ID = `${'ab'.repeat(32)}i0`;
const TXID = 'cd'.repeat(32);
const upstream = []; // every request the fakes saw
let server;
let base;
const sent = [];

// ord and the indexer behind one fake fetch: JSON, plain text, HTML where ord would serve HTML
async function fakeFetch(url, init = {}) {
  const { origin, pathname, search } = new URL(url);
  upstream.push(`${init.method ?? 'GET'} ${origin}${pathname}${search}`);
  if (origin === 'http://indexer.fake') return Response.json({ name: 'alice.ltc' });
  if (pathname === '/blockheight') return new Response('912', { headers: { 'content-type': 'text/plain' } });
  if (pathname === `/content/${ID}`) {
    return new Response('<script>alert(1)</script>', { headers: { 'content-type': 'text/html;charset=utf-8' } });
  }
  if (pathname === `/inscription/${ID}` && init.headers?.Accept === 'application/json') {
    return Response.json({ id: ID, satpoint: `${TXID}:0:0` });
  }
  if (pathname === '/inscriptions') return Response.json(JSON.parse(init.body).map((id) => ({ id })));
  if (pathname.startsWith('/outputs/')) return Response.json([{ outpoint: `${TXID}:0`, search }]);
  if (pathname === '/galleries') return new Response('<html>', { headers: { 'content-type': 'text/html' } });
  return new Response('', { status: 404 });
}

const rpc = {
  getBlockCount: async () => 912,
  async call(method, ...params) {
    if (method === 'getrawtransaction') {
      if (params[0] === TXID) return { txid: TXID, blockhash: 'ee'.repeat(32), confirmations: 3 };
      if (params[0] === 'ef'.repeat(32)) return { txid: params[0] };
      throw new RpcError(method, { code: -5, message: 'No such mempool or blockchain transaction' });
    }
    if (method === 'getblockheader') return { height: 910, time: 1_800_000_000 };
    throw new Error(`unexpected ${method}`);
  },
  async sendRawTransaction(hex) {
    if (hex === 'bad0') throw new RpcError('sendrawtransaction', { code: -26, message: 'dust' });
    sent.push(hex);
    return TXID;
  },
};

const drips = [];
const faucet = {
  async drip(address, ip) {
    if (address === 'again') throw new FaucetError(429, 'wait', 42);
    drips.push([address, ip]);
    return { txid: TXID, address, amount: 5_000_000 };
  },
};
const settings = { network: 'regtest', faucet: { address: 'rltc1pfaucet', amount: 5_000_000, cooldown: 3600 },
  blockInterval: 30 };

let bare;
let bareBase;

before(async () => {
  const builder = await mkdtemp(join(tmpdir(), 'ni-builder-'));
  await mkdir(join(builder, 'js'));
  await mkdir(join(builder, 'download'));
  await writeFile(join(builder, 'index.html'), '<h1>builder</h1>');
  await writeFile(join(builder, 'js', 'app.js'), 'export {};');
  await writeFile(join(builder, 'download', 'page.html'), '<script>alert(1)</script>');
  // the agent kit, as packages/skill/tools/kit.mjs writes it
  const docs = await mkdtemp(join(tmpdir(), 'ni-docs-'));
  await mkdir(join(docs, 'download'));
  await writeFile(join(docs, 'SKILL.md'), '---\nname: new-internet\n---\n# The New Internet\n');
  await writeFile(join(docs, 'skill.zip'), Buffer.from([0x50, 0x4b, 0x05, 0x06, ...new Array(18).fill(0)]));
  await writeFile(join(docs, 'llms.txt'), '# The New Internet playground\n');
  await writeFile(join(docs, 'openapi.json'), '{"openapi":"3.1.0"}');
  await writeFile(join(docs, 'install.sh'), '#!/bin/sh\necho hi\n');
  await writeFile(join(docs, 'download', 'ni-linux-x86_64'), 'ELF…');
  await writeFile(join(docs, 'download', 'SHA256SUMS'), `${'ab'.repeat(32)}  ni-linux-x86_64\n`);
  await writeFile(join(docs, 'download', 'evil.html'), '<script>alert(1)</script>');
  server = await serve({ ord: 'http://ord.fake', indexer: 'http://indexer.fake', rpc, faucet, settings, builder,
    docs, trustProxy: true, fetch: fakeFetch }, { port: 0 });
  base = `http://127.0.0.1:${server.address().port}`;
  bare = await serve({ ord: 'http://ord.fake', rpc, faucet, settings, fetch: fakeFetch }, { port: 0 });
  bareBase = `http://127.0.0.1:${bare.address().port}`;
});

after(() => {
  server.close();
  bare.close();
});

const get = (path, init) => fetch(base + path, init);

test('ord JSON and plain text pass, with inert headers; query strings too; POST /inscriptions', async () => {
  const status = await get(`/inscription/${ID}`);
  assert.equal(status.status, 200);
  assert.deepEqual(await status.json(), { id: ID, satpoint: `${TXID}:0:0` });
  assert.equal(status.headers.get('x-content-type-options'), 'nosniff');
  assert.match(status.headers.get('content-security-policy'), /sandbox/);
  assert.equal(await (await get('/blockheight')).text(), '912');
  assert.deepEqual(await (await get('/outputs/rltc1pabc?type=cardinal')).json(),
    [{ outpoint: `${TXID}:0`, search: '?type=cardinal' }]);
  const batch = await get('/inscriptions', { method: 'POST', body: JSON.stringify([ID]) });
  assert.deepEqual(await batch.json(), [{ id: ID }]);
  assert.equal((await get(`/inscription/${'00'.repeat(32)}i0`)).status, 404);
  upstream.length = 0;
  await makeOrd(base).output(`${TXID}:1`);
  assert.deepEqual(upstream, [`GET http://ord.fake/output/${TXID}%3A1`], 'an escaped outpoint is still allowed');
  // ni-wallet's ord client works against the playground as it would against ord
  assert.equal(await makeOrd(base).blockheight(), 912);
});

test('never passed on: /content, /preview, HTML pages, anything off the allowlist', async () => {
  upstream.length = 0;
  for (const path of [`/content/${ID}`, `/preview/${ID}`, `/r/undelegated-content/${ID}`, '/', '/clock']) {
    const res = await get(path);
    assert.ok(res.status === 404 || (path === '/' && res.status === 200), path);
    if (path !== '/') assert.equal(res.headers.get('content-type'), 'application/json', path);
  }
  assert.deepEqual(upstream, [], 'none of them reached ord');
  const html = await get('/galleries');
  assert.equal(html.status, 502, 'ord answered HTML');
  assert.match((await html.json()).error, /text\/html/);
  assert.equal((await get('/status', { method: 'PUT' })).status, 405);
  assert.equal((await get('/status', { method: 'POST' })).status, 405);
});

test('/api/content: the bytes as an inert download; contentFetch gives ni-wallet its content back', async () => {
  const res = await get(`/api/content/${ID}`);
  assert.equal(res.headers.get('content-type'), 'application/octet-stream');
  assert.equal(res.headers.get('content-disposition'), 'attachment');
  assert.equal(res.headers.get('x-content-type'), 'text/html;charset=utf-8');
  assert.match(res.headers.get('content-security-policy'), /sandbox/);
  const ord = makeOrd(base, { fetch: contentFetch() });
  const content = await ord.content(ID);
  assert.equal(content.contentType, 'text/html;charset=utf-8');
  assert.equal(new TextDecoder().decode(content.bytes), '<script>alert(1)</script>');
  assert.equal(await ord.content(`${'00'.repeat(32)}i0`), null);
});

test('/ni/api/… goes to the indexer; /ni/<name>/ does not', async () => {
  upstream.length = 0;
  assert.deepEqual(await (await get('/ni/api/name/alice.ltc')).json(), { name: 'alice.ltc' });
  assert.equal((await get('/ni/alice.ltc/')).status, 404);
  assert.deepEqual(upstream, ['GET http://indexer.fake/ni/api/name/alice.ltc']);
});

test('esplora subset, read through makeEsplora: send, status, tip, fees', async () => {
  const esplora = makeEsplora(`${base}/api`);
  assert.equal(await esplora.sendRawTransaction('00ff'), TXID);
  assert.deepEqual(sent, ['00ff']);
  await assert.rejects(esplora.sendRawTransaction('bad0'), /sendrawtransaction RPC error: .*"code":-26.*dust/);
  await assert.rejects(esplora.sendRawTransaction('not hex'), /as hex/);
  assert.deepEqual(await esplora.txStatus(TXID), { confirmed: true, block_height: 910, block_hash: 'ee'.repeat(32),
    block_time: 1_800_000_000 });
  assert.deepEqual(await esplora.txStatus('ef'.repeat(32)), { confirmed: false });
  assert.equal(await esplora.txStatus('99'.repeat(32)), null);
  assert.equal(await esplora.tipHeight(), 912);
  assert.equal(await esplora.feeRate(), 1);
});

test('faucet and settings: the client IP is the last X-Forwarded-For entry behind our proxy', async () => {
  const json = { 'Content-Type': 'application/json' };
  const res = await get('/api/faucet', { method: 'POST', body: JSON.stringify({ address: 'rltc1pme' }),
    headers: { ...json, 'X-Forwarded-For': '6.6.6.6, 203.0.113.9' } });
  assert.deepEqual(await res.json(), { txid: TXID, address: 'rltc1pme', amount: 5_000_000 });
  assert.deepEqual(drips, [['rltc1pme', '203.0.113.9']]);
  const again = await get('/api/faucet', { method: 'POST', body: JSON.stringify({ address: 'again' }),
    headers: json });
  assert.equal(again.status, 429);
  assert.equal(again.headers.get('retry-after'), '42');
  assert.equal((await get('/api/faucet', { method: 'POST', body: 'nope', headers: json })).status, 400);
  // what another site's form can send: text/plain (here JSON-shaped, as such a form can make it) is refused
  const form = await get('/api/faucet', { method: 'POST', body: JSON.stringify({ address: 'rltc1pform' }),
    headers: { 'Content-Type': 'text/plain' } });
  assert.equal(form.status, 415);
  assert.equal(drips.length, 1);
  assert.deepEqual(await (await get('/api/playground')).json(), { ...settings, height: 912 });
});

test('settings say the chain\'s directory once the seed made one, read anew each time', async () => {
  const id = `${'d'.repeat(64)}i0`;
  let made = null;
  const s = await serve({ ord: 'http://ord.fake', rpc, faucet, settings, directory: () => made, fetch: fakeFetch }, { port: 0 });
  const at = `http://127.0.0.1:${s.address().port}/api/playground`;
  try {
    assert.equal((await (await fetch(at)).json()).directory, undefined);
    made = id;
    assert.deepEqual(await (await fetch(at)).json(), { ...settings, directory: id, height: 912 });
  } finally {
    s.close();
  }
});

test('the builder: files with their types, framed only by itself, index.html for folders, nothing outside', async () => {
  const index = await get('/');
  assert.equal(await index.text(), '<h1>builder</h1>');
  assert.equal(index.headers.get('content-type'), 'text/html;charset=utf-8');
  assert.equal(index.headers.get('content-security-policy'), "frame-ancestors 'self'");
  assert.equal((await get('/js/app.js')).headers.get('content-type'), 'text/javascript;charset=utf-8');
  assert.equal((await get('/js/%2e%2e/%2e%2e/etc/passwd')).status, 404);
  assert.equal((await get('/%E0%A4%A')).status, 404);
});

test('the agent kit (--docs): each file with its type, inert, never a page; nothing without --docs', async () => {
  for (const [path, type] of [['/SKILL.md', 'text/markdown;charset=utf-8'], ['/skill.zip', 'application/zip'],
    ['/llms.txt', 'text/plain;charset=utf-8'], ['/openapi.json', 'application/json'],
    ['/install.sh', 'text/plain;charset=utf-8'], ['/download/SHA256SUMS', 'text/plain;charset=utf-8'],
    ['/download/ni-linux-x86_64', 'application/octet-stream']]) {
    const res = await get(path);
    assert.equal(res.status, 200, path);
    assert.equal(res.headers.get('content-type'), type, path);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff', path);
    assert.match(res.headers.get('content-security-policy'), /default-src 'none'; sandbox/, path);
    assert.equal(res.headers.get('access-control-allow-origin'), '*', path);
  }
  assert.match(await (await get('/SKILL.md')).text(), /^---\nname: new-internet/);
  assert.equal((await get('/download/ni-linux-x86_64')).headers.get('content-disposition'),
    'attachment; filename="ni-linux-x86_64"');
  const head = await get('/install.sh', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  // never HTML, never outside the folder, never the builder's files under /download/
  for (const path of ['/download/evil.html', '/download/page.html', '/download/missing', '/download/..%2Fllms.txt',
    '/download/', '/download/.hidden']) {
    const res = await get(path);
    assert.equal(res.status, 404, path);
    assert.equal(res.headers.get('content-type'), 'application/json', path);
  }
  assert.equal((await get('/SKILL.md', { method: 'POST' })).status, 405);
  // a playground without --docs has none of it
  const none = await fetch(`${bareBase}/SKILL.md`);
  assert.equal(none.status, 404);
  assert.match((await none.json()).error, /--docs/);
});

test('--netview: /network/ and /api/network/* go to the network view first; the rest stays the playground\'s', async () => {
  // The routing, with a stand-in
  const seen = [];
  const stand = async (req, res, url) => {
    if (!url.pathname.startsWith('/network') && !url.pathname.startsWith('/api/network/')) return false;
    seen.push(`${req.method} ${url.pathname}`);
    res.writeHead(200, { 'Content-Type': 'text/plain' }).end('netview');
    return true;
  };
  const s = await serve({ ord: 'http://ord.fake', rpc, faucet, settings, fetch: fakeFetch, netview: stand }, { port: 0 });
  const at = `http://127.0.0.1:${s.address().port}`;
  assert.equal(await (await fetch(`${at}/api/network/events`)).text(), 'netview');
  assert.equal(await (await fetch(`${at}/network/`)).text(), 'netview');
  assert.equal(await (await fetch(`${at}/api/network/node`, { method: 'PUT' })).text(), 'netview', 'its own 405s');
  assert.deepEqual(await (await fetch(`${at}/api/playground`)).json(), { ...settings, height: 912 });
  assert.equal((await fetch(`${at}/api/networks`)).status, 404);
  assert.deepEqual(seen, ['GET /api/network/events', 'GET /network/', 'PUT /api/network/node']);
  s.close();

  // And the real one, on this chain's node
  const chain = { call: async (method) => ({
    getblockchaininfo: { chain: 'regtest', blocks: 912, headers: 912, bestblockhash: 'ab'.repeat(32), mediantime: 1,
      verificationprogress: 1, initialblockdownload: false, softforks: {} },
    getnetworkinfo: { subversion: '/LitecoinCore:0.21.5.8/', connections: 0 },
    uptime: 60,
  })[method] };
  const netview = mount({ page: '/network', api: '/api/network', rpc: chain, ord: 'http://ord.fake', fetch: fakeFetch });
  const real = await serve({ ord: 'http://ord.fake', rpc, faucet, settings, fetch: fakeFetch, netview }, { port: 0 });
  const node = await (await fetch(`http://127.0.0.1:${real.address().port}/api/network/node`)).json();
  assert.deepEqual([node.chain, node.height, node.version, node.mweb], ['regtest', 912, 'Litecoin Core 0.21.5.8', null]);
  real.close();
  netview.close();
});
