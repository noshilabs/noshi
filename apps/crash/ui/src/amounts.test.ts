import { describe, expect, it } from 'vitest';
import { grouped, share, shown } from './amounts';

describe('a token, as Files shows it', () => {
  it('groups an amount as written, never rounding it', () => {
    expect(grouped('21000000')).toBe('21,000,000');
    expect(grouped('1234567.000000000000000001')).toBe('1,234,567.000000000000000001');
    expect(grouped('0.5')).toBe('0.5');
    expect(grouped('340282366920938463463374607431768211455')).toBe('340,282,366,920,938,463,463,374,607,431,768,211,455');
  });

  it('says how much exists of the most there can be', () => {
    expect(share('1000', '1000')).toBe('100%');
    expect(share('629', '1000')).toBe('62%');
    expect(share('1', '21000000')).toBe('under 1%');
    expect(share('0', '1000')).toBe('0%');
    expect(share('5', '0')).toBeNull();
  });

  it('writes an LTC-20 tick in capitals and a rune as its spaced name', () => {
    expect(shown({ standard: 'ltc20', name: 'lite' })).toBe('LITE');
    expect(shown({ standard: 'rune', name: 'LITECOIN•MUSIC' })).toBe('LITECOIN•MUSIC');
  });
});
