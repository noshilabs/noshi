// ni-desktop-ui — names as people type them, and where an operation is on its way to final: signed → sent → in a
// block → final. A claim is one too: a name's first inscription holds it once it is in a block (docs/PROTOCOL.md).

import { isIcannTld } from '@icann';
import type { EtchWait, Operation, OperationState } from '../backend/types';
import { formatHeight, shortDuration } from './format';

/** The TLD a bare word gets: "alice" → "alice.ltc". */
export const DEFAULT_TLD = 'ltc';

const SPACE = '[\\t\\n\\v\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]';
const TRIM_RE = new RegExp(`^${SPACE}+|${SPACE}+$`, 'g');
const BARRED_RE = new RegExp(`${SPACE}|[\\u0000-\\u001f\\u007f-\\u009f\\u180e\\u200b\\u2060\\u202a-\\u202e\\u2066-\\u2069/\\\\@?#:%"<>\`]`, 'u');
/** The most a name may be, in UTF-8 bytes. */
const NAME_MAX = 255;

const tld = (name: string): string => name.slice(name.lastIndexOf('.') + 1);

/**
 * normalizeName from packages/protocol/src/names.js: canonical `label.tld`, any text without spaces (letters of any
 * script, emoji), lowercased a character at a time, with a TLD ICANN hasn't delegated; or null.
 */
export function normalizeName(text: string): string | null {
  const name = Array.from(text.replace(TRIM_RE, ''), (c) => c.toLowerCase()).join('');
  if (new TextEncoder().encode(name).length > NAME_MAX || BARRED_RE.test(name)) return null;
  const dot = name.indexOf('.');
  if (dot <= 0) return null;
  const end = name.slice(dot + 1);
  return end && !end.includes('.') && !isIcannTld(end) ? name : null;
}

/** A name as typed, made canonical, with ".ltc" added to a bare word; null when it can't be a name. */
export function cleanName(text: string): string | null {
  const t = String(text ?? '').trim().toLowerCase();
  if (!t) return null;
  return normalizeName(t.includes('.') ? t : `${t}.${DEFAULT_TLD}`);
}

