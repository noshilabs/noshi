// planInscribe and signPlan: layouts with 0, 1 and 2 parents, shared and separate outputs, signing and fee bounds.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as btc from '@scure/btc-signer';
import { hex } from '@scure/base';
import {
  walletFromMnemonic, planInscribe, signPlan, parseRevealTx, network, cbor, DEFAULT_POSTAGE, DUST, TAPROOT_DUST,
  dustLimit, InsufficientFundsError,
} from '../src/index.js';

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const wallet = walletFromMnemonic(MNEMONIC, { network: 'regtest' });
const NET = network('regtest');
const utf8 = (s) => new TextEncoder().encode(s);
const fakeTxid = (byte) => byte.repeat(32);

const funding = (value = 100_000_000, byte = 'aa') => ({
  utxos: [
    { txid: fakeTxid(byte), vout: 1, value: 5_000, address: wallet.receive(1).address },
    { txid: fakeTxid(byte), vout: 0, value, address: wallet.receive(1).address },
  ],
  changeAddress: wallet.change(0).address,
});
const parent = (byte, value = DEFAULT_POSTAGE) => ({
  id: `${fakeTxid(byte)}i0`, txid: fakeTxid(byte), vout: 0, value, address: wallet.receive(2).address,
});
const file = (text, extra = {}) => ({ contentType: 'text/plain;charset=utf-8', body: utf8(text), ...extra });

const decodeTx = (txHex) => btc.Transaction.fromRaw(hex.decode(txHex), { allowUnknownOutputs: true,
  allowUnknownInputs: true, disableScriptCheck: true });
const outputsOf = (tx) => Array.from({ length: tx.outputsLength }, (_, i) => tx.getOutput(i));
const addressOf = (script) => btc.Address(NET).encode(btc.OutScript.decode(script));

// Signs, then checks both transactions pay feeRate × their real vsize, to the litoshi
function signAndCheckFees(plan, inputValues = {}) {
  const signed = signPlan(plan, wallet);
  const commit = decodeTx(signed.commitHex);
  const reveal = decodeTx(signed.revealHex);
  assert.equal(commit.id, plan.commit.txid);
  assert.equal(reveal.id, plan.reveal.txid);
  const commitIn = plan.commit.inputs.reduce((n, u) => n + u.value, 0);
  const commitOut = outputsOf(commit).reduce((n, o) => n + Number(o.amount), 0);
  const revealIn = Object.values(plan.parentLocations).reduce((n, p) => n + p.value, 0) + plan.commit.value;
  const revealOut = outputsOf(reveal).reduce((n, o) => n + Number(o.amount), 0);
  for (const [name, tx, fee] of [['commit', commit, commitIn - commitOut], ['reveal', reveal, revealIn - revealOut]]) {
    assert.equal(fee, plan[name].fee, `${name} fee`);
    assert.equal(tx.vsize, plan[name].vsize, `${name} vsize`);
    assert.ok(fee >= plan.feeRate * tx.vsize, `${name} pays at least feeRate × vsize`);
    assert.ok(fee < (plan.feeRate + 1) * tx.vsize, `${name} pays less than (feeRate + 1) × vsize`);
  }
  assert.equal(plan.fees, plan.commit.fee + plan.reveal.fee);
  assert.equal(plan.total, plan.fees + plan.postage + (plan.tip?.value ?? 0));
  return { signed, commit, reveal, envs: parseRevealTx(signed.revealHex), inputValues };
}

