// ni-netview — the data behind the page and the API, shared by every visitor: the node, the mempool, the latest
// blocks with what happened on The New Internet in each, one block with its transactions, and the indexes. Every
// read goes through a cache (src/cache.js); the node sees at most a few calls at once (RPC_AT_ONCE), however many
// people watch, and a few waiting (RPC_QUEUE): past that a request is turned away (503) rather than queued. A block
// asked for by height or hash that isn't cached is read in a small queue of its own (DETAIL_AT_ONCE, DETAIL_QUEUE), so
// old blocks asked for one after another can't hold up the live view.

import { memo, keyed, limiter } from './cache.js';
import { readNode, readMempool, readBlock, readBlockTxs } from './chain.js';
import { makeIndexes } from './ord.js';

/** Blocks /api/blocks returns at most, and transactions per page of /api/block. */
export const MAX_BLOCKS = 30;
export const TXS_PER_PAGE = 25;
/** Calls to the node at once, and waiting; the blocks whose transactions are read at once (getblock 2 is the big
 * one); and the blocks asked for by height or hash that aren't cached, read at once and waiting. */
const RPC_AT_ONCE = 4;
const RPC_QUEUE = 64;
const HEAVY_AT_ONCE = 1;
const HEAVY_QUEUE = 4;
const DETAIL_AT_ONCE = 1;
const DETAIL_QUEUE = 8;

class NotFound extends Error {
  constructor(message) {
    super(message);
    this.status = 404;
  }
}

/**
 * @param {object} deps
 * @param {{ call: Function }} deps.rpc the node (makeRpc, or ni-wallet's)
 * @param {string} [deps.ord] ord's URL
 * @param {string} [deps.indexer] the NI index's URL (default: ord's; our ord fork serves /ni/api/)
 * @param {Function} [deps.fetch]
 * @param {() => number} [deps.now]
 * @param {number} [deps.ttl] how long an answer is reused, ms (1,000 to 2,000)
 */
