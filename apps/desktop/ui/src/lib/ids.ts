// ni-desktop-ui — ids, addresses and outpoints: what they are, and how they are shortened for people. Long ids are
// cut in the middle (both ends stay, since people compare the start and the end), and the parts that carry meaning
// survive: an inscription's `i<n>`, an outpoint's `:<vout>`, an address's network prefix.

import type { Network } from '../backend/types';

const HEX64 = /^[0-9a-f]{64}$/;
const INSCRIPTION = /^([0-9a-f]{64})i(0|[1-9][0-9]*)$/;
const OUTPOINT = /^([0-9a-f]{64}):(0|[1-9][0-9]*)$/;
const ELLIPSIS = '…';

export const isTxid = (s: string): boolean => HEX64.test(s);
export const isInscriptionId = (s: string): boolean => INSCRIPTION.test(s);
export const isOutpoint = (s: string): boolean => OUTPOINT.test(s);

/** The address prefix (bech32 human-readable part and separator) of each network. */
export const ADDRESS_PREFIX: Record<Network, string> = {
  mainnet: 'ltc1',
  testnet: 'tltc1',
  regtest: 'rltc1',
  playground: 'rltc1',
  custom: 'rltc1',
};

const BECH32 = /^[qpzry9x8gf2tvdw0s3jn54khce6mua7l]+$/;

/**
 * A plausible address for the network: its prefix, then bech32 characters (segwit v0 or taproot). The core checks
 * the checksum; this only catches typos and the wrong network early, while typing.
 */
export function isAddress(s: string, network: Network): boolean {
  const t = s.trim().toLowerCase();
  const prefix = ADDRESS_PREFIX[network];
  if (!t.startsWith(prefix)) return false;
  const data = t.slice(prefix.length);
  return (data.length === 39 || data.length === 59) && BECH32.test(data);
}

/** A taproot address (bech32m, "…1p…"), on any network: where inscriptions are meant to live. */
export const isTaproot = (s: string): boolean => /^(ltc|tltc|rltc)1p[a-z0-9]{58}$/.test(s.trim().toLowerCase());

/** Which network an address belongs to, by prefix (regtest stands for the regtest-based networks). */
export function addressNetwork(s: string): 'mainnet' | 'testnet' | 'regtest' | null {
  const t = s.trim().toLowerCase();
  if (t.startsWith('rltc1')) return 'regtest';
  if (t.startsWith('tltc1')) return 'testnet';
  if (t.startsWith('ltc1')) return 'mainnet';
  return null;
}

/** "rltc1p5c…kedrcr": the start and end of any long string; short strings stay whole. */
export function shortenMiddle(s: string, head = 8, tail = 6): string {
  const t = String(s ?? '');
  return t.length <= head + tail + 1 ? t : `${t.slice(0, head)}${ELLIPSIS}${t.slice(-tail)}`;
}

/**
 * The short form people see for any id: inscription ids keep their index ("3f9a2c1d…9e4bi0"), outpoints their output
 * ("3f9a2c1d…9e4b:1"), addresses their network prefix and four more characters ("rltc1pqz8d…k3xw9a").
 */
export function shortId(s: string): string {
  const ins = INSCRIPTION.exec(s);
  if (ins) return `${ins[1]!.slice(0, 8)}${ELLIPSIS}${ins[1]!.slice(-4)}i${ins[2]}`;
  const out = OUTPOINT.exec(s);
  if (out) return `${out[1]!.slice(0, 8)}${ELLIPSIS}${out[1]!.slice(-4)}:${out[2]}`;
  if (HEX64.test(s)) return shortenMiddle(s, 8, 6);
  const net = addressNetwork(s);
  if (net) {
    const head = s.indexOf('1') + 1 + 5; // the prefix with its separator, the witness version and 4 more
    return shortenMiddle(s, head, 6);
  }
  return shortenMiddle(s, 10, 6);
}

/** The txid of an inscription id or an outpoint. */
export function txidOf(s: string): string | null {
  return INSCRIPTION.exec(s)?.[1] ?? OUTPOINT.exec(s)?.[1] ?? (HEX64.test(s) ? s : null);
}

export type IdKind = 'inscription' | 'outpoint' | 'txid' | 'address' | 'name';

/** What a pasted string is, so search can say what it will open. */
export function idKind(s: string): IdKind | null {
  const t = s.trim();
  if (INSCRIPTION.test(t)) return 'inscription';
  if (OUTPOINT.test(t)) return 'outpoint';
  if (HEX64.test(t)) return 'txid';
  if (addressNetwork(t)) return 'address';
  if (/^[a-z0-9-]+\.[a-z0-9-]+$/i.test(t)) return 'name';
  return null;
}
