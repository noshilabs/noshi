// End to end on a Litecoin regtest chain with our ord fork: sites, versions, chaining, galleries, names, dust.
// Skipped unless NI_REGTEST_RPC and NI_REGTEST_ORD are set (tools/regtest.sh test sets them, with
// NI_REGTEST_RPC_USER and NI_REGTEST_RPC_PASS). Every run uses a fresh wallet, funded by the regtest faucet (account 0
// of the public test phrase, a regtest-only wallet); nothing it prints is a secret.

import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as btc from '@scure/btc-signer';
import { hex } from '@scure/base';
import { fetchVersion, filePath } from 'ni-protocol';
import {
  generateMnemonic, walletFromMnemonic, makeOrd, makeRpc, network, utxos, createSite, publishVersion, registerName,
  setName, gallery, broadcast, planSend, signSend, DUST, TAPROOT_DUST, dustLimit,
} from '../src/index.js';

const FAUCET_PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

const { NI_REGTEST_RPC: RPC, NI_REGTEST_ORD: ORD, NI_REGTEST_RPC_USER: USER, NI_REGTEST_RPC_PASS: PASS } =
  process.env;
const utf8 = (s) => new TextEncoder().encode(s);
const text = (b) => new TextDecoder().decode(b);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe('regtest end to end', { skip: !(RPC && ORD) && 'set NI_REGTEST_RPC and NI_REGTEST_ORD' }, () => {
  const rpc = RPC && makeRpc(RPC, { user: USER, password: PASS });
  const ord = ORD && makeOrd(ORD);
  // Generated here and never printed; its coins exist only on this regtest chain
  const wallet = walletFromMnemonic(generateMnemonic(), { network: 'regtest' });
  const ctx = { wallet, ord, rpc, network: 'regtest', feeRate: 1 };
  const sink = wallet.receive(9).address; // later blocks pay here, outside the funding addresses

  const created = new Map(); // id → { name, second }: second = a child or a batch member (cursed pre-jubilee)
  const inscribed = new Set(); // every outpoint this run put an inscription in
  const changes = new Set(); // commit change outpoints, the only funding ord can't vouch for yet
  const costs = [];
  let site1;
  let v1;
  let v2;

  async function mine(n = 1, to = sink) {
    await rpc.generateToAddress(n, to);
    const height = await rpc.getBlockCount();
    for (let i = 0; i < 240; i++) {
      if ((await ord.blockheight()) >= height) return height;
      await sleep(250);
    }
    throw new Error(`ord did not reach height ${height}`);
  }

  // Broadcast a flow's transactions after checking its funding, and keep what it cost
  async function send(step, flow) {
    const { plan } = flow;
    for (const u of plan.commit.inputs) {
      const outpoint = `${u.txid}:${u.vout}`;
      assert.ok(!inscribed.has(outpoint), `${step}: funding ${outpoint} holds one of our inscriptions`);
      const o = await ord.output(outpoint);
      if (o?.indexed) {
        assert.deepEqual(o.inscriptions ?? [], [], `${step}: funding ${outpoint} is inscribed`);
        assert.deepEqual(Object.keys(o.runes ?? {}), [], `${step}: funding ${outpoint} holds runes`);
      } else {
        assert.ok(changes.has(outpoint), `${step}: funding ${outpoint} is neither indexed nor our change`);
      }
    }
    const sent = await broadcast(ctx, flow.hex);
    assert.equal(sent.commitTxid, plan.commit.txid);
    assert.equal(sent.revealTxid, plan.reveal.txid);
    // The node's vsize is the plan's: fees were sized from the final shape, to the vbyte
    assert.equal(sent.accepted[0].vsize, plan.commit.vsize, `${step}: commit vsize`);
    assert.equal(sent.accepted[1].vsize, plan.reveal.vsize, `${step}: reveal vsize`);
    for (const loc of [...Object.values(plan.locations), ...Object.values(plan.parentLocations)]) {
      inscribed.add(`${loc.txid}:${loc.vout}`);
    }
    if (plan.commit.change) changes.add(`${plan.commit.change.txid}:${plan.commit.change.vout}`);
    costs.push({ step, inscriptions: plan.ids.length, commit: { vsize: plan.commit.vsize, fee: plan.commit.fee },
      reveal: { vsize: plan.reveal.vsize, fee: plan.reveal.fee }, postage: plan.postage, total: plan.total });
    return sent;
  }

  // A child sits after its parent's input, and a batch shares one input: both were cursed before the jubilee
  const label = (ids, name, { child = false } = {}) => ids.forEach((id, i) =>
    created.set(id, { name: ids.length > 1 ? `${name} i${i}` : name, second: child || i > 0 }));
  const satpoint = async (id) => (await ord.inscription(id)).satpoint;

  before(async () => {
    // two coins from the faucet: this far into regtest's halvings a mined coinbase is too small for the chained steps
    const faucet = walletFromMnemonic(FAUCET_PHRASE, { network: 'regtest', account: 0 });
    const from = { wallet: faucet, ord, rpc, network: 'regtest',
      addresses: [faucet.receive(0).address, ...Array.from({ length: 20 }, (_, i) => faucet.change(i).address)] };
    for (let i = 0; i < 2; i++) {
      const plan = planSend({ network: 'regtest', feeRate: 1, to: wallet.receive(0).address, amount: 25_000_000,
        funding: { utxos: await utxos(from), changeAddress: faucet.change(0).address } });
      await rpc.sendRawTransaction(signSend(plan, faucet).hex);
    }
    await mine();
  });

  after(() => {
    console.log(JSON.stringify({ costs }, null, 1));
  });

  test('a. createSite: an HTML root in ord, at our address', async () => {
    site1 = await createSite(ctx, { html: '<!doctype html><title>site one</title><h1>Site one</h1>' });
    label([site1.rootId], 'site1 root');
    await send('a createSite', site1);
    await mine();
    const info = await ord.inscription(site1.rootId);
    assert.ok(info, 'root is in ord');
    assert.ok(info.number >= 0, `root number ${info.number} is not cursed`);
    assert.equal(info.address, ctx.wallet.receive(0).address);
    assert.equal(info.content_type, 'text/html;charset=utf-8');
    assert.equal(info.satpoint, `${site1.plan.reveal.txid}:0:0`);
  });

  const v1Files = {
    'index.html': { body: '<!doctype html><title>home</title><a href="about.html">about</a>' },
    'about.html': { body: '<!doctype html><title>about</title><p>version one</p>' },
    'style.css': { body: 'body { background: #c0c0c0; }' },
  };

  test('b. publishVersion v1: one reveal, commit child of the root, files i1..i3 in one shared output', async () => {
    v1 = await publishVersion(ctx, { rootId: site1.rootId, files: v1Files, message: 'first' });
    assert.equal(v1.plan.ids.length, 4);
    assert.equal(v1.version.head, null);
    label(v1.plan.ids, 'site1 v1', { child: true });
    await send('b publishVersion v1', v1);
    await mine();
    const tx = v1.plan.reveal.txid;
    assert.equal(v1.commitId, `${tx}i0`);
    assert.deepEqual((await ord.inscription(v1.commitId)).parents, [site1.rootId]);
    assert.deepEqual((await ord.children(site1.rootId)).ids, [v1.commitId]);
    // tree order is by path: about.html i1, index.html i2, style.css i3
    assert.deepEqual(v1.version.op.tree, { 'about.html': 'i1', 'index.html': 'i2', 'style.css': 'i3' });
    for (const [path, ref] of Object.entries(v1.version.op.tree)) {
      const content = await ord.content(`${tx}${ref}`);
      assert.equal(text(content.bytes), v1Files[path].body, path);
      assert.deepEqual((await ord.inscription(`${tx}${ref}`)).parents, [], `${path} has no parent`);
    }
    // The root came back to output 0, offset 0; the version's four inscriptions share output 1, one sat apart
    assert.equal(await satpoint(site1.rootId), `${tx}:0:0`);
    const shared = await ord.output(`${tx}:1`);
    assert.deepEqual([...shared.inscriptions].sort(), [...v1.plan.ids].sort());
    const points = await Promise.all(v1.plan.ids.map(satpoint));
    assert.deepEqual(points, [0, 1, 2, 3].map((n) => `${tx}:1:${n}`));
  });

  test('c. publishVersion v2: only the changed file is inscribed; pins and filePath resolve', async () => {
    const files = { ...v1Files, 'about.html': { body: '<!doctype html><title>about</title><p>version two</p>' } };
    v2 = await publishVersion(ctx, { rootId: site1.rootId, files, message: 'second' });
    assert.equal(v2.version.head, v1.commitId);
    assert.equal(v2.plan.ids.length, 2, 'commit + about.html');
    assert.deepEqual(v2.version.changed, ['about.html']);
    assert.deepEqual(v2.version.op.tree, { 'about.html': 'i1', 'index.html': v1.ids['index.html'],
      'style.css': v1.ids['style.css'] });
    assert.equal(v2.version.op.parent, v1.commitId);
    label(v2.plan.ids, 'site1 v2', { child: true });
    await send('c publishVersion v2', v2);
    await mine();
    assert.deepEqual((await ord.children(site1.rootId)).ids, [v1.commitId, v2.commitId]);

    const gw = { base: ord.base };
    const v1Height = (await ord.inscription(v1.commitId)).height;
    assert.equal((await fetchVersion(site1.rootId, {}, gw)).id, v2.commitId);
    assert.equal((await fetchVersion(site1.rootId, {}, { ...gw, count: true })).number, 2);
    assert.equal((await fetchVersion(site1.rootId, { v: 1 }, gw)).id, v1.commitId);
    assert.equal((await fetchVersion(site1.rootId, { h: v1Height }, gw)).id, v1.commitId);
    const head = await fetchVersion(site1.rootId, {}, gw);
    for (const path of Object.keys(files)) {
      const id = filePath(head.op, head.id, path);
      assert.equal(text((await ord.content(id)).bytes), files[path].body, path);
    }
    assert.equal(filePath(head.op, head.id, ''), v1.ids['index.html']);
  });

  let site2;
  let site2v1;

  test('d. chained: a new site and its first version in one block', async () => {
    site2 = await createSite(ctx, { html: '<!doctype html><title>site two</title><h1>Site two</h1>' });
    // The root and the change exist only in the plan so far; the next plan spends both
    site2v1 = await publishVersion(ctx, { rootId: site2.rootId, root: site2.location,
      funding: [site2.plan.commit.change], files: { 'index.html': { body: '<p>two, version one</p>' } } });
    assert.equal(site2v1.version.head, null);
    label([site2.rootId], 'site2 root');
    label(site2v1.plan.ids, 'site2 v1', { child: true });
    await send('d createSite (chained)', site2);
    await send('d publishVersion (chained)', site2v1);
    const height = await mine();
    for (const id of [site2.rootId, site2v1.commitId]) assert.equal((await ord.inscription(id)).height, height);
    assert.deepEqual((await ord.children(site2.rootId)).ids, [site2v1.commitId]);
    assert.equal(await satpoint(site2.rootId), `${site2v1.plan.reveal.txid}:0:0`);
  });

  test('e. gallery: properties in ord, /gallery, /galleries, and the roots in /collections', async () => {
    const items = [{ id: site1.rootId, title: 'Site one' }, { id: site2.rootId, title: 'Site two' }];
    const g = await gallery(ctx, { html: '<!doctype html><title>What\'s Cool</title>', title: "What's Cool", items });
    label([g.galleryId], 'gallery');
    await send('e gallery', g);
    await mine();
    const info = await ord.inscription(g.galleryId);
    assert.deepEqual(info.properties, {
      gallery: items.map(({ id, title }) => ({ id, attributes: { title, traits: {} } })),
      attributes: { title: "What's Cool", traits: {} },
    });
    assert.deepEqual((await ord.gallery(g.galleryId)).ids, items.map((i) => i.id));
    assert.ok((await ord.galleries()).ids.includes(g.galleryId));
    const collections = await (await fetch(`${ord.base}/collections`)).text();
    for (const id of [site1.rootId, site2.rootId]) assert.ok(collections.includes(id), `${id} in /collections`);
  });

  test('f. registerName alice.ltc, then setName pointing at site one', async () => {
    const reg = await registerName(ctx, { name: 'alice.ltc' });
    label([reg.registrationId], 'name alice.ltc');
    await send('f registerName', reg);
    await mine();
    const set = await setName(ctx, { registrationId: reg.registrationId, site: site1.rootId,
      records: { ltc: ctx.wallet.receive(0).address } });
    label([set.setId], 'set alice.ltc', { child: true });
    await send('f setName', set);
    await mine();
    assert.deepEqual((await ord.children(reg.registrationId)).ids, [set.setId]);
    assert.equal(await satpoint(reg.registrationId), `${set.plan.reveal.txid}:0:0`);
    assert.deepEqual(JSON.parse(text((await ord.content(set.setId)).bytes)),
      { p: 'ni', op: 'set', site: site1.rootId, records: { ltc: ctx.wallet.receive(0).address } });
  });

  test('g. safety: funding is cardinal; children and batch members are vindicated, not cursed', async () => {
    for (const u of await utxos(ctx)) assert.ok(!inscribed.has(`${u.txid}:${u.vout}`));
    const summary = [];
    for (const [id, { name, second }] of created) {
      const { number, charms } = await ord.inscription(id);
      summary.push({ name, number, charms });
      assert.ok(number >= 0, `${name} is cursed (${number})`);
      assert.equal(charms.includes('vindicated'), second, `${name}: vindicated is ${!second}`);
    }
    console.log(JSON.stringify({ inscriptions: summary }));
  });

  test('h. dust: the smallest output the node relays, by type, is dustLimit', async () => {
    // the biggest coin: each spend's change is a coin of its own now, some of them small
    const [coin] = (await utxos(ctx)).sort((a, b) => b.value - a.value);
    const net = network('regtest');
    const signer = wallet.signerFor(coin.address);
    const script = btc.OutScript.encode(btc.Address(net).decode(coin.address));
    const accepts = async (to, value) => {
      const tx = new btc.Transaction();
      tx.addInput({ txid: coin.txid, index: coin.vout, witnessUtxo: { script, amount: BigInt(coin.value) } });
      tx.addOutputAddress(to, BigInt(value), net);
      tx.addOutputAddress(wallet.change(5).address, BigInt(coin.value - value - 1000), net);
      signer.sign(tx, 0);
      tx.finalize();
      const r = await rpc.testMempoolAccept(hex.encode(tx.extract()));
      return { allowed: r.allowed, reason: r['reject-reason'] };
    };
    const pub = hex.decode(`02${wallet.receive(5).pubkey}`);
    const targets = { p2tr: wallet.receive(5).address, p2wpkh: btc.p2wpkh(pub, net).address,
      p2pkh: btc.p2pkh(pub, net).address };
    const measured = {};
    for (const [type, to] of Object.entries(targets)) {
      // Bitcoin's limits (330, 546) are dust on Litecoin; search up to 100,000, or what the coin leaves with change
      // above dust (coinbases are small this far into regtest's halvings)
      let lo = 1;
      let hi = Math.min(100_000, coin.value - 10_000);
      assert.equal((await accepts(to, hi)).allowed, true);
      assert.equal((await accepts(to, lo)).reason, 'dust');
      while (hi - lo > 1) {
        const mid = Math.floor((lo + hi) / 2);
        if ((await accepts(to, mid)).allowed) hi = mid;
        else lo = mid;
      }
      measured[type] = hi;
      assert.equal(hi, dustLimit(btc.OutScript.encode(btc.Address(net).decode(to))), `${type} dust`);
    }
    console.log(JSON.stringify({ dust: measured }));
    assert.equal(measured.p2tr, TAPROOT_DUST);
    assert.equal(measured.p2pkh, DUST);
  });
});