export function makeNetview({ rpc, ord, indexer = ord, fetch = globalThis.fetch, now = Date.now, ttl = 2000 }) {
  const gate = limiter(RPC_AT_ONCE, { queue: RPC_QUEUE });
  const node = { call: (method, ...params) => gate(() => rpc.call(method, ...params)) };
  const detail = limiter(DETAIL_AT_ONCE, { queue: DETAIL_QUEUE });
  const heavy = limiter(HEAVY_AT_ONCE, { queue: HEAVY_QUEUE });
  const indexes = makeIndexes({ ord, indexer, fetch });
  // headers and blocks, and when each last moved: how a reindex shows (readNode)
  const seen = {};

  const nodeInfo = memo(() => readNode(node, now(), seen), { ttl, now });
  // getrawmempool's size follows the mempool's: a slow answer is asked for less often (at most every 30 s)
  const mempool = memo(() => readMempool(node), { ttl: (ms) => Math.min(30_000, Math.max(ttl, ms * 20)), now });
  const ordStatus = memo(() => indexes.ordStatus(), { ttl, now });
  const niStatus = memo(() => indexes.niStatus(), { ttl, now });
  // Fixed by the hash: kept. One asked for by its own page that isn't cached yet is read in the detail queue
  const summaries = keyed((hash, queued = false) => (queued ? detail(() => readBlock(node, hash)) :
    readBlock(node, hash)), { max: 200, now });
  const transactions = keyed((hash) => heavy(() => readBlockTxs(node, hash)), { max: 8, now });
  const hashAt = keyed(async (height) => {
    try {
      return await node.call('getblockhash', Number(height));
    } catch (err) {
      if (err.code === -8) throw new NotFound(`no block ${height} yet`);
      throw err;
    }
  }, { max: 100, ttl, now });

  async function status() {
    const [o, n] = await Promise.all([ordStatus(), niStatus()]);
    return { ord: o, ni: n };
  }

  // What happened on The New Internet in a block, kept until it can't change (or briefly, while it can)
  const views = keyed(async (key) => {
    const [height, hash] = key.split(':');
    return indexes.block({ height: Number(height), hash }, await status());
  }, { max: 200, ttl: (v) => (v.final ? Infinity : ttl), now });

  async function niOf(block) {
    try {
      return await views(`${block.height}:${block.hash}`);
    } catch {
      return { inscriptions: null, ops: [], active: false, pending: false, more: 0, final: false, error: true };
    }
  }

  // A block's summary, by its hash; a missing block is a 404
  async function summary(hash, queued = false) {
    try {
      return await summaries(hash, queued);
    } catch (err) {
      if (err.code === -5) throw new NotFound('no such block');
      throw err;
    }
  }

  /** The node: GET /api/node */
  async function getNode() {
    return { ...(await nodeInfo()), updated: Math.floor(now() / 1000) };
  }

  /** The mempool: GET /api/mempool */
  async function getMempool() {
    return { ...(await mempool()), updated: Math.floor(now() / 1000) };
  }

  /**
   * The newest blocks, newest first, each with what happened on The New Internet: GET /api/blocks?count=N. Walked
   * back from the tip by hash, so a reorg never mixes two chains.
   * @param {number} count 1..MAX_BLOCKS
   */
  async function getBlocks(count) {
    const info = await nodeInfo();
    if (info.state === 'starting' || !info.tip?.hash) return { tip: null, blocks: [] };
    const blocks = [];
    let hash = info.tip.hash;
    while (hash && blocks.length < count) {
      const b = await summary(hash);
      blocks.push(b);
      hash = b.prev;
    }
    const ni = await Promise.all(blocks.map(niOf));
    return { tip: info.tip.height, blocks: blocks.map((b, i) => ({ ...b, ni: ni[i] })) };
  }

  /**
   * One block, by height or hash, with a page of its transactions: GET /api/block/<id>?page=N
   * @param {string} id a height or a hash
   * @param {number} page 1..
   */
  async function getBlock(id, page = 1) {
    // A hash may be all digits too: only a short id is a height
    const hash = id.length === 64 ? id : await hashAt(id);
    const b = await summary(hash, true);
    // On the main chain the block's height has its hash; one that isn't (a stale block) has -1 confirmations, as
    // Litecoin Core says
    const main = hashAt(String(b.height)).then((h) => h === hash, (err) => {
      if (err.status === 404) return false;
      throw err;
    });
    const [txs, ni, info, onMain] = await Promise.all([transactions(hash), niOf(b), nodeInfo(), main]);
    const pages = Math.max(1, Math.ceil(txs.txs.length / TXS_PER_PAGE));
    if (page > pages) throw new NotFound(`the block has ${pages} page${pages === 1 ? '' : 's'} of transactions`);
    // An inscription's id begins with its reveal's txid
    const inscribed = new Map();
    for (const op of ni.ops) inscribed.set(op.id.split('i')[0], (inscribed.get(op.id.split('i')[0]) ?? 0) + 1);
    return {
      ...b,
      confirmations: !onMain ? -1 : info.height != null ? Math.max(1, info.height - b.height + 1) : null,
      mweb: b.mweb && { ...b.mweb, pegins: txs.pegins, pegouts: txs.pegouts },
      ni,
      transactions: {
        page, pages, perPage: TXS_PER_PAGE, total: txs.txs.length,
        items: txs.txs.slice((page - 1) * TXS_PER_PAGE, page * TXS_PER_PAGE)
          .map((tx) => (inscribed.has(tx.txid) ? { ...tx, ops: inscribed.get(tx.txid) } : tx)),
      },
    };
  }

  /** ord and the NI index, and how far each trails the node: GET /api/index */
  async function getIndex() {
    const [s, info] = await Promise.all([status(), nodeInfo().catch(() => null)]);
    const height = info?.height ?? null;
    const lag = (h) => (h != null && height != null ? Math.max(0, height - h) : null);
    return {
      ord: s.ord.up ? { ...s.ord, lag: lag(s.ord.height) } : s.ord,
      ni: s.ni.up ? { ...s.ni, lag: lag(s.ni.height) } : s.ni,
      updated: Math.floor(now() / 1000),
    };
  }

  return { node: getNode, mempool: getMempool, blocks: getBlocks, block: getBlock, index: getIndex };
}
