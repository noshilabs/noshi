// ni-indexer — the /ni/* gateway (node:http, no framework). JSON under /ni/api/, and files under /ni/<name or root>,
// streamed from ord's /content so a site's relative links work (PROTOCOL.md, Resolution).
//
//   GET /ni/api/status | name/<name> | site/<root>[?v=n|?h=height] | ring/<ring> | owner/<address>
//   GET /ni/api/guestbook/<name or root>[?limit=&before=<sign>] | new[?limit=&before=<id or height>]
//       | rings[?limit=&before=<ring>] | site/<root>/rings | random[?not=<names or roots>] | search?q=<words>[&limit=]
//       | hits/<name or root>
//   POST /ni/api/hits/<name or root>                 one visit, from the app when its user opts in (hits.js); not
//                                                    from a page of another origin
//   GET /ni/<name or root>[@n|@h<height>]/<path>     /ni/<x> without the slash → 301 to /ni/<x>/
//   GET /ni/ring/<ring>/next|prev|random?from=<name or root>   302 to a member's site; /list, its sites
//   GET /ni/random                                   302 to a random site
//   GET /r/ni/name/<name>, /r/ni/site/<root>[?v=n|?h=height], /r/ni/guestbook/…, /r/ni/hits/…   the same JSON,
//       for inscribed pages
//
// A ring is its id or its inscription number (<ring> above).
//
// A missing name or page is a 404 that says why (pages.js). With --sites-domain, each name's site has its own host as
// well (hosts.js); visits are counted unless --no-hits (hits.js). The same answers as our ord fork's gateway.

import http from 'node:http';
import { parsePin, normalizeName, hostName as hostNameOf } from 'ni-protocol';
import { makeBrowser, BadCursor } from './browse.js';
import { requestHost } from './hosts.js';
import { missing as missingPage, page, ringList, FRAME_HTML, FRAME_CSS, FRAME_JS } from './pages.js';
import { searchWords } from './text.js';

// ord's content headers that the gateway passes on (CSP separately: there are two)
const COPIED = ['content-type', 'content-encoding', 'content-length', 'cache-control'];
/** A site host's pages may load anything from their own origin, and nothing from any other. */
const SITE_HOST_CSP = "default-src 'self' 'unsafe-eval' 'unsafe-inline' data: blob:";
/** A site host's /content/ and /r/: whatever they serve runs in an empty origin of its own, so an inscription can't
 * read or write the site's storage. Scripts, forms, popups and dialogs still work, and fetches go out as from no
 * origin (ord answers them to any). */
export const SANDBOX_CSP = 'sandbox allow-scripts allow-forms allow-popups allow-modals';
// What a page in that empty origin may load: the host's own /content/ and /r/, named in full. ord's policies say
// 'self' and *:*/r/, which a browser can't match without an origin of the page's own (WebKit blocks them).
const recursionCsp = (origin) =>
  `default-src ${origin}/content/ ${origin}/r/ 'unsafe-eval' 'unsafe-inline' data: blob:`;
/** Entries of a list answer by default and at most (guestbooks, the feed, the rings); search hits of each kind; names
 * and roots random may skip. */
const LIMIT = 100;
const MAX_LIMIT = 1000;
const SEARCH_LIMIT = 20;
const MAX_SEARCH_LIMIT = 100;
const MAX_NOT = 100;
const NI_OFF = 'NI is off on this server';

/**
 * ord's CSP lets a page load /content/ and /r/ only (plus 'self' in its first policy). Pages served here load their
 * own files from /ni/, so every `<source>/content/` gets a `<source>/ni/` beside it.
 * @param {string} value one Content-Security-Policy header
 */
export function widenCsp(value) {
  return value.replace(/(\S+)\/content\//g, '$1/content/ $1/ni/');
}

// ord's Content-Security-Policy headers, each as sent
function cspOf(raw) {
  const out = [];
  for (let i = 0; i < raw.length; i += 2) {
    if (raw[i].toLowerCase() === 'content-security-policy') out.push(raw[i + 1]);
  }
  return out;
}

const cspHeaders = (raw) => cspOf(raw).map(widenCsp);

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
  res.end(res.req.method === 'HEAD' ? undefined : text);
}

const apiError = (res, status, error) => sendJson(res, status, { error });

function sendHtml(res, status, html) {
  res.writeHead(status, { 'Content-Type': 'text/html;charset=utf-8', 'Content-Length': Buffer.byteLength(html),
    'Cache-Control': 'no-store' });
  res.end(res.req.method === 'HEAD' ? undefined : html);
}

