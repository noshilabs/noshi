// ni-desktop-ui — guestbooks (docs/PROTOCOL.md, `sign` and `guestbook`): what an entry may say, whether a site's rules
// let an entry through, and the rules in words. Anyone can sign any site's guestbook, as a name of theirs or
// anonymously; the site's holder hides entries, or every entry of a name, and says who may sign. The core checks the
// same before it plans a sign, and mirrors apply the same rules, so every mirror shows the same guestbook.

import type { Guestbook, GuestbookEntry, GuestbookSigners } from '../backend/types';
import { isInscriptionId } from './ids';

/** An entry is 1 to 280 characters (code points). */
export const SIGN_MAX = 280;

/** Who may sign, in the words of the owner's control. */
export const SIGNERS_WORDS: Record<GuestbookSigners, string> = {
  anyone: 'Anyone',
  names: 'Only Names',
  nobody: 'Nobody',
};

/** How long an entry is, as the protocol counts it: in code points, not UTF-16 units. */
export const signLength = (text: string): number => [...text].length;

/**
 * Why an entry can't be signed as written, or null. Line feeds are fine; other control characters and the
 * bidirectional controls are not, so an entry reads the same in a list, a page and a terminal.
 */
export function signProblem(text: string): string | null {
  const n = signLength(text);
  if (n === 0 || !text.trim()) return 'Write something first.';
  if (n > SIGN_MAX) return `That's ${n} characters: an entry holds ${SIGN_MAX}.`;
  // oxlint-disable-next-line no-control-regex
  if (/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/.test(text)) return 'Take out the tab or the invisible character.';
  if (/[‪-‮⁦-⁩]/.test(text)) return 'Take out the invisible text-direction character.';
  return null;
}

/** True when the owner's rules let an entry through: not hidden by its id or its name, and of a kind they take. */
export function guestbookShows(rules: Guestbook['rules'], e: Pick<GuestbookEntry, 'id' | 'from'>): boolean {
  if (rules.signers === 'nobody') return false;
  if (rules.signers === 'names' && !e.from) return false;
  return !rules.hide.includes(e.id) && !(e.from && rules.hide.includes(e.from));
}

/** "bob.ltc", or "Anonymous" for an entry no name signed. */
export const entryFrom = (e: Pick<GuestbookEntry, 'from'>): string => e.from ?? 'Anonymous';

/** Whether a sign as `from` (null: anonymous) would count, and if not, why, in the words of the sign dialog. */
export function signRefusal(book: Pick<Guestbook, 'rules' | 'name'>, from: string | null): string | null {
  const whose = book.name ? `${book.name}'s guestbook` : 'This guestbook';
  if (book.rules.signers === 'nobody') return `${whose} is closed: its owner takes no entries.`;
  if (book.rules.signers === 'names' && !from) return `${whose} takes entries signed with a name: sign as one of yours.`;
  if (from && book.rules.hide.includes(from)) return `${whose} leaves out entries from ${from}.`;
  return null;
}

/** What a rules change does, in sentences: the review's lines (and the mock's plan summary). */
export function rulesWords(before: Guestbook['rules'], after: { signers: GuestbookSigners; hide: string[] }, named: (id: string) => string | null): string[] {
  const out: string[] = [];
  const hidden = after.hide.filter((x) => !before.hide.includes(x));
  const shown = before.hide.filter((x) => !after.hide.includes(x));
  const what = (x: string) => (isInscriptionId(x) ? named(x) ?? 'an entry' : `every entry from ${x}`);
  if (hidden.length) out.push(`Hides ${hidden.map(what).join(', ')}.`);
  if (shown.length) out.push(`Shows ${shown.map(what).join(', ')} again.`);
  if (after.signers !== before.signers) {
    out.push(after.signers === 'anyone' ? 'Anyone can sign it again, with a name or without.'
      : after.signers === 'names' ? 'Only names can sign it: entries without one stay out, old ones too.'
        : 'Nobody can sign it: the guestbook closes, and its entries stay out until you open it again.');
  }
  out.push('The rules apply to every entry, old ones too. Hidden entries stay on-chain; mirrors leave them out.');
  return out;
}