/** Why a typed name can't be one, for the line under the search box. */
export function nameProblem(text: string): string | null {
  const t = String(text ?? '').trim();
  if (!t) return null;
  if (cleanName(t)) return null;
  if (/\s/u.test(t)) return 'A name has no spaces.';
  if (/[/\\@?#:%"<>`]/.test(t)) return 'A name can’t hold / \\ @ ? # : % " < > or `: they mean something in an address.';
  if (t.split('.').length > 2) return 'A name has two parts, like alice.ltc. Subnames aren’t part of v0.';
  if (t.includes('.') && isIcannTld(tld(t.toLowerCase()))) {
    return `.${tld(t.toLowerCase())} belongs to the web’s own names. End yours in anything else, like .ltc or .litecoin.`;
  }
  return 'That can’t be a name: try something like alice or alice.ltc.';
}

/** The scripts a name's letters are told apart by. A letter of any other is "another script". */
const SCRIPTS = [
  'Latin', 'Greek', 'Cyrillic', 'Armenian', 'Hebrew', 'Arabic', 'Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati', 'Tamil',
  'Telugu', 'Kannada', 'Malayalam', 'Sinhala', 'Thai', 'Lao', 'Tibetan', 'Myanmar', 'Khmer', 'Georgian', 'Ethiopic',
  'Cherokee', 'Mongolian', 'Hangul', 'Hiragana', 'Katakana', 'Bopomofo', 'Han',
].map((s) => [s, new RegExp(`^\\p{Script=${s}}$`, 'u')] as const);
/** Scripts that are written together: Japanese, Korean and Chinese with their Han, and Latin beside any of them. */
const TOGETHER = [['Han', 'Hiragana', 'Katakana', 'Latin'], ['Han', 'Hangul', 'Latin'], ['Han', 'Bopomofo', 'Latin']];

/** The script of a letter; null for what belongs to every script (digits, emoji, marks, symbols). */
export function scriptOf(c: string): string | null {
  if (!/^\p{L}$/u.test(c) || /^[\p{Script=Common}\p{Script=Inherited}]$/u.test(c)) return null;
  return SCRIPTS.find(([, re]) => re.test(c))?.[0] ?? 'another script';
}

/** A letter of a name that is not in the script the rest of its part is in. */
export interface OddLetter { char: string; script: string; code: string }

/**
 * Whether a part of a name (before or after the dot) mixes scripts that aren't written together, the way a look-alike
 * is made: "аpple.ltc" with a Cyrillic а is a name of its own (PROTOCOL.md), and looks like apple.ltc. Gives the
 * scripts, and the letters that aren't in the script most of the part is in; null when nothing mixes.
 */
export function mixedScripts(name: string): { scripts: string[]; odd: OddLetter[] } | null {
  for (const part of name.split('.')) {
    const letters = Array.from(part).map((char) => ({ char, script: scriptOf(char) })).filter((l): l is { char: string; script: string } => l.script !== null);
    const counts = new Map<string, number>();
    for (const l of letters) counts.set(l.script, (counts.get(l.script) ?? 0) + 1);
    const scripts = [...counts.keys()];
    if (scripts.length < 2 || TOGETHER.some((set) => scripts.every((s) => set.includes(s)))) continue;
    const most = [...counts].sort((a, b) => b[1] - a[1])[0]![0];
    const odd = letters.filter((l) => l.script !== most)
      .map((l) => ({ ...l, code: `U+${l.char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}` }));
    return { scripts: [most, ...scripts.filter((s) => s !== most)], odd };
  }
  return null;
}

export type StepStatus = 'done' | 'current' | 'upcoming' | 'failed';

export interface Step {
  key: string;
  label: string;
  /** "Block 4,813", "~30 s", "until block 4,819" */
  detail: string;
  status: StepStatus;
}

/** How long until a height, in a few words: "~2 min". */
export function etaTo(target: number, height: number, blockSeconds: number): string {
  return shortDuration(Math.max(0, target - height) * blockSeconds);
}

/** The steps of any other operation: signed → sent → in a block → final. */
export function operationSteps(op: Pick<Operation, 'state' | 'finalHeight'>, height: number, blockSeconds: number): Step[] {
  const order: Record<OperationState, number> = {
    planned: 0, signed: 1, committed: 2, revealed: 2, confirmed: 3, final: 4, failed: -1, stuck: -1,
  };
  let at = order[op.state];
  const failed = at < 0;
  if (failed) at = 2;
  const status = (i: number): StepStatus => {
    if (failed && i === at) return 'failed';
    if (i < at) return 'done';
    return i === at && !failed ? 'current' : 'upcoming';
  };
  const final = op.finalHeight;
  return [
    { key: 'sign', label: 'Sign', detail: at > 0 ? 'Signed' : '', status: status(0) },
    { key: 'send', label: 'Send', detail: at >= 2 ? 'Sent' : '', status: status(1) },
    { key: 'block', label: 'Block', detail: at === 2 && !failed ? etaTo(height + 1, height, blockSeconds) : at > 2 ? 'Mined' : '', status: status(2) },
    {
      key: 'final', label: 'Final',
      detail: final == null ? '' : at >= 4 ? `Block ${formatHeight(final)}` : etaTo(final, height, blockSeconds),
      status: at >= 4 ? 'done' : status(3),
    },
  ];
}

/**
 * An etching's steps, as ord etches a rune and `noshi activity` follows it: signed → the commit sent → in a block →
 * 5 blocks deep, when the reveal goes out by itself → the reveal in a block → final. ord counts the commit's
 * confirmations with the reveal's own block, so a reveal sent at 5 deep lands at the 6 it needs.
 */
export function etchSteps(op: Pick<Operation, 'state' | 'finalHeight'>, wait: EtchWait | null, height: number, blockSeconds: number): Step[] {
  const committed = op.state === 'committed';
  const order: Record<OperationState, number> = {
    planned: 0, signed: 1, committed: wait?.commitHeight != null ? 2 : 1, revealed: 4, confirmed: 5, final: 6, failed: -1, stuck: -1,
  };
  let at = order[op.state];
  const failed = at < 0;
  // a stuck etching stopped before its reveal: its rune was etched first by someone else, or its commit went
  if (failed) at = 2;
  const status = (i: number): StepStatus => {
    if (failed && i === at) return 'failed';
    if (i < at) return 'done';
    return i === at && !failed ? 'current' : 'upcoming';
  };
  const reveal = wait?.revealAt ?? null;
  const final = op.finalHeight;
  return [
    { key: 'sign', label: 'Sign', detail: at > 0 ? 'Signed' : '', status: status(0) },
    {
      key: 'commit', label: 'Commit',
      detail: wait?.commitHeight != null ? `Block ${formatHeight(wait.commitHeight)}` : committed ? `Sent, ${etaTo(height + 1, height, blockSeconds)}` : at > 1 ? 'Mined' : '',
      status: status(1),
    },
    {
      key: 'deep', label: '5 blocks deep',
      detail: committed && reveal !== null ? (height >= reveal ? 'Now' : `Block ${formatHeight(reveal)}, ${etaTo(reveal, height, blockSeconds)}`) : committed ? 'After its block' : at > 2 ? 'Done' : '',
      status: status(2),
    },
    { key: 'reveal', label: 'Reveal', detail: at > 3 ? 'Sent' : committed && reveal !== null ? 'By itself' : '', status: status(3) },
    { key: 'block', label: 'Block', detail: at === 4 ? etaTo(height + 1, height, blockSeconds) : at > 4 ? 'Etched' : '', status: status(4) },
    {
      key: 'final', label: 'Final',
      detail: final == null ? '' : at >= 6 ? `Block ${formatHeight(final)}` : etaTo(final, height, blockSeconds),
      status: at >= 6 ? 'done' : status(5),
    },
  ];
}
