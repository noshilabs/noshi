// A small Litecoin chain behind a fake node RPC, ord and NI index, for the tests (and a local look at the page):
// blocks 100 to 112, MWEB in each, and in 111 and 112 the ops of The New Internet, some that count and some that
// don't.

import { RpcError } from '../src/rpc.js';

const hex = (n, c = 'a') => n.toString(16).padStart(64, c === 'a' ? '0' : c);
export const hashOf = (height) => `${'0'.repeat(56)}${height.toString(16).padStart(8, '0')}`;
export const TXID = (n) => hex(n + 0x1000, '0');
const id = (tx, i = 0) => `${TXID(tx)}i${i}`;

// The inscriptions of blocks 111 and 112: [id, content type, body or null (not text), parents, charms, delegate]
const ROOT = id(1);
const REG = id(2);
const RING = id(4);
export const IDS = { root: ROOT, reg: REG, v1: id(3), ring: RING, lost: id(5), set: id(6), v2: id(7), update: id(8),
  ltc20: id(9), unbound: id(10), delegated: id(11) };
const json = (o) => JSON.stringify(o);
export const INSCRIPTIONS = {
  111: [
    [ROOT, 'text/html;charset=utf-8', null, []],
    [REG, 'text/plain;charset=utf-8', 'alice.ltc', []],
    [IDS.v1, 'application/json', json({ p: 'ni', op: 'commit', tree: { 'index.html': ROOT }, message: 'first' }), [ROOT]],
    [RING, 'application/json', json({ p: 'ni', op: 'ring', title: 'Area 51', members: ['alice.ltc', ROOT] }), []],
  ],
  112: [
    [IDS.lost, 'text/plain;charset=utf-8', 'alice.ltc', []],
    [IDS.set, 'application/json', json({ p: 'ni', op: 'set', site: ROOT }), [REG]],
    [IDS.v2, 'text/plain;charset=utf-8', json({ p: 'ni', op: 'commit', tree: { 'index.html': ROOT }, message: '<b>two</b>' }), [ROOT]],
    [IDS.update, 'application/json', json({ p: 'ni', op: 'ring', title: 'Area 51', members: ['alice.ltc', 'bob.ltc', ROOT] }), [RING]],
    [IDS.ltc20, 'text/plain', json({ p: 'ltc-20', op: 'mint', tick: 'lite', amt: '1000' }), []],
    [IDS.unbound, 'text/plain;charset=utf-8', 'ghost.ltc', [], ['unbound']],
    // ord serves its delegate's body for it, which reads as an op; only /r/inscription says it has a delegate
    [IDS.delegated, 'text/plain;charset=utf-8', 'borrowed.ltc', [], [], REG],
  ],
};

/**
 * @param {{ tip?: number, ordHeight?: number, niHeight?: number|null, mweb?: boolean }} [opts] niHeight null: no NI
 *   index (404)
 */
