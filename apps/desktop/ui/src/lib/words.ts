// ni-desktop-ui — the recovery words: checking a copy (three words at fixed places, each among others of the same
// list), and how an imported list of words is counted. Start and Back Up use the same check.

/** Three words to check, at fixed places, each among three other words of the same list, in alphabetical order. */
export function quiz(words: readonly string[]): { index: number; options: string[] }[] {
  const n = words.length;
  if (n < 3) return [];
  return [2, 6, 10].map((at) => {
    const index = at % n;
    const options = [index, index + 5, index + 7, index + 10].map((i) => words[i % n]!);
    return { index, options: [...new Set(options)].sort() };
  });
}

/** The words someone typed or pasted: lowercased, split on any space. */
export const splitWords = (text: string): string[] => text.trim().toLowerCase().split(/\s+/).filter(Boolean);

/** A recovery list has 12, 15, 18, 21 or 24 words. */
export const isWordCount = (n: number): boolean => [12, 15, 18, 21, 24].includes(n);

/** At least 8 characters: the password's only rule. */
export const PASSWORD_MIN = 8;
