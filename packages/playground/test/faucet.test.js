// The faucet and the miner against a fake ord and a fake node: which coins it spends, rate limits, refusals.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { walletFromMnemonic, makeOrd } from 'ni-wallet';
import { makeFaucet, startMiner, FaucetError } from '../src/index.js';
import { visitorKey } from '../src/faucet.js';

const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const wallet = walletFromMnemonic(PHRASE, { network: 'regtest', account: 15 });
const user = walletFromMnemonic(PHRASE, { network: 'regtest', account: 14 }).receive(0).address;
const other = walletFromMnemonic(PHRASE, { network: 'regtest', account: 14 }).receive(1).address;
const MINED = wallet.receive(0).address;
const CHANGE = wallet.change(0).address;
const tx = (byte) => byte.repeat(32);
const output = (txid, vout, value, address, confirmations) => ({ outpoint: `${txid}:${vout}`, value, address,
  confirmations, indexed: true, spent: false, inscriptions: [], runes: {} });

function setup(listed, { gone = [] } = {}) {
  const outputs = new Map([[MINED, []], [CHANGE, []]]);
  for (const { listedAt, ...o } of listed) outputs.get(listedAt ?? o.address).push(o);
  const fetch = async (url) => {
    const m = /\/outputs\/([^?]+)/.exec(url);
    return Response.json(m ? outputs.get(decodeURIComponent(m[1])) ?? [] : null);
  };
  const sent = [];
  const rpc = {
    getTxOut: async (txid, vout) => (gone.includes(`${txid}:${vout}`) ? null : { confirmations: 1 }),
    sendRawTransaction: async (hex) => (sent.push(hex), `${String(sent.length).padStart(2, '0')}`.repeat(32)),
  };
  let t = 1_000_000;
  const faucet = makeFaucet({ wallet, ord: makeOrd('http://ord.fake', { fetch }), rpc, amount: 5_000_000,
    cooldown: 60, now: () => t });
  return { faucet, sent, later: (s) => (t += s * 1000) };
}

test('coins: mined coins after 100 confirmations, change at once; nothing inscribed, nothing of others', async () => {
  const { faucet } = setup([
    output(tx('a1'), 0, 78_125_000, MINED, 100),
    output(tx('a2'), 0, 78_125_000, MINED, 99),
    output(tx('c1'), 1, 20_000_000, CHANGE, 1),
    { ...output(tx('c2'), 0, 10_000, CHANGE, 5), inscriptions: [`${tx('c2')}i0`] },
    { ...output(tx('c3'), 0, 10_000, CHANGE, 5), address: user, listedAt: CHANGE },
  ]);
  assert.deepEqual((await faucet.coins()).map((c) => c.txid), [tx('a1'), tx('c1')]);
});

test('drip: one per address and per IP per cooldown; refused input never costs a slot', async () => {
  const { faucet, sent, later } = setup([output(tx('a1'), 0, 78_125_000, MINED, 120),
    output(tx('a2'), 0, 78_125_000, MINED, 110), output(tx('a3'), 0, 78_125_000, MINED, 100)]);
  const first = await faucet.drip(user, '10.0.0.1');
  assert.equal(first.amount, 5_000_000);
  assert.equal(sent.length, 1);
  await assert.rejects(faucet.drip(user, '10.0.0.2'), (e) => e instanceof FaucetError && e.status === 429 &&
    e.retryAfter === 60);
  await assert.rejects(faucet.drip(other, '10.0.0.1'), (e) => e.status === 429);
  for (const bad of ['ltc1qnope', walletFromMnemonic(PHRASE).receive(0).address, 42, undefined]) {
    await assert.rejects(faucet.drip(bad, '10.0.0.3'), (e) => e.status === 400);
  }
  // the second drip spends the other coin: the first one's is out until ord sees it spent
  const second = await faucet.drip(other, '10.0.0.3');
  assert.notEqual(second.txid, first.txid);
  later(61);
  assert.ok(await faucet.drip(user, '10.0.0.1'), 'after the cooldown');
  assert.equal(sent.length, 3);
  await assert.rejects(faucet.drip(user, '10.0.0.4'), (e) => e.status === 429);
});

test('drip: an IPv6 visitor counts by its /64, an IPv6-mapped IPv4 one as the IPv4 address', async () => {
  assert.equal(visitorKey('2001:db8:1:2::1'), '2001:db8:1:2::/64');
  assert.equal(visitorKey('2001:0db8:0001:0002:ffff:0:0:7'), '2001:db8:1:2::/64');
  assert.equal(visitorKey('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(visitorKey('::1'), '0:0:0:0::/64');
  assert.equal(visitorKey('fe80::1%en0'), 'fe80:0:0:0::/64');
  assert.equal(visitorKey('::ffff:10.0.0.1'), '10.0.0.1');
  const { faucet, sent } = setup([output(tx('a1'), 0, 78_125_000, MINED, 120),
    output(tx('a2'), 0, 78_125_000, MINED, 120)]);
  await faucet.drip(user, '2001:db8:1:2::1');
  await assert.rejects(faucet.drip(other, '2001:db8:1:2:ffff::7'), (e) => e.status === 429);
  assert.ok(await faucet.drip(other, '2001:db8:1:3::1'), 'another /64');
  assert.equal(sent.length, 2);
});

test('drip: a coin the node says is spent is set aside; a dry faucet is 503 and gives the slot back', async () => {
  const { faucet, sent } = setup([output(tx('a1'), 0, 78_125_000, MINED, 120),
    output(tx('a2'), 0, 50_000_000, MINED, 120)], { gone: [`${tx('a1')}:0`] });
  await faucet.drip(user, '10.0.0.1');
  assert.equal(sent.length, 1);
  const dry = setup([output(tx('a1'), 0, 1_000, MINED, 120)]);
  await assert.rejects(dry.faucet.drip(user, '10.0.0.1'), (e) => e.status === 503 && /dry/.test(e.message));
  await assert.rejects(dry.faucet.drip(user, '10.0.0.1'), (e) => e.status === 503, 'not 429: the slot came back');
});

test('miner: a block every interval to the faucet; errors are logged once per outage', async () => {
  const mined = [];
  const logs = [];
  let down = true;
  const rpc = { generateToAddress: async (n, address) => {
    if (down) throw new Error('connection refused');
    mined.push([n, address]);
  } };
  const miner = startMiner({ rpc, address: MINED, interval: 0.01, log: (l) => logs.push(l) });
  await new Promise((r) => setTimeout(r, 60));
  down = false;
  await new Promise((r) => setTimeout(r, 60));
  miner.stop();
  assert.deepEqual(logs, ['miner: connection refused', 'miner: mining again']);
  assert.ok(mined.length >= 2);
  assert.deepEqual(mined[0], [1, MINED]);
  assert.doesNotThrow(() => startMiner({ rpc, address: MINED, interval: 0 }).stop());
});
