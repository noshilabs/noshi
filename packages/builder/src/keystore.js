// ni-builder — the wallet's phrase, sealed in the browser: scrypt (@noble/hashes) turns the passphrase into an
// AES-256-GCM key (Web Crypto), and the sealed record is kept in IndexedDB on the builder's own origin. The same
// document shape as the ni CLI's wallet.json (packages/skill/src/keystore.js), with a lighter scrypt (N=2¹⁶, 64 MB),
// so a phone opens it in a second or two. The phrase only leaves the record to open a wallet, or to be shown after
// the passphrase is typed again.

import { scryptAsync } from '@noble/hashes/scrypt.js';
import { walletFromMnemonic, NETWORKS } from 'ni-wallet';

const VERSION = 1;
export const KDF = Object.freeze({ N: 2 ** 16, r: 8, p: 1 });
export const MIN_PASSPHRASE = 8;
const TAG = 16;

const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (s) => Uint8Array.from(String(s).match(/../g) ?? [], (h) => parseInt(h, 16));
const subtle = () => globalThis.crypto.subtle;

async function aesKey(passphrase, salt, { N, r, p }, onProgress) {
  const raw = await scryptAsync(new TextEncoder().encode(String(passphrase).normalize('NFKC')), salt,
    { N, r, p, dkLen: 32, maxmem: 2 ** 28, onProgress });
  return subtle().importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/** A phrase with its spacing cleaned up. Throws "not a recovery phrase" for anything walletFromMnemonic refuses. */
export function cleanPhrase(text) {
  const phrase = String(text ?? '').trim().toLowerCase().split(/\s+/).join(' ');
  try {
    walletFromMnemonic(phrase, { network: 'regtest' });
  } catch {
    throw new Error('That is not a recovery phrase (12 or 24 English words)');
  }
  return phrase;
}

/**
 * Seals a phrase.
 * @param {string} phrase
 * @param {string} passphrase at least MIN_PASSPHRASE characters
 * @param {{ kdf?: object, onProgress?: (fraction: number) => void }} [opts]
 * @returns {Promise<object>} the record: { version, kdf, cipher, ciphertext, addresses, change, created }; the
 *   addresses (receive(0), change(0) per network) are in the clear, so a locked wallet still shows its balance
 */
export async function seal(phrase, passphrase, { kdf = KDF, onProgress } = {}) {
  if (typeof passphrase !== 'string' || [...passphrase].length < MIN_PASSPHRASE) {
    throw new Error(`The passphrase needs at least ${MIN_PASSPHRASE} characters`);
  }
  const clean = cleanPhrase(phrase);
  const wallets = Object.keys(NETWORKS).map((network) => [network, walletFromMnemonic(clean, { network })]);
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await aesKey(passphrase, salt, kdf, onProgress);
  const sealed = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(clean)));
  return {
    version: VERSION,
    kdf: { name: 'scrypt', ...kdf, salt: hex(salt) },
    cipher: { name: 'aes-256-gcm', iv: hex(iv), tag: hex(sealed.slice(-TAG)) },
    ciphertext: hex(sealed.slice(0, -TAG)),
    addresses: Object.fromEntries(wallets.map(([n, w]) => [n, w.receive(0).address])),
    change: Object.fromEntries(wallets.map(([n, w]) => [n, w.change(0).address])),
    created: new Date().toISOString(),
  };
}

/**
 * The phrase in a sealed record.
 * @param {object} record from seal()
 * @param {string} passphrase
 * @param {{ onProgress?: Function }} [opts]
 * @returns {Promise<string>}
 * @throws {Error} 'Wrong passphrase'
 */
export async function unseal(record, passphrase, { onProgress } = {}) {
  if (record?.version !== VERSION || record.kdf?.name !== 'scrypt' || record.cipher?.name !== 'aes-256-gcm') {
    throw new Error(`Not a version ${VERSION} wallet`);
  }
  const { N, r, p, salt } = record.kdf;
  const key = await aesKey(passphrase ?? '', unhex(salt), { N, r, p }, onProgress);
  const data = new Uint8Array([...unhex(record.ciphertext), ...unhex(record.cipher.tag)]);
  let plain;
  try {
    plain = await subtle().decrypt({ name: 'AES-GCM', iv: unhex(record.cipher.iv) }, key, data);
  } catch {
    throw new Error('Wrong passphrase');
  }
  return new TextDecoder().decode(plain);
}

/**
 * Opens the wallet in a record for one network, and checks it against the record's clear-text address (a record
 * whose address was edited would have us fund the wrong one).
 * @returns {Promise<object>} a wallet from walletFromMnemonic
 */
export async function openWallet(record, passphrase, network, opts) {
  const wallet = walletFromMnemonic(await unseal(record, passphrase, opts), { network });
  if (record.addresses?.[network] !== wallet.receive(0).address) {
    throw new Error("This wallet doesn't match its address");
  }
  return wallet;
}
