// ni-desktop-ui — a page's HTML as its source, for editing it the way Composer did (screens/Composer.tsx): the
// paragraphs, headings, list items and cells where text is typed ("blocks"), each with its place in the source, and
// the edits made there spliced back into the source by those places, so everything else in the file stays byte for
// byte as it was. The whole document is never written out again: its scripts change the live page, and a page is
// more than any browser's reading of it (comments, spacing, how attributes were quoted).
//
// The tokenizer follows HTML's: comments, doctypes, raw text (script, style, textarea, title…), start tags with their
// attributes, end tags. The tree is the parser's in the cases pages have (a <p> closed by the next block, <li> by the
// next <li>, cells by the next cell); the frame that edits checks each block against its own parse before it lets
// anyone type there, and a block it reads differently stays as it is.
//
// What the edit frame sends back is checked here too (fragmentProblems): a fragment of plain markup, balanced, that
// adds nothing active (scripts, frames, forms, handlers, javascript: links) that the block didn't have. Pure: no DOM.

export interface Attr {
  /** Lowercase. */
  name: string;
  /** Decoded as written (quotes off), or null for a bare attribute. */
  value: string | null;
  /** From its name to the end of its value. */
  start: number;
  end: number;
}

export type Token =
  | { kind: 'text'; start: number; end: number }
  | { kind: 'comment' | 'doctype' | 'raw'; start: number; end: number }
  | { kind: 'start'; name: string; start: number; end: number; attrs: Attr[]; selfClosing: boolean }
  | { kind: 'end'; name: string; start: number; end: number };

/** Elements whose content is text, up to their own end tag. */
const RAW = new Set(['script', 'style', 'xmp', 'iframe', 'noembed', 'noframes', 'textarea', 'title', 'noscript']);
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr',
  'param', 'keygen', 'basefont', 'bgsound', 'frame']);
/** Start tags that close an open <p>. */
const CLOSES_P = new Set(['address', 'article', 'aside', 'blockquote', 'center', 'details', 'dialog', 'dir', 'div', 'dl',
  'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'main',
  'menu', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'ul', 'li', 'dd', 'dt', 'listing', 'xmp', 'plaintext']);
const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const HEAD_CONTENT = new Set(['title', 'meta', 'link', 'style', 'script', 'base', 'noscript', 'template', 'basefont', 'bgsound']);
/** Where an implied end stops looking: the edges of tables, lists and other scoping elements. */
const SCOPE = new Set(['html', 'table', 'td', 'th', 'caption', 'marquee', 'object', 'applet', 'template', 'button', 'svg', 'math']);

/** Elements text is typed in, when they hold no block of their own. */
export const BLOCK_TAGS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'dt', 'dd', 'td', 'th', 'caption',
  'blockquote', 'address', 'figcaption', 'center', 'div', 'marquee']);
/** Elements that make an element around them more than one block. */
const BLOCKY = new Set([...BLOCK_TAGS, 'ul', 'ol', 'dl', 'menu', 'dir', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'hr', 'pre',
  'form', 'fieldset', 'section', 'article', 'aside', 'header', 'footer', 'nav', 'main', 'figure', 'details', 'summary',
  'iframe', 'frameset', 'frame', 'listing', 'plaintext', 'xmp', 'select', 'textarea', 'object', 'embed', 'video', 'audio',
  'canvas', 'svg', 'math', 'template', 'html', 'body', 'head']);

const NAME_CHAR = /[^\s/>]/;

