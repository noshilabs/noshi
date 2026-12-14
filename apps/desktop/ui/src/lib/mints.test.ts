import { describe, expect, it } from 'vitest';
import { MOST_LTC20_MINTS, MOST_RUNE_MINTS, ltc20MintsCost, ltc20MintsLeft, repeatOf, repeatProblem, runeMintsCost } from './mints';

describe('a repeat mint, as UniSat repeats one', () => {
  it('reads how many times as typed: empty is once', () => {
    expect(repeatOf('', MOST_RUNE_MINTS)).toBe(1);
    expect(repeatOf(' 10 ', MOST_RUNE_MINTS)).toBe(10);
    expect(repeatOf('100', MOST_RUNE_MINTS)).toBe(100);
    for (const bad of ['0', '101', '2.5', '-1', 'ten', '1e2']) expect(repeatOf(bad, MOST_RUNE_MINTS)).toBeNull();
    expect(repeatProblem('5', 3, '3 mints are left of its cap')).toBe('A whole number from 1 to 3: 3 mints are left of its cap.');
    expect(repeatProblem('1001', MOST_LTC20_MINTS)).toBe('A whole number from 1 to 1,000.');
    expect(repeatProblem('1', 0)).toBe('Nothing is left to mint.');
    expect(repeatProblem('3', 3)).toBeNull();
  });

  it("counts LTC-20 mints as the index credits them: every one but the last finds some (ni-core's numbers)", () => {
    // 2,500 left, 1,000 a mint: three, the last getting 500 (ni-core's tail test)
    expect(ltc20MintsLeft('1000', '2500')).toBe(3);
    expect(ltc20MintsLeft('1000', '3000')).toBe(3);
    expect(ltc20MintsLeft('1000', '3000.01')).toBe(4);
    expect(ltc20MintsLeft('0.5', '1.25')).toBe(3);
    expect(ltc20MintsLeft('1000', '20995000')).toBe(MOST_LTC20_MINTS);
    expect(ltc20MintsLeft('1000', '0')).toBe(0);
    expect(ltc20MintsLeft('0', '100')).toBe(0);
    expect(ltc20MintsLeft('abc', '100')).toBe(0);
  });

  it('says about what it costs: the postage exactly, the fees at the rate', () => {
    // ni-core's plans: a rune mint is 175 vB; an LTC-20 batch of 5 is 154 + 425 vB
    expect(runeMintsCost(10, 1)).toEqual({ postage: 100_000, fee: 1_750, total: 101_750 });
    expect(runeMintsCost(1, 2.5)).toEqual({ postage: 10_000, fee: 438, total: 10_438 });
    expect(ltc20MintsCost(5, 1)).toEqual({ postage: 50_000, fee: 581, total: 50_581 });
  });
});