const notFound = (res) => sendHtml(res, 404, missingPage({ kind: 'unknown' }, '', {}, '', '/', null));

function redirect(res, location) {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store', 'Content-Length': 0 });
  res.end();
}

function sendText(res, type, body) {
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'public, max-age=300', 'Content-Security-Policy': "default-src 'self'; frame-src 'self'" });
  res.end(res.req.method === 'HEAD' ? undefined : body);
}

// ?limit= between 1 and max, `fallback` without one; null when malformed
function limitOf(params, fallback, max) {
  if (!params.has('limit')) return fallback;
  const raw = params.get('limit');
  const n = /^[0-9]+$/.test(raw) ? Number(raw) : NaN;
  return n >= 1 && n <= max ? n : null;
}

const notList = (params) => (params.get('not') ?? '').split(',').filter(Boolean).slice(0, MAX_NOT);

function decode(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

// ?v=n or ?h=height for the site API: {} without one, null when malformed
function queryPin(params) {
  for (const key of ['v', 'h']) {
    if (!params.has(key)) continue;
    const pin = parsePin(`?${key}=${params.get(key)}`);
    return Object.keys(pin).length ? pin : null;
  }
  return {};
}

/**
 * The gateway's request handler.
 * @param {object} deps
 * @param {object} deps.db an index from openDb
 * @param {object} deps.ord a client from makeOrd
 * @param {object} deps.resolver makeResolver's
 * @param {string} deps.chain
 * @param {number} deps.start
 * @param {object} [deps.browser] makeBrowser's (made here without one)
 * @param {object|null} [deps.hits] makeHits's, or null to count nothing
 * @param {object|null} [deps.sites] parseSitesDomain's, or null for no site hosts
 * @param {boolean} [deps.trustProxy] a visitor's address is the last X-Forwarded-For entry (behind our own proxy)
 * @returns {(req: http.IncomingMessage, res: http.ServerResponse) => void}
 */
export function makeHandler({ db, ord, resolver, chain, start, browser = makeBrowser({ db, ord, resolver }), hits = null,
  sites = null, trustProxy = false }) {
  const tip = () => db.tip()?.height ?? null;

  function visitor(req) {
    const forwarded = trustProxy && String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1).trim();
    return forwarded || req.socket.remoteAddress || '';
  }

  // A view of a site's page counts when a browser navigated to it: never the app's fetches, scripts, prefetches or
  // crawlers that don't say they navigate, and only of a site with a version or a name pointing at it (PROTOCOL.md,
  // Visit counts)
  async function countVisit(req, site) {
    if (!hits || req.method !== 'GET') return;
    const dest = req.headers['sec-fetch-dest'];
    if (dest !== 'document' && dest !== 'iframe' && dest !== 'frame') return;
    if (String(req.headers['sec-purpose'] ?? '').includes('prefetch')) return;
    if (String(req.headers.purpose ?? '').includes('prefetch')) return;
    if (!(await browser.countable(site))) return;
    hits.count(site, visitor(req), String(req.headers['user-agent'] ?? ''));
  }

  // Whether a request comes from no page, or from a page of the mirror's own origin: its Origin, when it sends one,
  // is the host it was sent to
  function ownOrigin(req) {
    const origin = req.headers.origin;
    if (origin === undefined) return true;
    const at = origin.indexOf('://');
    const host = req.headers.host ?? req.headers[':authority'];
    return at >= 0 && host !== undefined && origin.slice(at + 3).toLowerCase() === String(host).toLowerCase();
  }

  async function hitsJson(res, text) {
    if (!hits) return apiError(res, 404, "this mirror doesn't count visits");
    const site = text && (await browser.siteOf(text));
    if (!site) return apiError(res, 404, 'no site with that name or root');
    const count = hits.get(site.root);
    return sendJson(res, 200, { site: site.root, name: site.name, ...count });
  }

  async function guestbookJson(res, arg, params) {
    const limit = limitOf(params, LIMIT, MAX_LIMIT);
    if (limit === null) return apiError(res, 400, 'limit is 1 to 1000');
    try {
      const r = arg && await browser.guestbook(arg, { limit, before: params.get('before') ?? undefined });
      return r ? sendJson(res, 200, r) : apiError(res, 404, 'no site with that name or root');
    } catch (err) {
      if (err instanceof BadCursor) return apiError(res, 400, err.message);
      throw err;
    }
  }

  // Where a ring's member lives: its site host when there is one, else its address on this mirror
  async function memberUrl(member) {
    return (sites && (await sites.nameUrl(member, '/'))) || `/ni/${member}/`;
  }

  async function api(req, res, route, arg, params) {
    switch (route) {
      case 'status': {
        if (arg !== undefined) return apiError(res, 404, 'not found');
        return sendJson(res, 200, { chain, start, height: db.tip()?.height ?? null,
          ord_height: await ord.blockheight(), ...db.counts() });
      }
      case 'guestbook':
        return guestbookJson(res, arg, params);
      case 'hits':
        return hitsJson(res, arg);
      case 'new': {
        if (arg !== undefined) return apiError(res, 404, 'not found');
        const limit = limitOf(params, LIMIT, MAX_LIMIT);
        if (limit === null) return apiError(res, 400, 'limit is 1 to 1000');
        try {
          return sendJson(res, 200, await browser.feed({ limit, before: params.get('before') ?? undefined }));
        } catch (err) {
          if (err instanceof BadCursor) return apiError(res, 400, err.message);
          throw err;
        }
      }
      case 'rings': {
        if (arg !== undefined) return apiError(res, 404, 'not found');
        const limit = limitOf(params, LIMIT, MAX_LIMIT);
        if (limit === null) return apiError(res, 400, 'limit is 1 to 1000');
        try {
          return sendJson(res, 200, browser.rings({ limit, before: params.get('before') ?? undefined }));
        } catch (err) {
          if (err instanceof BadCursor) return apiError(res, 400, err.message);
          throw err;
        }
      }
      case 'random': {
        if (arg !== undefined) return apiError(res, 404, 'not found');
        const r = await browser.random(notList(params));
        return r ? sendJson(res, 200, r) : apiError(res, 404, 'no site to visit yet');
      }
      case 'search': {
        if (arg !== undefined) return apiError(res, 404, 'not found');
        const q = searchWords(params.get('q') ?? '');
        if (q === null) return apiError(res, 400, 'q is 1 to 64 characters');
        const limit = limitOf(params, SEARCH_LIMIT, MAX_SEARCH_LIMIT);
        if (limit === null) return apiError(res, 400, 'limit is 1 to 100');
        return sendJson(res, 200, await browser.search(q, limit));
      }
      case 'name': {
        const r = arg && await resolver.name(arg);
        return r ? sendJson(res, 200, r) : apiError(res, 404, 'name not registered');
      }
      case 'site': {
        if (arg?.endsWith('/rings')) {
          const r = await browser.siteRings(arg.slice(0, -'/rings'.length));
          return r ? sendJson(res, 200, r) : apiError(res, 404, 'no site with that root');
        }
        const pin = queryPin(params);
        if (pin === null) return apiError(res, 400, 'bad pin: use ?v=<n> or ?h=<height>, from 1');
        const r = arg && await resolver.site(arg, pin);
        if (!r) return apiError(res, 404, 'no site with that root');
        if (r.error) return apiError(res, 404, r.error);
        const names = (await browser.nameSites()).bySite.get(r.root) ?? [];
        return sendJson(res, 200, { root: r.root, owner: r.owner, names, versions: r.versions, version: r.version });
      }
      case 'ring': {
        const r = arg && await browser.ring(arg);
        return r ? sendJson(res, 200, r) : apiError(res, 404, 'no ring with that id or number');
      }
      case 'owner': {
        try {
          const r = arg && await resolver.owner(arg);
          return r ? sendJson(res, 200, r) : apiError(res, 404, 'unknown address');
        } catch (err) {
          if (err.status === 400) return apiError(res, 400, 'not an address');
          throw err;
        }
      }
      default:
        return apiError(res, 404, 'not found');
    }
  }

  // Streams ord's /content/<id> back with its headers. A URL that may serve another file later (a name, HEAD) is
  // revalidated by ETag instead of inheriting ord's "immutable". On a site host, the page gets its own origin's CSP.
  function proxy(req, res, { id, immutable, site }, onSiteHost = false) {
    const etag = `W/"${id}"`;
    if (!immutable && req.headers['if-none-match'] === etag) {
      countVisit(req, site).catch(() => {});
      res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache' });
      return res.end();
    }
    const headers = {};
    if (req.headers['accept-encoding']) headers['Accept-Encoding'] = req.headers['accept-encoding'];
    return ord.request(`/content/${id}`, { method: req.method, headers }).then((up) => {
      const out = { Vary: 'Accept-Encoding' };
      for (const h of COPIED) if (up.headers[h] !== undefined) out[h] = up.headers[h];
      const csp = onSiteHost ? [SITE_HOST_CSP] : cspHeaders(up.rawHeaders);
      if (csp.length) out['content-security-policy'] = csp;
      if (up.statusCode === 200 && !immutable) Object.assign(out, { 'cache-control': 'no-cache', ETag: etag });
      if (up.statusCode === 200 && site) countVisit(req, site).catch(() => {});
      res.writeHead(up.statusCode, out);
      up.pipe(res);
      up.on('error', () => res.destroy());
    });
  }

  // Streams any of ord's paths back as it answers (a site host's /content/ and /r/), sandboxed into an empty origin
  // that may load the host's own /content/ and /r/
  function passOn(req, res, path, origin) {
    const headers = {};
    if (req.headers['accept-encoding']) headers['Accept-Encoding'] = req.headers['accept-encoding'];
    return ord.request(path, { method: req.method, headers }).then((up) => {
      const out = {};
      for (const h of COPIED) if (up.headers[h] !== undefined) out[h] = up.headers[h];
      out['content-security-policy'] = [recursionCsp(origin), SANDBOX_CSP];
      res.writeHead(up.statusCode, out);
      up.pipe(res);
      up.on('error', () => res.destroy());
    });
  }

  // The 404 page for /ni/<who>[@pin]/<path>: what the name or site is, and why it has nothing there
  async function missing(res, who, pin, path, home) {
    const why = await browser.missing(who, pin);
    return sendHtml(res, 404, missingPage(why, who, pin, path, home, tip()));
  }

  // /ni/<who>[@pin]/<path>; on a site host (`host`, its name) the site is served there, never redirected
  async function site(req, res, url, parts, host = null) {
    const [head, ...rest] = parts;
    const at = head.indexOf('@');
    const who = decode(at < 0 ? head : head.slice(0, at));
    const pin = at < 0 ? {} : parsePin(head.slice(at));
    if (who === null || (at >= 0 && Object.keys(pin).length === 0)) return notFound(res);
    if (rest.length === 0) {
      res.writeHead(301, { Location: `/ni/${head}/${url.search}`, 'Content-Length': 0 });
      return res.end();
    }
    // Paths are kept to characters that need no escaping, so the raw path is the tree's path
    const path = rest.join('/');
    // with site hosts, a name's newest version lives at its own host
    if (sites && host === null && at < 0 && normalizeName(who) !== null) {
      return redirect(res, await sites.nameUrl(who, `/${path}${url.search}`));
    }
    const file = resolver.file(who, pin, path);
    if (!file) return missing(res, who, pin, path, host === null ? `/ni/${who}/` : '/');
    return proxy(req, res, file, host !== null);
  }

  // /ni/ring/<id>/next|prev|random?from=<name or root>: a 302 to the member after `from`, before it, or any other
  // (the first or last without `from`), as webring.org's CGI did; /list, the ring's sites. Members are the sites in
  // the ring: it lists them, and their newest version lists it.
  async function ringLink(res, parts, params) {
    if (parts.length !== 2) return notFound(res);
    const [id, which] = [decode(parts[0]) ?? '', parts[1]];
    const r = await browser.ringLive(id);
    if (!r) {
      return sendHtml(res, 404, page('unknown', 'No such webring', 'No such webring',
        ["There's no webring with that id or number here."], tip()));
    }
    const { ring, live } = r;
    if (!live.length) {
      return sendHtml(res, 404, page('ring', ring.title, `The ${ring.title} webring has no sites yet.`,
        ['A site joins by listing the ring in its newest version, once the ring lists it.'], tip()));
    }
    const at = params.has('from') ? browser.ringPosition(live, params.get('from')) : -1;
    const n = live.length;
    let pick;
    if (which === 'next') pick = at < 0 ? 0 : (at + 1) % n;
    else if (which === 'prev') pick = at < 0 ? n - 1 : (at + n - 1) % n;
    else if (which === 'random') {
      if (at >= 0 && n > 1) {
        pick = Math.floor(Math.random() * (n - 1));
        if (pick >= at) pick++;
      } else {
        pick = Math.floor(Math.random() * n);
      }
    } else if (which === 'list') {
      const list = [];
      for (const s of live) list.push([await memberUrl(s.member), s.member]);
      return sendHtml(res, 200, ringList(ring.title, list, tip()));
    } else {
      return notFound(res);
    }
    return redirect(res, await memberUrl(live[pick].member));
  }

  // /ni/random[?not=<names or roots>]: a 302 to a random site that has a version and a name
  async function randomSite(res, params) {
    const r = await browser.random(notList(params));
    if (r) return redirect(res, await memberUrl(r.name));
    return sendHtml(res, 404, page('unknown', 'Nowhere to go yet', 'Nowhere to go yet',
      ['No site here has a name and a version yet.'], tip()));
  }

  // A request for a site host: the site's files from /, ord's recursion, the mirror's API and ring links, the frame
  // host page; another name's site at its own host. Resolves false when the request isn't for a site host.
  async function siteHostRequest(req, res, url) {
    if (!sites) return false;
    const label = sites.label(requestHost(req));
    if (label === null) return false;
    const path = url.pathname;
    if (path.startsWith('/content/') || path.startsWith('/r/')) {
      if (path.startsWith('/r/ni/')) return false;
      await passOn(req, res, path + url.search, sites.url(label, ''));
      return true;
    }
    if (path.startsWith('/ni/api/') || path.startsWith('/ni/ring/') || path === '/ni/random') return false;
    const frame = { '/.ni/frame': ['text/html;charset=utf-8', FRAME_HTML],
      '/.ni/frame.js': ['text/javascript;charset=utf-8', FRAME_JS], '/.ni/frame.css': ['text/css;charset=utf-8', FRAME_CSS] };
    const read = hostNameOf(label);
    const name = read?.name ?? (read?.hash ? await browser.hashedHost(label) : null);
    if (Object.hasOwn(frame, path)) {
      sendText(res, ...frame[path]);
    } else if (!name) {
      notFound(res);
    } else if (path.startsWith('/ni/')) {
      const [head, ...rest] = path.slice(4).split('/');
      const at = head.indexOf('@');
      const other = normalizeName(decode(at < 0 ? head : head.slice(0, at)) ?? '');
      if (other === name) await site(req, res, url, path.slice(4).split('/'), name);
      else if (other === null || at >= 0) notFound(res);
      else redirect(res, await sites.nameUrl(other, `/${rest.join('/')}${url.search}`));
    } else {
      await site(req, res, url, [name, ...path.slice(1).split('/')], name);
    }
    return true;
  }

  return function handle(req, res) {
    const url = new URL(req.url, 'http://ni.invalid');
    const parts = url.pathname.split('/').slice(1); // ['ni', …]
    const work = (async () => {
      const hit = req.method === 'POST' && parts[0] === 'ni' && parts[1] === 'api' && parts[2] === 'hits' &&
        parts.length === 4;
      if (req.method !== 'GET' && req.method !== 'HEAD' && !hit) {
        res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Length': 0 });
        return res.end();
      }
      if (await siteHostRequest(req, res, url)) return undefined;
      if (hit) {
        // one visit, reported by the app when its user opts in: counted by the same rules as a browser's, and never
        // from a page of another origin
        if (hits && !ownOrigin(req)) {
          return apiError(res, 403, 'only the app and this mirror\'s own pages report visits');
        }
        const site = hits && (await browser.siteOf(decode(parts[3]) ?? ''));
        if (site && (await browser.countable(site.root))) {
          hits.count(site.root, visitor(req), String(req.headers['user-agent'] ?? ''));
        }
        return hitsJson(res, decode(parts[3]) ?? '');
      }
      if (parts[0] === 'r' && parts[1] === 'ni' && parts.length === 4) {
        const arg = decode(parts[3]) ?? '';
        if (parts[2] === 'guestbook') return guestbookJson(res, arg, url.searchParams);
        if (parts[2] === 'hits') return hitsJson(res, arg);
        if (parts[2] === 'name' || parts[2] === 'site') return api(req, res, parts[2], arg, url.searchParams);
      }
      if (parts[0] !== 'ni' || parts.length < 2 || parts[1] === '') return notFound(res);
      if (parts[1] === 'api') {
        const arg = parts.length > 3 ? decode(parts.slice(3).join('/')) ?? '' : undefined;
        return api(req, res, parts[2], arg, url.searchParams);
      }
      if (parts[1] === 'ring') return ringLink(res, parts.slice(2), url.searchParams);
      if (parts[1] === 'random' && parts.length === 2) return randomSite(res, url.searchParams);
      return site(req, res, url, parts.slice(1));
    })();
    work.catch((err) => {
      if (res.headersSent) return res.destroy();
      if (parts[1] === 'api') return apiError(res, 502, `ord: ${err.message}`);
      res.writeHead(502, { 'Content-Type': 'text/plain', 'Content-Length': 12 });
      res.end('bad gateway\n');
    });
  };
}

/**
 * Starts the gateway.
 * @param {object} deps as for makeHandler
 * @param {{ port?: number, host?: string }} [opts] port 0 picks a free one
 * @returns {Promise<http.Server>}
 */
export function serve(deps, { port = 8090, host = '127.0.0.1' } = {}) {
  const server = http.createServer(makeHandler(deps));
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve(server));
  });
}