test('no parents, one inscription: no pointer, output 0, commit output = postage + reveal fee', () => {
  const plan = planInscribe({ network: 'regtest', feeRate: 1, funding: funding(), recoveryPubkey: wallet.recoveryPubkey,
    outputs: [{ address: wallet.receive(3).address, inscriptions: [file('hello')] }] });
  assert.deepEqual(plan.ids, [`${plan.reveal.txid}i0`]);
  assert.deepEqual(plan.locations[plan.ids[0]], { txid: plan.reveal.txid, vout: 0, offset: 0,
    value: DEFAULT_POSTAGE, address: wallet.receive(3).address });
  assert.deepEqual(plan.parentLocations, {});
  assert.equal(plan.inscriptions[0].pointer, null);
  assert.equal(plan.commit.value, DEFAULT_POSTAGE + plan.reveal.fee);
  assert.equal(plan.postage, DEFAULT_POSTAGE);
  // largest first: the 1 LTC coin alone pays, change goes to the change address
  assert.deepEqual(plan.commit.inputs.map((u) => u.value), [100_000_000]);
  assert.equal(plan.commit.change.address, wallet.change(0).address);
  assert.equal(plan.commit.change.value, 100_000_000 - plan.commit.value - plan.commit.fee);
  assert.ok(plan.commit.address.startsWith('rltc1p'));
  // NUMS internal key: no key-path spend; the recovery leaf is the wallet's key
  assert.equal(plan.commit.tree.internalKey, hex.encode(btc.TAPROOT_UNSPENDABLE_KEY));
  assert.equal(plan.commit.tree.recovery.script, `20${wallet.recoveryPubkey}ac`);
  assert.equal(plan.revealKey.length, 64);

  const { reveal, envs } = signAndCheckFees(plan);
  assert.equal(reveal.inputsLength, 1);
  assert.deepEqual(outputsOf(reveal).map((o) => [addressOf(o.script), Number(o.amount)]),
    [[wallet.receive(3).address, DEFAULT_POSTAGE]]);
  assert.equal(envs.length, 1);
  assert.equal(envs[0].id, plan.ids[0]);
  assert.equal(new TextDecoder().decode(envs[0].body), 'hello');
  assert.equal(envs[0].pointer, null);
});

test('one parent, shared output (a site version): parent first, pointers one sat apart', () => {
  const root = parent('bb');
  const site = wallet.receive(4).address;
  const plan = planInscribe({ network: 'regtest', feeRate: 2.5, funding: funding(), parents: [root],
    recoveryPubkey: wallet.recoveryPubkey,
    outputs: [{ address: site, inscriptions: [
      file('{"p":"ni","op":"commit"}', { contentType: 'application/json', parents: [root.id] }),
      file('<h1>hi</h1>', { contentType: 'text/html;charset=utf-8' }),
      file('body{}', { contentType: 'text/css' }),
    ] }] });
  // the commit input's first sat is at offset 10,000 (after the parent), so only i1 and i2 need pointers
  assert.deepEqual(plan.inscriptions.map((i) => i.pointer), [null, 10_001, 10_002]);
  assert.deepEqual(plan.ids.map((id) => plan.locations[id].vout), [1, 1, 1]);
  assert.deepEqual(plan.ids.map((id) => plan.locations[id].offset), [0, 1, 2]);
  assert.deepEqual(plan.parentLocations, { [root.id]: { txid: plan.reveal.txid, vout: 0, offset: 0,
    value: root.value, address: root.address } });

  const { reveal, envs } = signAndCheckFees(plan);
  // inputs: the parent, then the commit output
  assert.equal(reveal.getInput(0).txid && hex.encode(reveal.getInput(0).txid), root.txid);
  assert.equal(hex.encode(reveal.getInput(1).txid), plan.commit.txid);
  assert.deepEqual(outputsOf(reveal).map((o) => [addressOf(o.script), Number(o.amount)]),
    [[root.address, root.value], [site, DEFAULT_POSTAGE]]);
  assert.deepEqual(envs.map((e) => [e.input, e.pointer, e.parents]),
    [[1, null, [root.id]], [1, 10_001, []], [1, 10_002, []]]);
  assert.deepEqual(envs.map((e) => e.id), plan.ids);
});

