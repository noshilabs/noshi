// netview on the box's Litecoin regtest chain, end to end: the bin with its login in the env, two blocks with ops of
// The New Internet, then the same blocks through the API, the event stream, the page (screenshots) and the
// playground's mount. Wallets are accounts 60 and 61 of the public regtest-only "abandon … about" phrase.
// Skipped unless NI_REGTEST_RPC and NI_REGTEST_ORD are set:
//   ../wallet/tools/regtest.sh run node --test test/regtest.e2e.mjs
// NI_REGTEST_INDEXER=<url> reads that NI index (our ord fork, ni-rt-ord-ni, with NI_REGTEST_ORD set to the same);
// otherwise ni-indexer runs from block 0 on NI_REGTEST_ORD. Screenshots go to NI_SHOTS (default: a temp folder).
// Nothing here prints the credentials.

import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { walletFromMnemonic, makeOrd, makeRpc, utxos, createSite, publishVersion, createRing, registerName, setName,
  broadcast } from '../../wallet/src/index.js';

const { NI_REGTEST_RPC: RPC, NI_REGTEST_ORD: ORD, NI_REGTEST_RPC_USER: USER, NI_REGTEST_RPC_PASS: PASS } =
  process.env;
const HERE = fileURLToPath(new URL('..', import.meta.url));
const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const PLAYWRIGHT = process.env.NI_PLAYWRIGHT ?? 'playwright-core';
const SHOTS = process.env.NI_SHOTS ?? join(tmpdir(), 'ni-netview-shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const account = (n) => walletFromMnemonic(PHRASE, { network: 'regtest', account: n });

async function freePort() {
  const server = createServer().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const { port } = server.address();
  await new Promise((r) => server.close(r));
  return port;
}

async function until(fn, what, seconds = 120) {
  for (let i = 0; i < seconds * 4; i++) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await sleep(250);
  }
  throw new Error(`timed out waiting for ${what}`);
}

