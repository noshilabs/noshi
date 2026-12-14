// ni-share-og — server-side custom Open Graph / Twitter Card metadata and dynamic 1200x630 PNG share cards
// for shared Litecoin websites at https://app.noshi.cc/s/<who> and https://app.noshi.cc/og/site/<who>.png.
// Honors the site author's own <meta property="og:*"> / <meta name="description"> / <title> tags first,
// resolving relative images inside their site to public index.noshi.cc URLs, and falls back to a bespoke
// dark studio PNG card with the site's name, title, and description.

import { execFile } from 'node:child_process';
import http from 'node:http';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const PORT = Number(process.env.OG_PORT || 8097);
const HOST = process.env.OG_HOST || '0.0.0.0';
const MIRROR_URL = (process.env.OG_MIRROR_URL || 'http://ni-ord-ltc-ni:8080').replace(/\/+$/, '');
const PUBLIC_INDEX = (process.env.OG_PUBLIC_INDEX || 'https://index.noshi.cc').replace(/\/+$/, '');
const PUBLIC_APP = (process.env.OG_PUBLIC_APP || 'https://app.noshi.cc').replace(/\/+$/, '');
const APP_HTML_URL = process.env.OG_APP_HTML_URL || 'http://ni-web-app/index.html';

const MAX_HTML_BYTES = 65_536;
const FETCH_TIMEOUT_MS = 2_500;
const CACHE_TTL_MS = 5 * 60_000;
const CACHE_MAX = 200;

const INSCRIPTION_RE = /^[0-9a-f]{64}i\d+$/i;
const SAFE_WHO_RE = /^[a-z0-9._-]{1,128}$/i;

const N_PATH =
  'M30 0 L90 0 A30 30 0 0 0 120 -30 L120 -436 A50 50 0 0 1 170 -486 L430 -486 ' +
  'A50 50 0 0 1 480 -436 L480 -30 A30 30 0 0 0 510 0 L570 0 A30 30 0 0 0 600 -30 ' +
  'L600 -436 A170 170 0 0 0 430 -606 L170 -606 A170 170 0 0 0 0 -436 L0 -30 A30 30 0 0 0 30 0 Z';

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function decodeEntities(str) {
  return String(str ?? '')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    });
}

