// ni-playground — one origin for the public playground on our regtest chain (node:http, no framework).
//
//   GET  /api/playground                       settings: network, height, faucet, block interval, the directory
//   POST /api/faucet { address }               play coins from the faucet
//   POST /api/tx                               the esplora subset that ni-wallet's makeEsplora uses, backed by the
//   GET  /api/tx/<txid>/status                 node's RPC (it needs txindex=1)
//   GET  /api/blocks/tip/height
//   GET  /api/v1/fees/recommended
//   GET  /api/content/<id>                     an inscription's bytes, as a download (see contentFetch)
//   GET  /status, /outputs/<address>, …        an allowlist of ord's JSON endpoints, and POST /inscriptions
//   GET  /ni/api/…                             the NI index (--indexer; our ord fork serves it)
//   GET  /SKILL.md, /skill.zip, /llms.txt,     the agent kit (--docs <dir>, packages/skill/tools/kit.mjs) and ni's
//        /openapi.json, /install.sh,           binaries: each with its own type, never as a page
//        /download/<file>
//   GET  /network/, /api/network/…            "Litecoin, live" for this chain (--netview, packages/netview)
//   GET  anything else                         the builder app (--builder <dir>)
//
// No inscription runs on this origin: ord's /content, /preview and HTML pages are never passed on, whatever ord or
// the indexer answers must be JSON or plain text, and inscription bytes only come back as an attachment that a
// browser won't render.

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { RpcError } from 'ni-wallet';
import { FaucetError } from './faucet.js';

const ID = '[0-9a-f]{64}i\\d+';
const TXID = '[0-9a-f]{64}';
const ORD_GET = [
  '/(status|blockheight|blockhash|blocktime|blockcount)',
  '/outputs/[a-z0-9]+',
  `/output/${TXID}:\\d+`,
  `/inscription/(${ID}|-?\\d+)`,
  `/tx/${TXID}`,
  `/(gallery/${ID}|galleries)(/\\d+)?`,
  `/r/(blockheight|blockhash(/\\d+)?|blocktime|blockinfo/\\w+|tx/${TXID}|utxo/${TXID}:\\d+|sat/\\d+(/at/-?\\d+)?)`,
  `/r/(inscription|metadata)/${ID}`,
  `/r/(children|parents)/${ID}(/inscriptions)?(/\\d+)?`,
].map((p) => new RegExp(`^${p}$`));
const ORD_POST = [/^\/inscriptions$/];
// Answers passed on from ord and the indexer; anything else (HTML above all) is refused
const PASSED = /^(application\/json|text\/plain)\b/i;
// On everything that comes from the chain: never sniffed, never scripted
const INERT = { 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" };
const UPSTREAM_TIMEOUT = 15_000;
const TYPES = {
  '.html': 'text/html;charset=utf-8', '.js': 'text/javascript;charset=utf-8', '.mjs': 'text/javascript;charset=utf-8',
  '.css': 'text/css;charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.gif': 'image/gif', '.ico': 'image/x-icon', '.webp': 'image/webp', '.woff2': 'font/woff2',
  '.txt': 'text/plain;charset=utf-8', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json',
};

// The agent kit (--docs): what each file is
const DOCS = {
  '/SKILL.md': ['SKILL.md', 'text/markdown;charset=utf-8'],
  '/skill.zip': ['skill.zip', 'application/zip'],
  '/llms.txt': ['llms.txt', 'text/plain;charset=utf-8'],
  '/openapi.json': ['openapi.json', 'application/json'],
  '/install.sh': ['install.sh', 'text/plain;charset=utf-8'],
};
// ni's binaries and SHA256SUMS: plain names, and nothing a browser would take for a page
const DOWNLOAD = /^\/download\/([A-Za-z0-9][A-Za-z0-9._-]{0,99})$/;
const PAGE_LIKE = /\.(x?html?|svg|xml|xsl)$/i;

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

const sendJson = (res, status, value, headers = {}) =>
  send(res, status, JSON.stringify(value), { 'Content-Type': 'application/json', 'Cache-Control': 'no-store',
    ...headers });
const sendText = (res, status, text) =>
  send(res, status, text, { 'Content-Type': 'text/plain;charset=utf-8', 'Cache-Control': 'no-store' });

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'request body too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * The playground's request handler.
 * @param {object} deps
 * @param {string} deps.ord ord's URL
 * @param {string} [deps.indexer] the NI index's URL (default: ord's)
 * @param {object} deps.rpc makeRpc
 * @param {object} deps.faucet makeFaucet
 * @param {object} deps.settings { network, faucet: { address, amount, cooldown }, blockInterval }
 * @param {() => string|null} [deps.directory] the inscription whose children are this chain's featured neighborhoods
 *   (what the seed made), read anew for every answer: a reseed makes another
 * @param {string} [deps.builder] the builder app's directory
 * @param {string} [deps.docs] the agent kit's directory (packages/skill/tools/kit.mjs)
 * @param {boolean} [deps.trustProxy] the client is the last X-Forwarded-For entry (behind our own proxy)
 * @param {Function} [deps.netview] ni-netview's mount for /network/ and /api/network/: it answers its own paths
 * @param {Function} [deps.fetch]
 * @returns {(req: http.IncomingMessage, res: http.ServerResponse) => void}
 */
