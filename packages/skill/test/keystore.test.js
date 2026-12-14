// The keystore: sealed with the passphrase, mode 600, never the phrase in clear, no overwrites.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { walletFromMnemonic } from 'ni-wallet';
import { createKeystore, keystoreInfo, openKeystore, keystoreExists, watchKeystore } from '../src/keystore.js';
import { revealMnemonic } from '../src/keystore.js';

const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const PASS = 'correct horse battery';
const fresh = async () => join(await mkdtemp(join(tmpdir(), 'ni-ks-')), 'wallet.json');

test('create, then open: the same wallet on every network; the file is 600 and holds no phrase', async () => {
  const file = await fresh();
  const { addresses, change } = await createKeystore(file, `  ${PHRASE.replaceAll(' ', '   ')} `, PASS);
  for (const network of ['mainnet', 'testnet', 'regtest']) {
    const want = walletFromMnemonic(PHRASE, { network });
    assert.equal(addresses[network], want.receive(0).address);
    assert.equal(change[network], want.change(0).address);
  }
  assert.ok(addresses.mainnet.startsWith('ltc1p'));
  const wallet = await openKeystore(file, PASS, 'regtest');
  assert.equal(wallet.receive(0).address, addresses.regtest);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  const text = await readFile(file, 'utf8');
  assert.ok(!text.includes('abandon') && !text.includes('about'));
  assert.deepEqual((await keystoreInfo(file)).addresses, addresses);
  assert.equal(await revealMnemonic(file, PASS), PHRASE);
  // its public keys, as the Rust ni keeps them: every address without the passphrase
  const watch = await watchKeystore(file, 'regtest');
  assert.equal(watch.change(9).address, wallet.change(9).address);
  assert.equal(watch.receive(1).address, wallet.receive(1).address);
  assert.equal(watch.signerFor(wallet.receive(0).address), null);
});

test('a wrong passphrase, a short one, a bad phrase and an overwrite are refused', async () => {
  const file = await fresh();
  await assert.rejects(createKeystore(file, PHRASE, 'short'), /at least 8/);
  await assert.rejects(createKeystore(file, 'abandon '.repeat(12), PASS), (err) => !err.message.includes('abandon'));
  assert.equal(await keystoreExists(file), false);
  await createKeystore(file, PHRASE, PASS);
  await assert.rejects(openKeystore(file, 'not the passphrase', 'regtest'), /Wrong passphrase/);
  await assert.rejects(createKeystore(file, PHRASE, PASS), /already exists/);
});

test('a keystore whose clear-text address was changed is refused', async () => {
  const file = await fresh();
  await createKeystore(file, PHRASE, PASS);
  const doc = JSON.parse(await readFile(file, 'utf8'));
  doc.addresses.regtest = walletFromMnemonic(PHRASE, { network: 'regtest', account: 1 }).receive(0).address;
  await writeFile(file, JSON.stringify(doc));
  await assert.rejects(openKeystore(file, PASS, 'regtest'), /doesn't match/);
});

// The Rust ni shares $NI_HOME: its keystores may name a BIP86 account and carry public keys (xpubs)
test('a keystore with an account (the Rust ni writes them): the account\'s wallet, its xpubs left alone', async () => {
  const file = await fresh();
  const { addresses } = await createKeystore(file, PHRASE, PASS, { account: 30 });
  const want = walletFromMnemonic(PHRASE, { network: 'regtest', account: 30 });
  assert.equal(addresses.regtest, want.receive(0).address);
  assert.equal(JSON.parse(await readFile(file, 'utf8')).account, 30);
  assert.equal((await openKeystore(file, PASS, 'regtest')).receive(0).address, want.receive(0).address);

  // one the Rust ni wrote (ni wallet import --account 30, the public test phrase), with its xpubs
  const rust = join(await mkdtemp(join(tmpdir(), 'ni-ks-')), 'wallet.json');
  await writeFile(rust, await readFile(new URL('fixtures/rust-keystore.json', import.meta.url)));
  const wallet = await openKeystore(rust, 'e2e passphrase, regtest only', 'regtest');
  assert.equal(wallet.receive(0).address, want.receive(0).address);
  assert.equal((await keystoreInfo(rust)).addresses.regtest, want.receive(0).address);
  assert.equal(await revealMnemonic(rust, 'e2e passphrase, regtest only'), PHRASE);
  // its xpubs give the same addresses here
  assert.equal((await watchKeystore(rust, 'regtest')).change(5).address, want.change(5).address);

  // an account that isn't one is refused
  const bad = join(await mkdtemp(join(tmpdir(), 'ni-ks-')), 'wallet.json');
  await writeFile(bad, JSON.stringify({ ...JSON.parse(await readFile(file, 'utf8')), account: -1 }));
  await assert.rejects(openKeystore(bad, PASS, 'regtest'), /no valid account/);
});
