// planSend/signSend, planTransfer, and planRecovery/signRecovery: selection, change, dust, exact fees, the recovery leaf.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as btc from '@scure/btc-signer';
import { hex } from '@scure/base';
import {
  walletFromMnemonic, planSend, signSend, planTransfer, planRecovery, signRecovery, planInscribe, signPlan, network,
  InsufficientFundsError, TAPROOT_DUST,
} from '../src/index.js';

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const wallet = walletFromMnemonic(MNEMONIC, { network: 'regtest' });
const other = walletFromMnemonic(MNEMONIC, { network: 'regtest', account: 1 });
const NET = network('regtest');
const fakeTxid = (byte) => byte.repeat(32);
const coin = (byte, vout, value) => ({ txid: fakeTxid(byte), vout, value, address: wallet.receive(1).address });
const funding = (...utxos) => ({ utxos, changeAddress: wallet.change(0).address });
const TO = other.receive(0).address;
const decodeTx = (txHex) => btc.Transaction.fromRaw(hex.decode(txHex), { allowUnknownOutputs: true });
const addressOf = (script) => btc.Address(NET).encode(btc.OutScript.decode(script));

test('planSend: largest coins first, change back, fee = feeRate × the real vsize', () => {
  const plan = planSend({ network: 'regtest', feeRate: 2, to: TO, amount: 150_000,
    funding: funding(coin('aa', 0, 100_000), coin('bb', 0, 120_000), coin('cc', 0, 9_000)) });
  assert.deepEqual(plan.inputs.map((u) => u.txid[0]), ['b', 'a']);
  assert.equal(plan.change.value, 220_000 - 150_000 - plan.fee);
  const signed = signSend(plan, wallet);
  const tx = decodeTx(signed.hex);
  assert.equal(tx.id, plan.txid);
  assert.equal(plan.fee, Math.ceil(tx.vsize * 2));
  assert.equal(addressOf(tx.getOutput(0).script), TO);
  assert.equal(Number(tx.getOutput(0).amount), 150_000);
  assert.equal(addressOf(tx.getOutput(1).script), wallet.change(0).address);
});

test('planSend: change under the dust limit goes to the fee; "all" sends everything with no change', () => {
  const tight = planSend({ network: 'regtest', feeRate: 1, to: TO, amount: 100_000 - 120 - 1000,
    funding: funding(coin('aa', 0, 100_000)) });
  assert.equal(tight.change, null);
  assert.equal(tight.fee, 1120);
  const all = planSend({ network: 'regtest', feeRate: 1, to: TO, amount: 'all',
    funding: funding(coin('aa', 0, 100_000), coin('bb', 1, 50_000)) });
  assert.equal(all.change, null);
  assert.equal(all.amount + all.fee, 150_000);
  assert.equal(decodeTx(signSend(all, wallet).hex).outputsLength, 1);
});

test('planSend refuses dust, a short purse and coins it can\'t sign for', () => {
  assert.throws(() => planSend({ network: 'regtest', feeRate: 1, to: TO, amount: TAPROOT_DUST - 1,
    funding: funding(coin('aa', 0, 100_000)) }), /Amount/);
  assert.throws(() => planSend({ network: 'regtest', feeRate: 1, to: TO, amount: 99_990,
    funding: funding(coin('aa', 0, 100_000)) }), InsufficientFundsError);
  const theirs = { ...coin('aa', 0, 100_000), address: other.receive(5).address };
  const plan = planSend({ network: 'regtest', feeRate: 1, to: TO, amount: 50_000, funding: funding(theirs) });
  assert.throws(() => signSend(plan, wallet), /not an address of this wallet/);
});

test('planTransfer: the inscription\'s whole output first and to the recipient, the fee from funding', () => {
  const held = { txid: fakeTxid('dd'), vout: 0, value: 10_000, address: wallet.receive(0).address };
  const plan = planTransfer({ network: 'regtest', feeRate: 1, to: TO, inscription: held,
    funding: funding(coin('aa', 0, 100_000), { ...held }) });
  assert.deepEqual(plan.inputs.map((u) => u.txid[0]), ['d', 'a']);
  assert.equal(plan.amount, 10_000);
  assert.equal(plan.change.value, 100_000 - plan.fee);
  assert.equal(plan.total, plan.fee);
  const tx = decodeTx(signSend(plan, wallet).hex);
  assert.equal(tx.id, plan.txid);
  assert.equal(plan.fee, Math.ceil(tx.vsize));
  assert.equal(addressOf(tx.getOutput(0).script), TO);
  assert.equal(Number(tx.getOutput(0).amount), 10_000);
  assert.throws(() => planTransfer({ network: 'regtest', feeRate: 1, to: TO, inscription: held, funding: funding() }),
    InsufficientFundsError);
});

test('planRecovery sweeps a commit through the recovery leaf, with an exact fee', () => {
  const ins = planInscribe({ network: 'regtest', feeRate: 1, funding: funding(coin('aa', 0, 1_000_000)),
    outputs: [{ address: wallet.receive(0).address,
      inscriptions: [{ contentType: 'text/plain', body: new TextEncoder().encode('lost') }] }],
    recoveryPubkey: wallet.recoveryPubkey });
  signPlan(ins, wallet); // the commit is broadcast; its reveal never confirms
  const plan = planRecovery({ network: 'regtest', feeRate: 3, commits: [ins.commit],
    to: wallet.receive(0).address });
  const signed = signRecovery(plan, wallet);
  const tx = decodeTx(signed.hex);
  assert.equal(tx.id, plan.txid);
  assert.equal(plan.fee, Math.ceil(tx.vsize * 3));
  assert.equal(plan.amount, ins.commit.value - plan.fee);
  const witness = tx.getInput(0).finalScriptWitness;
  assert.equal(witness.length, 3);
  assert.equal(hex.encode(witness[1]), ins.commit.tree.recovery.script);
  // Another wallet's key can't sign it
  assert.throws(() => signRecovery(plan, other), /can't sign/);
});