export function makeHandler({ ord, indexer = ord, rpc, faucet, settings, directory, builder, docs, trustProxy = false, netview,
  fetch = globalThis.fetch }) {
  const builderDir = builder ? resolve(builder) : null;
  const docsDir = docs ? resolve(docs) : null;

  // A file of the kit, with its type, as is: never sniffed, never run, readable from anywhere (it is public)
  async function kit(res, path) {
    let name;
    let type;
    let extra = {};
    const download = DOWNLOAD.exec(path);
    if (DOCS[path]) {
      [name, type] = DOCS[path];
    } else if (download && !PAGE_LIKE.test(download[1])) {
      name = join('download', download[1]);
      type = download[1] === 'SHA256SUMS' ? 'text/plain;charset=utf-8' : 'application/octet-stream';
      if (type === 'application/octet-stream') extra = { 'Content-Disposition': `attachment; filename="${download[1]}"` };
    } else if (path.startsWith('/download/')) {
      throw new HttpError(404, 'not found');
    } else {
      return false;
    }
    if (!docsDir) throw new HttpError(404, 'no agent kit here (--docs <dir>)');
    const full = join(docsDir, name);
    const info = await stat(full).catch(() => null);
    if (!info?.isFile()) throw new HttpError(404, 'not found');
    send(res, 200, await readFile(full), { 'Content-Type': type, 'Cache-Control': 'no-cache', ...INERT,
      'Access-Control-Allow-Origin': '*', ...extra });
    return true;
  }

  // ord or the indexer, JSON and plain text only
  async function relay(res, base, path, { method = 'GET', body } = {}) {
    const up = await fetch(base + path, { method, body, signal: AbortSignal.timeout(UPSTREAM_TIMEOUT),
      headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) } });
    const type = up.headers.get('content-type') ?? '';
    const bytes = Buffer.from(await up.arrayBuffer());
    if (!up.ok) {
      const error = PASSED.test(type) ? bytes.toString().slice(0, 300) : `HTTP ${up.status}`;
      return sendJson(res, up.status, { error });
    }
    if (!PASSED.test(type)) return sendJson(res, 502, { error: `upstream answered ${type || 'without a type'}` });
    return send(res, 200, bytes, { 'Content-Type': type,
      'Cache-Control': up.headers.get('cache-control') ?? 'no-store', ...INERT });
  }

  async function content(res, id) {
    const up = await fetch(`${ord}/content/${id}`, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT) });
    if (!up.ok) return sendJson(res, up.status === 404 ? 404 : 502, { error: `HTTP ${up.status}` });
    const bytes = Buffer.from(await up.arrayBuffer());
    return send(res, 200, bytes, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment',
      'X-Content-Type': up.headers.get('content-type') ?? '', 'Cache-Control': 'public, max-age=31536000, immutable',
      ...INERT });
  }

  async function txStatus(res, txid) {
    let tx;
    try {
      tx = await rpc.call('getrawtransaction', txid, true);
    } catch (err) {
      if (err instanceof RpcError && err.code === -5) return sendText(res, 404, 'Transaction not found');
      throw err;
    }
    if (!tx.blockhash || !tx.confirmations) return sendJson(res, 200, { confirmed: false });
    const header = await rpc.call('getblockheader', tx.blockhash);
    return sendJson(res, 200, { confirmed: true, block_height: header.height, block_hash: tx.blockhash,
      block_time: header.time });
  }

  async function postTx(req, res) {
    const txHex = (await readBody(req, 1_000_000)).toString().trim();
    if (!/^([0-9a-f]{2})+$/i.test(txHex)) return sendText(res, 400, 'send the transaction as hex');
    try {
      return sendText(res, 200, await rpc.sendRawTransaction(txHex));
    } catch (err) {
      if (!(err instanceof RpcError)) throw err;
      // esplora's wording, so the same client reads both
      return sendText(res, 400, `sendrawtransaction RPC error: ${JSON.stringify({ code: err.code,
        message: err.message.replace(/^sendrawtransaction: /, '') })}`);
    }
  }

  async function postFaucet(req, res) {
    // JSON only: another site's form can't send this type, and its fetch can't without our CORS, so no other page
    // can spend its visitors' IPs on drips
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) {
      return sendJson(res, 415, { error: 'send JSON (Content-Type: application/json): { "address": "rltc1…" }' });
    }
    let address;
    try {
      ({ address } = JSON.parse((await readBody(req, 4096)).toString()));
    } catch {
      return sendJson(res, 400, { error: 'send JSON: { "address": "rltc1…" }' });
    }
    const ip = trustProxy
      ? String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1).trim() || req.socket.remoteAddress
      : req.socket.remoteAddress;
    try {
      return sendJson(res, 200, await faucet.drip(address, ip));
    } catch (err) {
      if (!(err instanceof FaucetError)) throw err;
      return sendJson(res, err.status, { error: err.message },
        err.retryAfter ? { 'Retry-After': String(err.retryAfter) } : {});
    }
  }

  async function api(req, res, path) {
    const post = req.method === 'POST';
    let m;
    if (path === '/api/playground' && !post) {
      const featured = directory?.() ?? null;
      return sendJson(res, 200, { ...settings, ...(featured ? { directory: featured } : {}), height: await rpc.getBlockCount() });
    }
    if (path === '/api/faucet' && post) return postFaucet(req, res);
    if (path === '/api/tx' && post) return postTx(req, res);
    if (post) throw new HttpError(405, 'method not allowed');
    if ((m = new RegExp(`^/api/tx/(${TXID})/status$`).exec(path))) return txStatus(res, m[1]);
    if (path === '/api/blocks/tip/height') return sendText(res, 200, String(await rpc.getBlockCount()));
    // Regtest has no fee market: the relay minimum
    if (path === '/api/v1/fees/recommended') {
      return sendJson(res, 200, { fastestFee: 1, halfHourFee: 1, hourFee: 1, economyFee: 1, minimumFee: 1 });
    }
    if ((m = new RegExp(`^/api/content/(${ID})$`).exec(path))) return content(res, m[1]);
    throw new HttpError(404, 'not found');
  }

  async function file(req, res, path) {
    if (!builderDir) throw new HttpError(404, 'no builder here (--builder <dir>)');
    let decoded;
    try {
      decoded = decodeURIComponent(path);
    } catch {
      throw new HttpError(404, 'not found');
    }
    let full = resolve(join(builderDir, decoded));
    if (full !== builderDir && !full.startsWith(builderDir + sep)) throw new HttpError(404, 'not found');
    let info = await stat(full).catch(() => null);
    if (info?.isDirectory()) {
      full = join(full, 'index.html');
      info = await stat(full).catch(() => null);
    }
    if (!info?.isFile()) throw new HttpError(404, 'not found');
    // Only the builder itself may frame its pages (its preview), so no other site can dress up its buttons
    return send(res, 200, await readFile(full), { 'Content-Type': TYPES[extname(full)] ?? 'application/octet-stream',
      'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN',
      'Content-Security-Policy': "frame-ancestors 'self'" });
  }

  return function handle(req, res) {
    const url = new URL(req.url, 'http://playground.invalid');
    const path = url.pathname;
    const work = (async () => {
      // The network view answers its own paths (and their errors), before the playground's /api/ and the builder
      if (netview && (await netview(req, res, url))) return undefined;
      if (!['GET', 'HEAD', 'POST'].includes(req.method)) throw new HttpError(405, 'method not allowed');
      if (path.startsWith('/api/')) return api(req, res, path);
      if (path.startsWith('/ni/api/')) {
        if (req.method === 'POST') throw new HttpError(405, 'method not allowed');
        return relay(res, indexer, path + url.search);
      }
      if (req.method === 'POST') {
        if (!ORD_POST.some((re) => re.test(path))) throw new HttpError(405, 'method not allowed');
        return relay(res, ord, path, { method: 'POST', body: await readBody(req, 100_000) });
      }
      // ni-wallet's ord client escapes the colon of an outpoint (/output/<txid>%3A0); ord takes either
      if (ORD_GET.some((re) => re.test(path.replaceAll('%3A', ':')))) return relay(res, ord, path + url.search);
      if (await kit(res, path)) return undefined;
      return file(req, res, path);
    })();
    work.catch((err) => {
      if (res.headersSent) return res.destroy();
      if (err instanceof HttpError) return sendJson(res, err.status, { error: err.message });
      sendJson(res, 502, { error: err.name === 'TimeoutError' ? 'upstream timed out' : err.message });
    });
  };
}

/**
 * Starts the playground.
 * @param {object} deps as for makeHandler
 * @param {{ port?: number, host?: string }} [opts] port 0 picks a free one
 * @returns {Promise<http.Server>}
 */
export function serve(deps, { port = 8095, host = '127.0.0.1' } = {}) {
  const server = http.createServer(makeHandler(deps));
  return new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(port, host, () => done(server));
  });
}
