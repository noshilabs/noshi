// NI flows against a fake ord (behind the real makeOrd client) and a fake node: funding, layouts, refusals.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hex } from '@scure/base';
import { parseOp, sha256Hex } from 'ni-protocol';
import {
  walletFromMnemonic, makeOrd, parseRevealTx, decodeProperties, utxos, createSite, publishVersion, registerName,
  setName, createRing, updateRing, signGuestbook, gallery, broadcast, broadcastRegistration, revealWhenReady,
  commitStatus, makeEsplora, DEFAULT_POSTAGE, TAPROOT_DUST,
} from '../src/index.js';

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const wallet = walletFromMnemonic(MNEMONIC, { network: 'regtest' });
const stranger = walletFromMnemonic('legal winner thank year wave sausage worth useful legal winner thank yellow',
  { network: 'regtest' });
const ME = wallet.receive(0).address;
const CHANGE = wallet.change(0).address;
const utf8 = (s) => new TextEncoder().encode(s);
const text = (b) => new TextDecoder().decode(b);
const tx = (byte) => byte.repeat(32);

// A fake ord: inscriptions (with content and children) and address outputs, served the way ord serves them
function fakeOrd() {
  const inscriptions = new Map(); // id → { satpoint, address, value, contentType, body, children: [{ id, height }] }
  const outputs = new Map(); // address → [api Output]
  const seen = [];
  const fetch = async (url) => {
    const { pathname, searchParams } = new URL(url);
    seen.push(pathname);
    const json = (v) => new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json' } });
    let m;
    if ((m = /^\/inscription\/(.+)$/.exec(pathname))) {
      const i = inscriptions.get(m[1]);
      return i ? json({ id: m[1], satpoint: i.satpoint, address: i.address, value: i.value }) : new Response('', { status: 404 });
    }
    if ((m = /^\/outputs\/(.+)$/.exec(pathname))) {
      assert.equal(searchParams.get('type'), 'cardinal');
      return json(outputs.get(decodeURIComponent(m[1])) ?? []);
    }
    if ((m = /^\/content\/(.+)$/.exec(pathname))) {
      const i = inscriptions.get(m[1]);
      return i ? new Response(i.body, { headers: { 'content-type': i.contentType } }) : new Response('', { status: 404 });
    }
    if ((m = /^\/r\/children\/([^/]+)\/inscriptions(?:\/(\d+))?$/.exec(pathname))) {
      const i = inscriptions.get(m[1]);
      if (!i) return new Response('', { status: 404 });
      return json({ children: Number(m[2] ?? 0) === 0 ? i.children : [], more: false, page: Number(m[2] ?? 0) });
    }
    return new Response('', { status: 404 });
  };
  return { ord: makeOrd('http://ord.fake', { fetch }), inscriptions, outputs, seen };
}

const output = (txid, vout, value, address, extra = {}) => ({ outpoint: `${txid}:${vout}`, value, address,
  indexed: true, spent: false, inscriptions: [], runes: {}, confirmations: 6, ...extra });

function setup() {
  const fake = fakeOrd();
  fake.outputs.set(ME, [output(tx('a1'), 0, 50_000_000, ME)]);
  const ctx = { wallet, ord: fake.ord, network: 'regtest', feeRate: 1 };
  return { ...fake, ctx };
}

const ROOT = `${tx('77')}i0`;
const addRoot = (fake, address = ME) => fake.inscriptions.set(ROOT, { satpoint: `${tx('77')}:0:0`, address,
  value: DEFAULT_POSTAGE, contentType: 'text/html;charset=utf-8', body: utf8('<h1>root</h1>'), children: [] });

test('utxos: only indexed, unspent, uninscribed, rune-free outputs at our addresses; the node drops the rest', async () => {
  const { ctx, outputs } = setup();
  outputs.set(ME, [
    output(tx('a1'), 0, 1_000_000, ME),
    output(tx('a2'), 0, 1_000_000, ME, { indexed: false }),
    output(tx('a3'), 0, 1_000_000, ME, { spent: true }),
    output(tx('a4'), 0, 10_000, ME, { inscriptions: [`${tx('a4')}i0`] }),
    output(tx('a5'), 0, 1_000_000, ME, { runes: { 'UNCOMMON•GOODS': { amount: 1 } } }),
    output(tx('a6'), 0, 5_000_000_000, ME), // an immature coinbase, by the node's account
    output(tx('a7'), 0, 1_000_000, ME), // spent in the mempool: the node no longer has it
  ]);
  outputs.set(CHANGE, [output(tx('c1'), 1, 2_000_000, CHANGE)]);
  assert.deepEqual((await utxos(ctx)).map((u) => u.txid), [tx('a1'), tx('a6'), tx('a7'), tx('c1')]);
  const rpc = { getTxOut: async (txid) => (txid === tx('a7') ? null
    : { coinbase: txid === tx('a6'), confirmations: txid === tx('a6') ? 99 : 6 }) };
  assert.deepEqual(await utxos({ ...ctx, rpc }), [
    { txid: tx('a1'), vout: 0, value: 1_000_000, address: ME },
    { txid: tx('c1'), vout: 1, value: 2_000_000, address: CHANGE },
  ]);
  await assert.rejects(utxos({ ...ctx, addresses: [stranger.receive(0).address] }), /not an address of this wallet/);
});

