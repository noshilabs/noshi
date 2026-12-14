// plan(): the wallet's coins when they're enough, a stand-in coin to price a plan when they aren't; chained plans;
// what a claim keeps (no key).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { walletFromMnemonic, registerName, createSite, publishVersion } from 'ni-wallet';
import { plan, costOf, claimRecord } from '../src/chain.js';

const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const wallet = walletFromMnemonic(PHRASE, { network: 'regtest' });
const ctx = { wallet, ord: { inscription: async () => null }, network: 'regtest', feeRate: 1 };
const chainWith = (value) => ({ balance: async () => ({ value,
  coins: [{ txid: 'a'.repeat(64), vout: 0, value, address: wallet.receive(0).address }] }) });

test('plan: real coins when they are enough', async () => {
  const p = await plan(chainWith(1_000_000), wallet, [(funding) => registerName(ctx, { name: 'alice.ltc', funding })]);
  assert.equal(p.short, 0);
  assert.equal(p.flows[0].plan.commit.inputs[0].txid, 'a'.repeat(64));
  assert.deepEqual(p.cost, costOf(p.flows));
  assert.equal(p.cost.total, p.flows[0].plan.total);
});

test('plan: short of coins, priced with a stand-in, and what is missing', async () => {
  const p = await plan(chainWith(5000), wallet, [(funding) => registerName(ctx, { name: 'alice.ltc', funding })]);
  assert.equal(p.flows[0].plan.commit.inputs[0].txid, 'f'.repeat(64));
  assert.equal(p.short, p.cost.total - 5000 + 500);
  assert.equal(p.balance, 5000);
});

test('plan: a new site and its first version chain, the second funded by the first\'s change', async () => {
  const p = await plan(chainWith(1_000_000), wallet, [
    (funding) => createSite(ctx, { html: '<!doctype html><title>root</title>', funding }),
    (funding, [site]) => publishVersion(ctx, { rootId: site.rootId, root: site.location, head: null, funding,
      files: { 'index.html': { body: '<p>hi' } } }),
  ]);
  const [site, v1] = p.flows;
  assert.deepEqual(v1.plan.commit.inputs, [site.plan.commit.change]);
  assert.equal(p.cost.inscriptions, 3);
  assert.equal(p.cost.total, site.plan.total + v1.plan.total);
});

test('a claim record keeps the signed reveal and public data, never the reveal key', async () => {
  const { flows: [flow] } = await plan(chainWith(1_000_000), wallet,
    [(funding) => registerName(ctx, { name: 'alice.ltc', funding })]);
  const record = claimRecord(flow, flow.plan.commit.txid);
  assert.equal(record.revealHex, flow.hex.revealHex);
  assert.deepEqual(Object.keys(record.commit), ['txid', 'vout', 'value', 'address', 'tree']);
  assert.equal(JSON.stringify(record).includes(flow.plan.revealKey), false);
});
