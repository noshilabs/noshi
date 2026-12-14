// ni-indexer — reading text the way our ord fork does (packages/ord/ord/src/index/ni/browse.rs), so both read the
// same titles, descriptions and keywords and match the same searches (PROTOCOL.md, Search).

import { MAX_OP_BYTES } from 'ni-protocol';

/** The first bytes of a page that its title, description and keywords are read from. */
const TEXT_BYTES = 64 << 10;
/** A title's length at most, and a description's and the keywords', in characters. */
export const MAX_TITLE_CHARS = 128;
export const MAX_TEXT_CHARS = 256;
/** The words of a search, at most, in characters. */
export const MAX_SEARCH_CHARS = 64;

// Text that must not reach a page, a list or a terminal as it is: control characters and bidirectional controls
const UNSHOWN = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/;
const ENTITY = /&(amp|lt|gt|quot|apos|nbsp|#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6});/g;
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
// a word ends at an ASCII space or punctuation
const NOT_WORD = /[\u0000-/:-@[-`{-\u007f]+/;

const asciiLower = (s) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
const isTagSpace = (c) => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f';

/**
 * Search words as both indexes compare them: trimmed and ASCII-lowercased.
 * @returns {string|null} null when empty or longer than MAX_SEARCH_CHARS
 */
export function searchWords(q) {
  if (typeof q !== 'string') return null;
  const words = asciiLower(q.trim());
  return words && [...words].length <= MAX_SEARCH_CHARS ? words : null;
}

/** Whether a title holds the words, ASCII case aside. */
export const titleHas = (title, words) => asciiLower(title).includes(words);

/** The words of a text as search reads them: ASCII-lowercased, split at ASCII spaces and punctuation. */
export const wordsOf = (text) => asciiLower(text).split(NOT_WORD).filter(Boolean);

// Whether every one of `words` begins a word of `text`
function holdsWords(text, words) {
  if (text === null || text === undefined || !words.length) return false;
  const have = wordsOf(text);
  return words.every((word) => have.some((w) => w.startsWith(word)));
}

/**
 * What of a page holds a search: its title holds the words as written, else its description, else its keywords, has
 * a word beginning with each of them.
 * @param {{ title: string|null, description: string|null, keywords: string|null }} text
 * @param {string} q already searchWords
 * @returns {'title'|'description'|'keywords'|null}
 */
export function matched(text, q, words = wordsOf(q)) {
  if (text.title !== null && text.title !== undefined && titleHas(text.title, q)) return 'title';
  if (holdsWords(text.description, words)) return 'description';
  if (holdsWords(text.keywords, words)) return 'keywords';
  return null;
}

// Text as a list shows it: entities decoded, control and bidirectional characters dropped, whitespace collapsed, at
// most `max` characters; null when nothing is left
function clean(raw, max) {
  const decoded = raw.replace(ENTITY, (match, entity) => {
    if (NAMED[entity] !== undefined) return NAMED[entity];
    const n = entity[1] === 'x' || entity[1] === 'X' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
    return n === 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff) ? match : String.fromCodePoint(n);
  });
  let text = '';
  let space = false;
  for (const c of decoded) {
    if (c === ' ' || UNSHOWN.test(c)) {
      space = true;
      continue;
    }
    if (space && text) text += ' ';
    space = false;
    text += c;
  }
  text = Array.from(text).slice(0, max).join('').replace(/ +$/, '');
  return text || null;
}

// The text of the first <title>
function titleIn(text, lower) {
  let open = -1;
  for (let from = 0; ;) {
    const at = lower.indexOf('<title', from);
    if (at < 0) return null;
    const next = lower[at + 6];
    if (next !== undefined && (isTagSpace(next) || next === '>' || next === '/')) {
      open = at;
      break;
    }
    from = at + 6;
  }
  const close = lower.indexOf('>', open);
  if (close < 0) return null;
  const end = lower.indexOf('</title', close + 1);
  if (end < 0) return null;
  return clean(text.slice(close + 1, end), MAX_TITLE_CHARS);
}

// The content of the first <meta name="description"> and of the first <meta name="keywords"> (an empty one counts
// too). A tag's attributes are read as HTML writes them: in any order, quoted with " or ' or not at all, names in any
// case, and the first of an attribute counts.
function metasIn(text, lower) {
  let description;
  let keywords;
  let from = 0;
  while (description === undefined || keywords === undefined) {
    const at = lower.indexOf('<meta', from);
    if (at < 0) break;
    let i = at + 5;
    from = i;
    if (i >= lower.length || !(isTagSpace(lower[i]) || lower[i] === '/')) continue;
    let name;
    let content;
    for (;;) {
      while (i < lower.length && (isTagSpace(lower[i]) || lower[i] === '/')) i++;
      if (i >= lower.length || lower[i] === '>') break;
      const key = i;
      while (i < lower.length && !isTagSpace(lower[i]) && !'/>='.includes(lower[i])) i++;
      const attribute = lower.slice(key, i);
      while (i < lower.length && isTagSpace(lower[i])) i++;
      let value = '';
      if (lower[i] === '=') {
        i++;
        while (i < lower.length && isTagSpace(lower[i])) i++;
        if (lower[i] === '"' || lower[i] === "'") {
          const close = lower.indexOf(lower[i], i + 1);
          const end = close < 0 ? lower.length : close;
          value = text.slice(i + 1, end);
          i = Math.min(end + 1, lower.length);
        } else {
          const start = i;
          while (i < lower.length && !isTagSpace(lower[i]) && lower[i] !== '>') i++;
          value = text.slice(start, i);
        }
      }
      if (attribute === 'name' && name === undefined) name = value;
      else if (attribute === 'content' && content === undefined) content = value;
    }
    from = i;
    if (name === undefined) continue;
    const said = () => clean(content ?? '', MAX_TEXT_CHARS);
    if (asciiLower(name) === 'description' && description === undefined) description = said();
    else if (asciiLower(name) === 'keywords' && keywords === undefined) keywords = said();
  }
  return { description: description ?? null, keywords: keywords ?? null };
}

/**
 * What a page says about itself, by the rule both indexes share (PROTOCOL.md, Search). In the first 64 KiB of an HTML
 * file's body, as decoded UTF-8 (invalid bytes replaced): the text of the first `<title>`, and the `content` of the
 * first `<meta name="description">` and `<meta name="keywords">`. Each with entities decoded, control and
 * bidirectional characters dropped, whitespace collapsed, and at most MAX_TITLE_CHARS (the title) or MAX_TEXT_CHARS
 * characters. Nothing for anything but HTML, or a body over ni-protocol's MAX_OP_BYTES, as in ord.
 * @param {string|undefined} contentType
 * @param {Uint8Array} bytes the decoded body
 * @returns {{ title: string|null, description: string|null, keywords: string|null }}
 */
export function pageText(contentType, bytes) {
  const none = { title: null, description: null, keywords: null };
  if (typeof contentType !== 'string' || asciiLower(contentType.split(';')[0].trim()) !== 'text/html') return none;
  if (bytes.length > MAX_OP_BYTES) return none;
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes.subarray(0, TEXT_BYTES));
  const lower = asciiLower(text);
  return { title: titleIn(text, lower), ...metasIn(text, lower) };
}

/** A page's title (pageText). */
export const htmlTitle = (contentType, bytes) => pageText(contentType, bytes).title;
