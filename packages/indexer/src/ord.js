// ni-indexer — the few ord endpoints the index reads (packages/ord/ord/src/subcommand/server.rs and src/api.rs).
//
// Everything goes through node:http rather than fetch, because fetch decodes Content-Encoding on its own and joins
// repeated headers: the indexer has to see the bytes ord stored (to decode them itself, deterministically), and the
// gateway has to pass ord's two Content-Security-Policy headers on as two headers.

import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';

const JSON_TYPE = 'application/json';
const MAX_JSON_BYTES = 64 << 20;
// A decoded op bigger than this is not an op. The largest valid one (1,000 tree entries) is well under 1 MB; the cap
// only stops a compression bomb.
export const MAX_OP_BYTES = 16 << 20;

/** An HTTP answer from ord that is neither the data nor a clean "not found". */
export class OrdError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'OrdError';
    this.status = status;
  }
}

async function readAll(res, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of res) {
    size += chunk.length;
    if (size > limit) {
      res.destroy();
      throw new OrdError(`response over ${limit} bytes`, res.statusCode);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// gzip flags (RFC 1952): FHCRC, FEXTRA, FNAME, FCOMMENT; the other three bits are reserved
const FHCRC = 2;
const FEXTRA = 4;
const FNAME = 8;
const FCOMMENT = 16;

/**
 * One gzip member and nothing after it. zlib's gunzip also reads further members and skips trailing zeros, and
 * other libraries differ there, so the header and trailer are read here and zlib only inflates.
 * @param {Buffer} bytes
 * @returns {Buffer|null}
 */
function gunzipOne(bytes) {
  if (bytes.length < 18 || bytes[0] !== 0x1f || bytes[1] !== 0x8b || bytes[2] !== 8 || bytes[3] & 0xe0) return null;
  const flags = bytes[3];
  let i = 10;
  if (flags & FEXTRA) i += 2 + bytes.readUInt16LE(i);
  for (const flag of [FNAME, FCOMMENT]) {
    if (!(flags & flag)) continue;
    const nul = bytes.indexOf(0, i);
    if (nul < 0) return null;
    i = nul + 1;
  }
  if (flags & FHCRC) {
    if (i + 2 > bytes.length || (zlib.crc32(bytes.subarray(0, i)) & 0xffff) !== bytes.readUInt16LE(i)) return null;
    i += 2;
  }
  if (i > bytes.length) return null;
  const { buffer, engine } = zlib.inflateRawSync(bytes.subarray(i), { info: true, maxOutputLength: MAX_OP_BYTES });
  const end = i + engine.bytesWritten;
  if (end + 8 !== bytes.length) return null;
  if (zlib.crc32(buffer) !== bytes.readUInt32LE(end) || buffer.length !== bytes.readUInt32LE(end + 4)) return null;
  return buffer;
}

/**
 * Decodes an op body as ord serves it. ord sends a body with a content encoding only to a client that accepts it,
 * and we accept exactly `br` and `gzip`: anything else, or bytes that don't decode, is not an op, the same on every
 * run. A br stream or gzip member must end where the body ends (PROTOCOL.md, Envelope).
 * @param {Buffer} bytes
 * @param {string|undefined} encoding the Content-Encoding header
 * @returns {Buffer|null}
 */
export function decodeBody(bytes, encoding) {
  try {
    if (encoding === undefined) return bytes.length <= MAX_OP_BYTES ? bytes : null;
    if (encoding === 'gzip') return gunzipOne(bytes);
    if (encoding === 'br') {
      const { buffer, engine } = zlib.brotliDecompressSync(bytes, { info: true, maxOutputLength: MAX_OP_BYTES });
      return engine.bytesWritten === bytes.length ? buffer : null;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * A client for one ord server.
 * @param {string} base e.g. 'http://127.0.0.1:8080'
 * @param {{ batch?: number, timeout?: number }} [opts] batch is the POST /inscriptions size (ord's --batch-limit,
 *   if set, must allow it)
 */
export function makeOrd(base, { batch = 100, timeout = 60_000 } = {}) {
  const root = new URL(String(base).replace(/\/+$/, '') + '/');
  const lib = root.protocol === 'https:' ? https : http;
  const agent = new lib.Agent({ keepAlive: true, maxSockets: 16 });
  const enc = encodeURIComponent;

  /** Raw request; resolves with the response stream, whatever its status. */
  function request(path, { method = 'GET', headers = {}, body } = {}) {
    return new Promise((resolve, reject) => {
      const req = lib.request(new URL(path.replace(/^\//, ''), root), { method, headers, agent, timeout }, resolve);
      req.on('timeout', () => req.destroy(new OrdError(`ord ${path}: timeout`)));
      req.on('error', reject);
      req.end(body);
    });
  }

  // JSON or null on 404; anything else that isn't 200 throws
  async function json(path, { method, body } = {}) {
    const headers = { Accept: JSON_TYPE };
    if (body !== undefined) headers['Content-Type'] = JSON_TYPE;
    const res = await request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const bytes = await readAll(res, MAX_JSON_BYTES);
    if (res.statusCode === 404) return null;
    if (res.statusCode !== 200) throw new OrdError(`ord ${path}: HTTP ${res.statusCode}`, res.statusCode);
    return JSON.parse(bytes.toString('utf8'));
  }

  return Object.freeze({
    base: root.href.replace(/\/$/, ''),
    request,
    close: () => agent.destroy(),

    /** ord's indexed height, or null before its first block. */
    async blockheight() {
      const res = await request('/blockheight');
      const text = (await readAll(res, 1024)).toString('utf8').trim();
      if (res.statusCode === 404) return null;
      if (res.statusCode !== 200 || !/^[0-9]+$/.test(text)) throw new OrdError(`ord /blockheight: ${res.statusCode}`);
      return Number(text);
    },

    /** The hash of the block at a height in ord's index, or null above its tip. */
    blockhash: (height) => json(`/r/blockhash/${height}`),

    /** Every inscription id in a block, in ord's order (sequence number), all pages. */
    async blockInscriptions(height) {
      const ids = [];
      for (let page = 0; ; page++) {
        const r = await json(`/inscriptions/block/${height}/${page}`);
        if (!r || !Array.isArray(r.ids)) throw new OrdError(`ord /inscriptions/block/${height}/${page}: no ids`);
        ids.push(...r.ids);
        if (!r.more) return ids;
      }
    },

    /** api::Inscription for each id (POST /inscriptions), in the same order, `batch` at a time. */
    async inscriptions(ids) {
      const out = [];
      for (let i = 0; i < ids.length; i += batch) {
        const part = ids.slice(i, i + batch);
        const r = await json('/inscriptions', { method: 'POST', body: part });
        if (!Array.isArray(r) || r.length !== part.length) throw new OrdError('ord POST /inscriptions: bad answer');
        out.push(...r);
      }
      return out;
    },

    /**
     * An inscription's content, decoded: null when it has none, when ord can't serve it in br, gzip or identity
     * (406), or when it doesn't decode.
     * @returns {Promise<{ contentType: string|undefined, bytes: Buffer }|null>}
     */
    async content(id) {
      const res = await request(`/content/${enc(id)}`, { headers: { 'Accept-Encoding': 'br, gzip' } });
      const bytes = await readAll(res, MAX_OP_BYTES);
      if (res.statusCode === 404 || res.statusCode === 406) return null;
      if (res.statusCode !== 200) throw new OrdError(`ord /content/${id}: HTTP ${res.statusCode}`, res.statusCode);
      const decoded = decodeBody(bytes, res.headers['content-encoding']);
      return decoded && { contentType: res.headers['content-type'], bytes: decoded };
    },

    /** api::InscriptionRecursive (/r/inscription): delegate, address, number, height. */
    recursive: (id) => json(`/r/inscription/${enc(id)}`),

    /** api::AddressInfo (/address/<address>; inscriptions need ord's --index-addresses). */
    address: (address) => json(`/address/${enc(address)}`),
  });
}
