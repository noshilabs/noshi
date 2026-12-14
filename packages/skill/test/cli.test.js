// ni without a chain: usage, config, wallet create/import/address, refusals that must happen before any server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { walletFromMnemonic } from 'ni-wallet';
import { main, costLines, costJson } from '../src/cli.js';

const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

function fakeIo(env = {}, stdin = '') {
  const out = [];
  const err = [];
  return {
    env: { NI_PASSPHRASE: 'correct horse battery', ...env },
    interactive: false,
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    ask: async () => {
      throw new Error('no terminal in tests');
    },
    stdin: async () => stdin,
    text: () => out.join('\n'),
    errors: () => err.join('\n'),
    json: () => JSON.parse(out.join('\n')),
  };
}

const home = () => mkdtemp(join(tmpdir(), 'ni-home-'));

test('usage, and unknown commands', async () => {
  const io = fakeIo();
  assert.equal(await main(['--help'], io), 0);
  assert.match(io.text(), /ni site publish/);
  const bad = fakeIo();
  assert.equal(await main(['site', 'frobnicate'], bad), 1);
  assert.match(bad.errors(), /unknown command/);
});

test('config: set the network, then per-network keys; credentials in URLs are refused', async () => {
  const h = await home();
  assert.equal(await main(['config', 'set', 'network', 'regtest', '--home', h], fakeIo()), 0);
  const io = fakeIo();
  assert.equal(await main(['config', '--json', '--home', h], io), 0);
  assert.equal(io.json().network, 'regtest');
  assert.equal(io.json().ord, 'http://127.0.0.1:28081');
  assert.equal(await main(['config', 'set', 'indexer', 'http://127.0.0.1:8090/', '--home', h], fakeIo()), 0);
  const io2 = fakeIo();
  await main(['config', '--json', '--home', h], io2);
  assert.equal(io2.json().indexer, 'http://127.0.0.1:8090');
  const bad = fakeIo();
  assert.equal(await main(['config', 'set', 'rpc', 'http://user:pw@127.0.0.1:1', '--home', h], bad), 1);
  assert.match(bad.errors(), /no credentials/);
});

test('wallet create, address, import; backup refuses a pipe and never prints the phrase', async () => {
  const h = await home();
  const io = fakeIo();
  assert.equal(await main(['wallet', 'create', '--network', 'regtest', '--home', h, '--json'], io), 0);
  const { address } = io.json();
  assert.match(address, /^rltc1p/);
  const again = fakeIo();
  assert.equal(await main(['wallet', 'create', '--home', h], again), 1);
  assert.match(again.errors(), /already exists/);
  const addr = fakeIo({ NI_PASSPHRASE: '' });
  assert.equal(await main(['wallet', 'address', '--network', 'regtest', '--home', h], addr), 0);
  assert.equal(addr.text(), address);

  const h2 = await home();
  const imp = fakeIo({}, `${PHRASE}\n`);
  assert.equal(await main(['wallet', 'import', '--network', 'mainnet', '--home', h2, '--json'], imp), 0);
  assert.equal(imp.json().address, walletFromMnemonic(PHRASE).receive(0).address);
  const backup = fakeIo();
  assert.equal(await main(['wallet', 'backup', '--home', h2], backup), 1);
  assert.ok(!(backup.text() + backup.errors()).includes('abandon'));
});

test('refusals before any server: no ord configured, a bad name, a bad amount, no passphrase', async () => {
  const h = await home();
  await main(['wallet', 'import', '--home', h], fakeIo({}, PHRASE));
  const noOrd = fakeIo();
  assert.equal(await main(['wallet', 'send', 'ltc1qxyz', '0.1', '--home', h], noOrd), 1);
  assert.match(noOrd.errors(), /No ord server for mainnet/);
  const badName = fakeIo();
  assert.equal(await main(['name', 'register', 'not a name', '--network', 'regtest', '--home', h], badName), 1);
  assert.match(badName.errors(), /is not a name/);
  const badAmount = fakeIo();
  assert.equal(await main(['wallet', 'send', 'x', '0.000000001', '--network', 'regtest', '--home', h], badAmount), 1);
  assert.match(badAmount.errors(), /not an LTC amount/);
  const noPass = fakeIo({ NI_PASSPHRASE: '', NI_ORD: 'http://127.0.0.1:9', NI_RPC: 'http://127.0.0.1:9' });
  assert.equal(await main(['wallet', 'send', 'x', '0.1', '--home', h], noPass), 1);
  assert.match(noPass.errors(), /Set NI_PASSPHRASE/);
});

test('name show: the registration and its owner, as the indexer says', async () => {
  const reg = { id: `${'ab'.repeat(32)}i0`, owner: 'rltc1powner' };
  const answers = { 'held.ltc': { name: 'held.ltc', registration: reg, set: null } };
  const server = http.createServer((req, res) => {
    const found = answers[decodeURIComponent(req.url.split('/').pop())];
    res.writeHead(found ? 200 : 404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(found ?? { error: 'name not registered' }));
  }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const env = { NI_INDEXER: `http://127.0.0.1:${server.address().port}` };
  const show = async (name) => {
    const io = fakeIo(env);
    assert.equal(await main(['name', 'show', name, '--network', 'regtest', '--home', await home()], io), 0);
    return io.text();
  };
  try {
    assert.match(await show('held.ltc'), /owner rltc1powner/);
    assert.match(await show('none.ltc'), /none.ltc is not registered/);
  } finally {
    server.close();
  }
});

test('plans with a tip show it on its own line, and in the total', () => {
  const plan = (tip) => ({ fees: 300, postage: 10_000, commit: { vsize: 154 }, reveal: { vsize: 146 },
    tip: tip ? { value: tip } : null, total: 10_300 + tip });
  const ctx = { feeRate: 1 };
  assert.ok(!costLines(ctx, [plan(0)]).some((l) => /tip|service/.test(l)));
  const lines = costLines(ctx, [plan(3_300), plan(4_000)]);
  assert.match(lines.find((l) => /tip/.test(l)), /7,300 litoshis/);
  assert.match(lines.at(-1), /total +27,900 litoshis = 0.00027900 LTC/);
  assert.deepEqual(costJson(ctx, [plan(3_300)]), { feeRate: 1, fees: 300, postage: 10_000, tip: 3_300,
    total: 13_600 });
  assert.equal(costJson(ctx, [plan(0)]).tip, undefined);
});

test('the playground network (the Rust ni writes it into config.json): its servers, and regtest keys', async () => {
  const h = await home();
  await writeFile(join(h, 'config.json'), JSON.stringify({ network: 'playground',
    networks: { playground: { faucet: 'https://play.example/api' } } }));
  const io = fakeIo();
  assert.equal(await main(['config', '--json', '--home', h], io), 0);
  assert.equal(io.json().network, 'playground');
  assert.equal(io.json().ord, 'https://play-explorer.noshi.cc');
  assert.equal(io.json().esplora, 'https://play.noshi.cc/api');
  assert.equal(io.json().rpc, null);
  const created = fakeIo({}, PHRASE);
  assert.equal(await main(['wallet', 'import', '--home', h, '--json'], created), 0);
  const address = fakeIo();
  assert.equal(await main(['wallet', 'address', '--home', h, '--json'], address), 0);
  assert.equal(address.json().network, 'playground');
  assert.equal(address.json().address, walletFromMnemonic(PHRASE, { network: 'regtest' }).receive(0).address);
  const bad = fakeIo();
  assert.equal(await main(['config', 'set', 'network', 'moon', '--home', h], bad), 1);
  assert.match(bad.errors(), /mainnet, testnet, regtest or playground/);
});