test('two parents, separate outputs: both parents back first, in order, then one output each', () => {
  const p0 = parent('cc', 20_000);
  const p1 = { ...parent('dd', 12_345), offset: 7, address: wallet.change(2).address };
  const a = wallet.receive(5).address;
  const b = wallet.receive(6).address;
  const plan = planInscribe({ network: 'regtest', feeRate: 3, funding: funding(), parents: [p0, p1],
    recoveryPubkey: wallet.recoveryPubkey,
    outputs: [
      { address: a, value: 3600, inscriptions: [file('one', { parents: [p0.id, p1.id] })] },
      { address: b, inscriptions: [file('two', { parents: [p1.id] }), file('three')] },
    ] });
  const parentSum = 20_000 + 12_345;
  assert.deepEqual(plan.inscriptions.map((i) => i.pointer), [null, parentSum + 3600, parentSum + 3601]);
  assert.deepEqual(plan.ids.map((id) => [plan.locations[id].vout, plan.locations[id].offset]), [[2, 0], [3, 0], [3, 1]]);
  assert.equal(plan.postage, 3600 + DEFAULT_POSTAGE);
  assert.equal(plan.parentLocations[p1.id].vout, 1);
  assert.equal(plan.parentLocations[p1.id].offset, 7);

  const { reveal, envs } = signAndCheckFees(plan);
  assert.deepEqual(Array.from({ length: reveal.inputsLength }, (_, i) => hex.encode(reveal.getInput(i).txid)),
    [p0.txid, p1.txid, plan.commit.txid]);
  assert.deepEqual(outputsOf(reveal).map((o) => [addressOf(o.script), Number(o.amount)]),
    [[p0.address, 20_000], [p1.address, 12_345], [a, 3600], [b, DEFAULT_POSTAGE]]);
  assert.deepEqual(envs.map((e) => [e.input, e.pointer, e.parents]),
    [[2, null, [p0.id, p1.id]], [2, parentSum + 3600, [p1.id]], [2, parentSum + 3601, []]]);
});

test('separate outputs without parents: the second output gets a pointer', () => {
  const plan = planInscribe({ network: 'regtest', feeRate: 1, funding: funding(), recoveryPubkey: wallet.recoveryPubkey,
    outputs: [
      { address: wallet.receive(7).address, inscriptions: [file('a')] },
      { address: wallet.receive(8).address, value: 4_000, inscriptions: [file('b')] },
    ] });
  assert.deepEqual(plan.inscriptions.map((i) => i.pointer), [null, DEFAULT_POSTAGE]);
  const { envs } = signAndCheckFees(plan);
  assert.deepEqual(envs.map((e) => e.pointer), [null, DEFAULT_POSTAGE]);
});

test('chained plans: a root, then a child that spends it and the first commit\'s change', () => {
  const owner = wallet.receive(9).address;
  const first = planInscribe({ network: 'regtest', feeRate: 1, funding: funding(), recoveryPubkey: wallet.recoveryPubkey,
    outputs: [{ address: owner, inscriptions: [file('<h1>root</h1>', { contentType: 'text/html' })] }] });
  const rootId = first.ids[0];
  const loc = first.locations[rootId];
  const second = planInscribe({
    network: 'regtest', feeRate: 1, recoveryPubkey: wallet.recoveryPubkey,
    funding: { utxos: [first.commit.change], changeAddress: wallet.change(1).address },
    parents: [{ id: rootId, txid: loc.txid, vout: loc.vout, value: loc.value, address: loc.address }],
    outputs: [{ address: owner, inscriptions: [file('{"p":"ni","op":"commit"}', { parents: [rootId] })] }],
  });
  assert.equal(hex.encode(second.reveal.tx.getInput(0).txid), first.reveal.txid);
  assert.equal(hex.encode(second.commit.tx.getInput(0).txid), first.commit.txid);
  signAndCheckFees(first);
  const { envs } = signAndCheckFees(second);
  assert.deepEqual(envs[0].parents, [rootId]);
});

test('metadata, properties and a delegate survive signing; CBOR tags fall back to a manual witness', () => {
  const big = cbor.encode({ note: 'x'.repeat(591) });
  const plan = planInscribe({ network: 'regtest', feeRate: 1, funding: funding(), recoveryPubkey: wallet.recoveryPubkey,
    outputs: [{ address: wallet.receive(3).address, inscriptions: [
      file('gallery', { contentType: 'text/html', metadata: big, metaprotocol: 'ni',
        properties: { gallery: [{ id: `${'ee'.repeat(32)}i0`, title: 'a site' }], title: 'Area 51' } }),
      { delegate: `${'ee'.repeat(32)}i0`, metadata: Uint8Array.of(0xc1, 0x00) }, // tag 1 (epoch time) 0
    ] }] });
  const { envs } = signAndCheckFees(plan);
  assert.deepEqual(envs[0].metadata, big);
  assert.equal(envs[0].metaprotocol, 'ni');
  assert.ok(envs[0].properties.length > 32);
  assert.equal(envs[1].delegate, `${'ee'.repeat(32)}i0`);
  assert.deepEqual(envs[1].metadata, Uint8Array.of(0xc1, 0x00));
  assert.deepEqual(envs[1].body, new Uint8Array());
});

