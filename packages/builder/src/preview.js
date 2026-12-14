// ni-builder — a draft page made self-contained for the preview: every relative URL that points into the draft
// becomes a data: URL (stylesheets are inlined, with their own URLs resolved from the CSS file's folder), and links to
// the draft's other pages become clicks the builder handles. The tree helpers are the router's (packages/sites), so
// a link resolves in the preview the way it will on-chain. DOMParser: browser only.

import { treeTarget, rewriteCss, rewriteSrcset, isHtml } from '../../sites/router/router.js';
import { decodeText } from './draft.js';

const URL_ATTRS = [
  ['img,script,iframe,frame,source,video,audio,track,embed,input', 'src'],
  ['link', 'href'],
  ['video', 'poster'],
  ['object', 'data'],
  ['body,table,td,th', 'background'],
  ['image,use', 'href'],
  ['image,use', 'xlink:href'],
];

/** bytes → base64 (in chunks, so big images don't overflow the call stack). */
export function base64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export const dataUrl = ({ body, contentType }) => `data:${contentType.replace(/\s+/g, '')};base64,${base64(body)}`;

// Clicks on links: draft pages go to the builder (it opens that file); fragment links scroll; the rest stay put
const NAV = `(() => {
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    const path = a.getAttribute('data-ni-path');
    if (path !== null) {
      e.preventDefault();
      parent.postMessage({ niPreview: 'open', path }, '*');
    } else if (!(a.getAttribute('href') || '').startsWith('#')) {
      e.preventDefault();
      parent.postMessage({ niPreview: 'external', href: a.getAttribute('href') }, '*');
    }
  }, true);
  document.addEventListener('submit', (e) => e.preventDefault(), true);
})();`;

/**
 * @param {object} files the draft
 * @param {string} path the page to show
 * @returns {string} HTML for the preview frame
 */
export function renderPreview(files, path) {
  const tree = Object.fromEntries(Object.keys(files).map((p) => [p, p]));
  const site = { tree };
  const file = (url, from) => {
    const t = treeTarget(url, from, site);
    return t ? files[t.path] : null;
  };
  const asData = (from) => (url) => {
    const f = file(url, from);
    return f ? dataUrl(f) : null;
  };
  const css = (text, from) => rewriteCss(text, asData(from));
  const doc = new DOMParser().parseFromString(decodeText(files[path].body), 'text/html');

  for (const link of doc.querySelectorAll('link[href]')) {
    if (!/(^|\s)stylesheet(\s|$)/i.test(link.rel)) continue;
    const t = treeTarget(link.getAttribute('href'), path, site);
    if (!t) continue;
    const style = doc.createElement('style');
    if (link.media) style.media = link.media;
    style.textContent = css(decodeText(files[t.path].body), t.path);
    link.replaceWith(style);
  }
  for (const [sel, attr] of URL_ATTRS) {
    for (const el of doc.querySelectorAll(sel)) {
      const v = el.getAttribute(attr);
      const r = v === null ? null : asData(path)(v);
      if (r !== null) el.setAttribute(attr, r);
    }
  }
  for (const el of doc.querySelectorAll('img[srcset],source[srcset]')) {
    el.setAttribute('srcset', rewriteSrcset(el.getAttribute('srcset'), asData(path)));
  }
  for (const a of doc.querySelectorAll('a[href],area[href]')) {
    const t = treeTarget(a.getAttribute('href'), path, site);
    if (!t) continue;
    if (t.path === path && t.hash) {
      a.setAttribute('href', t.hash);
    } else if (isHtml(t.path)) {
      a.setAttribute('data-ni-path', t.path);
    } else {
      a.setAttribute('href', dataUrl(files[t.path]));
      a.setAttribute('data-ni-path', t.path);
    }
  }
  for (const el of doc.querySelectorAll('style')) el.textContent = css(el.textContent, path);
  for (const el of doc.querySelectorAll('[style]')) el.setAttribute('style', css(el.getAttribute('style'), path));

  const nav = doc.createElement('script');
  nav.textContent = NAV;
  const first = doc.head.firstChild;
  if (first) doc.head.insertBefore(nav, first);
  else doc.head.append(nav);
  const doctype = doc.doctype ? new XMLSerializer().serializeToString(doc.doctype) + '\n' : '';
  return doctype + doc.documentElement.outerHTML;
}
