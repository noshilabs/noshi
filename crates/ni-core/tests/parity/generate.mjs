// Parity fixtures for ni-core: ni-wallet (the JavaScript reference) plans every kind of transaction on fixed inputs,
// and this saves what it built. tests/parity.rs plans the same with ni-core and must get byte-identical unsigned
// transactions, the same ids, fees, sizes and locations.
//   node crates/ni-core/tests/parity/generate.mjs        (writes fixtures.json next to it)
// Needs packages/wallet, packages/protocol and packages/sites with their node_modules. Randomness is seeded, so the
// same reference gives the same file; each plan's single-use reveal key is recorded for ni-core to use.

import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { brotliCompressSync } from 'node:zlib';
// ni-wallet's own copies of its dependencies
const btc = await import('../../../../packages/wallet/node_modules/@scure/btc-signer/index.js');
const { hex } = await import('../../../../packages/wallet/node_modules/@scure/base/index.js');
import {
  walletFromMnemonic, planInscribe, planSend, planTransfer, planRecovery, createSite, publishVersion,
  registerName, setName, createRing, updateRing, signGuestbook, InsufficientFundsError, NETWORKS,
} from '../../../../packages/wallet/src/index.js';
import { sha256Hex, encodeOp } from '../../../../packages/protocol/src/index.js';
import { routerHtml } from '../../../../packages/sites/src/index.js';

// Seeded "randomness": reveal keys and signatures come out the same on every run
let counter = 0;
Object.defineProperty(globalThis.crypto, 'getRandomValues', {
  configurable: true,
  value(array) {
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    for (let i = 0; i < bytes.length; i += 32) {
      const block = createHash('sha256').update(`ni-core parity ${counter++}`).digest();
      bytes.set(block.subarray(0, Math.min(32, bytes.length - i)), i);
    }
    return array;
  },
});

// The public test phrase; never a real wallet
const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const ACCOUNT = 18;
const w = walletFromMnemonic(PHRASE, { network: 'regtest', account: ACCOUNT });
const m = walletFromMnemonic(PHRASE, { network: 'mainnet', account: ACCOUNT });
const other = walletFromMnemonic(PHRASE, { network: 'regtest', account: ACCOUNT + 1 });
const utf8 = (s) => new TextEncoder().encode(s);
const txid = (byte) => byte.repeat(32);

const coins = (wallet) => [
  { txid: txid('aa'), vout: 1, value: 5_000, address: wallet.receive(1).address },
  { txid: txid('aa'), vout: 0, value: 100_000_000, address: wallet.change(0).address },
  { txid: txid('bb'), vout: 3, value: 20_000, address: wallet.receive(0).address },
];

// --- records ---

const coinRecord = ({ txid: t, vout, value, address }) => ({ txid: t, vout, value, address });

function inscribePlanRecord(plan) {
  return {
    revealKey: plan.revealKey,
    commit: {
      hex: hex.encode(plan.commit.tx.unsignedTx),
      txid: plan.commit.txid,
      fee: plan.commit.fee,
      vsize: plan.commit.vsize,
      address: plan.commit.address,
      value: plan.commit.value,
      inputs: plan.commit.inputs.map(coinRecord),
      change: plan.commit.change && coinRecord(plan.commit.change),
      tree: plan.commit.tree,
    },
    reveal: {
      hex: hex.encode(plan.reveal.tx.unsignedTx),
      txid: plan.reveal.txid,
      fee: plan.reveal.fee,
      vsize: plan.reveal.vsize,
    },
    ids: plan.ids,
    locations: plan.locations,
    parentLocations: plan.parentLocations,
    pointers: plan.inscriptions.map((i) => i.pointer),
    fees: plan.fees,
    postage: plan.postage,
    tip: plan.tip,
    total: plan.total,
  };
}