test('createSite: one HTML inscription, alone in its output at ctx.address', async () => {
  const { ctx } = setup();
  const site = await createSite(ctx, { html: '<h1>hi</h1>' });
  assert.equal(site.plan.ids.length, 1);
  assert.deepEqual(site.location, { txid: site.plan.reveal.txid, vout: 0, offset: 0, value: DEFAULT_POSTAGE,
    address: ME });
  const [env] = parseRevealTx(site.hex.revealHex);
  assert.equal(env.contentType, 'text/html;charset=utf-8');
  assert.equal(text(env.body), '<h1>hi</h1>');
  assert.equal(site.plan.commit.change.address, CHANGE);
});

test('publishVersion, first version: the root is spent and returned, commit i0 is its child, files follow', async () => {
  const fake = setup();
  addRoot(fake);
  const files = { 'index.html': { body: '<p>home</p>' }, 'css/site.css': { body: 'p{}' } };
  const v1 = await publishVersion(fake.ctx, { rootId: ROOT, files, message: 'hello' });
  const { plan } = v1;
  assert.equal(v1.version.head, null);
  assert.deepEqual(plan.parentLocations[ROOT], { txid: plan.reveal.txid, vout: 0, offset: 0, value: DEFAULT_POSTAGE,
    address: ME });
  assert.equal(hex.encode(plan.reveal.tx.getInput(0).txid), tx('77'), 'reveal input 0 is the root');
  assert.equal(plan.reveal.tx.outputsLength, 2, 'root back, then one shared output');
  const envs = parseRevealTx(v1.hex.revealHex);
  assert.deepEqual(envs.map((e) => e.parents), [[ROOT], [], []]);
  assert.deepEqual(envs.map((e) => e.pointer), [null, DEFAULT_POSTAGE + 1, DEFAULT_POSTAGE + 2]);
  const op = parseOp(envs[0].body, envs[0].contentType);
  assert.deepEqual(op, { p: 'ni', op: 'commit', tree: { 'css/site.css': 'i1', 'index.html': 'i2' }, message: 'hello' });
  assert.deepEqual(v1.ids, { 'css/site.css': `${plan.reveal.txid}i1`, 'index.html': `${plan.reveal.txid}i2` });
  assert.equal(text(envs[2].body), '<p>home</p>');
  assert.equal(envs[2].contentType, 'text/html;charset=utf-8');
});

test('publishVersion, next version: HEAD from ord, unchanged files reused by hash, only changes inscribed', async () => {
  const fake = setup();
  addRoot(fake);
  const head = `${tx('88')}i0`;
  const tree = { 'about.html': 'i1', 'index.html': 'i2' };
  fake.inscriptions.set(head, { contentType: 'application/json',
    body: utf8(JSON.stringify({ p: 'ni', op: 'commit', tree })) });
  fake.inscriptions.set(`${tx('88')}i1`, { contentType: 'text/html', body: utf8('<p>about</p>') });
  fake.inscriptions.set(`${tx('88')}i2`, { contentType: 'text/html', body: utf8('<p>home</p>') });
  fake.inscriptions.get(ROOT).children = [{ id: head, height: 200 }];
  const v2 = await publishVersion(fake.ctx, { rootId: ROOT,
    files: { 'about.html': { body: '<p>about, again</p>' }, 'index.html': { body: '<p>home</p>' } } });
  assert.equal(v2.version.head, head);
  assert.deepEqual(v2.version.changed, ['about.html']);
  assert.equal(v2.plan.ids.length, 2);
  assert.deepEqual(v2.version.op.tree, { 'about.html': 'i1', 'index.html': `${tx('88')}i2` });
  assert.equal(v2.version.op.parent, head);
  assert.equal(v2.ids['index.html'], `${tx('88')}i2`);
  // only HEAD's files that are still in the tree were read
  assert.ok(fake.seen.includes(`/content/${tx('88')}i2`));
  await assert.rejects(publishVersion(fake.ctx, { rootId: ROOT,
    files: { 'about.html': { body: '<p>about</p>' }, 'index.html': { body: '<p>home</p>' } } }), /nothing to publish/);
  assert.equal(await sha256Hex('<p>home</p>'), await sha256Hex(fake.inscriptions.get(`${tx('88')}i2`).body));
});

