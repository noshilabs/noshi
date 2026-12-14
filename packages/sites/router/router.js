// ni-router: the page a site root inscribes (docs/PROTOCOL.md, Resolution). It reads its own id from the URL, finds
// the version to show (HEAD, ?v=n or ?h=height) through ord's recursive endpoints, and writes that version's file
// into the document, with every relative URL rewritten to the inscription that serves it. It only uses /content and
// /r/children, so it works on any ord gateway.
//
// The helpers above start() are pure and run in node too (test/router.test.js); start() needs a browser.

import { fetchVersion, filePath, parsePin, resolveRef, normalizePath, contentTypeFor } from 'ni-protocol';

const OWN_ID_RE = /\/(?:content|preview)\/([0-9a-f]{64}i(?:0|[1-9][0-9]*))\/?$/;
const CACHE_BUCKET_MS = 60_000; // /r/children answers may be cached; a new query every minute keeps HEAD fresh
const ROUTER_RE = /<body[^>]*\sdata-ni-router/i;

/** True for a URL the router leaves alone: any scheme (http:, data:, blob:, …), or one starting with '/' or '#'. */
export function isAbsoluteUrl(url) {
  return /^(?:[a-z][a-z0-9+.-]*:|[/#])/i.test(url);
}

/** True for a tree path the router renders as a page (by extension, as contentTypeFor reads it). */
export function isHtml(path) {
  return contentTypeFor(path).startsWith('text/html');
}

/**
 * A relative path joined onto the folder of `from`, with '.' and '..' resolved; a folder ('', 'x/', '.', '..') is
 * its index.html. Self-contained, because rendered pages get its source too (window.ni.url).
 * @param {string} from the tree path of the file that holds the link, e.g. "blog/post.html"
 * @param {string} rel the link's path part, without query or fragment
 * @returns {string|null} null when the path climbs above the site root
 */
export function joinPath(from, rel) {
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

/** A URL's path, query (without '?') and fragment (with '#'). */
export function splitUrl(url) {
  const h = url.indexOf('#');
  const hash = h < 0 ? '' : url.slice(h);
  const rest = h < 0 ? url : url.slice(0, h);
  const q = rest.indexOf('?');
  return { path: q < 0 ? rest : rest.slice(0, q), query: q < 0 ? '' : rest.slice(q + 1), hash };
}

/**
 * The router URL of a page: `?p=<path>`, after the pin, with the link's own query and fragment kept.
 * @param {{ v?: number, h?: number }} pin
 */
export function pageUrl(pin, path, query = '', hash = '') {
  const v = pin.v ? `v=${pin.v}&` : pin.h ? `h=${pin.h}&` : '';
  return `?${v}p=${encodeURIComponent(path).replace(/%2F/g, '/')}${query ? '&' + query : ''}${hash}`;
}

/**
 * Where a URL in the file at `from` points in the site, if anywhere.
 * @param {string} url as written in the page or stylesheet
 * @param {string} from tree path of that file
 * @param {{ tree: Object<string,string> }} site tree maps paths to absolute ids
 * @returns {{ path: string, query: string, hash: string }|null} null for absolute URLs and anything not in the tree
 */
export function treeTarget(url, from, site) {
  const raw = String(url).trim();
  if (!raw || isAbsoluteUrl(raw)) return null;
  const { path, query, hash } = splitUrl(raw);
  const p = path ? joinPath(from, path) : from;
  if (p === null || normalizePath(p) === null || !Object.hasOwn(site.tree, p)) return null;
  return { path: p, query, hash };
}

/**
 * A relative URL rewritten for the gateway: an HTML page becomes `?p=<path>` (with the current pin), any other file
 * `/content/<id>`. In CSS everything is a file.
 * @param {string} url
 * @param {string} from
 * @param {{ tree: Object<string,string>, pin: object }} site
 * @param {boolean} [css]
 * @returns {string|null} null to leave the URL as it is
 */
export function resolveUrl(url, from, site, css = false) {
  const t = treeTarget(url, from, site);
  if (!t) return null;
  if (!css && isHtml(t.path)) return pageUrl(site.pin, t.path, t.query, t.hash);
  return `/content/${site.tree[t.path]}${t.query ? '?' + t.query : ''}${t.hash}`;
}

/**
 * CSS with its url(…) and @import "…" URLs passed through fn.
 * @param {string} css
 * @param {(url: string) => string|null} fn null keeps the URL
 */
export function rewriteCss(css, fn) {
  const swap = (m, u, make) => {
    const r = fn(u);
    return r === null ? m : make(r);
  };
  return css
    .replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^'")\s]*))\s*\)/gi, (m, d, s, u) => {
      const q = d !== undefined ? '"' : s !== undefined ? "'" : '';
      return swap(m, d ?? s ?? u, (r) => `url(${q}${r}${q})`);
    })
    .replace(/@import\s+(["'])(.*?)\1/gi, (m, q, u) => swap(m, u, (r) => `@import ${q}${r}${q}`));
}

/** A srcset with each candidate's URL passed through fn (descriptors and spacing kept). */
export function rewriteSrcset(value, fn) {
  return value.split(',').map((part) => part.replace(/^(\s*)(\S+)/, (m, ws, u) => ws + (fn(u) ?? u))).join(',');
}

/**
 * The pin in a router URL's query: `v` wins over `h`; an invalid value is null (not HEAD, which it would silently be).
 * @param {string} search location.search
 * @returns {{}|{ v: number }|{ h: number }|null}
 */
export function readPin(search) {
  const params = new URLSearchParams(search);
  for (const k of ['v', 'h']) {
    if (!params.has(k)) continue;
    const pin = parsePin(`?${k}=${params.get(k)}`);
    return Object.keys(pin).length ? pin : null;
  }
  return {};
}

/** The tree path a router URL asks for: `?p=`, default index.html; '' or a trailing '/' is that folder's index. */
export function readPath(search) {
  const p = (new URLSearchParams(search).get('p') ?? '').replace(/^\/+/, '');
  return p === '' || p.endsWith('/') ? p + 'index.html' : p;
}

/** Text for HTML. */
export function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

// --- in the rendered page ---

// Runs inside the rendered page, from its injected source: window.ni, and fetch/XHR that find relative in-tree files
function niRuntime(d, joinPath) {
  const has = (p) => p !== null && Object.prototype.hasOwnProperty.call(d.tree, p);
  const url = (path) => {
    const s = String(path);
    if (/^(?:[a-z][a-z0-9+.-]*:|[/#?])/i.test(s)) return null;
    const p = joinPath(d.path, s.split(/[?#]/)[0]);
    return has(p) ? '/content/' + d.tree[p] : null;
  };
  window.ni = { root: d.root, commit: d.commit, version: d.version, path: d.path, tree: d.tree, url };
  const fetch0 = window.fetch;
  if (fetch0) {
    window.fetch = function (input, init) {
      return fetch0.call(this, (typeof input === 'string' && url(input)) || input, init);
    };
  }
  const open0 = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, u, ...rest) {
    return open0.call(this, method, (typeof u === 'string' && url(u)) || u, ...rest);
  };
}

const URL_ATTRS = [
  ['a,area,link', 'href'],
  ['img,script,iframe,frame,source,video,audio,track,embed,input', 'src'],
  ['video', 'poster'],
  ['object', 'data'],
  ['form', 'action'],
  ['body,table,td,th', 'background'],
  ['image,use', 'href'],
  ['image,use', 'xlink:href'],
];

// Stylesheet links to in-tree CSS become <style> (same place, same media), with URLs relative to the CSS file
async function inlineStyles(doc, from, site, getText) {
  const links = [...doc.querySelectorAll('link[href]')].filter((l) => /(^|\s)stylesheet(\s|$)/i.test(l.rel));
  await Promise.all(links.map(async (link) => {
    const t = treeTarget(link.getAttribute('href'), from, site);
    if (!t) return;
    const css = await getText(site.tree[t.path]).catch(() => null);
    if (css === null) return; // the generic rewrite still points the link at /content/<id>
    const style = doc.createElement('style');
    if (link.media) style.media = link.media;
    style.textContent = rewriteCss(css, (u) => resolveUrl(u, t.path, site, true));
    link.replaceWith(style);
  }));
}

/**
 * A page's HTML rewritten for the gateway (DOMParser, so browser only).
 * @param {string} html
 * @param {{ root: string, commit: string, version: number|null, path: string, tree: object, pin: object }} site
 * @param {(id: string) => Promise<string>} getText reads /content/<id>
 * @returns {Promise<string>}
 */
export async function renderPage(html, site, getText) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const from = site.path;
  const fix = (u) => resolveUrl(u, from, site);
  await inlineStyles(doc, from, site, getText);
  for (const [sel, attr] of URL_ATTRS) {
    for (const el of doc.querySelectorAll(sel)) {
      const v = el.getAttribute(attr);
      const r = v === null ? null : fix(v);
      if (r !== null) el.setAttribute(attr, r);
    }
  }
  for (const el of doc.querySelectorAll('img[srcset],source[srcset]')) {
    el.setAttribute('srcset', rewriteSrcset(el.getAttribute('srcset'), fix));
  }
  for (const el of doc.querySelectorAll('meta[http-equiv="refresh" i][content]')) {
    el.content = el.content.replace(/^(\s*\d*\s*[;,]\s*url\s*=\s*)(['"]?)(.*?)\2\s*$/i,
      (m, head, q, u) => head + q + (fix(u) ?? u) + q);
  }
  const css = (u) => resolveUrl(u, from, site, true);
  for (const el of doc.querySelectorAll('style')) el.textContent = rewriteCss(el.textContent, css);
  for (const el of doc.querySelectorAll('[style]')) el.setAttribute('style', rewriteCss(el.getAttribute('style'), css));
  inject(doc, site);
  const doctype = doc.doctype ? new XMLSerializer().serializeToString(doc.doctype) + '\n' : '';
  return doctype + doc.documentElement.outerHTML;
}

// window.ni and the fetch shim before the page's first script; an import map for module scripts' relative imports
function inject(doc, site) {
  const { root, commit, version, path, tree } = site;
  const json = (v) => JSON.stringify(v).replace(/</g, '\\u003c');
  const first = doc.querySelector('script');
  const add = (el) => (first ? first.before(el) : doc.head.append(el));
  const script = doc.createElement('script');
  script.textContent = `(${niRuntime})(${json({ root, commit, version, path, tree })}, ${joinPath});`;
  add(script);
  const modules = Object.keys(tree).filter((p) => /\.(m?js|json)$/.test(p));
  if (modules.length && doc.querySelector('script[type="module" i]') && !doc.querySelector('script[type=importmap]')) {
    const map = doc.createElement('script');
    map.type = 'importmap';
    const imports = Object.fromEntries(modules.map((p) => [`/content/${p}`, `/content/${tree[p]}`]));
    map.textContent = json({ imports });
    add(map);
  }
}

// --- the router ---

/** A page in the router's own look (shell.html's gray box). */
export function retroPage(style, title, body) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>${style}</style></head>
<body><div class="box"><div class="bar">${esc(title)}</div><div class="in">${body}</div></div></body></html>`;
}

/** A list of links to tree paths: pages through the router, other files at /content. */
export function listing(site, paths) {
  const href = (p) => (isHtml(p) ? pageUrl(site.pin, p) : `/content/${site.tree[p]}`);
  return `<ul>${paths.map((p) => `<li><a href="${esc(href(p))}">${esc(p)}</a></li>`).join('')}</ul>`;
}

function write(html) {
  document.open();
  document.write(html);
  document.close();
}

// document.write doesn't scroll to the URL's fragment; do it once the page is in
function scrollToHash() {
  const id = decodeURIComponent(location.hash.slice(1));
  if (id) (document.getElementById(id) ?? document.getElementsByName(id)[0])?.scrollIntoView();
}

/** Route the current URL: find the version, then render the file, a listing, or a message. Never a blank page. */
export async function start() {
  const style = document.getElementById('ni-style')?.textContent ?? '';
  const say = (title, body) => write(retroPage(style, title, body));
  try {
    const nested = () => say('Router in a router', '<p>This version is itself a router; nothing to show.</p>');
    if (window.niRouted) return nested();
    const own = OWN_ID_RE.exec(location.pathname);
    if (!own) return say('No site here', '<p>Open this through an ord gateway: <code>/content/&lt;id&gt;</code></p>');
    const root = own[1];
    const pin = readPin(location.search);
    if (pin === null) return say('Bad version', '<p>Use <code>?v=&lt;n&gt;</code> or <code>?h=&lt;n&gt;</code>.</p>');
    const bucket = Math.floor(Date.now() / CACHE_BUCKET_MS);
    const gatewayFetch = (url) => fetch(url.startsWith('/r/children/') ? `${url}?cb=${bucket}` : url);
    const commit = await fetchVersion(root, pin, { base: '', fetch: gatewayFetch });
    if (!commit && !pin.v && !pin.h) {
      return say('No versions yet', `<p>This site has no versions yet. Its holder publishes one with:</p>
<pre>noshi site publish &lt;dir&gt;</pre><p><small>Site root: <code>${esc(root)}</code></small></p>`);
    }
    if (!commit) return say('No such version', `<p>That version doesn't exist. <a href="?">See the newest</a>.</p>`);

    const tree = {};
    for (const [p, ref] of Object.entries(commit.op.tree)) tree[p] = resolveRef(ref, commit.id);
    const path = readPath(location.search);
    const site = { root, commit: commit.id, version: commit.number, path, tree, pin };
    const pages = Object.keys(tree).filter(isHtml);
    const id = filePath(commit.op, commit.id, path);
    if (!id) {
      const folder = path.endsWith('index.html') ? path.slice(0, -'index.html'.length) : null;
      const inside = folder === null ? [] : Object.keys(tree).filter((p) => p.startsWith(folder));
      if (inside.length) return say(`Index of /${folder}`, listing(site, inside));
      return say('404 Not Found', `<p>The file <code>${esc(path)}</code> is not in this version of the site.</p>
${pages.length ? `<p>Pages here:</p>${listing(site, pages)}` : ''}`);
    }
    if (!isHtml(path)) return location.replace(`/content/${id}`);

    const getText = async (fileId) => {
      const res = await fetch(`/content/${fileId}`);
      if (!res.ok) throw new Error(`GET /content/${fileId}: HTTP ${res.status}`);
      return res.text();
    };
    const html = await getText(id);
    if (ROUTER_RE.test(html)) return nested();
    const out = await renderPage(html, site, getText);
    window.niRouted = { root, commit: commit.id, version: commit.number, path };
    write(out);
    scrollToHash();
  } catch (err) {
    const hint = '<p><small>Does this gateway serve /r/children?</small></p>';
    say('Could not load this site', `<p>${esc(err?.message ?? err)}</p>${hint}`);
  }
}
