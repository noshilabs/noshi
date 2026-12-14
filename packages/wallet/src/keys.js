// ni-wallet — BIP39 seed → BIP86 taproot keys and addresses (m/86'/coin'/account'/chain/index).
//
// Private keys never leave this module's closures: a wallet hands out addresses, x-only public keys and signers,
// and a signer can only sign an input of a transaction it is given. Nothing here serializes or returns a secret.

import { HDKey } from '@scure/bip32';
import { generateMnemonic as bip39Generate, mnemonicToSeedSync, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import * as btc from '@scure/btc-signer';
import { hex } from '@scure/base';
import { network as networkOf, COIN_TYPE } from './networks.js';

// How far signerFor() looks when an address was not derived yet (both chains)
const GAP = 20;
const HARDENED = 0x80000000;

/**
 * A new English BIP39 mnemonic.
 * @param {number} [strength=128] entropy bits: 128 → 12 words, 256 → 24 words
 * @returns {string}
 */
export function generateMnemonic(strength = 128) {
  return bip39Generate(wordlist, strength);
}

function assertIndex(i, what) {
  if (!Number.isSafeInteger(i) || i < 0 || i >= HARDENED) throw new Error(`Invalid ${what}: ${i}`);
}

/**
 * Opens a BIP86 taproot wallet from a mnemonic.
 * `coinType` overrides SLIP-44 (2 on mainnet, 1 on test networks); it exists to check derivation against
 * other wallets and the BIP86 vectors, not for everyday use.
 * @param {string} mnemonic
 * @param {{ network?: string, passphrase?: string, account?: number, coinType?: number }} [opts]
 * @returns {{ network: string, receive: Function, change: Function, signerFor: Function, recoveryPubkey: string }}
 */
export function walletFromMnemonic(mnemonic, { network = 'mainnet', passphrase = '', account = 0, coinType } = {}) {
  const net = networkOf(network);
  const coin = coinType ?? COIN_TYPE[network];
  assertIndex(account, 'account');
  assertIndex(coin, 'coin type');
  // bip39 normalizes to NFKD itself; we only collapse whitespace so pasted phrases work
  const phrase = String(mnemonic ?? '').trim().split(/\s+/).join(' ');
  // Never echo the phrase: error messages end up in logs
  if (!validateMnemonic(phrase, wordlist)) throw new Error('Invalid mnemonic (not an English BIP39 phrase)');
  const seed = mnemonicToSeedSync(phrase, passphrase);
  const accountPath = `m/86'/${coin}'/${account}'`;
  const accountKey = HDKey.fromMasterSeed(seed).derive(accountPath);
  seed.fill(0);

  const keys = new Map(); // address → { info, priv }
  const byPath = new Map(); // 'chain/index' → address

  function derive(chain, index) {
    assertIndex(index, 'address index');
    const known = byPath.get(`${chain}/${index}`);
    if (known) return keys.get(known).info;
    const child = accountKey.deriveChild(chain).deriveChild(index);
    const pub = child.publicKey.slice(1); // x-only: drop the parity byte
    const address = btc.p2tr(pub, undefined, net).address;
    const info = Object.freeze({ address, path: `${accountPath}/${chain}/${index}`, pubkey: hex.encode(pub) });
    keys.set(address, { info, priv: child.privateKey, pub });
    byPath.set(`${chain}/${index}`, address);
    return info;
  }

  function signerFor(address) {
    if (!keys.has(address)) {
      for (let i = 0; i < GAP && !keys.has(address); i++) {
        derive(0, i);
        derive(1, i);
      }
    }
    const entry = keys.get(address);
    if (!entry) return null;
    const { info, priv, pub } = entry;
    return Object.freeze({
      ...info,
      /**
       * Signs input `index` of a btc-signer Transaction (key path for our own outputs; script path for a leaf
       * that names our untweaked key, such as a commit's recovery leaf).
       */
      sign(tx, index) {
        // A plan can't know our internal key from an address alone (the output key is tweaked), so add it here
        if (!tx.getInput(index).tapInternalKey) tx.updateInput(index, { tapInternalKey: pub }, true);
        return tx.signIdx(priv, index);
      },
    });
  }

  return Object.freeze({
    network,
    receive: (i) => derive(0, i),
    change: (i) => derive(1, i),
    signerFor,
    recoveryPubkey: derive(0, 0).pubkey,
    /** The account's extended public key (m/86'/coin'/account'): every address, no secret. */
    xpub: accountKey.publicExtendedKey,
  });
}

/**
 * A wallet that only knows addresses, from its account's extended public key (a wallet's `xpub`, as keystores keep
 * it): the same receive and change addresses, and no signing.
 * @param {string} xpub
 * @param {{ network?: string }} [opts]
 * @returns {{ network: string, receive: Function, change: Function, signerFor: Function, recoveryPubkey: string }}
 */
export function walletFromXpub(xpub, { network = 'mainnet' } = {}) {
  const net = networkOf(network);
  let accountKey;
  try {
    accountKey = HDKey.fromExtendedKey(xpub);
  } catch {
    throw new Error('Not an extended public key');
  }
  const derive = (chain, index) => {
    assertIndex(index, 'address index');
    const pub = accountKey.deriveChild(chain).deriveChild(index).publicKey.slice(1);
    return Object.freeze({ address: btc.p2tr(pub, undefined, net).address, pubkey: hex.encode(pub) });
  };
  return Object.freeze({
    network,
    receive: (i) => derive(0, i),
    change: (i) => derive(1, i),
    signerFor: () => null,
    recoveryPubkey: derive(0, 0).pubkey,
    xpub,
  });
}
