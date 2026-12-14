import { describe, expect, it } from 'vitest';
import { isWordCount, quiz, splitWords } from './words';

const WORDS = ['orbit', 'velvet', 'canyon', 'mirror', 'select', 'harbor', 'ticket', 'lunar', 'fabric', 'pepper', 'outdoor', 'swallow'];

describe('the recovery words', () => {
  it('asks for three words, each among words of the same list, the right one always offered', () => {
    const q = quiz(WORDS);
    expect(q.map((x) => x.index)).toEqual([2, 6, 10]);
    for (const x of q) {
      expect(x.options).toContain(WORDS[x.index]);
      expect(x.options.length).toBeGreaterThanOrEqual(2);
      expect([...x.options].sort()).toEqual(x.options);
    }
  });

  it('counts pasted words the way a wallet does', () => {
    expect(splitWords('  Orbit velvet\ncanyon  ')).toEqual(['orbit', 'velvet', 'canyon']);
    expect(isWordCount(12)).toBe(true);
    expect(isWordCount(24)).toBe(true);
    expect(isWordCount(13)).toBe(false);
  });
});
