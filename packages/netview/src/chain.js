// ni-netview — what the page shows about the chain, read from the node's RPC. These are the only calls netview makes
// (RPC_CALLS), so a node can give it a user of its own that may make no others (rpcwhitelist, README).
//
// Units: amounts in litoshis (1 LTC = 100,000,000), fee rates in litoshis per virtual byte (lit/vB). The node reports
// LTC and LTC per 1,000 vB; both are converted here, once.

/** Every RPC method netview calls: the rpcwhitelist for its user. */
export const RPC_CALLS = Object.freeze(['getblockchaininfo', 'getdeploymentinfo', 'getnetworkinfo', 'uptime',
  'getblockhash', 'getblockheader', 'getblock', 'getblockstats', 'getmempoolinfo', 'getrawmempool',
  'estimatesmartfee']);

/** A block's weight limit, and the share the projected next block leaves for the coinbase (as Core's miner does). */
export const MAX_BLOCK_WEIGHT = 4_000_000;
const COINBASE_RESERVE = 4000;
/** MWEB's own limit per block (Litecoin's mw::MAX_BLOCK_WEIGHT), in its own weight units (getrawmempool mwebweight). */
export const MAX_MWEB_WEIGHT = 21_000;
/** The fee levels of the mempool histogram, in lit/vB: each bucket is [from, next from). */
export const FEE_BUCKETS = Object.freeze([0, 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 30, 40, 50, 75, 100, 150, 200, 300,
  500, 1000]);
const STATS = ['totalfee', 'minfeerate', 'maxfeerate', 'avgfeerate', 'feerate_percentiles', 'subsidy', 'ins', 'outs'];
/** A synced node may trail its headers by a block or two while one arrives. */
const SYNCED_SLACK = 2;
/** Past this many waiting transactions only the mempool's totals are read: each one's entry costs memory and time. */
export const MAX_MEMPOOL_TXS = 30_000;
/** How long one of headers and blocks holds still while the other moves before a node in initial download is called
 * reindexing (readNode). A new block comes every 2½ minutes, so half an hour without one almost never happens. */
export const REINDEX_STILL_MS = 30 * 60_000;

const lit = (ltc) => Math.round(ltc * 1e8);
/** LTC per 1,000 vB (estimatesmartfee, mempoolminfee) → lit/vB, to 0.001 */
const perVb = (ltcPerKvb) => Math.round(ltcPerKvb * 1e8) / 1000;
const NETWORKS = { main: 'mainnet', test: 'testnet', regtest: 'regtest', signet: 'signet' };

/** "/LitecoinCore:0.21.5.8/" → "Litecoin Core 0.21.5.8" */
export function version(subversion) {
  return String(subversion ?? '').replace(/^\/|\/$/g, '').split('/')[0].replace(':', ' ')
    .replace(/^LitecoinCore\b/, 'Litecoin Core');
}

/** The MWEB deployment from getblockchaininfo's softforks (0.21) or getdeploymentinfo's deployments (24):
 * { active, since, status }, or null where it has none. */
function mwebDeployment(softforks) {
  const fork = softforks?.mweb;
  if (!fork) return null;
  const params = fork.bip8 ?? fork.bip9 ?? {};
  return { active: Boolean(fork.active), since: fork.active ? (fork.height ?? params.since ?? null) : null,
    status: params.status ?? (fork.active ? 'active' : null) };
}

/**
 * The node: chain, version, heights, sync, peers (a count; addresses are never read), uptime, MWEB.
 *
 * Litecoin Core 0.21 doesn't say over RPC that it is reindexing. During a reindex it reads blocks from its own disk
 * and asks peers for nothing: first its headers climb while its blocks stay at the start, then its blocks climb
 * toward headers that stay put. A sync from peers moves both, the headers to the network's tip within minutes, and
 * then with every new block. So a node in initial download is called reindexing when, while netview watched, one of
 * the two held still for REINDEX_STILL_MS as the other moved; or when its headers are level with its blocks on a chain
 * more than a day old, after its first two minutes, with peers (one without peers is waiting for them: syncing).
 * @param {{ call: Function }} rpc
 * @param {number} [now] ms
 * @param {object} [seen] the last heights and when each moved, kept between reads by the caller
 */
