import { describe, expect, it } from 'vitest';
import { MAX_RUNESTONE, recipientsLeft, runeUnits, sendRunestoneBytes } from './runes';

const ones = (n: number) => Array<bigint>(n).fill(1n);

describe("a rune send's runestone, as ord enciphers it", () => {
  it('reads an amount in its smallest unit', () => {
    expect(runeUnits('12.5', 2)).toBe(1250n);
    expect(runeUnits('1.50', 1)).toBe(15n);
    expect(runeUnits('340282366920938463463374607431768211455', 0)).toBe(2n ** 128n - 1n);
    for (const bad of ['', '1.005', '-1', '1e3']) expect(runeUnits(bad, 2)).toBeNull();
  });

  it("measures it as ni-core's plan_rune_send_batch writes it", () => {
    // pointer (2) and body (1); the first edict's block takes 3 bytes for 115286, the amount 350 takes 2; behind
    // OP_RETURN, OP_13 and a push of one byte
    expect(sendRunestoneBytes('115286:1', [350n])).toBe(13);
    // ni-core's own test (send.rs): with one-byte amounts of 2675600:1, 18 fit and the 19th is refused
    expect(sendRunestoneBytes('2675600:1', ones(18))).toBe(82);
    expect(sendRunestoneBytes('2675600:1', ones(19))).toBe(86);
    expect(recipientsLeft('2675600:1', ones(17))).toBe(1);
    expect(recipientsLeft('2675600:1', ones(18))).toBe(0);
    // a shorter block id leaves room for one more; larger amounts for fewer
    expect(sendRunestoneBytes('1:0', ones(19))).toBe(83);
    // amounts of 5 bytes (10,000,000,000 units) take 8 an edict: 9 fit
    expect(sendRunestoneBytes('840000:3', Array<bigint>(9).fill(10n ** 10n))).toBe(81);
    expect(sendRunestoneBytes('840000:3', Array<bigint>(10).fill(10n ** 10n))).toBeGreaterThan(MAX_RUNESTONE);
    expect(sendRunestoneBytes('not an id', [1n])).toBeNull();
  });
});
