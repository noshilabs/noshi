import { describe, expect, it } from 'vitest';
// @ts-expect-error a build tool, plain JavaScript
import { state } from '../tools/lent-dark.mjs';

describe('the lent screens\' dark scheme', () => {
  const { file, made } = state() as { file: string; made: string };

  it('is the desktop interface\'s, as its tokens have it now (node tools/lent-dark.mjs)', () => {
    expect(file).toBe(made);
  });

  it('is given to the pages shown as its own (not to the sheets that slide in), and holds the colors', () => {
    expect(file).toContain('\n.cr-sheet, .cr-lent {');
    expect(file).toContain('color-scheme: dark;');
    expect(file).toMatch(/--page: #[0-9a-f]{6};/);
    expect(file).not.toContain(':root');
  });
});