export async function readNode(rpc, now = Date.now(), seen = {}) {
  let info;
  try {
    info = await rpc.call('getblockchaininfo');
  } catch (err) {
    // -28: loading the block index, verifying blocks, … ; the node says which
    if (err.code === -28) return { state: 'starting', message: err.message.replace(/^\w+: /, '') };
    throw err;
  }
  const [net, uptime] = await Promise.all([rpc.call('getnetworkinfo'), rpc.call('uptime')]);
  // Litecoin Core 24 moved the deployments from getblockchaininfo's softforks to getdeploymentinfo, entry for entry;
  // a node that refuses the call shows no MWEB
  const deployments = info.softforks
    ?? (await rpc.call('getdeploymentinfo').then((r) => r?.deployments ?? null, () => null));
  const ibd = Boolean(info.initialblockdownload);
  const behind = info.headers - info.blocks;
  const stale = now / 1000 - info.mediantime > 86_400;
  if (seen.headers !== info.headers) Object.assign(seen, { headers: info.headers, headersAt: now });
  if (seen.blocks !== info.blocks) Object.assign(seen, { blocks: info.blocks, blocksAt: now });
  const still = (at) => now - at >= REINDEX_STILL_MS;
  let state = 'syncing';
  if (!ibd && behind <= SYNCED_SLACK) state = 'synced';
  else if (ibd && still(seen.headersAt) !== still(seen.blocksAt)) state = 'reindexing';
  else if (ibd && behind <= 1 && stale && uptime > 120 && net.connections > 0) state = 'reindexing';
  const progress = Math.min(1, Math.max(0, info.verificationprogress ?? 0));
  return {
    state,
    chain: info.chain,
    network: NETWORKS[info.chain] ?? info.chain,
    version: version(net.subversion),
    height: info.blocks,
    headers: info.headers,
    sync: state === 'synced' ? 100 : Math.floor(progress * 1e6) / 1e4,
    reindexing: state === 'reindexing',
    peers: net.connections,
    peersIn: net.connections_in ?? null,
    peersOut: net.connections_out ?? null,
    uptime,
    sizeOnDisk: info.size_on_disk ?? null,
    mweb: mwebDeployment(deployments),
    tip: { hash: info.bestblockhash, height: info.blocks, mediantime: info.mediantime },
  };
}

/** The share of a sorted list at q (0..1), or null for an empty one. */
function quantile(sorted, q) {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
}

/**
 * The block a miner would make now, near enough: transactions by their package's fee rate (with the ancestors they
 * need), highest first, up to a block's weight and MWEB's limit. Core's miner does the same with exact packages.
 * @param {Array<{ weight: number, vsize: number, fee: number, rate: number, packageRate: number, mweb: number }>} txs
 */
export function projectBlock(txs) {
  const sorted = [...txs].sort((a, b) => b.packageRate - a.packageRate || b.rate - a.rate);
  const picked = [];
  let weight = 0;
  let mweb = 0;
  for (const tx of sorted) {
    if (weight + tx.weight > MAX_BLOCK_WEIGHT - COINBASE_RESERVE || mweb + tx.mweb > MAX_MWEB_WEIGHT) continue;
    picked.push(tx);
    weight += tx.weight;
    mweb += tx.mweb;
    if (weight > MAX_BLOCK_WEIGHT - COINBASE_RESERVE - 400) break; // full: nothing smaller than a payment fits
  }
  const rates = picked.map((tx) => tx.packageRate).sort((a, b) => a - b);
  return {
    txs: picked.length,
    vsize: picked.reduce((n, tx) => n + tx.vsize, 0),
    weight,
    fees: picked.reduce((n, tx) => n + tx.fee, 0),
    feeRange: rates.length ? [rates[0], rates.at(-1)] : null,
    medianFee: quantile(rates, 0.5),
  };
}

const round1 = (n) => Math.round(n * 10) / 10;

/**
 * The mempool: size, fees, a histogram of fee levels, the projected next block and the node's estimates for 1, 3
 * and 6 blocks. Past MAX_MEMPOOL_TXS waiting, only the totals: the fees, histogram and next block are null.
 * @param {{ call: Function }} rpc
 */