function sendPlanRecord(plan) {
  return {
    hex: hex.encode(plan.tx.unsignedTx),
    txid: plan.txid,
    vsize: plan.vsize,
    fee: plan.fee,
    inputs: plan.inputs.map(coinRecord),
    amount: plan.amount,
    change: plan.change && coinRecord(plan.change),
    total: plan.total,
  };
}

const inscriptionRecord = (ins) => ({
  contentType: ins.contentType ?? null,
  contentEncoding: ins.contentEncoding ?? null,
  metaprotocol: ins.metaprotocol ?? null,
  parents: ins.parents ?? [],
  delegate: ins.delegate ?? null,
  metadata: ins.metadata ? hex.encode(ins.metadata) : null,
  body: hex.encode(ins.body ?? new Uint8Array()),
});

function requestRecord(r) {
  return {
    network: r.network,
    feeRate: r.feeRate,
    funding: r.funding.utxos,
    changeAddress: r.funding.changeAddress,
    parents: r.parents ?? [],
    outputs: r.outputs.map((o) => ({ address: o.address, value: o.value ?? null,
      inscriptions: o.inscriptions.map(inscriptionRecord) })),
    recoveryPubkey: r.recoveryPubkey,
    tip: r.tip ?? null,
  };
}

const filesRecord = (files) => Object.fromEntries(Object.entries(files).map(([path, f]) =>
  [path, { body: hex.encode(typeof f.body === 'string' ? utf8(f.body) : f.body), contentType: f.contentType ?? null }]));

const cases = [];

// planInscribe on its own, with the request recorded
function inscribe(name, request) {
  const plan = planInscribe(request);
  cases.push({ name, kind: 'inscribe', request: requestRecord(request), plan: inscribePlanRecord(plan) });
  return plan;
}

function insufficient(name, fn) {
  try {
    fn();
  } catch (err) {
    if (!(err instanceof InsufficientFundsError)) throw err;
    cases.push({ name, kind: 'insufficient', needed: err.needed, available: err.available });
    return;
  }
  throw new Error(`${name}: expected InsufficientFundsError`);
}

const text = (s, extra = {}) => ({ contentType: 'text/plain;charset=utf-8', body: utf8(s), ...extra });

// 1. one inscription, no parents
const single = inscribe('single', { network: 'regtest', feeRate: 1, recoveryPubkey: w.recoveryPubkey,
  funding: { utxos: coins(w), changeAddress: w.change(0).address },
  outputs: [{ address: w.receive(3).address, inscriptions: [text('hello')] }] });

// 2. mainnet, a fractional fee rate and a tip
inscribe('mainnet-tip', { network: 'mainnet', feeRate: 2.5, recoveryPubkey: m.recoveryPubkey,
  funding: { utxos: coins(m), changeAddress: m.change(0).address },
  outputs: [{ address: m.receive(0).address, inscriptions: [text('<h1>hi</h1>', { contentType: 'text/html' })] }],
  tip: { address: m.receive(7).address, amount: 20000 } });

// 3. a tip at its address's dust limit (P2WPKH: 2,940), to a segwit v0 address, for two inscriptions
const wpkh = btc.p2wpkh(hex.decode(`02${w.receive(3).pubkey}`), NETWORKS.regtest).address;
inscribe('tip-dust', { network: 'regtest', feeRate: 1, recoveryPubkey: w.recoveryPubkey,
  funding: { utxos: coins(w), changeAddress: w.change(0).address },
  outputs: [{ address: w.receive(4).address, inscriptions: [text('a'), text('b')] }],
  tip: { address: wpkh, amount: 2940 } });

// 4. a batch: two parents, separate outputs, pointers, metadata in chunks, an encoded body, a delegate
const parent = (byte, value, address, offset) => ({ id: `${txid(byte)}i0`, txid: txid(byte), vout: 0, value, address,
  ...(offset === undefined ? {} : { offset }) });
