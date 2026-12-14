// Keys and addresses: BIP86 vectors on Bitcoin parameters, then Litecoin's encodings of the same keys.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as btc from '@scure/btc-signer';
import { bech32m, hex } from '@scure/base';
import { walletFromMnemonic, generateMnemonic, network, isAddress, NETWORKS, COIN_TYPE } from '../src/index.js';

// The BIP86 test-vector phrase (public); never print it
const BIP86_MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

// https://github.com/bitcoin/bips/blob/master/bip-0086.mediawiki#test-vectors
const VECTORS = [
  { chain: 'receive', i: 0, path: "m/86'/0'/0'/0/0",
    internal: 'cc8a4bc64d897bddc5fbc2f670f7a8ba0b386779106cf1223c6fc5d7cd6fc115',
    output: 'a60869f0dbcf1dc659c9cecbaf8050135ea9e8cdc487053f1dc6880949dc684c',
    address: 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr' },
  { chain: 'receive', i: 1, path: "m/86'/0'/0'/0/1",
    internal: '83dfe85a3151d2517290da461fe2815591ef69f2b18a2ce63f01697a8b313145',
    output: 'a82f29944d65b86ae6b5e5cc75e294ead6c59391a1edc5e016e3498c67fc7bbb',
    address: 'bc1p4qhjn9zdvkux4e44uhx8tc55attvtyu358kutcqkudyccelu0was9fqzwh' },
  { chain: 'change', i: 0, path: "m/86'/0'/0'/1/0",
    internal: '399f1b2f4393f29a18c937859c5dd8a77350103157eb880f02e8c08214277cef',
    output: '882d74e5d0572d5a816cef0041a96b6c1de832f6f9676d9605c44d5e9a97d3dc',
    address: 'bc1p3qkhfews2uk44qtvauqyr2ttdsw7svhkl9nkm9s9c3x4ax5h60wqwruhk7' },
];

const program = (address) => {
  const { prefix, words } = bech32m.decode(address);
  return { prefix, version: words[0], key: hex.encode(bech32m.fromWords(words.slice(1))) };
};

test('BIP86 derivation matches the spec vectors (Bitcoin parameters)', () => {
  const w = walletFromMnemonic(BIP86_MNEMONIC, { coinType: 0 });
  for (const v of VECTORS) {
    const info = w[v.chain](v.i);
    assert.equal(info.path, v.path);
    assert.equal(info.pubkey, v.internal);
    const p = btc.p2tr(hex.decode(info.pubkey), undefined, btc.NETWORK);
    assert.equal(p.address, v.address);
    assert.equal(hex.encode(p.script), `5120${v.output}`);
    // Litecoin parameters change the encoding only: same witness program, hrp ltc
    assert.deepEqual(program(info.address), { prefix: 'ltc', version: 1, key: v.output });
  }
});

test('addresses on all three networks', () => {
  const by = {};
  for (const name of ['mainnet', 'testnet', 'regtest']) {
    const w = walletFromMnemonic(BIP86_MNEMONIC, { network: name });
    const r = w.receive(0);
    assert.equal(r.path, `m/86'/${COIN_TYPE[name]}'/0'/0/0`);
    assert.ok(r.address.startsWith(`${NETWORKS[name].bech32}1p`), r.address);
    assert.equal(w.recoveryPubkey, r.pubkey);
    assert.equal(w.network, name);
    by[name] = r;
  }
  assert.ok(by.mainnet.address.startsWith('ltc1p'));
  assert.ok(by.testnet.address.startsWith('tltc1p'));
  assert.ok(by.regtest.address.startsWith('rltc1p'));
  // coin type 1 on both test networks: same key, different hrp
  assert.equal(by.testnet.pubkey, by.regtest.pubkey);
  assert.equal(program(by.testnet.address).key, program(by.regtest.address).key);
  assert.notEqual(by.mainnet.pubkey, by.testnet.pubkey);
  // account and passphrase change the keys
  const other = walletFromMnemonic(BIP86_MNEMONIC, { account: 1 }).receive(0);
  assert.equal(other.path, "m/86'/2'/1'/0/0");
  assert.notEqual(other.pubkey, by.mainnet.pubkey);
  assert.notEqual(walletFromMnemonic(BIP86_MNEMONIC, { passphrase: 'x' }).receive(0).pubkey, by.mainnet.pubkey);
});

test('signerFor finds the first 20 receive and change addresses and nothing else', () => {
  const w = walletFromMnemonic(BIP86_MNEMONIC, { network: 'regtest' });
  const fresh = walletFromMnemonic(BIP86_MNEMONIC, { network: 'regtest' });
  const s = fresh.signerFor(w.change(19).address);
  assert.ok(s);
  assert.equal(s.path, "m/86'/1'/0'/1/19");
  assert.equal(typeof s.sign, 'function');
  assert.deepEqual(Object.keys(s).sort(), ['address', 'path', 'pubkey', 'sign']);
  assert.equal(fresh.signerFor(w.receive(25).address), null);
  assert.ok(fresh.signerFor(fresh.receive(25).address), 'an address derived explicitly is known');
  assert.equal(fresh.signerFor(walletFromMnemonic(BIP86_MNEMONIC).receive(0).address), null, 'other network');
});

test('mnemonics: generation, validation, no echo in errors', () => {
  const m = generateMnemonic();
  assert.equal(m.split(' ').length, 12);
  assert.equal(generateMnemonic(256).split(' ').length, 24);
  assert.ok(walletFromMnemonic(`  ${m.split(' ').join('   ')}\n`).receive(0).address.startsWith('ltc1p'));
  const bad = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon';
  assert.throws(() => walletFromMnemonic(bad), (err) => !err.message.includes('abandon'));
  assert.throws(() => network('signet'), /Unknown network/);
  assert.throws(() => walletFromMnemonic(BIP86_MNEMONIC, { network: 'bitcoin' }), /Unknown network/);
});

test('isAddress: standard addresses of one network only', () => {
  const regtest = walletFromMnemonic(BIP86_MNEMONIC, { network: 'regtest' }).receive(0).address;
  const mainnet = walletFromMnemonic(BIP86_MNEMONIC).receive(0).address;
  assert.equal(isAddress(regtest, 'regtest'), true);
  assert.equal(isAddress(regtest, 'mainnet'), false);
  assert.equal(isAddress(mainnet, 'mainnet'), true);
  assert.equal(isAddress(mainnet, 'regtest'), false);
  for (const bad of ['', 'rltc1pnope', null, 42]) assert.equal(isAddress(bad, 'regtest'), false);
});
