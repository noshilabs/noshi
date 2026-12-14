// The playground on the Litecoin regtest chain with our ord fork, the way the builder uses it: the bin with its
// flags and env, ord's JSON through it, a faucet drip, and a name registered (commit, a block, reveal) through its
// esplora subset. Its own miner makes the blocks. Skipped unless NI_REGTEST_RPC and
// NI_REGTEST_ORD are set:
//   ../wallet/tools/regtest.sh run node --test test/regtest.e2e.mjs
// Wallets come from the public regtest-only "abandon … about" phrase: account 0 tops up the faucet (account 15) when
// it runs low, account 14 plays the visitor.

import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { walletFromMnemonic, makeOrd, makeRpc, makeEsplora, utxos, planSend, signSend, registerName,
  broadcastRegistration } from 'ni-wallet';
import { contentFetch } from '../src/client.js';

const { NI_REGTEST_RPC: RPC, NI_REGTEST_ORD: ORD, NI_REGTEST_RPC_USER: USER, NI_REGTEST_RPC_PASS: PASS } =
  process.env;
const BIN = fileURLToPath(new URL('../bin/ni-playground.js', import.meta.url));
const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const BLOCK_INTERVAL = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const account = (n) => walletFromMnemonic(PHRASE, { network: 'regtest', account: n });

describe('playground on regtest', { skip: !(RPC && ORD) && 'set NI_REGTEST_RPC and NI_REGTEST_ORD' }, () => {
  const rpc = RPC && makeRpc(RPC, { user: USER, password: PASS });
  const ord = ORD && makeOrd(ORD);
  const faucet = account(15);
  const visitor = account(14);
  let playground;
  let base;
  let esplora;
  let log = '';

  async function until(fn, what, seconds = 60) {
    for (let i = 0; i < seconds * 4; i++) {
      const v = await fn();
      if (v) return v;
      await sleep(250);
    }
    throw new Error(`timed out waiting for ${what}`);
  }

  // Confirmed, and ord has the block
  async function mined(txid) {
    const status = await until(async () => {
      const s = await esplora.txStatus(txid);
      return s?.confirmed && s;
    }, `${txid} in a block`);
    await until(async () => (await ord.blockheight()) >= status.block_height, 'ord');
    return status;
  }

  before(async () => {
    // The faucet's mined coins wait 100 blocks; a top-up to its change address is spendable once mined
    const funder = { wallet: account(0), ord, rpc, network: 'regtest', feeRate: 1 };
    const coins = (await utxos({ wallet: faucet, ord, rpc, network: 'regtest' }))
      .filter((u) => u.address === faucet.change(0).address);
    const topUp = coins.reduce((n, u) => n + u.value, 0) < 20_000_000 && signSend(planSend({ network: 'regtest',
      feeRate: 1, to: faucet.change(0).address, amount: 100_000_000,
      funding: { utxos: await utxos(funder), changeAddress: funder.wallet.change(0).address } }), funder.wallet);
    if (topUp) await rpc.sendRawTransaction(topUp.hex);

    const server = createServer().listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const { port } = server.address();
    await new Promise((r) => server.close(r));
    base = `http://127.0.0.1:${port}`;
    esplora = makeEsplora(`${base}/api`);
    // The login goes through the env only, as in production
    playground = spawn(process.execPath, [BIN, '--ord', ORD, '--rpc', RPC, '--port', String(port),
      '--block-interval', String(BLOCK_INTERVAL), '--faucet-cooldown', '600'],
    { env: { PATH: process.env.PATH, NI_RPC_USER: USER, NI_RPC_PASS: PASS } });
    playground.stderr.on('data', (d) => (log += d));
    await until(async () => (await fetch(`${base}/api/playground`).catch(() => null))?.ok, 'the playground', 30);
    if (topUp) await mined(topUp.txid);
  });

  after(() => playground?.kill());

  test('settings, and ord through the playground: JSON yes, /content no', async () => {
    const settings = await (await fetch(`${base}/api/playground`)).json();
    assert.equal(settings.network, 'regtest');
    assert.equal(settings.faucet.address, faucet.receive(0).address);
    assert.equal(settings.serviceFee, undefined, 'inscribing is free: the playground says no fee');
    assert.equal(settings.blockInterval, BLOCK_INTERVAL);
    assert.ok(Math.abs((await makeOrd(base).blockheight()) - await ord.blockheight()) <= 1);
    assert.equal((await (await fetch(`${base}/status`)).json()).chain, 'regtest');
    const someone = (await (await fetch(`${base}/outputs/${faucet.change(0).address}?type=cardinal`)).json());
    assert.ok(Array.isArray(someone));
    const { ids } = await (await fetch(`${ORD}/inscriptions`, { headers: { Accept: 'application/json' } })).json();
    assert.equal((await fetch(`${base}/content/${ids[0]}`)).status, 404);
    assert.equal((await fetch(`${base}/api/content/${ids[0]}`)).headers.get('content-disposition'), 'attachment');
    const ni = await fetch(`${base}/ni/api/status`);
    assert.equal(ni.headers.get('content-type')?.startsWith('text/html'), false);
  });

  test('the miner makes blocks', async () => {
    const start = await esplora.tipHeight();
    await until(async () => (await esplora.tipHeight()) > start, 'a block', BLOCK_INTERVAL * 4);
  });

  test('faucet: a drip to a regtest address, once per address; mined by the playground', async () => {
    const res = await fetch(`${base}/api/faucet`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address: visitor.receive(0).address }) });
    const drip = await res.json();
    assert.equal(res.status, 200, drip.error);
    assert.equal(drip.amount, 5_000_000);
    const again = await fetch(`${base}/api/faucet`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address: visitor.receive(0).address }) });
    assert.equal(again.status, 429);
    const mainnet = await fetch(`${base}/api/faucet`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address: walletFromMnemonic(PHRASE).receive(0).address }) });
    assert.equal(mainnet.status, 400);
    const status = await mined(drip.txid);
    assert.ok(status.block_height > 0);
    assert.ok((await ord.output(`${drip.txid}:0`)).value === 5_000_000 ||
      (await ord.output(`${drip.txid}:1`)).value === 5_000_000);
  });

  test('a name through the playground: commit, a block, reveal; nothing paid but the network', async () => {
    const ctx = { wallet: visitor, ord: makeOrd(base, { fetch: contentFetch() }), rpc: esplora, network: 'regtest',
      feeRate: 1 };
    const name = `pg${Date.now().toString(36)}.ltc`;
    const reg = await registerName(ctx, { name });
    assert.equal(reg.plan.tip, null);
    assert.equal(reg.plan.total, reg.plan.fees + reg.plan.postage);
    const sent = await broadcastRegistration(ctx, reg.hex, { window: reg.window, poll: 500 });
    assert.equal(sent.finalHeight, sent.commitHeight + reg.window.maxAge);
    const reveal = await mined(sent.revealTxid);
    assert.ok(reveal.block_height > sent.commitHeight && reveal.block_height <= sent.finalHeight);
    const inscription = await ctx.ord.inscription(reg.registrationId);
    assert.equal(inscription.height, reveal.block_height);
    const content = await ctx.ord.content(reg.registrationId);
    assert.equal(new TextDecoder().decode(content.bytes), `{"p":"ni","op":"name","name":"${name}"}`);
  });

  test('the log has no secrets', () => {
    assert.ok(!PASS || !log.includes(PASS), 'the RPC password is never logged');
    assert.match(log, /serving http/);
  });
});
