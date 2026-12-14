import { describe, expect, it } from 'vitest';
import { aliasProblem, treeAliases } from './paths';

describe('aliases', () => {
  it("reads a version's aliases back: a path not in the draft whose inscription a draft file has", () => {
    const tree = { 'index.html': 'a', 'INDEX.HTM': 'a', 'about.html': 'b', 'old.html': 'c' };
    const live = new Set(['index.html', 'about.html']);
    // old.html has no file of its own in the draft: removed, not an alias
    expect(treeAliases(tree, live)).toEqual({ 'INDEX.HTM': 'index.html' });
    expect(treeAliases({}, live)).toEqual({});
  });

  it('checks an alias as the core does', () => {
    const files = new Set(['index.html', 'about.html']);
    const aliases = new Set(['INDEX.HTM']);
    expect(aliasProblem('', 'index.html', files, aliases)).toBeNull();
    expect(aliasProblem('/INDEX.HTM', 'index.html', files, aliases)).toBeNull();
    expect(aliasProblem('../up', 'index.html', files, aliases)).toMatch(/can't be a site path/);
    expect(aliasProblem('about.html', 'index.html', files, aliases)).toMatch(/a file of the site already/);
    expect(aliasProblem('X.HTM', 'INDEX.HTM', files, aliases)).toMatch(/an alias itself/);
    expect(aliasProblem('X.HTM', 'gone.html', files, aliases)).toBe('Pick a file of the site.');
  });
});