export async function readMempool(rpc) {
  const [info, ...estimates] = await Promise.all([rpc.call('getmempoolinfo'),
    ...[1, 3, 6].map((n) => rpc.call('estimatesmartfee', n).catch(() => null))]);
  const vsize = info.bytes;
  const totals = {
    txs: info.size,
    vsize,
    usage: info.usage,
    maxUsage: info.maxmempool,
    minFee: perVb(Math.max(info.mempoolminfee ?? 0, info.minrelaytxfee ?? 0)),
    blocks: Math.round((vsize / ((MAX_BLOCK_WEIGHT - COINBASE_RESERVE) / 4)) * 100) / 100,
    estimates: Object.fromEntries([1, 3, 6].map((n, i) => [n, estimates[i]?.feerate != null ?
      perVb(estimates[i].feerate) : null])),
  };
  if (info.size > MAX_MEMPOOL_TXS) return { ...totals, totalFee: null, histogram: null, next: null };
  const entries = await rpc.call('getrawmempool', true);
  const txs = Object.values(entries).map((e) => {
    const fee = lit(e.fees?.base ?? e.fee);
    const ancestorFee = lit(e.fees?.ancestor ?? fee / 1e8);
    return { weight: e.weight ?? e.vsize * 4, vsize: e.vsize, fee, rate: fee / e.vsize, mweb: e.mwebweight ?? 0,
      packageRate: e.ancestorsize ? ancestorFee / e.ancestorsize : fee / e.vsize };
  });
  const histogram = FEE_BUCKETS.map((from, i) => ({ from, to: FEE_BUCKETS[i + 1] ?? null, txs: 0, vsize: 0 }));
  for (const tx of txs) {
    let i = histogram.length - 1;
    while (i > 0 && tx.rate < histogram[i].from) i--;
    histogram[i].txs++;
    histogram[i].vsize += tx.vsize;
  }
  const next = projectBlock(txs);
  for (const key of ['feeRange', 'medianFee']) {
    if (Array.isArray(next[key])) next[key] = next[key].map(round1);
    else if (next[key] != null) next[key] = round1(next[key]);
  }
  const { estimates: est, ...rest } = totals;
  return { ...rest, totalFee: txs.reduce((n, tx) => n + tx.fee, 0), histogram, next, estimates: est };
}

/**
 * One block's summary: from its header (MWEB's pool), getblock (size, weight, MWEB's inputs, outputs and kernels)
 * and getblockstats (fees). Everything here is fixed by the hash.
 * @param {{ call: Function }} rpc
 * @param {string} hash
 */
export async function readBlock(rpc, hash) {
  const [header, block, stats] = await Promise.all([
    rpc.call('getblockheader', hash),
    rpc.call('getblock', hash, 1),
    // The genesis block has no undo data, so no stats
    rpc.call('getblockstats', hash, STATS).catch(() => null),
  ]);
  const p = stats?.feerate_percentiles;
  return {
    height: header.height,
    hash,
    prev: header.previousblockhash ?? null,
    time: header.time,
    mediantime: header.mediantime,
    txs: header.nTx,
    size: block.size,
    weight: block.weight,
    fees: stats ? { min: stats.minfeerate, max: stats.maxfeerate, median: p?.[2] ?? null, percentiles: p ?? null,
      avg: stats.avgfeerate, total: stats.totalfee } : null,
    subsidy: stats?.subsidy ?? null,
    mweb: block.mweb ? {
      kernels: block.mweb.kernels?.length ?? header.mweb_header?.num_kernels ?? 0,
      inputs: block.mweb.inputs?.length ?? 0,
      outputs: block.mweb.outputs?.length ?? 0,
      pool: header.mweb_amount ?? null,
      change: header.mweb_amount != null && header.prev_mweb_amount != null ?
        header.mweb_amount - header.prev_mweb_amount : null,
    } : null,
  };
}

/** What a transaction is, as far as the page says: the coinbase, MWEB's HogEx (the pool), a peg-in, or a payment. */
function txKind(tx) {
  if (tx.vin?.[0]?.coinbase !== undefined) return 'coinbase';
  if (tx.vout?.[0]?.scriptPubKey?.type === 'witness_mweb_hogaddr') return 'hogex';
  if (tx.vout?.some((o) => o.scriptPubKey?.type === 'witness_mweb_pegin')) return 'pegin';
  return null;
}

/**
 * A block's transactions, short (getblock with verbosity 2, then only what the page shows), and its MWEB peg-ins
 * (outputs into MWEB) and peg-outs (the HogEx's outputs after the pool's).
 * @param {{ call: Function }} rpc
 * @param {string} hash
 */
export async function readBlockTxs(rpc, hash) {
  const block = await rpc.call('getblock', hash, 2);
  const pegins = { count: 0, amount: 0 };
  const pegouts = { count: 0, amount: 0 };
  const txs = block.tx.map((tx) => {
    const kind = txKind(tx);
    for (const out of tx.vout) {
      if (out.scriptPubKey?.type === 'witness_mweb_pegin') {
        pegins.count++;
        pegins.amount += lit(out.value);
      }
    }
    if (kind === 'hogex') {
      for (const out of tx.vout.slice(1)) {
        pegouts.count++;
        pegouts.amount += lit(out.value);
      }
    }
    return { txid: tx.txid, kind, size: tx.size, vsize: tx.vsize, weight: tx.weight, ins: tx.vin.length,
      outs: tx.vout.length, value: tx.vout.reduce((n, o) => n + lit(o.value), 0) };
  });
  return { txs, pegins, pegouts };
}
