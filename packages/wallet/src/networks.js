// ni-wallet — Litecoin network parameters in the shape @scure/btc-signer expects, and BIP86 coin types.
//
// Litecoin Core's chainparams: bech32 hrp ltc / tltc / rltc, P2PKH 0x30 (L…), P2SH 0x32 (M…; the old 0x05 "3…"
// prefix is deprecated), WIF 0xb0. Testnet and regtest share their base58 prefixes and differ only in the hrp.

import * as btc from '@scure/btc-signer';

export const NETWORKS = Object.freeze({
  mainnet: Object.freeze({ bech32: 'ltc', pubKeyHash: 0x30, scriptHash: 0x32, wif: 0xb0 }),
  testnet: Object.freeze({ bech32: 'tltc', pubKeyHash: 0x6f, scriptHash: 0x3a, wif: 0xef }),
  regtest: Object.freeze({ bech32: 'rltc', pubKeyHash: 0x6f, scriptHash: 0x3a, wif: 0xef }),
});

// SLIP-44: Litecoin is 2; every test network uses 1
export const COIN_TYPE = Object.freeze({ mainnet: 2, testnet: 1, regtest: 1 });

/**
 * The btc-signer network for a name.
 * @param {'mainnet'|'testnet'|'regtest'} name
 * @returns {{ bech32: string, pubKeyHash: number, scriptHash: number, wif: number }}
 */
export function network(name) {
  if (!Object.hasOwn(NETWORKS, name)) throw new Error(`Unknown network "${name}" (use mainnet, testnet or regtest)`);
  return NETWORKS[name];
}

/**
 * Whether `address` is a standard address on a network (taproot, segwit or legacy). Testnet and regtest share
 * their legacy prefixes, so only bech32 addresses tell those two apart.
 * @param {string} address
 * @param {'mainnet'|'testnet'|'regtest'} name
 * @returns {boolean}
 */
export function isAddress(address, name) {
  try {
    btc.Address(network(name)).decode(String(address));
    return true;
  } catch {
    return false;
  }
}