const p0 = parent('cc', 20_000, w.receive(2).address);
const p1 = parent('dd', 12_345, w.change(2).address, 7);
const metadata = Uint8Array.from([0x59, 0x02, 0xbc, ...new Uint8Array(700).fill(0x42)]);
inscribe('batch-parents-pointers', { network: 'regtest', feeRate: 3, recoveryPubkey: w.recoveryPubkey,
  funding: { utxos: coins(w), changeAddress: w.change(0).address }, parents: [p0, p1],
  outputs: [
    { address: w.receive(5).address, value: 3600, inscriptions: [text('one', { parents: [p0.id, p1.id] })] },
    { address: w.receive(6).address, inscriptions: [
      text('two', { parents: [p1.id], metadata, metaprotocol: 'ni' }),
      { contentType: 'text/html;charset=utf-8', contentEncoding: 'br',
        body: new Uint8Array(brotliCompressSync(Buffer.from('<p>three</p>'.repeat(200)))) },
      { delegate: `${txid('ee')}i3` },
    ] },
    { address: wpkh, value: 3000, inscriptions: [text('x'.repeat(1500))] },
  ] });

// 5. a site: the root and version 1 together, then version 2 reusing what didn't change, then a restore of
// version 1 (everything known, only the commit inscribed)
const ctx = (wallet, extra = {}) => ({ wallet, ord: fakeOrd, network: wallet.network, feeRate: 1, ...extra });
const contents = new Map(); // id → bytes, for HEAD's hashes
const ops = new Map(); // id → an op as encodeOp gives it (a name's registration, which signGuestbook checks)
const fakeOrd = {
  inscription: async () => null,
  content: async (id) => (ops.has(id) ? { contentType: ops.get(id).contentType, bytes: ops.get(id).body }
    : contents.has(id) ? { contentType: 'application/octet-stream', bytes: contents.get(id) } : null),
  base: 'http://fake', fetch: async () => { throw new Error('no network here'); },
};
function after(funding, plan) {
  const spent = new Set(plan.commit.inputs.map((u) => `${u.txid}:${u.vout}`));
  const rest = funding.filter((u) => !spent.has(`${u.txid}:${u.vout}`));
  return plan.commit.change ? [...rest, plan.commit.change] : rest;
}

const router = routerHtml();
const gif = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, 0x80, 0, 0, 0xff, 0xff, 0xff, 0, 0, 0,
  0x21, 0xf9, 4, 1, 0, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0, 0x3b]);
const v1Files = {
  'index.html': { body: '<html><body><h1>Home</h1><a href="about.html">About</a></body></html>' },
  'about.html': { body: '<p>About me</p>' },
  'copy.html': { body: '<p>About me</p>' },
  'css/site.css': { body: 'body { background: #c0c0c0 }' },
  'img/me.gif': { body: gif },
  'notes.txt': { body: 'plain notes', contentType: 'text/plain' },
};
const ring = `${txid('ab')}i0`;
const funding0 = coins(w);
const about = { title: 'Home & garden', description: 'A site for the parity fixtures', type: 'site' };
const site = await createSite(ctx(w), { html: router, about, funding: funding0 });
const v1 = await publishVersion(ctx(w), { rootId: site.rootId, root: site.location, head: null, files: v1Files,
  message: 'first version', rings: [ring], funding: after(funding0, site.plan) });
cases.push({ name: 'site-v1', kind: 'site', router: hex.encode(utf8(router)), about, funding: funding0,
  files: filesRecord(v1Files), message: 'first version', rings: [ring],
  plans: [inscribePlanRecord(site.plan), inscribePlanRecord(v1.plan)], rootId: site.rootId, commitId: v1.commitId,
  version: { reused: v1.version.reused, added: v1.version.added, changed: v1.version.changed,
    removed: v1.version.removed, bytes: v1.version.bytes } });
for (const [path, id] of Object.entries(v1.ids)) {
  const f = v1Files[path].body;
  contents.set(id, typeof f === 'string' ? utf8(f) : f);
}

