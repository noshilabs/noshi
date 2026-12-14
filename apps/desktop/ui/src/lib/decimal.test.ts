import { describe, expect, it } from 'vitest';
import { addDecimal, amountProblem, compareDecimal, decimalsOf, groupDecimal, isDecimal, mulDecimal, subDecimal } from './decimal';

describe('token amounts as exact decimal text', () => {
  it('reads what people write and nothing else', () => {
    for (const ok of ['0', '12', '12.5', '0.000000000000000001', '21000000']) expect(isDecimal(ok)).toBe(true);
    for (const bad of ['', '.5', '5.', '1e3', '-1', '1,000', ' 1', '1.2.3', '1'.repeat(65)]) expect(isDecimal(bad)).toBe(false);
    expect(decimalsOf('12.500')).toBe(1);
    expect(decimalsOf('12')).toBe(0);
  });

  it('compares, adds and takes away without a float', () => {
    // 18 decimals of a supply in the millions: a float would round these to the same number
    expect(compareDecimal('21000000.000000000000000001', '21000000')).toBe(1);
    expect(compareDecimal('1.10', '1.1')).toBe(0);
    expect(compareDecimal('9', '10')).toBe(-1);
    expect(addDecimal('4000', '0.5')).toBe('4000.5');
    expect(subDecimal('4000', '1000.25')).toBe('2999.75');
    expect(subDecimal('1', '2')).toBe('0');
    expect(groupDecimal('21000000.5')).toBe('21,000,000.5');
  });

  it("works out a rune's supply: each mint times the cap, past what a float holds", () => {
    expect(mulDecimal('10.25', '100000')).toBe('1025000');
    expect(mulDecimal('0.001', '3')).toBe('0.003');
    expect(mulDecimal('1000000000000', '340282366920938463')).toBe('340282366920938463000000000000');
    expect(addDecimal('1000', mulDecimal('10', '100'))).toBe('2000');
  });

  it('says what is wrong with an amount in words', () => {
    expect(amountProblem('', 2)).toBeNull();
    expect(amountProblem('12.5', 1, '100')).toBeNull();
    expect(amountProblem('12.55', 1)).toBe('At most 1 decimals.');
    expect(amountProblem('1.5', 0)).toBe('Whole units only: it has no decimals.');
    expect(amountProblem('0', 8)).toBe('More than 0.');
    expect(amountProblem('101', 0, '100')).toBe('At most 100.');
    expect(amountProblem('abc', 0)).toBe('Digits, and a fraction after a point.');
  });
});
