// A fake ord server for the tests: in-memory blocks, metadata, content and hashes, behind the same endpoints and JSON
// shapes as ord (packages/ord/ord/src/subcommand/server.rs, src/api.rs). Blocks can be replaced to simulate a reorg.

import http from 'node:http';
import { createHash } from 'node:crypto';

const CSP = [
  "default-src 'self' 'unsafe-eval' 'unsafe-inline' data: blob:",
  "default-src *:*/content/ *:*/blockheight *:*/blockhash *:*/blockhash/ *:*/blocktime *:*/r/ 'unsafe-eval' " +
    "'unsafe-inline' data: blob:",
];

/** A block's timestamp on the fake chain: one every 150 seconds. */
export const blockTime = (height) => 1_700_000_000 + height * 150;

let txCounter = 0;
/** A fresh txid. */
export const txid = () => (++txCounter).toString(16).padStart(64, '0');

/**
 * An inscription for a block.
 * @param {object} o body (string|Buffer) or op (an object, sent as JSON), contentType, parents, charms, delegate,
 *   address, encoding ('br'|'gzip', body already encoded), tx and index (for i<n> refs)
 */
export function ins(o) {
  const body = o.op !== undefined ? JSON.stringify(o.op) : o.body;
  return {
    id: `${o.tx ?? txid()}i${o.index ?? 0}`,
    contentType: o.contentType ?? (o.op !== undefined ? 'application/json' : 'text/html;charset=utf-8'),
    body: body === undefined ? null : Buffer.from(body),
    parents: o.parents ?? [],
    charms: o.charms ?? [],
    delegate: o.delegate ?? null,
    address: o.address ?? 'rltc1qowner',
    encoding: o.encoding ?? null,
  };
}

/** Starts a fake ord; `blocks` is an array of inscription lists, block 0 first. */
export async function fakeOrd(blocks = [], { pageSize = 2 } = {}) {
  let chain = [];
  let salt = 0;
  const hashOf = (h, items) => createHash('sha256').update(`${salt}:${h}:${items.map((i) => i.id).join(',')}`)
    .digest('hex');
  const all = () => chain.flatMap((b, height) => b.items.map((item) => ({ ...item, height })));
  const find = (id) => {
    const list = all();
    const i = list.findIndex((x) => x.id === id);
    return i < 0 ? null : { ...list[i], number: i };
  };
  const requests = [];

  const fake = {
    requests,
    get height() {
      return chain.length - 1;
    },
    /** Appends a block; returns its height. */
    add(items = []) {
      chain.push({ hash: hashOf(chain.length, items), items });
      return chain.length - 1;
    },
    /** Replaces the chain from `height` up with new blocks (a reorg), with new hashes. */
    reorg(height, blocksFrom) {
      salt++;
      chain = chain.slice(0, height);
      for (const items of blocksFrom) fake.add(items);
    },
  };
  for (const items of blocks) fake.add(items);

  function send(res, status, body, headers = {}) {
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    res.writeHead(status, { 'Content-Length': buf.length, ...headers });
    res.end(buf);
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://ord');
    const p = url.pathname;
    requests.push(`${req.method} ${p}`);
    let m;
    if (p === '/blockheight') return chain.length ? send(res, 200, String(chain.length - 1)) : send(res, 404, 'none');
    if ((m = /^\/r\/blockhash\/(\d+)$/.exec(p))) {
      const b = chain[Number(m[1])];
      return b ? send(res, 200, JSON.stringify(b.hash)) : send(res, 404, 'not found');
    }
    if ((m = /^\/inscriptions\/block\/(\d+)(?:\/(\d+))?$/.exec(p))) {
      const ids = (chain[Number(m[1])]?.items ?? []).map((i) => i.id);
      const page = Number(m[2] ?? 0);
      const slice = ids.slice(page * pageSize, page * pageSize + pageSize);
      return send(res, 200, { ids: slice, more: ids.length > (page + 1) * pageSize, page_index: page });
    }
    if (p === '/inscriptions' && req.method === 'POST') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const ids = JSON.parse(Buffer.concat(chunks).toString());
      const out = [];
      for (const id of ids) {
        const x = find(id);
        if (!x) return send(res, 404, 'not found');
        const effective = x.delegate ? find(x.delegate)?.contentType ?? x.contentType : x.contentType;
        out.push({ address: x.address, charms: x.charms, child_count: 0, children: [],
          content_length: x.body?.length ?? null, content_type: x.contentType, effective_content_type: effective,
          fee: 0, height: x.height, id: x.id, metaprotocol: null, next: null, number: x.number, parents: x.parents,
          previous: null, properties: {}, rune: null, sat: null, satpoint: `${x.id.slice(0, 64)}:0:0`, timestamp: blockTime(x.height),
          value: 10000 });
      }
      return send(res, 200, out, { 'Content-Type': 'application/json' });
    }
    if ((m = /^\/content\/(\w+)$/.exec(p))) {
      let x = find(m[1]);
      if (x?.delegate) x = find(x.delegate);
      if (!x || x.body === null) return send(res, 404, 'not found');
      const headers = { 'Content-Type': x.contentType, 'Content-Security-Policy': CSP,
        'Cache-Control': 'public, max-age=1209600, immutable' };
      if (x.encoding) {
        if (!(req.headers['accept-encoding'] ?? '').includes(x.encoding)) return send(res, 406, 'not acceptable');
        headers['Content-Encoding'] = x.encoding;
      }
      return send(res, 200, req.method === 'HEAD' ? Buffer.alloc(0) : x.body, headers);
    }
    if ((m = /^\/r\/inscription\/(\w+)$/.exec(p))) {
      const x = find(m[1]);
      return x ? send(res, 200, { id: x.id, address: x.address, delegate: x.delegate, number: x.number,
        height: x.height, charms: x.charms, content_type: x.contentType }) : send(res, 404, 'not found');
    }
    if ((m = /^\/address\/(.+)$/.exec(p))) {
      if (!/^\w+$/.test(m[1])) return send(res, 400, 'bad address');
      const ids = all().filter((x) => x.address === m[1]).map((x) => x.id);
      return send(res, 200, { outputs: [], inscriptions: ids, sat_balance: 0, runes_balances: null });
    }
    return send(res, 404, 'not found');
  }

  const server = http.createServer((req, res) => handle(req, res).catch(() => send(res, 500, 'boom')));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  fake.url = `http://127.0.0.1:${server.address().port}`;
  fake.close = () => new Promise((r) => {
    server.closeAllConnections();
    server.close(r);
  });
  return fake;
}
