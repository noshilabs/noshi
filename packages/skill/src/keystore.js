// ni — the encrypted keystore: one BIP39 phrase, sealed with scrypt and AES-256-GCM, in $NI_HOME/wallet.json (mode
// 600). The phrase is decrypted only in memory, to open a wallet. Nothing here prints or returns it, except
// revealMnemonic() for `ni wallet backup` in a terminal. A keystore may name its BIP86 account (`account`, written
// by the Rust ni's `--account`; 0 when absent), and keeps each chain's account public key (`xpubs`, as the Rust ni
// does), so every address of the wallet is known without the passphrase (watchKeystore).

import { scrypt, randomBytes, createCipheriv, createDecipheriv, timingSafeEqual } from 'node:crypto';
import { readFile, writeFile, rename, mkdir, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { walletFromMnemonic, walletFromXpub, NETWORKS } from 'ni-wallet';

const VERSION = 1;
// 128 MB of memory per try: slow for a guesser, under a second here
const KDF = Object.freeze({ N: 2 ** 17, r: 8, p: 1 });
const MAXMEM = 256 * 1024 * 1024;
const MIN_PASSPHRASE = 8;

function deriveKey(passphrase, salt, { N, r, p }) {
  return new Promise((resolve, reject) => {
    scrypt(String(passphrase).normalize('NFKC'), salt, 32, { N, r, p, maxmem: MAXMEM },
      (err, key) => (err ? reject(err) : resolve(key)));
  });
}

/** True when a keystore exists at `file`. */
export async function keystoreExists(file) {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

/**
 * Seals a phrase into a new keystore. Refuses to overwrite one: that would lose the coins it holds.
 * @param {string} file
 * @param {string} mnemonic checked by opening a wallet with it
 * @param {string} passphrase at least 8 characters
 * @param {{ account?: number }} [opts] the BIP86 account (0 by default)
 * @returns {Promise<{ addresses: Object<string,string>, change: Object<string,string>, created: string }>}
 *   receive(0) and change(0) on every network
 */
export async function createKeystore(file, mnemonic, passphrase, { account = 0 } = {}) {
  if (typeof passphrase !== 'string' || [...passphrase].length < MIN_PASSPHRASE) {
    throw new Error(`The passphrase needs at least ${MIN_PASSPHRASE} characters`);
  }
  if (await keystoreExists(file)) throw new Error(`${file} already exists; move it away first (it may hold coins)`);
  const phrase = String(mnemonic ?? '').trim().split(/\s+/).join(' ');
  // Opening a wallet validates the phrase (without echoing it) and gives the addresses to keep in the clear, so
  // `ni wallet address` and `balance` need no passphrase
  const wallets = Object.keys(NETWORKS).map((network) => [network, walletFromMnemonic(phrase, { network, account })]);
  const addresses = Object.fromEntries(wallets.map(([network, w]) => [network, w.receive(0).address]));
  const change = Object.fromEntries(wallets.map(([network, w]) => [network, w.change(0).address]));
  const xpubs = Object.fromEntries(wallets.map(([network, w]) => [network, w.xpub]));

  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await deriveKey(passphrase, salt, KDF);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(phrase, 'utf8'), cipher.final()]);
  const created = new Date().toISOString();
  const doc = {
    version: VERSION,
    kdf: { name: 'scrypt', ...KDF, salt: salt.toString('hex') },
    cipher: { name: 'aes-256-gcm', iv: iv.toString('hex'), tag: cipher.getAuthTag().toString('hex') },
    ciphertext: ciphertext.toString('hex'),
    addresses,
    change,
    created,
    ...(account ? { account } : {}),
    xpubs,
  };
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  // Write then rename, so a crash never leaves half a keystore
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(doc, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  await rename(tmp, file);
  return { addresses, change, created };
}

/**
 * The keystore's public part: addresses and creation time. No passphrase needed.
 * @param {string} file
 * @returns {Promise<{ addresses: Object<string,string>, change: Object<string,string>, created: string }>}
 */
export async function keystoreInfo(file) {
  const doc = await readDoc(file);
  return { addresses: doc.addresses, change: doc.change, created: doc.created };
}

/**
 * The wallet as far as addresses go, without the passphrase: from the chain's account public key; null when the
 * keystore keeps none (an older one), or one that doesn't give its addresses.
 * @param {string} file
 * @param {string} network a chain: mainnet, testnet or regtest
 * @returns {Promise<object|null>} a wallet from walletFromXpub
 */
export async function watchKeystore(file, network) {
  const doc = await readDoc(file);
  const xpub = doc.xpubs?.[network];
  if (!xpub) return null;
  const wallet = walletFromXpub(xpub, { network });
  if (wallet.receive(0).address !== doc.addresses?.[network] || wallet.change(0).address !== doc.change?.[network]) {
    return null;
  }
  return wallet;
}

async function readDoc(file) {
  let doc;
  try {
    doc = JSON.parse(await readFile(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') {
      throw new Error(`No wallet at ${file}: run \`ni wallet create\` or \`ni wallet import\``);
    }
    throw new Error(`${file} is not a keystore (${err.message})`);
  }
  if (doc?.version !== VERSION || doc.kdf?.name !== 'scrypt' || doc.cipher?.name !== 'aes-256-gcm') {
    throw new Error(`${file} is not a version ${VERSION} keystore`);
  }
  if (doc.account !== undefined && !(Number.isSafeInteger(doc.account) && doc.account >= 0 && doc.account < 2 ** 31)) {
    throw new Error(`${file} names no valid account`);
  }
  return doc;
}

async function decrypt(file, passphrase) {
  const doc = await readDoc(file);
  const { N, r, p, salt } = doc.kdf;
  const key = await deriveKey(passphrase ?? '', Buffer.from(salt, 'hex'), { N, r, p });
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(doc.cipher.iv, 'hex'));
  decipher.setAuthTag(Buffer.from(doc.cipher.tag, 'hex'));
  try {
    return Buffer.concat([decipher.update(Buffer.from(doc.ciphertext, 'hex')), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('Wrong passphrase');
  }
}

/**
 * Opens the wallet in a keystore for one network.
 * @param {string} file
 * @param {string} passphrase
 * @param {string} network
 * @returns {Promise<object>} a wallet from walletFromMnemonic
 */
export async function openKeystore(file, passphrase, network) {
  const { addresses, account = 0 } = await readDoc(file);
  const wallet = walletFromMnemonic(await decrypt(file, passphrase), { network, account });
  // A keystore whose clear-text address disagrees with its phrase was edited; don't fund the wrong address
  const want = Buffer.from(addresses?.[network] ?? '');
  const got = Buffer.from(wallet.receive(0).address);
  if (want.length !== got.length || !timingSafeEqual(want, got)) throw new Error(`${file} doesn't match its addresses`);
  return wallet;
}

/**
 * The phrase itself, for `ni wallet backup`: the caller must only show it to a person at a terminal.
 * @param {string} file
 * @param {string} passphrase
 * @returns {Promise<string>}
 */
export async function revealMnemonic(file, passphrase) {
  return decrypt(file, passphrase);
}
