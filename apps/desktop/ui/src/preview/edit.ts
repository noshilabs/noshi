// ni-desktop-ui — editing a page in place, Composer's Normal view (screens/Composer.tsx). This runs inside the page,
// in the sandboxed preview's srcdoc frame (an opaque origin of its own, apart from the app): lib/preview.ts writes it in
// as the page's first script, as text, so it must use nothing but the browser. The page's own scripts don't run here
// (they would change the page under the cursor); their tags are kept, switched off, and given back as they were.
//
// Each block the app marked (data-ni-b, lib/htmlsource.ts) is checked against the page's own source for it, and the
// ones that read the same become editable. As text is typed, the block's content is written out (its markup as the
// app gave it: links, images and handlers back to their own values) and sent to the app with the block's id. Enter
// splits a block, and Backspace or Delete at its edge joins two, here at once (the blocks after it renumbered as the
// app's will be), and the app makes the same change in the source; if it can't, it shows the page afresh. The
// app's toolbar sends commands (bold, a color, a link, an image), and undo and redo go to the app, which keeps one
// history for this view and the HTML source. Nothing else leaves the page.

// It is written into the page as text: everything it uses lives inside it.
// oxlint-disable unicorn/consistent-function-scoping

export function editRuntime(): void {
  const me = document.currentScript;
  const gen = Number(me?.getAttribute('data-gen') ?? 0);
  const sources: string[] = JSON.parse(me?.getAttribute('data-sources') ?? '[]');
  const focus: { block: number; offset: number | 'end' } | null = JSON.parse(me?.getAttribute('data-focus') ?? 'null');
  const VOID = /^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr|param|keygen|basefont|bgsound|frame)$/;
  const RAW = /^(script|style|xmp|iframe|noembed|noframes|plaintext|noscript)$/;
  const SPLITS = /^(p|h[1-6]|li|div|dt|dd)$/;
  // attributes written bare when empty; any other empty one keeps its quotes (alt="")
  const BARE = /^(checked|disabled|selected|hidden|nowrap|noshade|compact|readonly|multiple|autofocus|async|defer|controls|autoplay|loop|muted|open|required|reversed|ismap|novalidate|formnovalidate|allowfullscreen|default|inert|playsinline|itemscope)$/;
  const post = (m: Record<string, unknown>) => parent.postMessage({ ...m, gen }, '*');

  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/ /g, '&nbsp;');
  const escAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/ /g, '&nbsp;');

  /**
   * An element's attributes as written in the page, in their order: what the edit render switched off (handlers,
   * script types, http-equiv) and the URLs it made self-contained go back to their own values, and its own
   * (data-ni-…) are left out.
   */
  const attrs = (el: Element): string => {
    let out = '';
    for (const a of Array.from(el.attributes)) {
      let name = a.name;
      let value = a.value;
      if (name.startsWith('data-ni-on-')) name = name.slice('data-ni-on-'.length);
      else if (name === 'data-ni-http-equiv') name = 'http-equiv';
      else if (name.startsWith('data-ni-')) continue;
      else if (name === 'type' && el.hasAttribute('data-ni-notype')) continue;
      else if (name === 'type' && el.hasAttribute('data-ni-type')) value = el.getAttribute('data-ni-type') ?? '';
      else if (el.hasAttribute(`data-ni-o-${name}`)) value = el.getAttribute(`data-ni-o-${name}`) ?? '';
      out += value === '' && BARE.test(name) ? ` ${name}` : ` ${name}="${escAttr(value)}"`;
    }
    return out;
  };

  /** A node's content as the page's own markup. */
  const inner = (node: Node): string => {
    let out = '';
    node.childNodes.forEach((c) => {
      if (c.nodeType === 3) {
        const p = c.parentNode as Element | null;
        out += p && p.nodeType === 1 && RAW.test(p.localName) ? (c as Text).data : esc((c as Text).data);
      } else if (c.nodeType === 8) {
        out += `<!--${(c as Comment).data}-->`;
      } else if (c.nodeType === 1) {
        const el = c as Element;
        const tag = el.localName;
        out += `<${tag}${attrs(el)}>`;
        if (!VOID.test(tag)) out += `${inner(el)}</${tag}>`;
      } else if (c.nodeType === 11) {
        out += inner(c);
      }
    });
    return out;
  };

  const style = document.createElement('style');
  style.textContent = '[data-ni-b][contenteditable="true"]{cursor:text}[data-ni-b][contenteditable="true"]:hover{outline:1px dashed rgba(43,95,217,.55);outline-offset:2px}'
    + '[data-ni-b][contenteditable="true"]:focus{outline:2px solid rgba(43,95,217,.75);outline-offset:2px}a{cursor:text}';

  const blocks = new Map<number, HTMLElement>();
  const inert = document.implementation.createHTMLDocument('');
  const ready = () => {
    document.head.append(style);
    try {
      document.execCommand('styleWithCSS', false, 'false');
    } catch {
      // not every engine knows it: their default is tags
    }
    let refused = 0;
    document.querySelectorAll<HTMLElement>('[data-ni-b]').forEach((el) => {
      const id = Number(el.getAttribute('data-ni-b'));
      // the page's parse of this block's source, in an inert document: no image loads, nothing runs
      const ctx = inert.createElement(el.localName);
      ctx.innerHTML = sources[id] ?? '';
      if (inner(ctx) !== inner(el)) {
        refused++;
        el.setAttribute('data-ni-off', '');
        return;
      }
      blocks.set(id, el);
      el.contentEditable = 'true';
      el.spellcheck = true;
    });
    post({ niPreview: 'edit-ready', blocks: blocks.size, refused });
    if (focus) place(focus.block, focus.offset);
  };

  /** The block holding a node, if it is one of the editable ones. */
  const blockOf = (n: Node | null): HTMLElement | null => {
    const el = n && (n.nodeType === 1 ? (n as Element) : n.parentElement);
    const b = el?.closest<HTMLElement>('[data-ni-b]');
    return b && blocks.get(Number(b.getAttribute('data-ni-b'))) === b ? b : null;
  };
  const idOf = (b: HTMLElement) => Number(b.getAttribute('data-ni-b'));

  /** The caret into a block: at a text offset, or its end. */
  const place = (id: number, offset: number | 'end') => {
    const b = blocks.get(id);
    if (!b) return;
    b.focus();
    const sel = getSelection();
    if (!sel) return;
    const r = document.createRange();
    if (offset === 'end') {
      r.selectNodeContents(b);
      r.collapse(false);
    } else {
      let left = offset;
      const walk = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      let t = walk.nextNode() as Text | null;
      r.setStart(b, 0);
      while (t) {
        if (left <= t.data.length) {
          r.setStart(t, left);
          break;
        }
        left -= t.data.length;
        t = walk.nextNode() as Text | null;
      }
      r.collapse(true);
    }
    sel.removeAllRanges();
    sel.addRange(r);
  };

  /**
   * The blocks after `after` move by `by` (a block split in two, two joined into one), every marked one, editable or
   * not, as the app's numbering of the source moves.
   */
  const renumber = (after: number, by: number) => {
    const moved: [number, HTMLElement][] = [];
    document.querySelectorAll<HTMLElement>('[data-ni-b]').forEach((el) => {
      const id = Number(el.getAttribute('data-ni-b'));
      if (id <= after) return;
      el.setAttribute('data-ni-b', String(id + by));
      if (blocks.get(id) === el) {
        blocks.delete(id);
        moved.push([id + by, el]);
      }
    });
    for (const [id, el] of moved) blocks.set(id, el);
  };

  /** Two blocks join when they are siblings with only spacing between, as the app joins them in the source. */
  const joinable = (first: HTMLElement, second: HTMLElement): boolean => {
    if (first.parentNode !== second.parentNode) return false;
    for (let n = first.nextSibling; n && n !== second; n = n.nextSibling) {
      if (n.nodeType !== 3 || (n as Text).data.trim()) return false;
    }
    return true;
  };

  /** Text offset of the caret in its block, and whether it sits at the very start or end. */
  const caretIn = (b: HTMLElement): { offset: number; atStart: boolean; atEnd: boolean } | null => {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return null;
    const r = sel.getRangeAt(0);
    const before = document.createRange();
    before.selectNodeContents(b);
    before.setEnd(r.startContainer, r.startOffset);
    const offset = before.toString().length;
    return { offset, atStart: offset === 0 && !before.cloneContents().querySelector('img,br'), atEnd: offset === (b.textContent ?? '').length };
  };

  // what changed goes to the app a moment after the typing stops, and at once before anything else is asked
  let dirty: HTMLElement | null = null;
  let timer = 0;
  const flush = () => {
    clearTimeout(timer);
    if (!dirty) return;
    post({ niPreview: 'edit', block: idOf(dirty), html: inner(dirty) });
    dirty = null;
  };
  document.addEventListener('input', (e) => {
    const b = blockOf(e.target as Node);
    if (!b) return;
    if (dirty && dirty !== b) flush();
    dirty = b;
    clearTimeout(timer);
    timer = window.setTimeout(flush, 250);
  }, true);

  let saved: Range | null = null;
  const caret = () => {
    // a selection that moves as the page loses the focus (to the app's toolbar) isn't the person's
    if (!document.hasFocus()) return;
    const sel = getSelection();
    if (!sel || !sel.rangeCount) return;
    const b = blockOf(sel.anchorNode);
    if (!b) return;
    saved = sel.getRangeAt(0).cloneRange();
    const a = (sel.anchorNode?.nodeType === 1 ? (sel.anchorNode as Element) : sel.anchorNode?.parentElement)?.closest('a');
    const state = (c: string) => {
      try {
        return document.queryCommandState(c);
      } catch {
        return false;
      }
    };
    const align = (b.getAttribute('align') ?? '').toLowerCase() === 'center' || /text-align\s*:\s*center/i.test(b.getAttribute('style') ?? '');
    post({
      niPreview: 'caret', block: idOf(b), tag: b.localName, center: align, list: b.localName === 'li',
      bold: state('bold'), italic: state('italic'), underline: state('underline'),
      link: a && b.contains(a) ? a.getAttribute('data-ni-o-href') ?? a.getAttribute('href') : null,
      selected: !sel.isCollapsed, text: sel.toString().slice(0, 200),
    });
  };
  let caretTimer = 0;
  document.addEventListener('selectionchange', () => {
    clearTimeout(caretTimer);
    caretTimer = window.setTimeout(caret, 60);
  });

  document.addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    if (mod && (key === 'z' || key === 'y')) {
      e.preventDefault();
      flush();
      post({ niPreview: e.shiftKey || key === 'y' ? 'redo' : 'undo' });
      return;
    }
    const b = blockOf(e.target as Node);
    if (!b || e.isComposing) return;
    if (e.key === 'Enter' && !e.shiftKey && !mod) {
      e.preventDefault();
      if (!SPLITS.test(b.localName)) {
        document.execCommand('insertLineBreak');
        return;
      }
      const sel = getSelection();
      if (!sel || !sel.rangeCount) return;
      if (!sel.isCollapsed) document.execCommand('delete');
      const r = sel.getRangeAt(0);
      const head = document.createRange();
      head.selectNodeContents(b);
      head.setEnd(r.startContainer, r.startOffset);
      const tail = document.createRange();
      tail.selectNodeContents(b);
      tail.setStart(r.startContainer, r.startOffset);
      flush();
      const id = idOf(b);
      const before = inner(head.cloneContents());
      const after = inner(tail.cloneContents());
      // the same split the app makes in the source: a heading goes on as a paragraph, an item as the next item
      const fresh = document.createElement(/^(li|div)$/.test(b.localName) ? b.localName : /^(dt|dd)$/.test(b.localName) ? 'dd' : 'p');
      fresh.append(tail.extractContents());
      b.after(document.createTextNode('\n'), fresh);
      renumber(id, 1);
      fresh.setAttribute('data-ni-b', String(id + 1));
      fresh.contentEditable = 'true';
      blocks.set(id + 1, fresh);
      place(id + 1, 0);
      post({ niPreview: 'split', block: id, before, after });
    } else if ((e.key === 'Backspace' || e.key === 'Delete') && !mod) {
      const c = caretIn(b);
      if (!c) return;
      const id = idOf(b);
      if ((e.key === 'Backspace' && c.atStart) || (e.key === 'Delete' && c.atEnd)) {
        e.preventDefault();
        const [first, second] = e.key === 'Backspace' ? [blocks.get(id - 1), b] : [b, blocks.get(id + 1)];
        if (!first || !second || !joinable(first, second)) return;
        flush();
        const offset = (first.textContent ?? '').length;
        const at = idOf(first);
        while (first.nextSibling && first.nextSibling !== second) first.nextSibling.remove();
        first.append(...Array.from(second.childNodes));
        second.remove();
        blocks.delete(at + 1);
        renumber(at + 1, -1);
        place(at, offset);
        post({ niPreview: 'join', block: id, edge: e.key === 'Backspace' ? 'start' : 'end' });
      }
    }
  }, true);

  // only plain text comes in: the clipboard's markup is another page's
  document.addEventListener('paste', (e) => {
    if (!blockOf(e.target as Node)) return;
    e.preventDefault();
    document.execCommand('insertText', false, e.clipboardData?.getData('text/plain') ?? '');
  }, true);
  document.addEventListener('drop', (e) => e.preventDefault(), true);
  document.addEventListener('dragover', (e) => e.preventDefault(), true);
  // nothing navigates while the page is being edited
  document.addEventListener('click', (e) => {
    if ((e.target as Element).closest?.('a[href],area[href]')) e.preventDefault();
  }, true);
  document.addEventListener('submit', (e) => e.preventDefault(), true);

  /** The app's toolbar: a command on the block and selection where the caret last was. */
  addEventListener('message', (e: MessageEvent) => {
    if (e.source !== parent) return;
    const m = (e.data ?? {}) as { niEditCmd?: string; value?: unknown };
    const name = m.niEditCmd;
    if (!name) return;
    const b = saved ? blockOf(saved.startContainer) : null;
    if (b) {
      b.focus();
      const sel = getSelection();
      if (saved && sel) {
        sel.removeAllRanges();
        sel.addRange(saved);
      }
    }
    const v = m.value as Record<string, string> | string | undefined;
    if (name === 'focus' && v && typeof v === 'object') {
      place(Number(v.block), v.offset === 'end' ? 'end' : Number(v.offset));
      return;
    }
    if (!b) {
      post({ niPreview: 'no-block' });
      return;
    }
    if (name === 'bold' || name === 'italic' || name === 'underline' || name === 'selectAll' || name === 'delete' || name === 'unlink') {
      if (name === 'selectAll') {
        const r = document.createRange();
        r.selectNodeContents(b);
        getSelection()?.removeAllRanges();
        getSelection()?.addRange(r);
      } else {
        document.execCommand(name);
      }
    } else if (name === 'color' && typeof v === 'string') {
      document.execCommand(v ? 'foreColor' : 'removeFormat', false, v || undefined);
    } else if (name === 'link' && v && typeof v === 'object') {
      const sel = getSelection();
      if (sel && !sel.isCollapsed) {
        document.execCommand('createLink', false, v.href);
      } else {
        const a = document.createElement('a');
        a.setAttribute('href', v.href ?? '');
        a.textContent = v.text || v.href || '';
        document.execCommand('insertHTML', false, a.outerHTML);
      }
    } else if (name === 'image' && v && typeof v === 'object') {
      const img = document.createElement('img');
      img.setAttribute('src', v.src ?? '');
      img.setAttribute('data-ni-o-src', v.path ?? '');
      img.setAttribute('alt', v.alt ?? '');
      document.execCommand('insertHTML', false, img.outerHTML);
    } else if (name === 'insertText' && typeof v === 'string') {
      document.execCommand('insertText', false, v);
    }
    // what the command changed goes to the app now
    dirty = b;
    flush();
    caret();
  });

  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', ready);
  else ready();
}
