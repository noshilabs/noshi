// crash-ui — when something happened, in the words people use.

import { describe, expect, it } from 'vitest';
import { ago } from './when';

const NOW = new Date(2026, 10, 13, 15, 0, 0).getTime();
const before = (ms: number) => new Date(NOW - ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;

describe('ago', () => {
  it('says minutes, then hours, on the same day', () => {
    expect(ago(before(20_000), NOW)).toBe('under a minute ago');
    expect(ago(before(MIN), NOW)).toBe('about a minute ago');
    expect(ago(before(19 * MIN), NOW)).toBe('about 19 minutes ago');
    expect(ago(before(5 * HOUR), NOW)).toBe('about 5 hours ago');
  });

  it('says yesterday, the days, then the date', () => {
    expect(ago(before(20 * HOUR), NOW)).toBe('yesterday');
    expect(ago(before(38 * HOUR), NOW)).toBe('yesterday');
    expect(ago(before(3 * 24 * HOUR), NOW)).toBe('3 days ago');
    expect(ago(before(20 * 24 * HOUR), NOW)).toBe('24 October');
    expect(ago(before(400 * 24 * HOUR), NOW)).toBe('9 October 2025');
  });

  it('counts the minutes across midnight, not the day', () => {
    const justAfterMidnight = new Date(2026, 10, 13, 0, 10, 0).getTime();
    expect(ago(new Date(justAfterMidnight - 40 * MIN).toISOString(), justAfterMidnight)).toBe('about 40 minutes ago');
  });

  it('says nothing of no time', () => {
    expect(ago(null, NOW)).toBeNull();
    expect(ago('not a date', NOW)).toBeNull();
  });
});