export function makeWorld({ tip = 112, ordHeight = tip, niHeight = tip, mweb = true, core24 = false } = {}) {
  const world = { tip, ordHeight, niHeight, mweb, core24, calls: [], fetches: [], warming: false, mempoolSize: 3 };
  const T0 = 1_793_400_000;
  const block = (h) => ({
    hash: hashOf(h), height: h, prev: h > 0 ? hashOf(h - 1) : undefined, time: T0 + h * 150, mediantime: T0 + h * 150 - 600,
    nTx: h === 111 ? 7 : 30 + (h % 5),
  });

  world.rpc = {
    async call(method, ...params) {
      world.calls.push(method);
      if (world.down) throw new Error(`${method}: the node is not answering`);
      if (world.warming && method === 'getblockchaininfo') {
        throw new RpcError(method, { code: -28, message: 'Loading block index…' });
      }
      const byHash = (h) => {
        const height = parseInt(String(h).slice(56), 16);
        if (!/^0{56}[0-9a-f]{8}$/.test(h) || height > world.tip) throw new RpcError(method, { code: -5, message: 'Block not found' });
        return block(height);
      };
      switch (method) {
        case 'getblockchaininfo':
          return { chain: world.chain ?? 'main', blocks: world.tip, headers: world.headers ?? world.tip,
            bestblockhash: hashOf(world.tip), mediantime: world.mediantime ?? block(world.tip).mediantime,
            verificationprogress: world.progress ?? 0.99999945, initialblockdownload: world.ibd ?? false,
            size_on_disk: 269_032_442_571,
            // Litecoin Core 24 has the deployments in getdeploymentinfo instead
            ...(world.core24 ? {} : { softforks: world.mweb ?  { mweb: { type: 'bip8', bip8: { status: 'active', since: 100 }, height: 100, active: true } } :
              { mweb: { type: 'bip9', bip9: { status: 'defined' }, active: false } } }) };
        case 'getdeploymentinfo':
          if (!world.core24) throw new RpcError(method, { code: -32601, message: 'Method not found' });
          return { hash: hashOf(world.tip), height: world.tip, deployments: world.mweb === false ? {}
            : { mweb: { type: 'bip9', active: true, height: 100, bip9: { status: 'active', since: 100 } } } };
        case 'getnetworkinfo':
          return { version: 210508, subversion: '/LitecoinCore:0.21.5.8/', connections: world.peers ?? 10,
            connections_in: 0, connections_out: world.peers ?? 10, localaddresses: [{ address: '203.0.113.7' }] };
        case 'uptime':
          return world.uptime ?? 584_056;
        case 'getblockhash':
          if (params[0] > world.tip) throw new RpcError(method, { code: -8, message: 'Block height out of range' });
          return hashOf(params[0]);
        case 'getblockheader': {
          const b = byHash(params[0]);
          return { hash: b.hash, height: b.height, time: b.time, mediantime: b.mediantime, nTx: b.nTx,
            previousblockhash: b.prev, confirmations: world.tip - b.height + 1,
            ...(world.mweb ? { mweb_header: { num_kernels: 2 }, mweb_amount: 52_000_000_000_000 + b.height * 1000,
              prev_mweb_amount: 52_000_000_000_000 + (b.height - 1) * 1000 - 500 } : {}) };
        }
        case 'getblock': {
          const b = byHash(params[0]);
          const txs = Array.from({ length: b.nTx }, (_, i) => TXID(b.height === 111 && i > 0 ? i : 1000 * b.height + i));
          if (params[1] === 1) {
            return { hash: b.hash, height: b.height, size: 184_043, weight: 562_160, nTx: b.nTx, tx: txs,
              ...(world.mweb ? { mweb: { inputs: ['x'], outputs: ['y', 'z'], kernels: ['k1', 'k2'], num_kernels: 2 } } : {}) };
          }
          return { hash: b.hash, height: b.height, tx: txs.map((txid, i) => ({
            txid, size: 222, vsize: 141, weight: 561,
            vin: i === 0 ? [{ coinbase: '03' }] : [{ txid: 'ff'.repeat(32), vout: 0 }],
            vout: i === txs.length - 1 && world.mweb ?
              [{ value: 520_189.8891073, scriptPubKey: { type: 'witness_mweb_hogaddr' } }, { value: 4.92138593, scriptPubKey: { type: 'witness_v0_keyhash' } }] :
              i === 2 ? [{ value: 1.5, scriptPubKey: { type: 'witness_mweb_pegin' } }, { value: 0.25, scriptPubKey: { type: 'witness_v0_keyhash' } }] :
                [{ value: 0.1, scriptPubKey: { type: 'witness_v0_keyhash' } }, { value: 0.2, scriptPubKey: { type: 'witness_v1_taproot' } }],
          })) };
        }
        case 'getblockstats': {
          const b = byHash(params[0]);
          if (b.height === 0) throw new RpcError(method, { code: -1, message: "Can't read undo data from disk" });
          return { totalfee: 2_017_921, minfeerate: 1, maxfeerate: 1995, avgfeerate: 14,
            feerate_percentiles: [1, 2, 5, 5, 12], subsidy: 625_000_000, ins: 924, outs: 1140 };
        }
        case 'getmempoolinfo':
          return { size: world.mempoolSize, bytes: 2_000_000, usage: 688_192, maxmempool: 300_000_000,
            mempoolminfee: 0.00001, minrelaytxfee: 0.00001 };
        case 'getrawmempool': {
          // Two cheap transactions, and a child that pays for its parent; plus big ones filling more than a block
          const e = (fee, vsize, ancestorFee = fee, ancestorSize = vsize) => ({ fees: { base: fee / 1e8, ancestor: ancestorFee / 1e8 },
            vsize, weight: vsize * 4, mwebweight: 0, ancestorsize: ancestorSize });
          const out = { a: e(141, 141), parent: e(141, 141), child: e(14_100, 141, 14_241, 282), dear: e(282_000, 141) };
          for (let i = 0; i < 12; i++) out[`big${i}`] = e(100_000 * 2, 100_000);
          return out;
        }
        case 'estimatesmartfee':
          return params[0] === 1 ? { feerate: 0.00000997, blocks: 2 } : params[0] === 3 ? { feerate: 0.000005, blocks: 3 } :
            { errors: ['Insufficient data or no feerate found'], blocks: 0 };
        default:
          throw new Error(`unexpected RPC ${method}`);
      }
    },
  };

  const content = new Map();
  const infos = new Map();
  const delegates = new Map();
  for (const [height, list] of Object.entries(INSCRIPTIONS)) {
    list.forEach(([iid, type, body, parents, charms = [], delegate = null], i) => {
      content.set(iid, { type, body: body ?? '<!doctype html><h1>hi</h1>' });
      infos.set(iid, { id: iid, number: Number(height) * 10 + i, height: Number(height), content_type: type,
        effective_content_type: type, charms, parents });
      delegates.set(iid, delegate);
    });
  }
  const NI = {
    'name/alice.ltc': { name: 'alice.ltc', registration: { id: REG, number: 1, height: 111, owner: 'ltc1q…' }, set: { id: IDS.set, site: ROOT } },
    [`site/${ROOT}`]: { root: ROOT, versions: [{ id: IDS.v1, number: 1, height: 111, message: 'first' },
      { id: IDS.v2, number: 2, height: 112, message: '<b>two</b>' }] },
    [`ring/${RING}`]: { id: RING, title: 'Area 51', members: ['alice.ltc', 'bob.ltc', ROOT], update: IDS.update },
  };

  const reply = (body, status = 200, type = 'application/json') =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': type } });

  world.fetch = async (url, init = {}) => {
    const { origin, pathname } = new URL(url);
    world.fetches.push(`${init.method ?? 'GET'} ${origin}${pathname}`);
    if (world.ordDown && origin === 'http://ord.fake') throw new TypeError('fetch failed');
    if (origin === 'http://ni.fake' || pathname.startsWith('/ni/')) {
      if (world.niHeight == null) return reply('<h1>404</h1>', 404, 'text/html');
      const path = pathname.replace(/^\/ni\/api\//, '');
      if (path === 'status') {
        return reply({ chain: 'mainnet', start: world.niStart ?? 105, height: world.niHeight, ord_height: world.ordHeight,
          ops: 7, names: 1, sites: 1, rings: 1, signs: world.signs ?? null });
      }
      return NI[decodeURIComponent(path)] ? reply(NI[decodeURIComponent(path)]) : reply({ error: 'not found' }, 404);
    }
    let m;
    if (pathname === '/status') {
      return reply({ chain: 'mainnet', height: world.ordHeight, inscriptions: 26_848_557, runes: 684, rune_index: true,
        sat_index: true, address_index: true });
    }
    if ((m = /^\/r\/blockhash\/(\d+)$/.exec(pathname))) {
      return Number(m[1]) > world.ordHeight ? reply({ error: 'not found' }, 404) : reply(JSON.stringify(hashOf(Number(m[1]))));
    }
    if ((m = /^\/inscriptions\/block\/(\d+)\/(\d+)$/.exec(pathname))) {
      const ids = (INSCRIPTIONS[m[1]] ?? []).map((x) => x[0]);
      return reply({ ids: ids.slice(Number(m[2]) * 100, Number(m[2]) * 100 + 100), more: false, page_index: Number(m[2]) });
    }
    if (pathname === '/inscriptions' && init.method === 'POST') return reply(JSON.parse(init.body).map((x) => infos.get(x)));
    if ((m = /^\/r\/inscription\/(.+)$/.exec(pathname)) && infos.has(m[1])) {
      return reply({ ...infos.get(m[1]), delegate: delegates.get(m[1]) });
    }
    if ((m = /^\/content\/(.+)$/.exec(pathname)) && content.has(m[1])) {
      const c = content.get(m[1]);
      return reply(c.body, 200, c.type);
    }
    return reply({ error: 'not found' }, 404);
  };
  return world;
}
