import { describe, expect, it } from 'vitest';
import { addressNetwork, idKind, isAddress, isInscriptionId, shortId, shortenMiddle, txidOf } from './ids';

const TXID = '3f9a2c1d7be04a55c2e81f6d09b3a7e4c5d6f708192a3b4c5d6e7f8091a2b3c4';
const MAINNET = 'ltc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr';
const REGTEST = 'rltc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr';

describe('shortening', () => {
  it('cuts long strings in the middle and keeps short ones', () => {
    expect(shortenMiddle('abcdefghijklmnopqrstuvwxyz', 4, 4)).toBe('abcd…wxyz');
    expect(shortenMiddle('short', 8, 6)).toBe('short');
    expect(shortenMiddle('exactly-fifteen', 8, 6)).toBe('exactly-fifteen');
  });

  it('keeps the index of an inscription id and the output of an outpoint', () => {
    expect(shortId(`${TXID}i0`)).toBe('3f9a2c1d…b3c4i0');
    expect(shortId(`${TXID}i12`)).toBe('3f9a2c1d…b3c4i12');
    expect(shortId(`${TXID}:1`)).toBe('3f9a2c1d…b3c4:1');
  });

  it('keeps a txid recognizable at both ends', () => {
    expect(shortId(TXID)).toBe('3f9a2c1d…a2b3c4');
  });

  it('keeps the network prefix of an address', () => {
    expect(shortId(REGTEST)).toBe('rltc1p5cyx…kedrcr');
    expect(shortId(MAINNET)).toBe('ltc1p5cyx…kedrcr');
  });
});

describe('recognizing', () => {
  it('tells ids apart', () => {
    expect(idKind(`${TXID}i0`)).toBe('inscription');
    expect(idKind(`${TXID}:3`)).toBe('outpoint');
    expect(idKind(TXID)).toBe('txid');
    expect(idKind(REGTEST)).toBe('address');
    expect(idKind('alice.ltc')).toBe('name');
    expect(idKind('hello world')).toBe(null);
    expect(isInscriptionId(`${TXID}i01`)).toBe(false);
    expect(txidOf(`${TXID}i5`)).toBe(TXID);
    expect(txidOf(`${TXID}:5`)).toBe(TXID);
  });

  it('checks an address against the network while typing', () => {
    expect(isAddress(REGTEST, 'playground')).toBe(true);
    expect(isAddress(REGTEST, 'mainnet')).toBe(false);
    expect(isAddress(MAINNET, 'mainnet')).toBe(true);
    expect(isAddress('rltc1qshort', 'regtest')).toBe(false);
    expect(isAddress(`${REGTEST.slice(0, -1)}b`, 'regtest')).toBe(false); // 'b' is not a bech32 character
    expect(addressNetwork('tltc1qxyz')).toBe('testnet');
  });
});