test('publishVersion refuses a root this wallet can\'t sign for, and one ord doesn\'t know', async () => {
  const fake = setup();
  addRoot(fake, stranger.receive(0).address);
  await assert.rejects(publishVersion(fake.ctx, { rootId: ROOT, files: { 'index.html': { body: 'x' } } }),
    /can't sign for/);
  const empty = setup();
  await assert.rejects(publishVersion(empty.ctx, { rootId: ROOT, files: { 'index.html': { body: 'x' } } }),
    /not in ord/);
});

test('chained: createSite then publishVersion from the plan alone (root location, change as funding)', async () => {
  const fake = setup();
  const site = await createSite(fake.ctx, { html: '<h1>new</h1>' });
  fake.seen.length = 0;
  const v1 = await publishVersion(fake.ctx, { rootId: site.rootId, root: site.location,
    funding: [site.plan.commit.change], files: { 'index.html': { body: 'v1' } } });
  assert.equal(v1.version.head, null);
  assert.deepEqual(fake.seen, [`/inscription/${site.rootId}`], 'asks ord about the root once, finds nothing');
  assert.deepEqual(v1.plan.commit.inputs.map((u) => u.txid), [site.plan.commit.txid]);
  assert.equal(hex.encode(v1.plan.reveal.tx.getInput(0).txid), site.plan.reveal.txid, 'spends the unmined root');
  assert.equal(v1.plan.parentLocations[site.rootId].txid, v1.plan.reveal.txid);
});

test('registerName and setName: the set is a child of the registration; a non-name parent is refused', async () => {
  const fake = setup();
  const reg = await registerName(fake.ctx, { name: ' Alice.LTC ' });
  assert.equal(reg.name, 'alice.ltc');
  const [env] = parseRevealTx(reg.hex.revealHex);
  assert.equal(text(env.body), 'alice.ltc');
  assert.equal(env.contentType, 'text/plain;charset=utf-8');

  const regId = `${tx('99')}i0`;
  fake.inscriptions.set(regId, { satpoint: `${tx('99')}:0:0`, address: ME, value: DEFAULT_POSTAGE,
    contentType: 'text/plain;charset=utf-8', body: env.body });
  const set = await setName(fake.ctx, { registrationId: regId, site: ROOT, records: { ltc: ME } });
  const [setEnv] = parseRevealTx(set.hex.revealHex);
  assert.deepEqual(setEnv.parents, [regId]);
  assert.deepEqual(parseOp(setEnv.body, setEnv.contentType), { p: 'ni', op: 'set', site: ROOT, records: { ltc: ME } });
  assert.equal(set.plan.parentLocations[regId].vout, 0);

  addRoot(fake);
  await assert.rejects(setName(fake.ctx, { registrationId: ROOT, site: ROOT }), /not a name registration/);
});

test('createRing and updateRing: the update is a child of the ring; a non-ring parent is refused', async () => {
  const fake = setup();
  const ring = await createRing(fake.ctx, { title: 'Area 51', members: ['alice.ltc', ROOT] });
  const [env] = parseRevealTx(ring.hex.revealHex);
  assert.deepEqual(env.parents ?? [], []);
  assert.deepEqual(parseOp(env.body, env.contentType), { p: 'ni', op: 'ring', title: 'Area 51',
    members: ['alice.ltc', ROOT] });

  const ringId = `${tx('98')}i0`;
  fake.inscriptions.set(ringId, { satpoint: `${tx('98')}:0:0`, address: ME, value: DEFAULT_POSTAGE,
    contentType: 'application/json', body: env.body });
  const update = await updateRing(fake.ctx, { ringId, title: 'Area 51', members: ['alice.ltc', 'bob.litecoin'] });
  const [upEnv] = parseRevealTx(update.hex.revealHex);
  assert.deepEqual(upEnv.parents, [ringId]);
  assert.deepEqual(update.op.members, ['alice.ltc', 'bob.litecoin']);
  assert.equal(update.plan.parentLocations[ringId].vout, 0);

  addRoot(fake);
  await assert.rejects(updateRing(fake.ctx, { ringId: ROOT, title: 'X', members: ['x.ltc'] }), /not a ring/);
});

test('signGuestbook: anonymous alone in its output; as a name, a child of that name\'s registration only', async () => {
  const fake = setup();
  const anonymous = await signGuestbook(fake.ctx, { site: ROOT, message: 'Love the stars!\nCome back' });
  const [env] = parseRevealTx(anonymous.hex.revealHex);
  assert.deepEqual(env.parents ?? [], []);
  assert.equal(text(env.body), `{"p":"ni","op":"sign","site":"${ROOT}","message":"Love the stars!\\nCome back"}`);
  assert.equal(anonymous.signId, anonymous.plan.ids[0]);
  assert.equal(anonymous.plan.reveal.tx.outputsLength, 1, 'the signer keeps it, in its own output');

  const regId = `${tx('99')}i0`;
  fake.inscriptions.set(regId, { satpoint: `${tx('99')}:0:0`, address: ME, value: DEFAULT_POSTAGE,
    contentType: 'text/plain;charset=utf-8', body: utf8('alice.ltc') });
  const named = await signGuestbook(fake.ctx, { site: ROOT, name: ' Alice.LTC ', registrationId: regId,
    message: 'hi' });
  const [named0] = parseRevealTx(named.hex.revealHex);
  assert.deepEqual(named0.parents, [regId]);
  assert.deepEqual(parseOp(named0.body, named0.contentType), { p: 'ni', op: 'sign', site: ROOT, name: 'alice.ltc',
    message: 'hi' });
  assert.equal(named.plan.parentLocations[regId].vout, 0, 'the registration goes back first');

  // another name's registration proves nothing, given where it is or not; nor does one ord doesn't have, or one that
  // lost; a message that isn't plain text never reaches the chain
  await assert.rejects(signGuestbook(fake.ctx, { site: ROOT, name: 'bob.ltc', registrationId: regId, message: 'hi' }),
    /not bob\.ltc's registration/);
  const location = { txid: tx('99'), vout: 0, value: DEFAULT_POSTAGE, address: ME };
  await assert.rejects(signGuestbook(fake.ctx, { site: ROOT, name: 'bob.ltc', registrationId: regId,
    registration: location, message: 'hi' }), /not bob\.ltc's registration/);
  await assert.rejects(signGuestbook(fake.ctx, { site: ROOT, name: 'alice.ltc', registrationId: `${tx('98')}i0`,
    registration: location, message: 'hi' }), /not in ord yet/);
  const indexer = (id) => ({ name: async (n) => (n === 'alice.ltc' ? { name: n, registration: { id } } : null) });
  await assert.rejects(signGuestbook({ ...fake.ctx, indexer: indexer(`${tx('97')}i0`) }, { site: ROOT,
    name: 'alice.ltc', registrationId: regId, message: 'hi' }), /by the indexer, not/);
  const won = await signGuestbook({ ...fake.ctx, indexer: indexer(regId) }, { site: ROOT, name: 'alice.ltc',
    registrationId: regId, registration: location, message: 'hi' });
  assert.equal(won.plan.parentLocations[regId].vout, 0);
  await assert.rejects(signGuestbook(fake.ctx, { site: ROOT, name: 'bob.ltc', message: 'hi' }), /registration/);
  await assert.rejects(signGuestbook(fake.ctx, { site: ROOT, registrationId: regId, message: 'hi' }), /give the name/);
  await assert.rejects(signGuestbook(fake.ctx, { site: ROOT, message: '\u001b[2J' }), /plain text/);
  await assert.rejects(signGuestbook(fake.ctx, { site: 'alice.ltc', message: 'hi' }), /inscription id/);
});

test('gallery: an HTML page with tag-17 items and titles', async () => {
  const { ctx } = setup();
  const items = [{ id: ROOT, title: 'Root' }, { id: `${tx('66')}i3`, title: 'Other' }];
  const g = await gallery(ctx, { html: '<h1>cool</h1>', title: 'Cool', items });
  const [env] = parseRevealTx(g.hex.revealHex);
  assert.equal(env.contentType, 'text/html;charset=utf-8');
  assert.deepEqual(decodeProperties(env.properties), { title: 'Cool', traits: {},
    gallery: items.map(({ id, title }) => ({ id, title, traits: {} })) });
  await assert.rejects(gallery(ctx, { html: 'x', items: [] }), /at least one/);
});

test('broadcast: commit then reveal, each tested first; a refusal stops before anything else is sent', async () => {
  const calls = [];
  const rpc = {
    testMempoolAccept: async (h) => (calls.push(['test', h]), h === 'bad' ? { allowed: false,
      'reject-reason': 'dust' } : { allowed: true, vsize: 1 }),
    sendRawTransaction: async (h) => (calls.push(['send', h]), `txid-${h}`),
  };
  const sent = await broadcast({ rpc }, { commitHex: 'c', revealHex: 'r' });
  assert.deepEqual(calls, [['test', 'c'], ['send', 'c'], ['test', 'r'], ['send', 'r']]);
  assert.equal(sent.revealTxid, 'txid-r');
  calls.length = 0;
  await assert.rejects(broadcast({ rpc }, { commitHex: 'bad', revealHex: 'r' }), /refuses the commit: dust/);
  assert.deepEqual(calls, [['test', 'bad']]);
});

test('ctx.tip: a flow pays it once, whatever it inscribes (a version: all its files)', async () => {
  const tip = { address: stranger.receive(0).address, amount: 4_000 };
  const fake = setup();
  addRoot(fake);
  const ctx = { ...fake.ctx, tip };
  const files = { 'index.html': { body: '<p>home</p>' }, 'a.html': { body: 'a' }, 'b.html': { body: 'b' } };
  const v1 = await publishVersion(ctx, { rootId: ROOT, files });
  assert.deepEqual(v1.plan.tip, { address: tip.address, value: 4_000, vout: 2 });
  const reg = await registerName(ctx, { name: 'alice.ltc' });
  assert.equal(reg.plan.tip.value, 4_000);
  const ring = await createRing(ctx, { title: 'r', members: ['alice.ltc'] });
  assert.equal(ring.plan.total, ring.plan.fees + ring.plan.postage + 4_000);
  assert.equal((await createSite(fake.ctx, { html: 'x' })).plan.tip, null, 'off unless asked for');
});

// A node that answers gettxout and getblockcount from a script of heights; sends are recorded
function fakeNode({ tips, commitHeight }) {
  const calls = [];
  let i = 0;
  return {
    calls,
    getBlockCount: async () => tips[Math.min(i, tips.length - 1)],
    getTxOut: async () => {
      const tip = tips[Math.min(i++, tips.length - 1)];
      if (commitHeight === undefined) return null;
      return { confirmations: commitHeight == null || commitHeight > tip ? 0 : tip - commitHeight + 1 };
    },
    testMempoolAccept: async (h) => (calls.push(['test', h]), { allowed: true }),
    sendRawTransaction: async (h) => (calls.push(['send', h]), `txid-${h}`),
  };
}

test('commitStatus: where a commit output stands, from a node or esplora', async () => {
  assert.deepEqual(await commitStatus(fakeNode({ tips: [120], commitHeight: 118 }), { txid: tx('c0') }),
    { height: 118, tip: 120 });
  assert.deepEqual(await commitStatus(fakeNode({ tips: [120], commitHeight: null }), { txid: tx('c0') }),
    { height: null, tip: 120 });
  assert.equal(await commitStatus(fakeNode({ tips: [120] }), { txid: tx('c0') }), null);
  const esplora = makeEsplora('http://esplora.fake/api', { fetch: async (url) => {
    if (url.endsWith('/blocks/tip/height')) return new Response('120');
    if (url.includes(tx('c0'))) return Response.json({ confirmed: true, block_height: 119 });
    return new Response('Transaction not found', { status: 404 });
  } });
  assert.deepEqual(await commitStatus(esplora, { txid: tx('c0') }), { height: 119, tip: 120 });
  assert.equal(await commitStatus(esplora, { txid: tx('c1') }), null);
});

test('broadcastRegistration: the commit, then its reveal at once; a reveal whose commit is gone, nothing', async () => {
  const node = fakeNode({ tips: [200], commitHeight: null });
  const events = [];
  const sent = await broadcastRegistration({ rpc: node }, { commitHex: 'c', revealHex: 'r' }, {
    onCommit: async ({ commitTxid }) => events.push(['commit', commitTxid, node.calls.length]) });
  assert.deepEqual(node.calls, [['test', 'c'], ['send', 'c'], ['test', 'r'], ['send', 'r']]);
  assert.deepEqual(events, [['commit', 'txid-c', 2]]);
  assert.deepEqual({ ...sent, accepted: undefined }, { commitTxid: 'txid-c', revealTxid: 'txid-r',
    accepted: undefined });

  // resumed after a reload: the reveal goes, unless its commit is gone
  const resumed = fakeNode({ tips: [207], commitHeight: 201 });
  assert.equal((await revealWhenReady({ rpc: resumed }, { commitTxid: 'txid-c', revealHex: 'r' })).revealTxid,
    'txid-r');
  await assert.rejects(revealWhenReady({ rpc: fakeNode({ tips: [207] }) }, { commitTxid: 'txid-c', revealHex: 'r' }),
    /gone from the node/);
});