/** The page as tokens, each with its place in the source. */
export function tokenize(src: string): Token[] {
  const out: Token[] = [];
  const n = src.length;
  let i = 0;
  let text = 0;
  const flush = (to: number) => {
    if (to > text) out.push({ kind: 'text', start: text, end: to });
  };
  while (i < n) {
    const lt = src.indexOf('<', i);
    if (lt < 0) break;
    const next = src[lt + 1] ?? '';
    if (src.startsWith('<!--', lt)) {
      flush(lt);
      const close = src.indexOf('-->', lt + 4);
      i = close < 0 ? n : close + 3;
      out.push({ kind: 'comment', start: lt, end: i });
      text = i;
    } else if (next === '!' || next === '?') {
      flush(lt);
      const close = src.indexOf('>', lt + 2);
      i = close < 0 ? n : close + 1;
      out.push({ kind: /^<!doctype/i.test(src.slice(lt, lt + 9)) ? 'doctype' : 'comment', start: lt, end: i });
      text = i;
    } else if (next === '/' && /[a-z]/i.test(src[lt + 2] ?? '')) {
      flush(lt);
      let j = lt + 2;
      while (j < n && NAME_CHAR.test(src[j]!)) j++;
      const name = src.slice(lt + 2, j).toLowerCase();
      const close = src.indexOf('>', j);
      i = close < 0 ? n : close + 1;
      out.push({ kind: 'end', name, start: lt, end: i });
      text = i;
    } else if (/[a-z]/i.test(next)) {
      flush(lt);
      const tag = startTag(src, lt);
      out.push(tag);
      i = tag.end;
      text = i;
      if (RAW.has(tag.name) && !tag.selfClosing) {
        const close = rawEnd(src, i, tag.name);
        if (close > i) out.push({ kind: 'raw', start: i, end: close });
        i = close;
        text = i;
      } else if (tag.name === 'plaintext') {
        if (n > i) out.push({ kind: 'raw', start: i, end: n });
        i = n;
        text = n;
      }
    } else {
      i = lt + 1;
    }
  }
  flush(n);
  return out;
}

/** Where a raw text element's content ends: at its own end tag (any case), or the end of the source. */
function rawEnd(src: string, from: number, name: string): number {
  const re = new RegExp(`</${name}(?=[\\s/>])`, 'gi');
  re.lastIndex = from;
  const m = re.exec(src);
  return m ? m.index : src.length;
}

function startTag(src: string, lt: number): Extract<Token, { kind: 'start' }> {
  const n = src.length;
  let j = lt + 1;
  while (j < n && NAME_CHAR.test(src[j]!)) j++;
  const name = src.slice(lt + 1, j).toLowerCase();
  const attrs: Attr[] = [];
  let selfClosing = false;
  while (j < n) {
    const c = src[j]!;
    if (c === '>') return { kind: 'start', name, start: lt, end: j + 1, attrs, selfClosing };
    if (c === '/') {
      selfClosing = src[j + 1] === '>';
      j++;
      continue;
    }
    if (/\s/.test(c)) {
      j++;
      continue;
    }
    const start = j;
    while (j < n && !/[\s/>=]/.test(src[j]!)) j++;
    // a name may start with "=" (a parse error that browsers keep as part of the name)
    if (j === start) j++;
    const attrName = src.slice(start, j).toLowerCase();
    let k = j;
    while (k < n && /\s/.test(src[k]!)) k++;
    let value: string | null = null;
    if (src[k] === '=') {
      k++;
      while (k < n && /\s/.test(src[k]!)) k++;
      const q = src[k];
      if (q === '"' || q === "'") {
        const close = src.indexOf(q, k + 1);
        const e = close < 0 ? n : close;
        value = src.slice(k + 1, e);
        j = close < 0 ? n : close + 1;
      } else {
        let e = k;
        while (e < n && !/[\s>]/.test(src[e]!)) e++;
        value = src.slice(k, e);
        j = e;
      }
    }
    selfClosing = false;
    attrs.push({ name: attrName, value, start, end: j });
  }
  return { kind: 'start', name, start: lt, end: n, attrs, selfClosing };
}

// ---------------------------------------------------------------- the tree, and the blocks text is typed in

export interface Element {
  tag: string;
  /** Its start tag: [start, open). */
  start: number;
  open: number;
  /** Its content: [open, close); its end tag, when it has one: [close, end). An implied end has close === end. */
  close: number;
  end: number;
  attrs: Attr[];
  parent: Element | null;
  children: Element[];
  /** Inside <head>, a raw text element, <template> or foreign content (SVG, MathML): never a block. */
  hidden: boolean;
}

/** An element text is typed in, by its place among them (the id the edit frame knows it by). */
export interface Block extends Element {
  id: number;
}

