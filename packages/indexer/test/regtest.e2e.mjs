// End to end on the shared Litecoin regtest chain: publish a site, a name and a ring with ni-wallet, index the whole
// chain from block 0, serve /ni/*, check it, then rebuild into a second index and compare stateHash.
// Run from packages/indexer: ../wallet/tools/regtest.sh run node test/regtest.e2e.mjs
// Skipped unless NI_REGTEST_RPC and NI_REGTEST_ORD are set. Nothing here prints the credentials.

import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  walletFromMnemonic, makeOrd as walletOrd, makeRpc, utxos, createSite, publishVersion, registerName, setName,
  createRing, updateRing, broadcast,
} from '../../wallet/src/index.js';
import { makeOrd, openDb, makeSync, makeResolver, serve } from '../src/index.js';

const { NI_REGTEST_RPC: RPC, NI_REGTEST_ORD: ORD, NI_REGTEST_RPC_USER: USER, NI_REGTEST_RPC_PASS: PASS } =
  process.env;
// A well-known test mnemonic, used on regtest only; account 12 keeps it apart from other tests' wallets
const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe('indexer on regtest', { skip: !(RPC && ORD) && 'set NI_REGTEST_RPC and NI_REGTEST_ORD' }, () => {
  const wallet = walletFromMnemonic(MNEMONIC, { network: 'regtest', account: 12 });
  const ctx = RPC && { wallet, ord: walletOrd(ORD), rpc: makeRpc(RPC, { user: USER, password: PASS }),
    network: 'regtest', feeRate: 1 };
  const sink = wallet.receive(9).address;
  const name = `t${Math.random().toString(36).slice(2, 10)}.ltc`;
  const dir = mkdtempSync(join(tmpdir(), 'ni-indexer-e2e-'));
  const v1Files = {
    'index.html': { body: '<!doctype html><title>e2e</title><a href="about.html">about</a>' },
    'about.html': { body: '<!doctype html><title>about</title><p>indexer e2e, version one</p>' },
  };
  const v2Files = { ...v1Files,
    'about.html': { body: '<!doctype html><title>about</title><p>indexer e2e, version two</p>' } };
  let ord;
  let db;
  let server;
  let base;
  let site;
  let v1;
  let v2;
  let reg;
  let ring;
  let tip;
  const report = {};

  async function mine(n = 1, to = sink) {
    await ctx.rpc.generateToAddress(n, to);
    const height = await ctx.rpc.getBlockCount();
    for (let i = 0; i < 240; i++) {
      if ((await ctx.ord.blockheight()) >= height) return height;
      await sleep(250);
    }
    throw new Error(`ord did not reach height ${height}`);
  }

  const send = (flow) => broadcast(ctx, flow.hex);
  const change = (flow) => [flow.plan.commit.change];
  const get = async (path) => {
    const res = await fetch(base + path, { redirect: 'manual' });
    return { status: res.status, headers: res.headers, text: await res.text() };
  };

  before(async () => {
    const balance = (await utxos(ctx)).reduce((sum, u) => sum + u.value, 0);
    report.balance_before = balance;
    if (balance < 50_000_000) await mine(101, wallet.receive(0).address);
  });

  after(async () => {
    server?.closeAllConnections();
    server?.close();
    ord?.close();
    db?.close();
    rmSync(dir, { recursive: true, force: true });
    console.log(JSON.stringify({ e2e: { name, ...report } }));
  });

  test('publish: a site and v1, then a name, its set, a ring, v2 and a ring update', async () => {
    site = await createSite(ctx, { html: '<!doctype html><title>indexer e2e</title><h1>indexer e2e</h1>' });
    v1 = await publishVersion(ctx, { rootId: site.rootId, root: site.location, head: null, funding: change(site),
      files: v1Files, message: 'v1' });
    await send(site);
    await send(v1);
    await mine();

    reg = await registerName(ctx, { name });
    const set = await setName(ctx, { registrationId: reg.registrationId, registration: reg.location,
      site: site.rootId, funding: change(reg) });
    ring = await createRing(ctx, { title: 'e2e ring', members: [site.rootId], funding: change(set) });
    v2 = await publishVersion(ctx, { rootId: site.rootId, files: v2Files, message: 'v2', rings: [ring.ringId],
      funding: change(ring) });
    const update = await updateRing(ctx, { ringId: ring.ringId, ring: ring.location, title: 'e2e ring 2',
      members: [name, site.rootId], funding: change(v2) });
    for (const flow of [reg, set, ring, v2, update]) await send(flow);
    report.published_at = await mine();
  });

  test('index from block 0 and serve', async () => {
    ord = makeOrd(ORD);
    db = openDb(join(dir, 'a.db'));
    const sync = makeSync({ ord, db, chain: 'regtest', start: 0 });
    const t0 = performance.now();
    await sync.run({ once: true });
    tip = db.tip().height;
    report.index = { seconds: +((performance.now() - t0) / 1000).toFixed(1), tip, ...sync.stats, ...db.counts() };
    assert.ok(tip >= report.published_at);
    assert.equal(sync.stats.errors, 0);
    server = await serve({ db, ord, resolver: makeResolver({ db, ord }), chain: 'regtest', start: 0 }, { port: 0 });
    base = `http://127.0.0.1:${server.address().port}`;
  });

  test('name → site → HEAD is v2', async () => {
    const n = JSON.parse((await get(`/ni/api/name/${name.toUpperCase()}`)).text);
    assert.equal(n.registration.id, reg.registrationId);
    assert.equal(n.registration.owner, wallet.receive(0).address);
    assert.equal(n.set.site, site.rootId);
    const s = JSON.parse((await get(`/ni/api/site/${site.rootId}`)).text);
    assert.deepEqual(s.versions.map((v) => [v.id, v.number, v.message]), [[v1.commitId, 1, 'v1'],
      [v2.commitId, 2, 'v2']]);
    assert.equal(s.version.id, v2.commitId);
    assert.deepEqual(s.version.tree, v2.ids);
    assert.deepEqual(s.version.rings, [ring.ringId]);
  });

  test('files: /ni/<name>/about.html is v2, @1 is v1, /ni/<root>/ works', async () => {
    const head = await get(`/ni/${name}/about.html`);
    assert.equal(head.status, 200);
    assert.equal(head.text, v2Files['about.html'].body);
    assert.equal(head.headers.get('content-type'), 'text/html;charset=utf-8');
    assert.equal((await get(`/ni/${name}@1/about.html`)).text, v1Files['about.html'].body);
    const root = await get(`/ni/${site.rootId}/`);
    assert.equal(root.status, 200);
    assert.equal(root.text, v1Files['index.html'].body);
    assert.equal((await get(`/ni/${name}`)).status, 301);
    assert.equal((await get(`/ni/${name}/nope.html`)).status, 404);
  });

  test('ring members and status', async () => {
    const r = JSON.parse((await get(`/ni/api/ring/${ring.ringId}`)).text);
    assert.equal(r.title, 'e2e ring 2');
    // the ring's own list, as its newest update has it, and the sites in the ring (both list each other)
    assert.deepEqual(r.sites.map((x) => x.member), [name, site.rootId]);
    assert.deepEqual(r.sites.map((x) => [x.site, x.listed]), [[site.rootId, true], [site.rootId, true]]);
    assert.deepEqual(r.members.map((x) => x.site), [site.rootId, site.rootId]);
    const status = JSON.parse((await get('/ni/api/status')).text);
    assert.equal(status.chain, 'regtest');
    assert.equal(status.start, 0);
    assert.equal(status.height, tip);
    assert.ok(status.ord_height >= tip);
    assert.ok(status.ops >= 6 && status.names >= 1 && status.sites >= 1);
    report.status = status;
  });

  test('rebuild into a second index: same stateHash', async () => {
    const db2 = openDb(join(dir, 'b.db'));
    try {
      await makeSync({ ord, db: db2, chain: 'regtest', start: 0, stop: tip }).run({ once: true });
      assert.equal(db2.tip().height, tip);
      report.state_hash = db.stateHash(tip);
      assert.equal(db2.stateHash(tip), report.state_hash);
    } finally {
      db2.close();
    }
  });
});