function cleanText(str, max) {
  const s = decodeEntities(str).replace(/\s+/g, ' ').trim();
  if (!s) return '';
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

/** Extracts custom author metadata from an on-chain website's HTML head. */
export function extractHtmlMeta(html) {
  const headMatch = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(html);
  const scope = headMatch ? headMatch[1] : html.slice(0, 16_384);

  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(scope);
  const title = titleMatch ? cleanText(titleMatch[1], 110) : '';

  const metas = new Map();
  const metaRe = /<meta\b([^>]+)>/gi;
  let m;
  while ((m = metaRe.exec(scope)) !== null) {
    const attrs = m[1];
    const keyMatch = /\b(?:property|name)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(attrs);
    const valMatch = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    if (!keyMatch || !valMatch) continue;
    const key = (keyMatch[1] ?? keyMatch[2] ?? keyMatch[3] ?? '').trim().toLowerCase();
    const val = valMatch[1] ?? valMatch[2] ?? valMatch[3] ?? '';
    if (key && val && !metas.has(key)) metas.set(key, val);
  }

  return {
    ogTitle: cleanText(metas.get('og:title') ?? metas.get('twitter:title') ?? '', 110),
    title,
    ogDescription: cleanText(metas.get('og:description') ?? metas.get('twitter:description') ?? '', 220),
    description: cleanText(metas.get('description') ?? '', 220),
    ogImage: (metas.get('og:image') ?? metas.get('twitter:image') ?? '').trim(),
  };
}

/** Resolves an author's custom og:image value into a safe public HTTPS URL, or null if invalid/unsafe. */
export function resolveSiteImage(raw, who, publicIndex = PUBLIC_INDEX) {
  if (!raw) return null;
  const val = decodeEntities(raw).trim();
  if (!val || val.length > 512) return null;
  if (/^https:\/\//i.test(val)) return val;
  if (val.startsWith('/content/')) {
    const id = val.slice('/content/'.length);
    return INSCRIPTION_RE.test(id) ? `${publicIndex}/content/${id}` : null;
  }
  if (/^(?:data:|javascript:|http:|\/\/)/i.test(val)) return null;
  // Relative image path inside the user's on-chain site (e.g. "img/cover.png" or "./og.png")
  const rel = val.replace(/^\.?\//, '');
  if (!rel || rel.includes('..') || !/^[a-z0-9/._-]+$/i.test(rel)) return null;
  return `${publicIndex}/ni/${encodeURIComponent(who)}/${rel}`;
}

export function wrapLines(text, maxChars, maxLines) {
  const words = String(text ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (next.length <= maxChars) {
      cur = next;
    } else {
      if (cur) lines.push(cur);
      cur = w.length > maxChars ? `${w.slice(0, maxChars - 1)}…` : w;
      if (lines.length === maxLines - 1) {
        // Fill remaining words onto last line with ellipsis if needed
        const rest = words.slice(words.indexOf(w)).join(' ');
        lines.push(rest.length > maxChars ? `${rest.slice(0, maxChars - 1).trimEnd()}…` : rest);
        return lines;
      }
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  return lines;
}

export function buildSiteCardSvg({ who, title, description, badge, publicApp = PUBLIC_APP }) {
  const headline = wrapLines(title || who, 26, 2);
  const sub = cleanText(description || 'on-chain website on litecoin', 62);
  const line1 = headline[0] ?? who;
  const line2 = headline[1] ?? '';
  const cleanHost = publicApp.replace(/^https?:\/\//, '');
  const sharePath = `${cleanHost}/s/${who}`.slice(0, 46);

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <radialGradient id="glow" cx="12%" cy="14%" r="72%">
      <stop offset="0%" stop-color="#1c1e24" stop-opacity="0.72"/>
      <stop offset="100%" stop-color="#0b0c0e" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1200" height="630" fill="#0b0c0e"/>
  <rect width="1200" height="630" fill="url(#glow)"/>

  <g transform="translate(92, 84)">
    <rect x="0" y="0" width="88" height="88" rx="20" fill="#f3f3f1"/>
    <g transform="translate(20, 68) scale(0.081)">
      <path d="${N_PATH}" fill="#0b0c0e"/>
    </g>
    <text x="114" y="61" fill="#f3f3f1" font-family="Inter, DejaVu Sans, Helvetica, sans-serif" font-size="44" font-weight="700" letter-spacing="-1.2">noshi<tspan dx="16" fill="#84868c" font-weight="400">${escapeHtml(who.slice(0, 34))}</tspan></text>
  </g>

  <text x="92" y="${line2 ? 302 : 340}" fill="#f3f3f1" font-family="Inter, DejaVu Sans, Helvetica, sans-serif" font-size="62" font-weight="600" letter-spacing="-1.8">${escapeHtml(line1)}</text>
  ${line2 ? `<text x="92" y="378" fill="#d4d5d8" font-family="Inter, DejaVu Sans, Helvetica, sans-serif" font-size="62" font-weight="600" letter-spacing="-1.8">${escapeHtml(line2)}</text>` : ''}
  <text x="92" y="${line2 ? 438 : 408}" fill="#8e9096" font-family="Inter, DejaVu Sans, Helvetica, sans-serif" font-size="28" font-weight="400">${escapeHtml(sub)}</text>

  <line x1="92" y1="494" x2="1108" y2="494" stroke="#ffffff" stroke-opacity="0.09" stroke-width="1"/>
  <text x="92" y="544" fill="#d8d8d5" font-family="Inter, DejaVu Sans, Helvetica, sans-serif" font-size="23" font-weight="500">${escapeHtml(badge || 'litecoin · on-chain site')}</text>
  <text x="1108" y="544" text-anchor="end" fill="#7c7e85" font-family="DejaVu Sans Mono, Menlo, monospace" font-size="21" font-weight="500">${escapeHtml(sharePath)}</text>
</svg>`;
}

export function injectOgTags(html, { title, description, url, image, siteName = 'noshi' }) {
  const safeTitle = escapeHtml(title);
  const safeDesc = escapeHtml(description);
  const safeUrl = escapeHtml(url);
  const safeImg = escapeHtml(image);
  const safeSite = escapeHtml(siteName);

  const block = [
    '<!-- og -->',
    `<meta property="og:site_name" content="${safeSite}" />`,
    '<meta property="og:type" content="website" />',
    `<meta property="og:url" content="${safeUrl}" />`,
    `<meta property="og:title" content="${safeTitle}" />`,
    `<meta property="og:description" content="${safeDesc}" />`,
    `<meta property="og:image" content="${safeImg}" />`,
    '<meta property="og:image:type" content="image/png" />',
    '<meta property="og:image:width" content="1200" />',
    '<meta property="og:image:height" content="630" />',
    `<meta property="og:image:alt" content="${safeTitle}" />`,
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:title" content="${safeTitle}" />`,
    `<meta name="twitter:description" content="${safeDesc}" />`,
    `<meta name="twitter:image" content="${safeImg}" />`,
    '<!-- /og -->',
  ].join('\n');

  let out = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`);
  if (/<meta\s+name="description"[^>]*>/i.test(out)) {
    out = out.replace(/<meta\s+name="description"[^>]*>/i, `<meta name="description" content="${safeDesc}" />`);
  }
  if (/<!--\s*og\s*-->[\s\S]*?<!--\s*\/og\s*-->/i.test(out)) {
    out = out.replace(/<!--\s*og\s*-->[\s\S]*?<!--\s*\/og\s*-->/i, block);
  } else {
    out = out.replace(/<\/head>/i, `${block}\n</head>`);
  }
  return out;
}

async function fetchBounded(url, { accept = '*/*', maxBytes = MAX_HTML_BYTES } = {}) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers: { Accept: accept }, signal: ac.signal });
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') || '';
    const reader = res.body?.getReader();
    if (!reader) return { contentType, text: '' };
    const chunks = [];
    let total = 0;
    while (total < maxBytes) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
    try { await reader.cancel(); } catch { /* noop */ }
    const buf = Buffer.concat(chunks, Math.min(total, maxBytes));
    return { contentType, text: buf.toString('utf8') };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const metaCache = new Map();
const pngCache = new Map();

function cacheSet(map, key, value) {
  if (map.size >= CACHE_MAX) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, { value, at: Date.now() });
}

function cacheGet(map, key) {
  const hit = map.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    map.delete(key);
    return null;
  }
  return hit.value;
}

async function resolveSiteMeta(who) {
  const cached = cacheGet(metaCache, who);
  if (cached) return cached;

  const fallbackImg = `${PUBLIC_APP}/og/site/${encodeURIComponent(who)}.png`;
  let title = who;
  let description = `on-chain on litecoin · open in noshi.`;
  let image = fallbackImg;
  let badge = 'litecoin · on-chain site';

  if (INSCRIPTION_RE.test(who)) {
    const info = await fetchBounded(`${MIRROR_URL}/r/inscription/${who}`, { accept: 'application/json', maxBytes: 8192 });
    let ct = '';
    if (info) {
      try {
        const parsed = JSON.parse(info.text);
        ct = String(parsed.content_type || '');
        if (parsed.number !== undefined) badge = `inscription #${parsed.number}`;
      } catch { /* ignore */ }
    }
    if (/^image\/(?:png|jpeg|webp|gif)/i.test(ct)) {
      title = who.length > 20 ? `${who.slice(0, 12)}…${who.slice(-6)}` : who;
      description = `${ct} inscribed on litecoin.`;
      image = `${PUBLIC_INDEX}/content/${who}`;
    } else if (/^text\/html/i.test(ct)) {
      const page = await fetchBounded(`${MIRROR_URL}/content/${who}`);
      if (page) {
        const meta = extractHtmlMeta(page.text);
        title = meta.ogTitle || meta.title || title;
        description = meta.ogDescription || meta.description || description;
        const customImg = resolveSiteImage(meta.ogImage, who);
        if (customImg) image = customImg;
      }
    }
  } else {
    const nameRes = await fetchBounded(`${MIRROR_URL}/ni/api/name/${encodeURIComponent(who)}`, {
      accept: 'application/json',
      maxBytes: 16_384,
    });
    let records = {};
    let hasSite = false;
    if (nameRes) {
      try {
        const data = JSON.parse(nameRes.text);
        records = (data && typeof data.records === 'object' && data.records) || {};
        hasSite = Boolean(data?.site);
        if (data?.name) title = String(data.name);
        if (typeof records.title === 'string' && records.title.trim()) title = cleanText(records.title, 110);
        if (typeof records.description === 'string' && records.description.trim()) {
          description = cleanText(records.description, 220);
        }
      } catch { /* ignore */ }
    }
    if (hasSite) {
      const page = await fetchBounded(`${MIRROR_URL}/ni/${encodeURIComponent(who)}/`);
      if (page && /text\/html/i.test(page.contentType)) {
        const meta = extractHtmlMeta(page.text);
        if (meta.ogTitle || meta.title) title = meta.ogTitle || meta.title;
        if (meta.ogDescription || meta.description) description = meta.ogDescription || meta.description;
        const customImg = resolveSiteImage(meta.ogImage, who);
        if (customImg) image = customImg;
      }
    } else if (typeof records.avatar === 'string' && INSCRIPTION_RE.test(records.avatar)) {
      image = `${PUBLIC_INDEX}/content/${records.avatar}`;
      badge = 'litecoin · on-chain name';
    } else {
      badge = 'litecoin · on-chain name';
    }
  }

  const resolved = { who, title, description, image, badge, url: `${PUBLIC_APP}/s/${encodeURIComponent(who)}` };
  cacheSet(metaCache, who, resolved);
  return resolved;
}

let cachedIndexHtml = null;
let cachedIndexAt = 0;

async function getAppIndexHtml() {
  if (cachedIndexHtml && Date.now() - cachedIndexAt < 60_000) return cachedIndexHtml;
  const res = await fetchBounded(APP_HTML_URL, { maxBytes: 131_072 });
  if (res?.text) {
    cachedIndexHtml = res.text;
    cachedIndexAt = Date.now();
    return cachedIndexHtml;
  }
  return (
    cachedIndexHtml ||
    '<!doctype html><html><head><meta charset="utf-8"><title>noshi</title><!-- og --><!-- /og --></head><body><div id="root"></div></body></html>'
  );
}

async function renderCardPng(meta) {
  const cached = cacheGet(pngCache, meta.who);
  if (cached) return cached;
  const svg = buildSiteCardSvg(meta);
  const { stdout } = await new Promise((resolve, reject) => {
    const child = execFile('rsvg-convert', ['-w', '1200', '-h', '630', '-f', 'png'], { encoding: 'buffer', maxBuffer: 2 * 1024 * 1024 }, (err, out) => {
      if (err) reject(err);
      else resolve({ stdout: out });
    });
    child.stdin.end(svg);
  });
  cacheSet(pngCache, meta.who, stdout);
  return stdout;
}

export function createServer() {
  return http.createServer(async (req, res) => {
    const u = new URL(req.url || '/', 'http://localhost');
    if (u.pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('ok');
      return;
    }

    const siteMatch = /^\/s\/([^/]+)\/?$/.exec(u.pathname);
    if (siteMatch) {
      let who;
      try { who = decodeURIComponent(siteMatch[1]); } catch { who = ''; }
      if (!SAFE_WHO_RE.test(who)) {
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        res.end('invalid site name');
        return;
      }
      const [meta, html] = await Promise.all([resolveSiteMeta(who), getAppIndexHtml()]);
      const body = injectOgTags(html, meta);
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=60',
      });
      res.end(body);
      return;
    }

    const cardMatch = /^\/og\/site\/([^/]+)\.png$/.exec(u.pathname);
    if (cardMatch) {
      let who;
      try { who = decodeURIComponent(cardMatch[1]); } catch { who = ''; }
      if (!SAFE_WHO_RE.test(who)) {
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        res.end('invalid site name');
        return;
      }
      try {
        const meta = await resolveSiteMeta(who);
        const png = await renderCardPng(meta);
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Cache-Control': 'public, max-age=300',
        });
        res.end(png);
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('card render failed');
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  createServer().listen(PORT, HOST, () => {
    console.log(`ni-share-og listening on ${HOST}:${PORT}`);
  });
}