/** The page's elements, as the parser builds them in the cases pages have. */
export function parseTree(src: string): Element[] {
  const tokens = tokenize(src);
  const all: Element[] = [];
  const stack: Element[] = [];
  const top = () => stack[stack.length - 1];
  const closeAt = (el: Element, at: number, end: number) => {
    el.close = at;
    el.end = end;
  };
  /**
   * Closes the deepest open element named one of `names` (unless a `stop` element comes first): its content ends at
   * `at` and its end tag at `end`; the elements still open inside it end where it does, implied.
   */
  const popTo = (names: Set<string> | string, at: number, end: number, stop = SCOPE): boolean => {
    const want = (t: string) => (typeof names === 'string' ? t === names : names.has(t));
    for (let k = stack.length - 1; k >= 0; k--) {
      const t = stack[k]!.tag;
      if (want(t)) {
        while (stack.length > k + 1) closeAt(stack.pop()!, at, at);
        closeAt(stack.pop()!, at, end);
        return true;
      }
      if (stop.has(t)) return false;
    }
    return false;
  };
  let inHead = false;
  for (const tok of tokens) {
    if (tok.kind === 'start') {
      const name = tok.name;
      if (name === 'head') inHead = true;
      // anything but the head's own content ends the head, as the parser ends it
      else if (inHead && !HEAD_CONTENT.has(name)) {
        popTo('head', tok.start, tok.start, new Set());
        inHead = false;
      }
      if (name === 'body') inHead = false;
      if (CLOSES_P.has(name)) popTo('p', tok.start, tok.start);
      if (name === 'li') popTo('li', tok.start, tok.start, new Set([...SCOPE, 'ul', 'ol']));
      if (name === 'dd' || name === 'dt') popTo(new Set(['dd', 'dt']), tok.start, tok.start, new Set([...SCOPE, 'dl']));
      if (name === 'td' || name === 'th') popTo(new Set(['td', 'th']), tok.start, tok.start, new Set(['table', 'tr', 'html', 'template']));
      if (name === 'tr') popTo('tr', tok.start, tok.start, new Set(['table', 'html', 'template', 'tbody', 'thead', 'tfoot']));
      if (HEADINGS.has(name) && top() && HEADINGS.has(top()!.tag)) popTo(top()!.tag, tok.start, tok.start);
      const parent = top() ?? null;
      const hidden = inHead || (!!parent && (parent.hidden || parent.tag === 'svg' || parent.tag === 'math' || parent.tag === 'template'))
        || name === 'head' || name === 'svg' || name === 'math' || name === 'template';
      const el: Element = { tag: name, start: tok.start, open: tok.end, close: tok.end, end: tok.end, attrs: tok.attrs, parent, children: [], hidden };
      parent?.children.push(el);
      all.push(el);
      // void elements, self-closed foreign ones and raw text ones close where they are (raw text: at its end tag)
      if (!VOID.has(name) && !(tok.selfClosing && hidden)) stack.push(el);
    } else if (tok.kind === 'end') {
      const name = tok.name;
      if (name === 'head') inHead = false;
      if (VOID.has(name)) continue;
      popTo(name, tok.start, tok.end, name === 'p' || name === 'li' ? SCOPE : new Set(['html']));
    } else if (tok.kind === 'raw') {
      // a raw text element's content: its own end tag (the next token) closes it
      const el = top();
      if (el) el.hidden = true;
    }
  }
  while (stack.length) closeAt(stack.pop()!, src.length, src.length);
  return all;
}

const hasBlocky = (el: Element): boolean => el.children.some((c) => BLOCKY.has(c.tag) || hasBlocky(c));

/** The elements text is typed in, in the page's order: blocks of their own tag that hold no other block. */
export function findBlocks(src: string): Block[] {
  return parseTree(src)
    .filter((el) => BLOCK_TAGS.has(el.tag) && !el.hidden && !hasBlocky(el) && el.open <= el.close)
    .map((el, id) => ({ ...el, id }));
}

/** A block's content as written. */
export const innerOf = (src: string, b: Element): string => src.slice(b.open, b.close);

/**
 * The page for the edit frame: each block's start tag marked with its id (data-ni-b), so the frame's own parse finds
 * it. Only this copy is marked; edits go back into the source by the blocks' places.
 */