const logo = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const logoId = `${txid('fe')}i9`;
const v2Files = {
  'index.html': { body: '<html><body><h1>Home v2</h1><a href="blog/">Blog</a></body></html>' },
  'about.html': v1Files['about.html'],
  'copy.html': v1Files['copy.html'],
  'img/me.gif': v1Files['img/me.gif'],
  'notes.txt': v1Files['notes.txt'],
  'blog/index.html': { body: '<p>first post</p>' },
  'img/logo.png': { body: logo },
};
const known = { [await sha256Hex(logo)]: logoId };
const funding1 = after(after(funding0, site.plan), v1.plan);
const root1 = v1.plan.parentLocations[site.rootId];
const head1 = { id: v1.commitId, op: v1.version.op };
const v2 = await publishVersion(ctx(w), { rootId: site.rootId, root: root1, head: head1, files: v2Files, known,
  message: 'version 2', funding: funding1 });
const contentsRecord = (ids) => Object.fromEntries(ids.map((id) => [id, hex.encode(contents.get(id))]));
cases.push({ name: 'site-v2', kind: 'version', funding: funding1, root: { id: site.rootId, ...root1 },
  head: { id: head1.id, op: new TextDecoder().decode(encodeOp(head1.op).body) },
  contents: contentsRecord(Object.values(v1.ids)), files: filesRecord(v2Files), known, message: 'version 2',
  plan: inscribePlanRecord(v2.plan), commitId: v2.commitId,
  version: { reused: v2.version.reused, added: v2.version.added, changed: v2.version.changed,
    removed: v2.version.removed, bytes: v2.version.bytes } });

for (const [path, id] of Object.entries(v2.ids)) {
  if (contents.has(id)) continue;
  const f = v2Files[path].body;
  contents.set(id, typeof f === 'string' ? utf8(f) : f);
}
const restoreKnown = {};
for (const [path, id] of Object.entries(v1.ids)) restoreKnown[await sha256Hex(contents.get(id))] = id;
const funding2 = after(funding1, v2.plan);
const root2 = v2.plan.parentLocations[site.rootId];
const head2 = { id: v2.commitId, op: v2.version.op };
const restore = await publishVersion(ctx(w), { rootId: site.rootId, root: root2, head: head2,
  files: Object.fromEntries(Object.keys(v1.ids).map((p) => [p, { body: contents.get(v1.ids[p]) }])),
  known: restoreKnown, message: 'restore version 1', funding: funding2 });
cases.push({ name: 'site-restore', kind: 'version', funding: funding2, root: { id: site.rootId, ...root2 },
  head: { id: head2.id, op: new TextDecoder().decode(encodeOp(head2.op).body) },
  contents: contentsRecord(Object.values(v2.ids).filter((id) => contents.has(id))),
  files: filesRecord(Object.fromEntries(Object.keys(v1.ids).map((p) => [p, { body: contents.get(v1.ids[p]) }]))),
  known: restoreKnown, message: 'restore version 1', plan: inscribePlanRecord(restore.plan),
  commitId: restore.commitId,
  version: { reused: restore.version.reused, added: restore.version.added, changed: restore.version.changed,
    removed: restore.version.removed, bytes: restore.version.bytes } });

// 6. a name, with and without a tip; then its records
const claim = await registerName(ctx(w), { name: ' Alice.LTC ', funding: coins(w) });
cases.push({ name: 'name-claim', kind: 'name', input: ' Alice.LTC ', funding: coins(w), tip: null,
  plan: inscribePlanRecord(claim.plan), registrationId: claim.registrationId });
const tip = { address: w.receive(16).address, amount: 20000 };
const paid = await registerName(ctx(w, { tip }), { name: 'bob.litecoin', funding: coins(w) });
cases.push({ name: 'name-claim-tip', kind: 'name', input: 'bob.litecoin', funding: coins(w), tip,
  plan: inscribePlanRecord(paid.plan), registrationId: paid.registrationId });

