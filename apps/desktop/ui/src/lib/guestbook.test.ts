import { describe, expect, it } from 'vitest';
import { guestbookShows, rulesWords, SIGN_MAX, signLength, signProblem, signRefusal } from './guestbook';

const id = `${'a'.repeat(64)}i0`;

describe('guestbook entries (PROTOCOL.md, sign)', () => {
  it('are 1 to 280 code points of plain text, line feeds allowed', () => {
    expect(signProblem('Hello!')).toBeNull();
    expect(signProblem('two\nlines')).toBeNull();
    expect(signProblem('')).not.toBeNull();
    expect(signProblem('   ')).not.toBeNull();
    expect(signProblem('x'.repeat(SIGN_MAX))).toBeNull();
    expect(signProblem('x'.repeat(SIGN_MAX + 1))).toContain('281');
    // an emoji is one character, as the protocol counts
    expect(signLength('🙂'.repeat(SIGN_MAX))).toBe(SIGN_MAX);
    expect(signProblem('🙂'.repeat(SIGN_MAX))).toBeNull();
    expect(signProblem('a\tb')).not.toBeNull();
    expect(signProblem('a‮b')).not.toBeNull();
  });

  it("show as the owner's rules leave them", () => {
    const rules = { id: null, signers: 'anyone' as const, hide: [id, 'spam.ltc'] };
    expect(guestbookShows(rules, { id: `${'b'.repeat(64)}i0`, from: null })).toBe(true);
    expect(guestbookShows(rules, { id, from: 'bob.ltc' })).toBe(false);
    expect(guestbookShows(rules, { id: `${'c'.repeat(64)}i0`, from: 'spam.ltc' })).toBe(false);
    expect(guestbookShows({ ...rules, signers: 'names' }, { id: `${'b'.repeat(64)}i0`, from: null })).toBe(false);
    expect(guestbookShows({ ...rules, signers: 'nobody' }, { id: `${'b'.repeat(64)}i0`, from: 'bob.ltc' })).toBe(false);
  });

  it('are refused before anything is spent when they would not count', () => {
    const book = { name: 'bob.ltc', rules: { id: null, signers: 'names' as const, hide: ['spam.ltc'] } };
    expect(signRefusal(book, null)).toContain('signed with a name');
    expect(signRefusal(book, 'alice.ltc')).toBeNull();
    expect(signRefusal(book, 'spam.ltc')).toContain('spam.ltc');
    expect(signRefusal({ ...book, rules: { ...book.rules, signers: 'nobody' } }, 'alice.ltc')).toContain('closed');
  });

  it('say in words what a change of the rules does', () => {
    const before = { id: null, signers: 'anyone' as const, hide: [id] };
    const words = rulesWords(before, { signers: 'names', hide: ['spam.ltc'] }, () => 'the entry “hi”');
    expect(words.join(' ')).toContain('Hides every entry from spam.ltc.');
    expect(words.join(' ')).toContain('Shows the entry “hi” again.');
    expect(words.join(' ')).toContain('Only names can sign it');
  });
});