export function markBlocks(src: string, blocks: Block[]): string {
  let out = '';
  let at = 0;
  for (const b of [...blocks].sort((x, y) => x.start - y.start)) {
    const nameEnd = b.start + 1 + b.tag.length;
    out += `${src.slice(at, nameEnd)} data-ni-b="${b.id}"`;
    at = nameEnd;
  }
  return out + src.slice(at);
}

// ---------------------------------------------------------------- splices: edits back into the source

/** The block's content replaced, every other byte as it was. */
export const replaceInner = (src: string, b: Element, html: string): string => src.slice(0, b.open) + html + src.slice(b.close);

/** Where the block's end tag ends, or its content if the end was implied. */
const after = (b: Element): number => b.end;

/** The block as another element (a paragraph style): its start tag's attributes kept as written, its end tag renamed. */
export function retag(src: string, b: Element, tag: string): string {
  const startTag = `<${tag}${src.slice(b.start + 1 + b.tag.length, b.open)}`;
  return src.slice(0, b.start) + startTag + src.slice(b.open, b.close) + `</${tag}>` + src.slice(after(b));
}

const quote = (v: string) => `"${v.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`;

/** An attribute of the block's start tag set to `value` (written with double quotes), or taken out (null). */
export function setAttr(src: string, b: Element, name: string, value: string | null): string {
  const a = b.attrs.find((x) => x.name === name);
  if (a) {
    // its name as written ("ALIGN"), a new value
    if (value !== null) return `${src.slice(0, a.start + a.name.length)}=${quote(value)}${src.slice(a.end)}`;
    let s = a.start;
    while (s > b.start && /\s/.test(src[s - 1]!)) s--;
    return src.slice(0, s) + src.slice(a.end);
  }
  if (value === null) return src;
  // before ">" or "/>"
  let at = b.open - 1;
  if (src[at - 1] === '/') at--;
  return `${src.slice(0, at)} ${name}=${quote(value)}${src.slice(at)}`;
}

/** Tags whose own align attribute centers them; the others center with a style. */
const ALIGNS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'div', 'td', 'th', 'caption']);

/** True when the block is centered (align="center", or text-align: center in its style). */
export function isCentered(b: Element): boolean {
  const align = b.attrs.find((a) => a.name === 'align')?.value?.toLowerCase();
  const style = b.attrs.find((a) => a.name === 'style')?.value ?? '';
  return align === 'center' || /text-align\s*:\s*center/i.test(style) || b.tag === 'center';
}

/** Centers the block, or stops centering it: align="center" where the tag has it, else its style. */
export function toggleCenter(src: string, b: Element): string {
  const on = !isCentered(b);
  if (ALIGNS.has(b.tag) || b.attrs.some((a) => a.name === 'align')) return setAttr(src, b, 'align', on ? 'center' : null);
  const style = (b.attrs.find((a) => a.name === 'style')?.value ?? '').replace(/;?\s*text-align\s*:\s*[a-z-]+\s*;?/gi, ';').replace(/^;|;$/g, '').trim();
  const next = on ? (style ? `${style}; text-align: center` : 'text-align: center') : style;
  return setAttr(src, b, 'style', next || null);
}

/** The block's tag after Enter at its end: a heading continues as a paragraph, a list item as the next item. */
export function nextTag(tag: string): string | null {
  if (tag === 'p' || HEADINGS.has(tag)) return 'p';
  if (tag === 'li' || tag === 'div') return tag;
  if (tag === 'dt' || tag === 'dd') return 'dd';
  return null;
}

/** Enter: the block becomes two, the first keeping its start tag as written. null where Enter is a line break. */
export function splitBlock(src: string, b: Element, before: string, rest: string): string | null {
  const tag = nextTag(b.tag);
  if (!tag) return null;
  return `${src.slice(0, b.open)}${before}</${b.tag}>\n<${tag}>${rest}</${tag}>${src.slice(after(b))}`;
}