test('refuses a funding UTXO that is a parent, and other bad input', () => {
  const root = parent('bb');
  const base = { network: 'regtest', feeRate: 1, recoveryPubkey: wallet.recoveryPubkey, parents: [root],
    outputs: [{ address: wallet.receive(3).address, inscriptions: [file('x', { parents: [root.id] })] }] };
  const f = funding();
  assert.throws(() => planInscribe({ ...base, funding: { ...f, utxos: [...f.utxos, { ...root }] } }),
    /holds parent/);
  assert.throws(() => planInscribe({ ...base, funding: f, outputs: [{ address: wallet.receive(3).address,
    inscriptions: [file('x', { parents: [`${'99'.repeat(32)}i0`] })] }] }), /not one of the plan's parents/);
  assert.throws(() => planInscribe({ ...base, funding: f, feeRate: 0.5 }), /fee rate/);
  assert.throws(() => planInscribe({ ...base, funding: f, feeRate: 1001 }), /fee rate/);
  assert.throws(() => planInscribe({ ...base, funding: f, outputs: [{ address: wallet.receive(3).address, value: TAPROOT_DUST - 1,
    inscriptions: [file('x')] }] }), /Output 0 value/);
  assert.throws(() => planInscribe({ ...base, funding: f, parents: [{ ...root, value: TAPROOT_DUST - 1 }] }),
    /Parent 0 value/);
  assert.throws(() => planInscribe({ ...base, funding: f, outputs: [{ address: wallet.receive(3).address,
    inscriptions: [{ ...file('x'), parent: root.id }] }] }), /unknown field "parent"/);
  assert.throws(() => planInscribe({ ...base, funding: f, parents: [root, { ...root, id: `${'bb'.repeat(32)}i1` }] }),
    /already holds/);
  assert.throws(() => planInscribe({ ...base, funding: f, outputs: [{ address: 'ltc1qnotanaddress',
    inscriptions: [file('x')] }] }), /not a valid address/);
  assert.throws(() => planInscribe({ ...base, funding: { utxos: [{ txid: fakeTxid('aa'), vout: 0, value: 1_000,
    address: wallet.receive(1).address }], changeAddress: wallet.change(0).address } }), InsufficientFundsError);
});

test('dust change goes to the fee, and a plan signed by another wallet fails', () => {
  const probe = planInscribe({ network: 'regtest', feeRate: 1, funding: funding(), recoveryPubkey: wallet.recoveryPubkey,
    outputs: [{ address: wallet.receive(3).address, inscriptions: [file('x')] }] });
  // exactly enough for the commit output plus a change-less fee, plus 100 litoshis that can't become change
  const exact = probe.commit.value + probe.commit.vsize - 43 + 100;
  const plan = planInscribe({ network: 'regtest', feeRate: 1, recoveryPubkey: wallet.recoveryPubkey,
    funding: { utxos: [{ txid: fakeTxid('aa'), vout: 0, value: exact, address: wallet.receive(1).address }],
      changeAddress: wallet.change(0).address },
    outputs: [{ address: wallet.receive(3).address, inscriptions: [file('x')] }] });
  assert.equal(plan.commit.change, null);
  assert.equal(plan.commit.tx.outputsLength, 1);
  assert.equal(plan.commit.fee, exact - plan.commit.value);
  // 2,957 litoshis of change would pass Bitcoin's 330 but is dust on Litecoin (3,300 for P2TR): it goes to the fee
  const plan2 = planInscribe({ network: 'regtest', feeRate: 1, recoveryPubkey: wallet.recoveryPubkey,
    funding: { utxos: [{ txid: fakeTxid('aa'), vout: 0, value: exact - 100 + 3000, address: wallet.receive(1).address }],
      changeAddress: wallet.change(0).address },
    outputs: [{ address: wallet.receive(3).address, inscriptions: [file('x')] }] });
  assert.equal(plan2.commit.change, null);
  const plan3 = planInscribe({ network: 'regtest', feeRate: 1, recoveryPubkey: wallet.recoveryPubkey,
    funding: { utxos: [{ txid: fakeTxid('aa'), vout: 0, value: exact - 100 + 43 + TAPROOT_DUST,
      address: wallet.receive(1).address }], changeAddress: wallet.change(0).address },
    outputs: [{ address: wallet.receive(3).address, inscriptions: [file('x')] }] });
  assert.equal(plan3.commit.change.value, TAPROOT_DUST);
  const stranger = walletFromMnemonic('legal winner thank year wave sausage worth useful legal winner thank yellow',
    { network: 'regtest' });
  assert.throws(() => signPlan(plan, stranger), /not an address of this wallet/);
});

test('dust limits follow Litecoin Core at 30 litoshis per byte (measured on regtest)', () => {
  const pub = hex.decode(`02${wallet.receive(5).pubkey}`);
  const script = (address) => btc.OutScript.encode(btc.Address(NET).decode(address));
  assert.equal(dustLimit(script(wallet.receive(5).address)), TAPROOT_DUST);
  assert.equal(TAPROOT_DUST, 3300);
  assert.equal(dustLimit(script(btc.p2wpkh(pub, NET).address)), 2940);
  assert.equal(dustLimit(script(btc.p2pkh(pub, NET).address)), DUST);
  assert.equal(DUST, 5460);
  assert.equal(dustLimit(btc.Script.encode(['RETURN', Uint8Array.of(1)])), 0);
});

test('tip: one commit output after the change, the same whatever is inscribed, never below dust', () => {
  const tip = { address: wallet.receive(9).address, amount: 4_000 };
  const outputs = [{ address: wallet.receive(3).address, inscriptions: [file('a'), file('b')] }];
  const base = { network: 'regtest', feeRate: 1, funding: funding(), recoveryPubkey: wallet.recoveryPubkey };
  const plain = planInscribe({ ...base, outputs });
  assert.equal(plain.tip, null);
  const plan = planInscribe({ ...base, outputs, tip });
  assert.deepEqual(plan.tip, { address: tip.address, value: 4_000, vout: 2 });
  const { commit } = signAndCheckFees(plan);
  const outs = outputsOf(commit);
  assert.equal(outs.length, 3);
  assert.equal(addressOf(outs[1].script), wallet.change(0).address);
  assert.equal(addressOf(outs[2].script), tip.address);
  assert.equal(Number(outs[2].amount), 4_000);
  assert.equal(plan.commit.vsize, plain.commit.vsize + 43); // one more P2TR output
  assert.equal(plan.commit.change.value, plain.commit.change.value - 4_000 - 43);
  assert.equal(plan.total, plan.fees + plan.postage + 4_000);
  // one inscription or two, the tip is the same; at an address's dust limit it still goes, under it it is refused
  const single = [{ address: wallet.receive(3).address, inscriptions: [file('a')] }];
  assert.equal(planInscribe({ ...base, outputs: single, tip }).tip.value, 4_000);
  assert.equal(planInscribe({ ...base, outputs: single, tip: { ...tip, amount: TAPROOT_DUST } }).tip.value, TAPROOT_DUST);
  assert.throws(() => planInscribe({ ...base, outputs: single, tip: { ...tip, amount: TAPROOT_DUST - 1 } }), /A tip is at least 3300 /);
  const p2pkh = btc.p2pkh(hex.decode(`02${wallet.receive(5).pubkey}`), NET).address;
  const legacy = planInscribe({ ...base, outputs: single, tip: { address: p2pkh, amount: DUST } });
  assert.equal(legacy.tip.value, DUST);
  signAndCheckFees(legacy);
  // without change the tip is output 1; and the funds needed include it
  const exact = plan.commit.value + 4_000 + plain.commit.vsize;
  const only = (value) => ({ utxos: [{ txid: fakeTxid('aa'), vout: 0, value, address: wallet.receive(1).address }],
    changeAddress: wallet.change(0).address });
  const tight = planInscribe({ ...base, outputs, tip, funding: only(exact) });
  assert.equal(tight.commit.change, null);
  assert.equal(tight.tip.vout, 1);
  signAndCheckFees(tight);
  assert.throws(() => planInscribe({ ...base, outputs, tip, funding: only(exact - 4_000) }),
    InsufficientFundsError);
  for (const bad of [{ amount: 0 }, { amount: 4_000.5 }, { address: 'ltc1qnope' }]) {
    assert.throws(() => planInscribe({ ...base, outputs, tip: { ...tip, ...bad } }), /tip/i);
  }
});