const records = { ltc: w.receive(0).address, 2: 'two', avatar: `${txid('ad')}i0`, btc: 'bc1pexample' };
const setFunding = after(coins(w), claim.plan);
const set = await setName(ctx(w), { registrationId: claim.registrationId, registration: claim.location,
  site: site.rootId, records, funding: setFunding });
cases.push({ name: 'name-set', kind: 'set', parent: { id: claim.registrationId, ...claim.location },
  site: site.rootId, records: Object.entries(records), funding: setFunding, op: new TextDecoder().decode(encodeOp(set.op).body),
  plan: inscribePlanRecord(set.plan) });

// 7. a webring, and an update as its child
const members = ['alice.ltc', 'Bob.LITECOIN', site.rootId];
const created = await createRing(ctx(w), { title: 'Area 51', members, funding: coins(w) });
cases.push({ name: 'ring-create', kind: 'ring', title: 'Area 51', members, funding: coins(w),
  plan: inscribePlanRecord(created.plan) });
const updateFunding = after(coins(w), created.plan);
const updated = await updateRing(ctx(w), { ringId: created.ringId, ring: created.location, title: 'Area 51 (new)',
  members: ['bob.litecoin'], funding: updateFunding });
cases.push({ name: 'ring-update', kind: 'ring-update', parent: { id: created.ringId, ...created.location },
  title: 'Area 51 (new)', members: ['bob.litecoin'], funding: updateFunding, plan: inscribePlanRecord(updated.plan) });

// 8. payments, a transfer, a sweep
function send(name, args) {
  const plan = planSend(args);
  cases.push({ name, kind: 'send', network: args.network, feeRate: args.feeRate, funding: args.funding.utxos,
    changeAddress: args.funding.changeAddress, to: args.to, amount: args.amount, plan: sendPlanRecord(plan) });
}
const pkh = btc.p2pkh(hex.decode(`03${w.receive(8).pubkey}`), NETWORKS.regtest).address;
send('send', { network: 'regtest', feeRate: 1, to: other.receive(0).address, amount: 1_000_000,
  funding: { utxos: coins(w), changeAddress: w.change(0).address } });
send('send-all', { network: 'regtest', feeRate: 2, to: pkh, amount: 'all',
  funding: { utxos: coins(w), changeAddress: w.change(0).address } });
send('send-no-change', { network: 'regtest', feeRate: 1, to: wpkh, amount: 100_000_000 + 5_000 - 3_000,
  funding: { utxos: coins(w), changeAddress: w.change(0).address } });

const held = { txid: claim.location.txid, vout: claim.location.vout, value: claim.location.value,
  address: claim.location.address };
const transfer = planTransfer({ network: 'regtest', feeRate: 1, inscription: held, to: other.receive(0).address,
  funding: { utxos: coins(w), changeAddress: w.change(0).address } });
cases.push({ name: 'transfer', kind: 'transfer', feeRate: 1, inscription: held, to: other.receive(0).address,
  funding: coins(w), changeAddress: w.change(0).address, plan: sendPlanRecord(transfer) });

const commits = [single.commit, claim.plan.commit].map(({ txid: t, vout, value, address, tree }) =>
  ({ txid: t, vout, value, address, tree }));
const sweep = planRecovery({ network: 'regtest', feeRate: 1, commits, to: w.change(0).address });
cases.push({ name: 'recovery', kind: 'recovery', feeRate: 1, commits, to: w.change(0).address,
  plan: sendPlanRecord(sweep) });

// 9. not enough money: the same numbers in the error
const poor = [{ txid: txid('99'), vout: 0, value: 9_000, address: w.receive(0).address }];
insufficient('insufficient-inscribe', () => planInscribe({ network: 'regtest', feeRate: 1,
  recoveryPubkey: w.recoveryPubkey, funding: { utxos: poor, changeAddress: w.change(0).address },
  outputs: [{ address: w.receive(0).address, inscriptions: [text('x')] }] }));
