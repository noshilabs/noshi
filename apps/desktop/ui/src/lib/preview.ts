// ni-desktop-ui — a page made self-contained for the sandboxed preview (packages/builder/src/preview.js), a draft's or
// a published site's: every relative URL that points into the site becomes a data: URL (stylesheets are inlined, with
// their own URLs resolved from the CSS file's folder), and links become messages the app handles: to the site's other
// pages ('open'), to other names ('go': /ni/bob.ltc/, ni://bob.ltc/), and to the old web ('external'). Fragment links
// scroll inside the page. The URL rules are the router's (packages/sites/router/router.js), so a link resolves here the
// way it will on-chain. What the page asks its mirror (/r/…, /ni/api/…) is answered from what the app knows
// (lib/siteapi.ts), or fails quietly: the preview has no network. DOMParser: browser only; the helpers above
// renderPreview are pure.

import { editRuntime } from '../preview/edit';
import { isHtml, normalizePath } from './paths';
import type { SiteApi } from './siteapi';

export interface PreviewFile {
  body: Uint8Array;
  contentType: string;
}

export type PreviewFiles = Record<string, PreviewFile>;

/** True for a URL the router leaves alone: any scheme, or one starting with '/' or '#'. */
export const isAbsoluteUrl = (url: string): boolean => /^(?:[a-z][a-z0-9+.-]*:|[/#])/i.test(url);

/** A relative path joined onto the folder of `from`; a folder is its index.html; null above the root. */
export function joinPath(from: string, rel: string): string | null {
  const out = from.split('/');
  out.pop();
  const parts = rel.split('/');
  for (const s of parts) {
    if (s === '..') {
      if (!out.length) return null;
      out.pop();
    } else if (s !== '.' && s !== '') {
      out.push(s);
    }
  }
  const last = parts[parts.length - 1];
  if (last === '' || last === '.' || last === '..') out.push('index.html');
  return out.join('/');
}

export function splitUrl(url: string): { path: string; query: string; hash: string } {
  const h = url.indexOf('#');
  const hash = h < 0 ? '' : url.slice(h);
  const rest = h < 0 ? url : url.slice(0, h);
  const q = rest.indexOf('?');
  return { path: q < 0 ? rest : rest.slice(0, q), query: q < 0 ? '' : rest.slice(q + 1), hash };
}

/** Where a URL in the file at `from` points in the site, if anywhere. */
export function treeTarget(url: string, from: string, paths: ReadonlySet<string>): { path: string; query: string; hash: string } | null {
  const raw = String(url).trim();
  if (!raw || isAbsoluteUrl(raw)) return null;
  const { path, query, hash } = splitUrl(raw);
  const p = path ? joinPath(from, path) : from;
  if (p === null || normalizePath(p) === null || !paths.has(p)) return null;
  return { path: p, query, hash };
}

/** CSS with its url(…) and @import "…" URLs passed through fn (null keeps the URL). */
export function rewriteCss(css: string, fn: (url: string) => string | null): string {
  const swap = (m: string, u: string, make: (r: string) => string) => {
    const r = fn(u);
    return r === null ? m : make(r);
  };
  return css
    .replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^'")\s]*))\s*\)/gi, (m, d?: string, s?: string, u?: string) => {
      const q = d !== undefined ? '"' : s !== undefined ? "'" : '';
      return swap(m, d ?? s ?? u ?? '', (r) => `url(${q}${r}${q})`);
    })
    .replace(/@import\s+(["'])(.*?)\1/gi, (m, q: string, u: string) => swap(m, u, (r) => `@import ${q}${r}${q}`));
}

/** A srcset with each candidate's URL passed through fn. */
export function rewriteSrcset(value: string, fn: (url: string) => string | null): string {
  return value
    .split(',')
    .map((part) => part.replace(/^(\s*)(\S+)/, (_m, ws: string, u: string) => ws + (fn(u) ?? u)))
    .join(',');
}

export function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export const dataUrl = ({ body, contentType }: PreviewFile): string =>
  `data:${contentType.replace(/\s+/g, '')};base64,${base64(body)}`;

const decoder = new TextDecoder();
const CONTENT_URL = /^\/content\/([0-9a-f]{64}i\d+)$/i;
const CONTENT_REF = /\/content\/([0-9a-f]{64}i\d+)/gi;

/** Unique recursive `/content/<id>` inscription IDs referenced by HTML or CSS files that aren't already in `files`. */
export function recursiveContentIds(files: PreviewFiles, limit = 24): string[] {
  const found = new Set<string>();
  for (const [path, file] of Object.entries(files)) {
    const mime = file.contentType.split(';')[0]!.trim().toLowerCase();
    if (mime !== 'text/html' && mime !== 'text/css' && !isHtml(path) && !path.toLowerCase().endsWith('.css')) continue;
    const text = decoder.decode(file.body);
    CONTENT_REF.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = CONTENT_REF.exec(text)) !== null) {
      const id = m[1]!;
      if (!files[`/content/${id}`]) {
        found.add(id);
        if (found.size >= limit) return [...found];
      }
    }
  }
  return [...found];
}

const URL_ATTRS: [string, string][] = [
  ['img,script,iframe,frame,source,video,audio,track,embed,input', 'src'],
  ['link', 'href'],
  ['video', 'poster'],
  ['object', 'data'],
  ['body,table,td,th', 'background'],
  ['image,use', 'href'],
  ['image,use', 'xlink:href'],
];

// Clicks on links: the site's pages and other names go to the app, which opens them; fragment links scroll here
// (in a srcdoc frame "#top" would resolve against the shell's URL and load the shell inside itself); the old web goes
// to the app too, which asks first. The page to show may come with a fragment to scroll to, in data-hash. A fetch of the
// page's own mirror (/r/…, /ni/…, /content/…) is answered from data-api, as a mirror would, or refused: there is no
// network here, and asking would only be refused by the policy. window.ni tells the page its site, as the router does.
const NAV = `(() => {
  const api = JSON.parse((document.currentScript && document.currentScript.getAttribute('data-api')) || '{}');
  const answers = api.answers || {};
  if (api.self) window.ni = Object.assign({}, api.self);
  // A picture of a page holds still (ni.still), whatever the page does: it has a moment to draw itself, and then its
  // animation frames stop coming. A page that draws on the GPU for ever would otherwise cost, as a thumbnail among
  // thumbnails, what it costs full size, and take the frame rate of everything round it.
  // The same moment ends every other way a page keeps working: its timers stop coming, its CSS animations stand
  // still, its sound and video stop; and it makes no sound at all (a synth among the thumbnails would play).
  if (api.self && api.self.still) {
    const frame = window.requestAnimationFrame.bind(window);
    const until = performance.now() + 800;
    window.requestAnimationFrame = (step) => (performance.now() < until ? frame(step) : 0);
    const later = window.setTimeout.bind(window);
    const every = window.setInterval.bind(window);
    const kept = [];
    window.setTimeout = (fn, ms, ...rest) => (performance.now() < until ? later(fn, ms, ...rest) : 0);
    window.setInterval = (fn, ms, ...rest) => {
      if (performance.now() >= until) return 0;
      const id = every(fn, ms, ...rest);
      kept.push(id);
      return id;
    };
    later(() => {
      kept.forEach((id) => clearInterval(id));
      const hold = document.createElement('style');
      hold.textContent = '*,*::before,*::after{animation-play-state:paused!important;transition:none!important}';
      (document.head || document.documentElement).appendChild(hold);
      document.querySelectorAll('audio,video').forEach((m) => { try { m.pause(); } catch (e) {} });
    }, 800);
    for (const name of ['AudioContext', 'webkitAudioContext']) {
      const Real = window[name];
      if (typeof Real !== 'function') continue;
      window[name] = class extends Real {
        constructor(...args) { super(...args); this.suspend().catch(() => {}); }
        resume() { return Promise.resolve(); }
      };
    }
    HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
  }
  const real = window.fetch;
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || String(input);
    // A site's <link> can name local data (e.g. a shader). renderPreview already
    // put those bytes in the document. Read them here without enabling connections.
    if (url.startsWith('data:') && (!init?.method || init.method === 'GET')) {
      const end = url.indexOf(';base64,');
      if (end > 5 && Array.from(document.querySelectorAll('link[href]')).some(el => el.getAttribute('href') === url)) {
        try {
          const bytes = Uint8Array.from(atob(url.slice(end + 8)), c => c.charCodeAt(0));
          return Promise.resolve(new Response(bytes, { headers: { 'content-type': url.slice(5, end) } }));
        } catch (err) { return Promise.reject(err); }
      }
    }
    if (/^\\/(?:r|ni|content)\\//.test(url)) {
      return Object.prototype.hasOwnProperty.call(answers, url)
        ? Promise.resolve(new Response(JSON.stringify(answers[url]), { headers: { 'content-type': 'application/json' } }))
        : Promise.reject(new TypeError('The preview has no mirror'));
    }
    return real.call(this, input, init);
  };
  const jump = (hash) => {
    const id = decodeURIComponent(hash.replace(/^#/, ''));
    const el = id && (document.getElementById(id) || document.getElementsByName(id)[0]);
    if (el) el.scrollIntoView();
    else if (!id || id === 'top') scrollTo(0, 0);
  };
  // The page's own color, for a browser that dresses to match it (apps/crash): its theme-color, else what its
  // background shows, a color or the average of its picture (inlined, so a canvas may read it); apps that don't ask
  // ignore the message
  const tell = (color) => parent.postMessage({ niPreview: 'color', color }, '*');
  const paint = () => {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta && meta.content) return tell(meta.content);
    for (const el of [document.body, document.documentElement]) {
      if (!el) continue;
      const s = getComputedStyle(el);
      const pic = /url\\("?(data:image[^")]+)/.exec(s.backgroundImage);
      if (pic) {
        const img = new Image();
        img.onload = () => {
          try {
            const c = document.createElement('canvas');
            c.width = c.height = 1;
            const g = c.getContext('2d');
            g.drawImage(img, 0, 0, 1, 1);
            const d = g.getImageData(0, 0, 1, 1).data;
            tell('rgb(' + d[0] + ',' + d[1] + ',' + d[2] + ')');
          } catch {
            tell(s.backgroundColor);
          }
        };
        img.src = pic[1];
        return;
      }
      if (s.backgroundColor !== 'rgba(0, 0, 0, 0)' && s.backgroundColor !== 'transparent') return tell(s.backgroundColor);
    }
    tell('rgb(255,255,255)');
  };
  addEventListener('load', paint);
  const first = document.currentScript && document.currentScript.getAttribute('data-hash');
  if (first) addEventListener('DOMContentLoaded', () => jump(first));
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href],area[href]');
    if (!a) return;
    const href = a.getAttribute('href') || '';
    const path = a.getAttribute('data-ni-path');
    e.preventDefault();
    if (path !== null) parent.postMessage({ niPreview: 'open', path, hash: a.getAttribute('data-ni-hash') || '' }, '*');
    else if (href.startsWith('#')) jump(href);
    else if (/^(\\/ni\\/|ni:)/i.test(href)) parent.postMessage({ niPreview: 'go', href }, '*');
    else parent.postMessage({ niPreview: 'external', href }, '*');
  }, true);
  document.addEventListener('submit', (e) => e.preventDefault(), true);
})();`;

/** CSS made safe inside a <style> element: it can't close the element early. */
const styleText = (css: string): string => css.replace(/<\/(style)/gi, '<\\/$1');
const attrText = (v: string): string => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/**
 * HTML for the preview frame: the page at `path`, with everything it uses from the site inlined, scrolled to `hash`
 * once it loads. It runs in the preview shell (src/preview/shell.ts), in the sandbox's opaque origin.
 *
 * Styles are never created or changed in the parsed document, so this works under any policy: a document made by
 * DOMParser takes the policy of the page that makes it, and a strict one reports every inline <style> made there.
 * They go in as placeholders (a comment for an element, an attribute for a style attribute) and are written into the
 * HTML text after serializing.
 */
export function renderPreview(files: PreviewFiles, path: string, hash = '', api: SiteApi | null = null): string {
  const paths = new Set(Object.keys(files));
  const contentFile = (url: string): PreviewFile | null => {
    const m = CONTENT_URL.exec(String(url).trim());
    return m ? files[`/content/${m[1]}`] ?? files[`/content/${m[1]!.toLowerCase()}`] ?? null : null;
  };
  const file = (url: string, from: string) => {
    const direct = contentFile(url);
    if (direct) return direct;
    const t = treeTarget(url, from, paths);
    return t ? files[t.path]! : null;
  };
  const asData = (from: string) => (url: string) => {
    const f = file(url, from);
    return f ? dataUrl(f) : null;
  };
  const css = (text: string, from: string) => rewriteCss(text, asData(from));
  const page = files[path];
  if (!page) return message(`${path} isn't in this site.`);
  const doc = new DOMParser().parseFromString(decoder.decode(page.body), 'text/html');
  const blocks: string[] = [];
  const attrs: string[] = [];
  // A token per render, so the page's own markup can't look like a placeholder
  const token = Math.random().toString(36).slice(2, 10);
  const block = (node: Element, cssText: string, media: string) => {
    blocks.push(`<style${media ? ` media="${attrText(media)}"` : ''}>${styleText(cssText)}</style>`);
    node.replaceWith(doc.createComment(`ni-style-${token}:${blocks.length - 1}`));
  };

  for (const link of doc.querySelectorAll<HTMLLinkElement>('link[href]')) {
    if (!/(^|\s)stylesheet(\s|$)/i.test(link.rel)) continue;
    const raw = link.getAttribute('href') ?? '';
    const t = treeTarget(raw, path, paths);
    const f = t ? files[t.path]! : contentFile(raw);
    if (!f) continue;
    block(link, css(decoder.decode(f.body), t ? t.path : path), link.getAttribute('media') ?? '');
  }
  for (const el of doc.querySelectorAll('style')) block(el, css(el.textContent ?? '', path), el.getAttribute('media') ?? '');
  // A script of the site's own goes in as text: the frame's policy runs inline scripts only, never a data: URL
  for (const el of doc.querySelectorAll('script[src]')) {
    const f = file(el.getAttribute('src') ?? '', path);
    if (!f) continue;
    el.removeAttribute('src');
    el.textContent = decoder.decode(f.body).replace(/<\/(script)/gi, '<\\/$1');
  }
  for (const el of doc.querySelectorAll('[style]')) {
    attrs.push(css(el.getAttribute('style') ?? '', path));
    el.removeAttribute('style');
    el.setAttribute(`data-ni-style-${token}`, String(attrs.length - 1));
  }
  for (const [sel, attr] of URL_ATTRS) {
    for (const el of doc.querySelectorAll(sel)) {
      const v = el.getAttribute(attr);
      const r = v === null ? null : asData(path)(v);
      if (r !== null) el.setAttribute(attr, r);
    }
  }
  for (const el of doc.querySelectorAll('img[srcset],source[srcset]')) {
    el.setAttribute('srcset', rewriteSrcset(el.getAttribute('srcset') ?? '', asData(path)));
  }
  for (const a of doc.querySelectorAll('a[href],area[href]')) {
    const t = treeTarget(a.getAttribute('href') ?? '', path, paths);
    if (!t) continue;
    if (t.path === path && t.hash) {
      a.setAttribute('href', t.hash);
    } else if (isHtml(t.path)) {
      a.setAttribute('data-ni-path', t.path);
      if (t.hash) a.setAttribute('data-ni-hash', t.hash);
    } else {
      a.setAttribute('href', dataUrl(files[t.path]!));
      a.setAttribute('data-ni-path', t.path);
    }
  }

  const nav = doc.createElement('script');
  nav.textContent = NAV;
  if (hash) nav.setAttribute('data-hash', hash);
  if (api) nav.setAttribute('data-api', JSON.stringify(api));
  const first = doc.head.firstChild;
  if (first) doc.head.insertBefore(nav, first);
  else doc.head.append(nav);
  const doctype = doc.doctype ? `${new XMLSerializer().serializeToString(doc.doctype)}\n` : '';
  return (doctype + doc.documentElement.outerHTML)
    .replace(new RegExp(`<!--ni-style-${token}:(\\d+)-->`, 'g'), (_m, i: string) => blocks[Number(i)] ?? '')
    .replace(new RegExp(` data-ni-style-${token}="(\\d+)"`, 'g'), (_m, i: string) => ` style="${attrText(attrs[Number(i)] ?? '')}"`);
}

/** A page to edit in place (preview/edit.ts): its source with the blocks marked, and what the frame checks them by. */
export interface EditRender {
  /** The page's source, its blocks marked (lib/htmlsource.ts, markBlocks). */
  marked: string;
  /** Each block's content as written, by its id: the frame lets a block be edited only if it reads it the same. */
  sources: string[];
  /** This render's number: the frame's messages carry it, so the app drops what an older render says. */
  gen: number;
  /** Where the caret goes once the page is up. */
  focus?: { block: number; offset: number | 'end' } | null;
}

/** An attribute made self-contained in place, its own value kept beside it for the edit frame to give back. */
function keep(el: Element, attr: string, value: string): void {
  const was = el.getAttribute(attr);
  if (was === null || was === value) return;
  el.setAttribute(attr, value);
  el.setAttribute(`data-ni-o-${attr}`, was);
}

/**
 * HTML for editing the page at `path` in place: its files inlined as for the preview, but every change made in
 * place, each original kept beside it (data-ni-o-<attr>), so what the frame writes back is the page's own markup.
 * The page's scripts, handlers and http-equiv are switched off where they stand: scripts would change the page under
 * the cursor. The editing runtime is the first script.
 */
export function renderEditable(files: PreviewFiles, path: string, edit: EditRender): string {
  const paths = new Set(Object.keys(files));
  const asData = (from: string) => (url: string) => {
    const t = treeTarget(url, from, paths);
    return t ? dataUrl(files[t.path]!) : null;
  };
  const css = (text: string, from: string) => rewriteCss(text, asData(from));
  const doc = new DOMParser().parseFromString(edit.marked, 'text/html');
  for (const link of doc.querySelectorAll<HTMLLinkElement>('link[href]')) {
    if (!/(^|\s)stylesheet(\s|$)/i.test(link.rel)) continue;
    const t = treeTarget(link.getAttribute('href') ?? '', path, paths);
    if (!t) continue;
    const style = doc.createElement('style');
    if (link.getAttribute('media')) style.setAttribute('media', link.getAttribute('media')!);
    style.textContent = css(decoder.decode(files[t.path]!.body), t.path);
    link.replaceWith(style);
  }
  for (const el of doc.querySelectorAll('style')) el.textContent = css(el.textContent ?? '', path);
  for (const el of doc.querySelectorAll('[style]')) keep(el, 'style', css(el.getAttribute('style') ?? '', path));
  for (const [sel, attr] of URL_ATTRS) {
    for (const el of doc.querySelectorAll(sel)) {
      const r = asData(path)(el.getAttribute(attr) ?? '');
      if (r !== null) keep(el, attr, r);
    }
  }
  for (const el of doc.querySelectorAll('img[srcset],source[srcset]')) keep(el, 'srcset', rewriteSrcset(el.getAttribute('srcset') ?? '', asData(path)));
  for (const el of doc.querySelectorAll('script')) {
    el.setAttribute(el.hasAttribute('type') ? 'data-ni-type' : 'data-ni-notype', el.getAttribute('type') ?? '');
    el.setAttribute('type', 'text/ni-off');
  }
  // handlers and http-equiv off, each attribute kept in its place
  for (const el of doc.querySelectorAll('*')) {
    const list = Array.from(el.attributes, (a) => [a.name, a.value] as const);
    if (!list.some(([n]) => /^on/i.test(n) || n === 'http-equiv')) continue;
    for (const [n] of list) el.removeAttribute(n);
    for (const [n, v] of list) el.setAttribute(/^on/i.test(n) ? `data-ni-on-${n}` : n === 'http-equiv' ? 'data-ni-http-equiv' : n, v);
  }
  const run = doc.createElement('script');
  run.textContent = `(${editRuntime.toString()})();`;
  run.setAttribute('data-gen', String(edit.gen));
  run.setAttribute('data-sources', JSON.stringify(edit.sources));
  if (edit.focus) run.setAttribute('data-focus', JSON.stringify(edit.focus));
  doc.head.insertBefore(run, doc.head.firstChild);
  const doctype = doc.doctype ? `${new XMLSerializer().serializeToString(doc.doctype)}\n` : '';
  return doctype + doc.documentElement.outerHTML;
}

/** A plain page with one line, for the preview frame. */
export function message(text: string): string {
  const esc = text.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<!doctype html><meta charset="utf-8"><body style="margin:0;display:grid;place-items:center;height:100vh;` +
    `font:13px system-ui,sans-serif;color:#71717a;background:#fff"><p>${esc}</p></body>`;
}

/** The page to preview: the one asked for when it is HTML, else index.html, else the first page. */
export function previewPath(paths: string[], wanted: string | null): string | null {
  if (wanted && paths.includes(wanted) && isHtml(wanted)) return wanted;
  if (paths.includes('index.html')) return 'index.html';
  return paths.find(isHtml) ?? null;
}
