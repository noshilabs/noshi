// ni-netview — "Litecoin, live": the page and its JSON API (node:http, no framework). Standalone (bin/ni-netview.js)
// the page is at / and the API at /api/; the playground mounts the same routes for its own chain at /network/ and
// /api/network/ (mount).
//
//   GET <api>/node                     chain, version, height, headers, sync, reindexing, peers (a count), uptime, MWEB
//   GET <api>/mempool                  size, fees, a fee histogram, the projected next block, fee estimates
//   GET <api>/blocks?count=N           the newest N blocks (8; at most 30), each with what happened on The New Internet
//   GET <api>/block/<height|hash>?page=N   one block, its MWEB peg-ins and peg-outs, its transactions 25 a page
//   GET <api>/index                    ord's and the NI index's heights, lag and counts
//   GET <api>/events                   server-sent events: node, mempool, blocks, index (src/events.js)
//   GET <page>/…                       the page: dist/ (npm run build), behind a strict CSP; nothing inline
//
// Answers are shared and cached for a second or two (src/netview.js), so visitors never reach the node themselves.
// The JSON is public and readable from any origin; the event stream is for this origin's page only.

import http from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeNetview, MAX_BLOCKS } from './netview.js';
import { makeEvents, LIVE_BLOCKS } from './events.js';

const DIST = fileURLToPath(new URL('../dist/', import.meta.url));
const TYPES = {
  '.html': 'text/html;charset=utf-8', '.js': 'text/javascript;charset=utf-8', '.css': 'text/css;charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json',
};
// The page loads only its own files and talks only to its own origin
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; " +
  "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const PAGE_HEADERS = { 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer' };
const HASH = /^[0-9a-f]{64}$/;
const HEIGHT = /^(0|[1-9][0-9]{0,8})$/;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function send(res, status, body, headers = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  res.writeHead(status, { 'Content-Length': buf.length, ...headers });
  res.end(res.req.method === 'HEAD' ? undefined : buf);
}

const sendJson = (res, status, value) => send(res, status, JSON.stringify(value), { 'Content-Type': 'application/json',
  'Cache-Control': status === 200 ? 'public, max-age=1' : 'no-store', 'Access-Control-Allow-Origin': '*',
  'X-Content-Type-Options': 'nosniff' });