describe('netview on regtest', { skip: !(RPC && ORD) && 'set NI_REGTEST_RPC and NI_REGTEST_ORD' }, () => {
  const wallet = account(60);
  const sink = account(61).receive(0).address;
  const ctx = RPC && { wallet, ord: makeOrd(ORD), rpc: makeRpc(RPC, { user: USER, password: PASS }), network: 'regtest',
    feeRate: 1 };
  const name = `nv${Math.random().toString(36).slice(2, 9)}.ltc`;
  const dir = mkdtempSync(join(tmpdir(), 'ni-netview-e2e-'));
  const procs = [];
  const logs = { netview: '', indexer: '', playground: '' };
  const report = { name };
  let indexer;
  let base;
  let site;
  let v1;
  let ring;
  let reg;
  let set;
  let h1;
  let h2;
  const events = [];

  async function mine(n = 1, to = sink) {
    await ctx.rpc.generateToAddress(n, to);
    const height = await ctx.rpc.getBlockCount();
    await until(async () => (await ctx.ord.blockheight()) >= height, `ord at ${height}`);
    return height;
  }

  const change = (flow) => [flow.plan.commit.change];
  const api = async (path) => (await fetch(`${base}/api/${path}`)).json();

  before(async () => {
    const balance = (await utxos(ctx)).reduce((sum, u) => sum + u.value, 0);
    report.balance_before = balance;
    if (balance < 1_000_000) await mine(101, wallet.receive(0).address);

    if (process.env.NI_REGTEST_INDEXER) {
      indexer = process.env.NI_REGTEST_INDEXER;
    } else {
      const port = await freePort();
      indexer = `http://127.0.0.1:${port}`;
      const p = spawn(process.execPath, [join(HERE, '../indexer/bin/ni-indexer.js'), '--ord', ORD, '--db',
        join(dir, 'index.db'), '--chain', 'regtest', '--port', String(port)], { env: { PATH: process.env.PATH } });
      p.stderr.on('data', (d) => (logs.indexer += d));
      procs.push(p);
    }

    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    // The login goes through the env only, as in production
    const p = spawn(process.execPath, [join(HERE, 'bin/ni-netview.js'), '--rpc', RPC, '--ord', ORD, '--indexer',
      indexer, '--port', String(port)], { env: { PATH: process.env.PATH, NI_RPC_USER: USER, NI_RPC_PASS: PASS } });
    p.stderr.on('data', (d) => (logs.netview += d));
    procs.push(p);
    await until(async () => (await fetch(`${base}/api/node`)).ok, 'netview', 30);

    // Listen from the start, as the page does
    const res = await fetch(`${base}/api/events`);
    (async () => {
      let buf = '';
      for await (const chunk of res.body) {
        buf += Buffer.from(chunk).toString();
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const event = /^event: (.*)$/m.exec(block)?.[1];
          if (event) events.push({ event, data: JSON.parse(/^data: (.*)$/m.exec(block)[1]) });
        }
      }
    })().catch(() => {});
  });

  after(() => {
    for (const p of procs) p.kill();
    rmSync(dir, { recursive: true, force: true });
    console.log(JSON.stringify({ e2e: report }));
  });

  test('two blocks for The New Internet: a site, its first version and a webring; then the name and its pointer', async () => {
    site = await createSite(ctx, { html: '<!doctype html><title>netview e2e</title><h1>Litecoin, live</h1>' });
    v1 = await publishVersion(ctx, { rootId: site.rootId, root: site.location, head: null, funding: change(site),
      files: { 'index.html': { body: '<!doctype html><title>netview</title><p>version one</p>' } }, message: 'v1' });
    ring = await createRing(ctx, { title: 'netview ring', members: [site.rootId], funding: change(v1) });
    reg = await registerName(ctx, { name, funding: change(ring) });
    for (const flow of [site, v1, ring]) await broadcast(ctx, flow.hex);
    // The name in two steps: its commit in this block, the reveal in the next
    await ctx.rpc.sendRawTransaction(reg.hex.commitHex);
    h1 = await mine();
    await ctx.rpc.sendRawTransaction(reg.hex.revealHex);
    set = await setName(ctx, { registrationId: reg.registrationId, registration: reg.location, site: site.rootId,
      funding: change(reg) });
    await broadcast(ctx, set.hex);
    h2 = await mine();
    Object.assign(report, { h1, h2, root: site.rootId });
  });

  test('/api/blocks: both blocks, and the index\'s verdict on each op', async () => {
    const { blocks } = await until(async () => {
      const r = await api('blocks?count=5');
      const b2 = r.blocks.find((b) => b.height === h2);
      return b2 && !b2.ni.pending && b2.ni.ops.length && r;
    }, 'the NI index to read both blocks', 180);
    const at = (h) => blocks.find((b) => b.height === h);
    report.ops = { [h1]: at(h1).ni.ops.map((o) => o.kind), [h2]: at(h2).ni.ops.map((o) => o.kind) };
    // In the miner's order, which only has to keep each reveal after what it spends
    assert.deepEqual([...at(h1).ni.ops].sort((x, y) => x.kind.localeCompare(y.kind)), [
      { kind: 'commit', id: v1.commitId, root: site.rootId, version: 1, message: 'v1', files: 1, counts: true },
      { kind: 'ring', id: ring.ringId, ring: ring.ringId, update: false, title: 'netview ring', members: 1, counts: true },
    ]);
    assert.equal(at(h1).ni.inscriptions, 4, 'the root, version 1 with its file, the ring');
    assert.deepEqual(at(h2).ni.ops, [
      { kind: 'name', id: reg.registrationId, name, counts: true },
      { kind: 'set', id: set.setId, name, site: site.rootId, counts: true },
    ]);
    assert.equal(at(h1).txs, 8, 'the coinbase, three commits and reveals, and the name\'s commit');
    assert.ok(at(h1).fees.min >= 1);
    assert.equal(at(h1).mweb, null, 'no MWEB on this regtest');
  });

  test('/api/block, /api/node, /api/index, /api/mempool on the real node', async () => {
    const b = await api(`block/${h1}`);
    assert.equal(b.transactions.total, 8);
    const marked = b.transactions.items.filter((tx) => tx.ops).map((tx) => tx.txid).sort();
    assert.deepEqual(marked, [v1.commitId, ring.ringId].map((id) => id.split('i')[0]).sort());
    assert.equal(b.transactions.items[0].kind, 'coinbase');
    assert.equal((await api(`block/${b.hash}`)).height, h1);
    const node = await api('node');
    assert.equal(node.chain, 'regtest');
    assert.equal(node.version, 'Litecoin Core 0.21.5.8');
    assert.ok(node.height >= h2);
    assert.deepEqual(node.mweb, { active: false, since: null, status: 'defined' });
    const index = await api('index');
    assert.ok(index.ord.up && index.ord.height >= h2);
    assert.ok(index.ni.up && index.ni.height >= h2 && index.ni.names >= 1);
    report.index = { ord: index.ord.height, inscriptions: index.ord.inscriptions, ni: index.ni };
    const mempool = await api('mempool');
    assert.equal(typeof mempool.txs, 'number');
    assert.equal(mempool.minFee, 1);
  });

  test('/api/events: the block with the name came over the stream', async () => {
    const seen = await until(async () => events.find((e) => e.event === 'blocks' &&
      e.data.blocks[0]?.height === h2 && e.data.blocks[0].ni.ops.some((o) => o.kind === 'name' && o.counts)),
    'the event', 30);
    assert.equal(seen.data.blocks[1].height, h1);
    report.events = [...new Set(events.map((e) => e.event))];
  });

  test('the page shows it: screenshots at 1440x900 and phone width', async (t) => {
    let chromium;
    try {
      ({ chromium } = await import(PLAYWRIGHT));
    } catch {
      return t.skip(`no Playwright at ${PLAYWRIGHT} (NI_PLAYWRIGHT)`);
    }
    mkdirSync(SHOTS, { recursive: true });
    const browser = await chromium.launch();
    try {
      for (const [label, size, theme] of [['1440', { width: 1440, height: 900 }, 'classic'],
        ['1440-platinum', { width: 1440, height: 900 }, 'platinum'], ['390', { width: 390, height: 844 }, 'classic']]) {
        const page = await browser.newPage({ viewport: size });
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
        await page.goto(`${base}/?theme=${theme}`);
        await page.getByText(`${name} was claimed`).first().waitFor({ timeout: 30_000 });
        await page.getByText('Live', { exact: true }).waitFor({ timeout: 10_000 });
        await sleep(500);
        const file = join(SHOTS, `regtest-${label}.png`);
        await page.screenshot({ path: file, fullPage: label === '390' });
        assert.deepEqual(errors, [], label);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, `${label}: no sideways scroll`);
        const text = await page.locator('#strip').innerText();
        assert.match(text, new RegExp(String(h2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')));
        (report.shots ??= []).push(file);
        await page.close();
      }
    } finally {
      await browser.close();
    }
  });

  test('the playground mounts it for its chain: /network/ and /api/network/*', async () => {
    const port = await freePort();
    const at = `http://127.0.0.1:${port}`;
    const p = spawn(process.execPath, [join(HERE, '../playground/bin/ni-playground.js'), '--ord', ORD, '--indexer',
      indexer, '--rpc', RPC, '--port', String(port), '--block-interval', '0', '--netview'],
    { env: { PATH: process.env.PATH, NI_RPC_USER: USER, NI_RPC_PASS: PASS } });
    p.stderr.on('data', (d) => (logs.playground += d));
    procs.push(p);
    await until(async () => (await fetch(`${at}/api/playground`)).ok, 'the playground', 30);
    const page = await (await fetch(`${at}/network/`)).text();
    assert.match(page, /data-api="\/api\/network"/);
    const { blocks } = await until(async () => {
      const r = await (await fetch(`${at}/api/network/blocks?count=5`)).json();
      return r.blocks?.find((b) => b.height === h2 && b.ni.ops.length) && r;
    }, 'the playground\'s network view', 60);
    assert.deepEqual(blocks.find((b) => b.height === h2).ni.ops.map((o) => [o.kind, o.counts]), [['name', true],
      ['set', true]]);
    assert.equal((await (await fetch(`${at}/api/playground`)).json()).network, 'regtest');
    assert.match(logs.playground, /the network view at \/network\//);
  });

  test('no secrets in the logs', () => {
    for (const [what, log] of Object.entries(logs)) assert.ok(!PASS || !log.includes(PASS), `${what} logged the RPC password`);
    assert.match(logs.netview, /serving http/);
  });
});
