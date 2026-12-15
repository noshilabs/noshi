// ni-share-og — server-side custom Open Graph / Twitter Card metadata and dynamic 1200x630 PNG share cards
// for shared Litecoin websites at https://app.noshi.cc/s/<who> and https://app.noshi.cc/og/site/<who>.png.
// Prefer author metadata, then a large landscape image from the site, then a typeset title.
import { execFile } from 'node:child_process';
import http from 'node:http';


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

export function buildSiteCardSvg({ title, who }) {
  const lines = wrapLines(title || who, 26, 2);
  const size = Math.min(102, Math.floor(1000 / Math.max(1, ...lines.map(l => l.length))));
  const text = lines.map((line, i) => {
    const y = 315 + (i - (lines.length - 1) / 2) * size * 1.2 + size * .34;
    return `<text x="600" y="${y}">${escapeHtml(line)}</text>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
    <rect width="1200" height="630" fill="white"/>
    <g fill="#111" text-anchor="middle" font-family="DejaVu Sans,sans-serif" font-size="${size}" font-weight="bold">${text}</g>
  </svg>`;
}

// Prefer landscape photos from this site. No third-party fetches.
export function siteCover(html, who) {
  let best = null, score = Infinity;
  for (const [tag] of html.matchAll(/<img\b[^>]*>/gi)) {
    const attrs = new Map();
    for (const [, key, a, b, c] of tag.matchAll(/\s(src|width|height)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi))
      attrs.set(key.toLowerCase(), a ?? b ?? c);
    const src = attrs.get('src') || '';
    const w = Number(attrs.get('width')), h = Number(attrs.get('height'));
    // Prefer a sized photo. A plain illustration with no dimensions is a last resort.
    const unsized = !attrs.has('width') && !attrs.has('height');
    if (!unsized && !(w >= 600 && h >= 300 && w/h >= 1.25 && w/h <= 2.3)) continue;
    if (!/^\.?\/?[\w./-]+\.(png|jpe?g|webp)$/i.test(src)) continue;
    const url = resolveSiteImage(src, who);
    if (/(?:^|[\/_.-])(?:icon|logo|avatar|spacer|pixel|badge|sprite|tracking)(?:[\/_.-]|$)/i.test(src)) continue;
    const diff = unsized ? 2 : Math.abs(w/h - 1200/630) + 80/w;
    if (url && diff < score) { best = url; score = diff; }
  }
  return best;
}

export function pageMeta(html, who) {
  const meta = extractHtmlMeta(html);
  const title = meta.ogTitle || meta.title;
  return {
    title: /^loading(?:&hellip;|…|\.{3})?$/i.test(title) ? '' : title,
    description: meta.ogDescription || meta.description,
    image: resolveSiteImage(meta.ogImage, who) || siteCover(html, who),
  };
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
    ...(image.startsWith(PUBLIC_APP + '/og/site/') ? [
      '<meta property="og:image:type" content="image/png" />',
      '<meta property="og:image:width" content="1200" />',
      '<meta property="og:image:height" content="630" />',
    ] : []),
    `<meta property="og:image:alt" content="${safeTitle}" />`,
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:title" content="${safeTitle}" />`,
    `<meta name="twitter:description" content="${safeDesc}" />`,
    `<meta name="twitter:image" content="${safeImg}" />`,
    '<!-- /og -->',
  ].join('\n');

  // Vite emits ./assets/ links. A shared page is nested under /s/.
  let out = html.replace(/(\s(?:src|href)=["'])\.\/assets\//gi, '$1/assets/');
  out = out.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${safeTitle}</title>`);
  if (/<meta\s+name="description"[^>]*>/i.test(out)) {
    out = out.replace(/<meta\s+name="description"[^>]*>/i, () => `<meta name="description" content="${safeDesc}" />`);
  }
  if (/<!--\s*og\s*-->[\s\S]*?<!--\s*\/og\s*-->/i.test(out)) {
    out = out.replace(/<!--\s*og\s*-->[\s\S]*?<!--\s*\/og\s*-->/i, () => block);
  } else {
    out = out.replace(/<\/head>/i, () => `${block}\n</head>`);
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
  let title = INSCRIPTION_RE.test(who) ? 'Litecoin inscription' : who;
  let description = '';
  let image = fallbackImg;

  if (INSCRIPTION_RE.test(who)) {
    const info = await fetchBounded(`${MIRROR_URL}/r/inscription/${who}`, { accept: 'application/json', maxBytes: 8192 });
    let ct = '';
    if (info) {
      try {
        const parsed = JSON.parse(info.text);
        ct = String(parsed.content_type || '');
      } catch { /* ignore */ }
    }
    if (/^image\/(?:png|jpeg|webp|gif)/i.test(ct)) {
      title = who.length > 20 ? `${who.slice(0, 12)}…${who.slice(-6)}` : who;
      description = `${ct} inscribed on litecoin.`;
      image = `${PUBLIC_INDEX}/content/${who}`;
    } else if (/^text\/html/i.test(ct)) {
      // A site root serves the loader. /ni/ resolves its current index.html.
      const routed = await fetchBounded(`${MIRROR_URL}/ni/${who}/`);
      const page = routed && /^text\/html/i.test(routed.contentType)
        ? routed : await fetchBounded(`${MIRROR_URL}/content/${who}`);
      if (page) {
        const meta = pageMeta(page.text, who);
        title = meta.title || title;
        description = meta.description || description;
        image = meta.image || image;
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
        const meta = pageMeta(page.text, who);
        title = meta.title || title;
        description = meta.description || description;
        image = meta.image || image;
      }
    } else if (typeof records.avatar === 'string' && INSCRIPTION_RE.test(records.avatar)) {
      image = `${PUBLIC_INDEX}/content/${records.avatar}`;
    }
  }

  const resolved = { who, title, description, image, url: `${PUBLIC_APP}/s/${encodeURIComponent(who)}` };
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