/** The page's files: dist/ read once, the page itself with its API base (and explorer) filled in. */
async function loadPage(dir, { api, explorer }) {
  const files = new Map();
  async function walk(sub) {
    for (const entry of await readdir(join(dir, sub), { withFileTypes: true })) {
      const rel = sub ? `${sub}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(rel);
      else if (TYPES[extname(entry.name)]) files.set(`/${rel}`, await readFile(join(dir, rel)));
    }
  }
  try {
    await walk('');
  } catch (err) {
    if (err.code === 'ENOENT') throw new Error(`no page in ${dir}: run npm run build in packages/netview first`);
    throw err;
  }
  const index = files.get('/index.html');
  if (!index) throw new Error(`no index.html in ${dir}: run npm run build in packages/netview first`);
  const attr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  files.set('/index.html', Buffer.from(index.toString()
    .replace('data-api=""', `data-api="${attr(api)}"`)
    .replace('data-explorer=""', `data-explorer="${attr(explorer ?? '')}"`)));
  return files;
}

/**
 * The routes, for any prefix. Resolves true when the request was netview's (and is answered), false otherwise.
 * @param {object} deps as for makeNetview, plus:
 * @param {string} [deps.page] where the page lives ('' for /, '/network' for /network/)
 * @param {string} [deps.api] where the API lives ('/api', '/api/network')
 * @param {string} [deps.dist] the built page (default: this package's dist/)
 * @param {string} [deps.explorer] an ord explorer to link blocks, transactions and inscriptions to
 * @param {boolean} [deps.trustProxy] the visitor is the last X-Forwarded-For entry (behind our own proxy)
 * @param {object} [deps.events] makeEvents options
 * @returns {((req: http.IncomingMessage, res: http.ServerResponse, url?: URL) => Promise<boolean>) &
 *   { netview: object, events: object, close: () => void }}
 */
export function mount({ page = '', api = '/api', dist = DIST, explorer, trustProxy = false, events: eventOpts,
  ...deps }) {
  const netview = makeNetview(deps);
  const events = makeEvents(netview, eventOpts);
  let files = null;
  const pageFiles = () => (files ??= loadPage(dist, { api, explorer }).catch((err) => {
    files = null;
    throw err;
  }));

  const visitor = (req) => (trustProxy
    ? String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1).trim() || req.socket.remoteAddress
    : req.socket.remoteAddress);

  async function routeApi(req, res, path, query) {
    let m;
    if (path === '/node') return sendJson(res, 200, await netview.node());
    if (path === '/mempool') return sendJson(res, 200, await netview.mempool());
    if (path === '/index') return sendJson(res, 200, await netview.index());
    if (path === '/blocks') {
      const raw = query.get('count') ?? String(LIVE_BLOCKS);
      if (!/^[0-9]{1,3}$/.test(raw) || Number(raw) < 1) throw new HttpError(400, `count is 1 to ${MAX_BLOCKS}`);
      return sendJson(res, 200, await netview.blocks(Math.min(MAX_BLOCKS, Number(raw))));
    }
    if ((m = /^\/block\/([^/]+)$/.exec(path))) {
      if (!HEIGHT.test(m[1]) && !HASH.test(m[1])) throw new HttpError(400, 'a block is a height or a hash');
      const raw = query.get('page') ?? '1';
      if (!/^[1-9][0-9]{0,5}$/.test(raw)) throw new HttpError(400, 'page is 1 or more');
      return sendJson(res, 200, await netview.block(m[1], Number(raw)));
    }
    if (path === '/events') {
      if (req.method === 'HEAD') return send(res, 200, '', { 'Content-Type': 'text/event-stream; charset=utf-8' });
      if (!events.add(req, res, visitor(req))) {
        return send(res, 503, JSON.stringify({ error: 'too many live viewers right now; the API still answers' }),
          { 'Content-Type': 'application/json', 'Retry-After': '30', 'Cache-Control': 'no-store' });
      }
      return undefined;
    }
    throw new HttpError(404, 'not found');
  }

  async function routePage(res, rel) {
    const all = await pageFiles();
    const file = rel === '/' ? '/index.html' : rel;
    const body = all.get(file);
    if (!body || file.includes('..')) throw new HttpError(404, 'not found');
    return send(res, 200, body, { 'Content-Type': TYPES[extname(file)], ...PAGE_HEADERS,
      'Cache-Control': file === '/index.html' ? 'no-cache' : 'public, max-age=300' });
  }

  async function handle(req, res, url = new URL(req.url, 'http://netview.invalid')) {
    const path = url.pathname;
    const inApi = path === api || path.startsWith(`${api}/`);
    const inPage = page === '' ? !inApi : path === page || path.startsWith(`${page}/`);
    if (!inApi && !inPage) return false;
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method not allowed');
      if (inApi) {
        await routeApi(req, res, path.slice(api.length), url.searchParams);
      } else if (path === page) {
        // The page's files are relative to it: /network → /network/
        send(res, 301, '', { Location: `${page}/${url.search}`, 'Cache-Control': 'no-store' });
      } else {
        await routePage(res, path.slice(page.length));
      }
    } catch (err) {
      if (res.headersSent) {
        res.destroy();
      } else if (err instanceof HttpError || err.status === 404) {
        sendJson(res, err.status, { error: err.message });
      } else if (err.busy) {
        sendJson(res, 503, { error: err.message });
      } else {
        // The node's or an index's trouble, in its own words; never a URL or a login
        sendJson(res, 502, { error: String(err.message).replace(/^\w+: /, '') });
      }
    }
    return true;
  }

  handle.netview = netview;
  handle.events = events;
  handle.close = () => events.close();
  return handle;
}

/**
 * Starts netview on its own: the page at /, the API at /api/.
 * @param {object} deps as for mount
 * @param {{ port?: number, host?: string }} [opts] port 0 picks a free one
 * @returns {Promise<http.Server & { netview: Function }>}
 */
export function serve(deps, { port = 8096, host = '127.0.0.1' } = {}) {
  const handle = mount({ page: '', api: '/api', ...deps });
  const server = http.createServer((req, res) => {
    handle(req, res);
  });
  server.netview = handle;
  server.on('close', () => handle.close());
  return new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(port, host, () => done(server));
  });
}