/** Backspace at the start of a block: it joins the one before, when only spacing is between them. */
export function joinBlocks(src: string, prev: Element, b: Element): string | null {
  if (prev.end > b.start || src.slice(prev.end, b.start).trim()) return null;
  if (prev.parent !== b.parent) return null;
  return src.slice(0, prev.close) + src.slice(b.open, b.close) + src.slice(prev.close, prev.end) + src.slice(after(b));
}

/** List: the block as a bulleted list's one item; a list item back to a paragraph, the list split around it. */
export function toggleList(src: string, b: Element): string {
  const list = b.parent && (b.parent.tag === 'ul' || b.parent.tag === 'ol') ? b.parent : null;
  if (b.tag !== 'li' || !list) {
    return `${src.slice(0, b.start)}<ul>\n<li>${src.slice(b.open, b.close)}</li>\n</ul>${src.slice(after(b))}`;
  }
  const items = list.children.filter((c) => c.tag === 'li');
  const k = items.findIndex((c) => c.start === b.start);
  const open = src.slice(list.start, list.open);
  const close = `</${list.tag}>`;
  const before = k > 0 ? `${open}${src.slice(list.open, b.start)}${close}\n` : '';
  const rest = k < items.length - 1 ? `\n${open}${src.slice(items[k + 1]!.start, list.close)}${close}` : '';
  return `${src.slice(0, list.start)}${before}<p>${src.slice(b.open, b.close)}</p>${rest}${src.slice(list.end)}`;
}

/** Horizontal Line: an <hr> after the block. */
export const ruleAfter = (src: string, b: Element): string => `${src.slice(0, after(b))}\n<hr>${src.slice(after(b))}`;

// ---------------------------------------------------------------- what the edit frame sends back, checked

/** Elements an edit may only keep, never add: they run, load or send something. */
const ACTIVE = new Set(['script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'form', 'input',
  'button', 'select', 'textarea', 'meta', 'link', 'base', 'template', 'svg', 'math', 'video', 'audio', 'portal', 'noscript']);
const URL_ATTRS = new Set(['href', 'src', 'action', 'formaction', 'xlink:href', 'data', 'background', 'poster', 'srcset']);

/** What in some markup could run or load something: each element, handler and script URL, counted. */
function activeParts(html: string): Map<string, number> {
  const out = new Map<string, number>();
  const add = (k: string) => out.set(k, (out.get(k) ?? 0) + 1);
  for (const t of tokenize(html)) {
    if (t.kind !== 'start') continue;
    if (ACTIVE.has(t.name)) add(`<${t.name}>`);
    for (const a of t.attrs) {
      if (a.name.startsWith('on')) add(`${a.name}=`);
      if (a.name === 'srcdoc') add('srcdoc=');
      // oxlint-disable-next-line no-control-regex
      const v = (a.value ?? '').replace(/[\s\u0000-\u001f]+/g, '').toLowerCase();
      if (URL_ATTRS.has(a.name) && /^(javascript|vbscript):|^data:text\/html/.test(v)) add(`${a.name}=${v.slice(0, 11)}`);
      if (a.name === 'style' && /expression\(|javascript:/.test(v)) add('style=script');
    }
  }
  return out;
}

/**
 * Why a fragment from the edit frame can't go into the block, or nothing: it must be balanced markup (every end tag
 * closing one of its own start tags) and add nothing active that the block's content `before` didn't have.
 */
export function fragmentProblems(html: string, before: string): string[] {
  const problems: string[] = [];
  const open: string[] = [];
  for (const t of tokenize(html)) {
    if (t.kind === 'start' && !VOID.has(t.name) && !t.selfClosing) open.push(t.name);
    else if (t.kind === 'end' && !VOID.has(t.name)) {
      if (open.at(-1) !== t.name) {
        problems.push(`</${t.name}> closes nothing of its own`);
        break;
      }
      open.pop();
    }
  }
  if (!problems.length && open.length && open.some((t) => !['p', 'li', 'dt', 'dd', 'td', 'th', 'tr', 'option'].includes(t))) {
    problems.push(`<${open.at(-1)}> isn't closed`);
  }
  const was = activeParts(before);
  for (const [k, n] of activeParts(html)) if (n > (was.get(k) ?? 0)) problems.push(`it adds ${k}`);
  return problems;
}
