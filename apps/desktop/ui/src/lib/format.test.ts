import { describe, expect, it } from 'vitest';
import {
  aboutTime, convertAmountText, formatAmount, formatBytes, formatFeeRate, formatLit, formatLtc, formatLtcAbout,
  formatLtcShort, formatUsd, parseAmount, paymentUri, plural, relativeTime, shortDuration, splitLtc,
} from './format';

describe('amounts', () => {
  it('rounds an amount for sentences: four decimals, or two significant digits when small', () => {
    expect(formatLtcAbout(3_170_695)).toBe('0.0317');
    expect(formatLtcAbout(5_658_079)).toBe('0.0566');
    expect(formatLtcAbout(12_686)).toBe('0.00013');
    expect(formatLtcAbout(987_384)).toBe('0.0099');
    expect(formatLtcAbout(100_000_000)).toBe('1');
    expect(formatLtcAbout(1)).toBe('0.00000001');
    expect(formatLtcAbout(0)).toBe('0');
  });

  it('formats litoshis as exact LTC with 8 decimals', () => {
    expect(formatLtc(0)).toBe('0.00000000');
    expect(formatLtc(1)).toBe('0.00000001');
    expect(formatLtc(10_496)).toBe('0.00010496');
    expect(formatLtc(4_791_320)).toBe('0.04791320');
    expect(formatLtc(100_000_000)).toBe('1.00000000');
    expect(formatLtc(123_456_789_012)).toBe('1,234.56789012');
    expect(formatLtc(-1_000_000)).toBe('−0.01000000');
  });

  it('refuses fractions of a litoshi', () => {
    expect(() => formatLtc(0.5)).toThrow(RangeError);
    expect(() => formatLit(Number.NaN)).toThrow(RangeError);
  });

  it('drops trailing zeros in the short form', () => {
    expect(formatLtcShort(4_791_320)).toBe('0.0479132');
    expect(formatLtcShort(100_000_000)).toBe('1');
    expect(formatLtcShort(10_000)).toBe('0.0001');
    expect(formatLtcShort(0)).toBe('0');
  });

  it('splits the dimmed trailing zeros off', () => {
    expect(splitLtc(4_791_320)).toEqual({ significant: '0.0479132', zeros: '0' });
    expect(splitLtc(100_000_000)).toEqual({ significant: '1', zeros: '.00000000' });
    expect(splitLtc(1)).toEqual({ significant: '0.00000001', zeros: '' });
    const s = splitLtc(12_340_000);
    expect(s.significant + s.zeros).toBe(formatLtc(12_340_000));
  });

  it('formats litoshis and both units', () => {
    expect(formatLit(4_791_320)).toBe('4,791,320');
    expect(formatAmount(10_000)).toBe('0.0001 LTC');
    expect(formatAmount(10_000, 'lit')).toBe('10,000 lit');
  });

  it('parses LTC as typed', () => {
    expect(parseAmount('0.01', 'ltc')).toBe(1_000_000);
    expect(parseAmount('.5', 'ltc')).toBe(50_000_000);
    expect(parseAmount(' 1,000.25 ', 'ltc')).toBe(100_025_000_000);
    expect(parseAmount('0.00000001', 'ltc')).toBe(1);
    expect(parseAmount('2.', 'ltc')).toBe(200_000_000);
  });

  it('parses litoshis as typed', () => {
    expect(parseAmount('10000', 'lit')).toBe(10_000);
    expect(parseAmount('10,000', 'lit')).toBe(10_000);
  });

  it('says why an amount is wrong', () => {
    expect(() => parseAmount('', 'ltc')).toThrow('Enter an amount.');
    expect(() => parseAmount('0.000000001', 'ltc')).toThrow('8 decimals');
    expect(() => parseAmount('abc', 'ltc')).toThrow('like 0.01');
    expect(() => parseAmount('0', 'ltc')).toThrow('above zero');
    expect(() => parseAmount('1.5', 'lit')).toThrow('whole numbers');
    expect(() => parseAmount('90000000', 'ltc')).toThrow('all the LTC');
    expect(() => parseAmount('-1', 'ltc')).toThrow();
  });

  it('converts the text of an amount field between units', () => {
    expect(convertAmountText('0.01', 'ltc', 'lit')).toBe('1000000');
    expect(convertAmountText('1000000', 'lit', 'ltc')).toBe('0.01');
    expect(convertAmountText('', 'ltc', 'lit')).toBe('');
    expect(convertAmountText('oops', 'ltc', 'lit')).toBe('oops');
  });

  it('builds payment links', () => {
    expect(paymentUri('rltc1qxyz')).toBe('litecoin:rltc1qxyz');
    expect(paymentUri('rltc1qxyz', 1_050_000)).toBe('litecoin:rltc1qxyz?amount=0.0105');
  });
});

describe('units', () => {
  it('formats fee rates, sizes and counts', () => {
    expect(formatFeeRate(2)).toBe('2 lit/vB');
    expect(formatFeeRate(1.5)).toBe('1.5 lit/vB');
    expect(formatFeeRate(1.333333)).toBe('1.33 lit/vB');
    expect(formatBytes(830)).toBe('830 B');
    expect(formatBytes(1485)).toBe('1.5 KB');
    expect(formatBytes(1_474_560)).toBe('1.47 MB');
    expect(plural(1, 'file')).toBe('1 file');
    expect(plural(3, 'file')).toBe('3 files');
    expect(plural(2, 'entry', 'entries')).toBe('2 entries');
  });
});

describe('times', () => {
  const now = Date.parse('2026-10-31T12:00:00Z');
  it('says how long ago', () => {
    expect(relativeTime('2026-10-31T11:59:50Z', now)).toBe('just now');
    expect(relativeTime('2026-10-31T11:57:00Z', now)).toBe('3 min ago');
    expect(relativeTime('2026-10-31T10:00:00Z', now)).toBe('2 h ago');
    expect(relativeTime('2026-10-30T09:00:00Z', now)).toBe('yesterday');
    expect(relativeTime('2026-10-27T12:00:00Z', now)).toBe('4 days ago');
    expect(relativeTime('2026-10-01T12:00:00Z', now)).toBe('Oct 1');
    expect(relativeTime('2026-10-31T12:05:00Z', now)).toBe('in 5 min');
    expect(relativeTime('not a date', now)).toBe('');
  });

  it('says how long blocks take', () => {
    expect(aboutTime(30)).toBe('under a minute');
    expect(aboutTime(70)).toBe('about a minute');
    expect(aboutTime(300)).toBe('about 5 minutes');
    expect(aboutTime(150)).toBe('about 2½ minutes');
    expect(aboutTime(150 * 60)).toBe('about 3 hours');
    expect(shortDuration(40)).toBe('~40 s');
    expect(shortDuration(150)).toBe('~3 min');
    expect(shortDuration(4200)).toBe('~1 h 10 min');
    expect(shortDuration(3600)).toBe('~1 h');
  });
});

describe('dollars beside real money', () => {
  it('says roughly what a spend is worth', () => {
    expect(formatUsd(5_000, 71.84)).toBe('less than a cent');
    expect(formatUsd(10_602, 71.84)).toBe('about $0.01');
    expect(formatUsd(18_166, 71.84)).toBe('about $0.01');
    expect(formatUsd(2_000_000, 71.84)).toBe('about $1.44');
    expect(formatUsd(5_000_000_000, 71.84)).toBe('about $3,592');
  });
});