cases.at(-1).request = { funding: poor };
insufficient('insufficient-send', () => planSend({ network: 'regtest', feeRate: 1, to: w.receive(1).address,
  amount: 9_000, funding: { utxos: poor, changeAddress: w.change(0).address } }));

// 10. one coin for all of it (ni-builder's planPublish, "Point <name> at this site"): a new site's root, version 1,
// then the name's set pointing at the site, each paid by what the one before leaves, its change included
const drip = [{ txid: txid('5a'), vout: 1, value: 5_000_000, address: w.change(0).address }];
const pointFiles = { 'index.html': { body: '<h1>One coin</h1>' }, 'me.txt': { body: 'hello' } };
const pointRecords = { ltc: w.receive(0).address, 7: 'seven', email: 'me@example.com' };
const site1 = await createSite(ctx(w), { html: router, funding: drip });
const version1 = await publishVersion(ctx(w), { rootId: site1.rootId, root: site1.location, head: null,
  files: pointFiles, message: 'one coin', funding: after(drip, site1.plan) });
const pointed = await setName(ctx(w), { registrationId: claim.registrationId, registration: claim.location,
  site: site1.rootId, records: pointRecords, funding: after(after(drip, site1.plan), version1.plan) });
cases.push({ name: 'site-point', kind: 'site-point', router: hex.encode(utf8(router)), funding: drip,
  files: filesRecord(pointFiles), message: 'one coin', parent: { id: claim.registrationId, ...claim.location },
  records: Object.entries(pointRecords), op: new TextDecoder().decode(encodeOp(pointed.op).body),
  plans: [site1.plan, version1.plan, pointed.plan].map(inscribePlanRecord), rootId: site1.rootId,
  commitId: version1.commitId, setId: pointed.setId });

// 11. guestbook entries: an anonymous sign alone in its output, and one signed as alice.ltc, a child of its
// registration in setName's layout (after everything else, so the cases above keep their seeded keys)
const message = 'Love the stars!\nCome see my aquarium 🐠';
const anonymous = await signGuestbook(ctx(w), { site: site.rootId, message, funding: coins(w) });
cases.push({ name: 'guestbook-sign', kind: 'sign', site: site.rootId, message, from: null, funding: coins(w),
  op: new TextDecoder().decode(encodeOp(anonymous.op).body), plan: inscribePlanRecord(anonymous.plan) });
ops.set(claim.registrationId, encodeOp({ p: 'ni', op: 'name', name: claim.name }));
const signFunding = after(coins(w), claim.plan);
const named = await signGuestbook(ctx(w), { site: site.rootId, message, name: 'Alice.LTC',
  registrationId: claim.registrationId, registration: claim.location, funding: signFunding });
cases.push({ name: 'guestbook-sign-name', kind: 'sign', site: site.rootId, message, from: 'Alice.LTC',
  parent: { id: claim.registrationId, ...claim.location }, funding: signFunding,
  op: new TextDecoder().decode(encodeOp(named.op).body), plan: inscribePlanRecord(named.plan) });

// Keys: the same phrase gives the same addresses on every network and account
const keys = [];
for (const network of ['mainnet', 'testnet', 'regtest']) {
  for (const account of [0, 1, ACCOUNT]) {
    const wallet = walletFromMnemonic(PHRASE, { network, account });
    keys.push({ network, account, receive: [0, 1, 7].map((i) => wallet.receive(i).address),
      change: [0, 1].map((i) => wallet.change(i).address), recoveryPubkey: wallet.recoveryPubkey, xpub: wallet.xpub });
  }
}

const out = new URL('./fixtures.json', import.meta.url);
writeFileSync(out, JSON.stringify({ description: 'Written by generate.mjs from ni-wallet; tests/parity.rs checks ni-core against it.', phrase: PHRASE, account: ACCOUNT, keys, cases }, null, 1) + '\n');
console.log(`${cases.length} cases, ${keys.length} key sets → ${out.pathname}`);
