import { describe, expect, it } from 'vitest';
import type { Coin, HeldInscription } from '../backend/types';
import { byId, coinName, inscriptionName, versionWords } from './holdings';

const held = (id: string, role: HeldInscription['role'], label: string, outpoint = 'a:0'): HeldInscription => ({
  id, number: 1, contentType: 'text/html', bytes: 10, outpoint, value: 10_000, height: 1, parent: null, role, label, createdAt: '2026-10-31T00:00:00Z',
});
const coin = (c: Partial<Coin>): Coin => ({
  outpoint: 'a:0', value: 10_000, address: 'rltc1p', height: 1, kind: 'inscribed', inscriptions: [], runes: [], frozen: false, label: null, ...c,
});

describe('names instead of hashes', () => {
  const all = [
    held('n', 'name', 'alice.ltc', 'n:0'),
    held('v', 'version', 'Home page v3', 'v:1'),
    held('f1', 'file', 'img/me.gif', 'v:1'),
    held('f2', 'file', 'about.html', 'v:1'),
  ];
  const ids = byId(all);

  it('says what a coin holds', () => {
    expect(coinName(coin({ inscriptions: ['n'] }), ids)).toBe('alice.ltc');
    expect(coinName(coin({ inscriptions: ['v', 'f1', 'f2'] }), ids)).toBe('Home page, version 3 and 2 files');
    expect(coinName(coin({ kind: 'plain', label: 'Play coins' }), ids)).toBe('Play coins');
    expect(coinName(coin({ kind: 'plain' }), ids)).toBe('LTC');
    expect(coinName(coin({ kind: 'rune', runes: [{ name: 'DOG', amount: '5' }] }), ids)).toBe('5 DOG');
  });

  it("names an inscription, and the version a file is part of", () => {
    expect(versionWords('Lab notes v12')).toBe('Lab notes, version 12');
    expect(inscriptionName(all[1]!, all)).toEqual({ name: 'Home page, version 3', part: null });
    expect(inscriptionName(all[2]!, all)).toEqual({ name: 'img/me.gif', part: 'in Home page, version 3' });
  });
});
