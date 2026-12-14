// ni-desktop-ui — the mock's "Litecoin, live" (Backend.network): netview's JSON made from the mock's chain, the way
// ni-core's network view reads a node and the indexes. Each block carries what happened on The New Internet in it:
// the web's versions, names and webrings at their heights, and this wallet's own. What only a real node would say
// (how many transactions, their fees, MWEB's coins) is made up from the height, the same every time it is asked.

import type { MockState } from './fixtures';
import type { NetBlock, NetOp, NetOurs, NetworkView } from './types';
import { isInFlight } from '../lib/plan';


/** Blocks after which nothing in a block can change (ni-core's FINAL_DEPTH). */
const FINAL_DEPTH = 6;

/** How many blocks the view lists, as netview's /api/blocks?count=8. */
export const LIVE_BLOCKS = 8;

const CHAIN_NAME = { mainnet: 'main', testnet: 'test', regtest: 'regtest', playground: 'regtest', custom: 'regtest' } as const;

/** A number from 0 to 1 for a height and a salt: the same every time. */
function noise(height: number, salt: number): number {
  let t = (Math.imul(height, 2654435761) ^ Math.imul(salt + 1, 40503)) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const between = (h: number, salt: number, lo: number, hi: number) => lo + Math.floor(noise(h, salt) * (hi - lo + 1));

/** A block's hash, made from its height. */
function blockHash(height: number): string {
  let out = '';
  for (let i = 0; out.length < 64; i++) out += Math.floor(noise(height, 1000 + i) * 0xffffffff).toString(16).padStart(8, '0');
  return `0000${out.slice(4, 64)}`;
}

/** What happened on The New Internet at a height: names, versions (and the pointer a first version comes with), rings. */
function opsAt(s: MockState, h: number): NetOp[] {
  const ops: NetOp[] = [];
  for (const n of s.names) {
    if (n.revealHeight === h) ops.push({ kind: 'name', id: n.registrationId, name: n.name, counts: true });
  }
  for (const [name, o] of s.others) {
    if (o.height === h) ops.push({ kind: 'name', id: o.registrationId, name, counts: true });
  }
  const sites = [
    ...s.web.map((w) => ({ name: w.name as string | null, root: w.root as string | null, versions: w.versions })),
    ...s.sites.map((x) => ({ name: x.name, root: x.root, versions: x.versions })),
  ];
  for (const site of sites) {
    for (const v of site.versions) {
      if (v.height !== h) continue;
      const files = v.number === 1 ? Object.keys(v.tree).length : v.changes.added + v.changes.changed;
      ops.push({ kind: 'commit', id: v.commitId, root: site.root, version: v.number, message: v.message, files, counts: true });
      // a first version comes with its name's pointer, in a transaction of its own
      if (v.number === 1 && site.name) ops.push({ kind: 'set', id: `${blockHash(h + 7_000_000)}i0`, name: site.name, site: site.root, counts: true });
    }
  }
  for (const r of s.rings) {
    if (r.height === h) ops.push({ kind: 'ring', id: r.id, ring: r.id, update: false, title: r.title, members: r.members.length, counts: true });
  }
  return ops;
}

function block(s: MockState, h: number): NetBlock {
  const ops = opsAt(s, h);
  const ours = s.ops.flatMap((m) => {
    const at = m.op.kind === 'name.claim' ? [m.commitHeight, m.confirmHeight] : [m.confirmHeight];
    return at.includes(h) ? m.op.txids : [];
  });
  // the coinbase and MWEB's HogEx, people's payments, two transactions per inscription (a commit and a reveal)
  const txs = 2 + between(h, 1, 0, 28) + ops.length * 2 + ours.length;
  const vsize = 330 + txs * between(h, 2, 180, 420);
  const min = 1;
  const max = Math.max(2, between(h, 3, 2, 40));
  const median = Math.min(max, between(h, 4, 1, 4));
  const fees = txs <= 2 ? null : {
    min, max, median,
    percentiles: [1, Math.min(max, median), median, Math.min(max, median + between(h, 5, 0, 3)), Math.min(max, median + between(h, 6, 2, 12))],
    avg: Math.round((median + max) / 2), total: (txs - 2) * between(h, 7, 300, 2_400),
  };
  const mainnet = s.network === 'mainnet' || s.network === 'testnet';
  const change = Math.round((noise(h, 8) - 0.45) * (mainnet ? 400 : 4) * 1e8);
  return {
    height: h,
    hash: blockHash(h),
    prev: blockHash(h - 1),
    time: Math.floor(s.tipAt / 1000) - (s.height - h) * s.blockSeconds,
    mediantime: Math.floor(s.tipAt / 1000) - (s.height - h + 5) * s.blockSeconds,
    txs,
    size: vsize + txs * 40,
    weight: vsize * 4 - txs * 60,
    fees,
    subsidy: mainnet ? 625_000_000 : 0,
    mweb: { kernels: between(h, 9, 0, 3), inputs: between(h, 10, 0, 4), outputs: between(h, 11, 0, 6), pool: (mainnet ? 520_193 : 12) * 1e8 + h * 1_000, change },
    // each op is an inscription, and a version's new files are too
    ni: {
      inscriptions: ops.reduce((n, op) => n + (op.kind === 'commit' ? 1 + op.files : 1), 0),
      ops, active: true, pending: false, more: 0, final: s.height - h >= FINAL_DEPTH,
    },
    ours,
  };
}

/** The network view of the mock's chain now. */
export function networkView(s: MockState): NetworkView {
  const h = s.height;
  const now = Math.floor(Date.now() / 1000);
  const chain = CHAIN_NAME[s.network];
  const network = s.network === 'custom' ? 'regtest' : s.network;
  // this wallet's transactions on their way: waiting in the mempool until their block, then in it until final
  const ours: NetOurs[] = s.ops.filter((m) => isInFlight(m.op.state) && m.op.state !== 'planned').flatMap((m) => m.op.txids.map((txid, i) => {
    const mined = m.op.kind === 'name.claim' ? (i === 0 ? m.commitHeight : m.confirmHeight) : m.confirmHeight;
    return { txid, operation: m.op.id, kind: m.op.kind, state: m.op.state, place: mined != null ? 'block' : 'mempool', height: mined ?? null } satisfies NetOurs;
  }));
  const waiting = ours.filter((o) => o.place === 'mempool').map((o) => o.txid);
  const pending = between(h, 20, 3, 40) + waiting.length;
  const vsize = pending * between(h, 21, 160, 260);
  const bands = [[1, 2], [2, 3], [3, 5], [5, 10], [10, null]] as const;
  const shares = [0.45, 0.25, 0.15, 0.1, 0.05];
  const blocks = Array.from({ length: Math.min(LIVE_BLOCKS, h) }, (_, i) => block(s, h - i));
  const mainnet = s.network === 'mainnet';
  return {
    network,
    source: 'netview',
    node: {
      state: 'synced', chain, network: chain, version: 'Litecoin Core 0.21.5.8', height: h, headers: h, sync: 100,
      reindexing: false, peers: mainnet ? 12 : 3, peersIn: mainnet ? 4 : 0, peersOut: mainnet ? 8 : 3,
      uptime: 3 * 86_400 + 7 * 3600 + 12 * 60, sizeOnDisk: mainnet ? 187_300_000_000 : 41_700_000,
      mweb: { active: true, since: mainnet ? 2_265_984 : 432, status: 'active' },
      tip: { hash: blockHash(h), height: h, mediantime: Math.floor(s.tipAt / 1000) - 5 * s.blockSeconds },
      updated: now,
    },
    mempool: {
      txs: pending, vsize, usage: vsize * 3, maxUsage: 300_000_000, totalFee: vsize * 2, minFee: 1, blocks: Math.max(1, Math.ceil(vsize / 1_000_000)),
      histogram: bands.map(([from, to], i) => {
        const n = Math.max(i === 4 ? 0 : 1, Math.round(pending * shares[i]!));
        return { from, to, txs: n, vsize: n * 210 };
      }),
      next: { txs: pending, vsize, weight: vsize * 4, fees: vsize * 2, feeRange: [1, between(h, 22, 8, 30)], medianFee: 2 },
      estimates: { '1': mainnet ? 4 : 5, '3': 2, '6': 1 },
      updated: now,
      ours: waiting,
    },
    blocks,
    index: {
      ord: { up: true, chain, height: h, lag: 0, inscriptions: s.nextNumber + 1_200, runes: 0, sats: false, addresses: true },
      ni: {
        up: true, chain, start: 1, height: h, lag: 0, names: s.names.length + s.others.size,
        sites: s.web.length + s.sites.filter((x) => x.root).length, rings: s.rings.length, ops: null,
      },
      updated: now,
    },
    ours,
    unknown: [],
    problems: [],
  };
}
