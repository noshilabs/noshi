import { describe, expect, it } from 'vitest';
import type { ChainStatus } from '../backend/types';
import { isTaproot } from './ids';
import { gzipSize, inscribeEstimate, metadataOf, parseNames, textProblem } from './inscribe';

describe('a typed text', () => {
  it('has rules only as JSON', () => {
    expect(textProblem('{ not json', 'plain')).toBeNull();
    expect(textProblem('{ "a": 1 }', 'json')).toBeNull();
    expect(textProblem('{ not json', 'json')).toMatch(/^Not JSON/);
    expect(textProblem('  ', 'json')).toBeNull();
  });
});

describe('a pasted list of names', () => {
  it('is made canonical, once each, with what cannot be a name kept apart', () => {
    const { names, bad } = parseNames('Bob.ltc, carol\n  bob.ltc\tdave.litecoin; alice.com a/b 😀');
    expect(names).toEqual(['bob.ltc', 'carol.ltc', 'dave.litecoin', '😀.ltc']);
    expect(bad).toEqual(['alice.com', 'a/b']);
    expect(parseNames('  ')).toEqual({ names: [], bad: [] });
  });
});

describe('Dublin Core metadata', () => {
  it('keeps the fields filled in, over other fields', () => {
    expect(metadataOf({}, '')).toEqual({});
    expect(metadataOf({ title: ' My page ', creator: '' }, '')).toEqual({ metadata: { title: 'My page' } });
    expect(metadataOf({ title: 'Mine' }, '{"edition": 3, "title": "Theirs"}')).toEqual({ metadata: { edition: 3, title: 'Mine' } });
    expect(metadataOf({}, '[1]').error).toMatch(/JSON object/);
    expect(metadataOf({}, '{').error).toMatch(/^Not JSON/);
  });
});

describe('a destination', () => {
  it('is taproot or not, by its address', () => {
    expect(isTaproot(`rltc1p${'q'.repeat(58)}`)).toBe(true);
    expect(isTaproot(`ltc1P${'q'.repeat(58)}`)).toBe(true);
    expect(isTaproot(`rltc1q${'q'.repeat(38)}`)).toBe(false);
    expect(isTaproot('Labc')).toBe(false);
  });
});

describe('what a batch costs, about', () => {
  it('adds the network fee and each postage, nothing else', () => {
    const status = { fees: { slow: 1, normal: 2, fast: 5, minimum: 1 } } as ChainStatus;
    const e = inscribeEstimate(status, { bytes: 4_000, inscriptions: 3, outputs: 3, postage: 10_000 });
    expect(e.postage).toBe(30_000);
    expect(e.network).toBe((154 + 110 + 129 + 90 + 1_000) * 2);
    expect(e.total).toBe(e.network + e.postage);
    // a name is close to what a claim is planned at (343 vB)
    const claim = inscribeEstimate(status, { bytes: 9, inscriptions: 1, outputs: 1, postage: 10_000 });
    expect(claim.network).toBe(340 * 2);
  });

  it('gzips where the runtime can', async () => {
    const size = await gzipSize(new TextEncoder().encode('la '.repeat(500)));
    expect(size === null || size < 200).toBe(true);
  });
});
