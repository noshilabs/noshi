// ni-indexer — following ord block by block from the activation height (or --start) to ord's tip.
//
// A block is read whole (hash, inscription ids, metadata, the candidates' content, and each new version's index.html
// the index hasn't read yet) and checked against ord's hash before and after, then stored in one transaction. Before
// each block, the stored hash below it is compared with ord's; a mismatch is a reorg: walk back to the fork, drop
// everything at or above it, and go on from there.

import { parseOp, filePath } from 'ni-protocol';
import { OrdError } from './ord.js';
import { pageText } from './text.js';

const OP_TYPES = new Set(['application/json', 'text/plain']);
const MAX_BACKOFF = 30_000;
const MAX_ONCE_ERRORS = 5;

const sleep = (ms, signal) => new Promise((resolve) => {
  if (signal?.aborted) return resolve();
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
});

/** ord changed under us while a block was read; reading it again fixes it. */
class Moved extends Error {}

function mediaType(contentType) {
  return typeof contentType === 'string' ? contentType.split(';')[0].trim().toLowerCase() : '';
}

/**
 * Could this inscription be an op? JSON or plain text by its own content type, bound, and with no delegate (when
 * the delegate's type differs ord says so here; a delegate of the same type is caught after parsing).
 * @param {object} info api::Inscription from POST /inscriptions
 */
export function isCandidate(info) {
  if (!OP_TYPES.has(mediaType(info.content_type))) return false;
  if (info.charms?.includes('unbound')) return false;
  return info.effective_content_type == null || info.effective_content_type === info.content_type;
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * The sync loop for one index.
 * @param {object} args
 * @param {object} args.ord a client from makeOrd
 * @param {object} args.db an index from openDb
 * @param {string} args.chain mainnet | testnet | regtest
 * @param {number} args.start the first block to index
 * @param {number} [args.stop] the last block to index (tests and rebuild checks); default: follow ord
 * @param {number} [args.lookahead] blocks read ahead while one is stored
 * @param {number} [args.concurrency] content requests at once
 * @param {(msg: string) => void} [args.log]
 */
export function makeSync({ ord, db, chain, start, stop = Infinity, lookahead = 8, concurrency = 8, log = () => {} }) {
  if (!Number.isSafeInteger(start) || start < 0) throw new TypeError('start must be a block height');
  const stats = { blocks: 0, inscriptions: 0, candidates: 0, ops: 0, reorgs: 0, errors: 0 };

  // An index belongs to one chain and one start; mixing them would make a state no other indexer has
  const had = { chain: db.meta('chain'), start: db.meta('start') };
  if (had.chain !== null && (had.chain !== chain || Number(had.start) !== start)) {
    throw new Error(`the index was built for ${had.chain} from ${had.start}; use --rebuild to start over`);
  }
  db.setMeta('chain', chain);
  db.setMeta('start', start);

  // The block's hash and its parent's, read together before and after the block: the pair is one snapshot of ord's
  // chain, so the parent link can be checked without asking ord again
  const hashes = (height) => Promise.all([height > start ? ord.blockhash(height - 1) : null, ord.blockhash(height)]);

  async function readBlock(height) {
    const [prev, hash] = await hashes(height);
    if (hash === null) throw new Moved(`ord has no block ${height}`);
    const ids = await ord.blockInscriptions(height);
    const infos = await ord.inscriptions(ids);
    infos.forEach((info, i) => {
      if (info.id !== ids[i] || info.height !== height) throw new Moved(`block ${height} changed while read`);
    });
    const candidates = infos.map((info, pos) => ({ info, pos })).filter(({ info }) => isCandidate(info));
    const found = await mapLimit(candidates, concurrency, async ({ info, pos }) => {
      const content = await ord.content(info.id);
      const op = content && parseOp(new Uint8Array(content.bytes), info.content_type);
      if (!op) return null;
      // An op is the inscription's own body: one with a delegate is not an op, whatever ord serves for it
      const r = await ord.recursive(info.id);
      if (r === null) throw new Moved(`${info.id} vanished`);
      if (r.delegate != null) return null;
      return { id: info.id, pos, number: info.number, parents: info.parents ?? [], op, time: info.timestamp ?? null };
    });
    const ops = found.filter(Boolean);
    const pages = await mapLimit(newPages(ops), concurrency, readPage);
    const [prev2, hash2] = await hashes(height);
    if (prev2 !== prev || hash2 !== hash) throw new Moved(`block ${height} was replaced while read`);
    return { height, hash, prev, inscriptions: ids, ops, pages: pages.filter(Boolean), candidates: candidates.length };
  }

  // The index.html of each new version, when the index hasn't read it yet
  function newPages(ops) {
    const files = new Set();
    for (const { id, op } of ops) {
      const file = op.op === 'commit' ? filePath(op, id, '') : null;
      if (file && !db.page(file)) files.add(file);
    }
    return [...files];
  }

  // What an index.html says (text.js), as ord serves it (a delegate's content for its own). Nothing for an id ord
  // doesn't serve, so a later version reads it again; a file too big to be read is a page with nothing to say.
  async function readPage(file) {
    let content;
    try {
      content = await ord.content(file);
    } catch (err) {
      if (!(err instanceof OrdError && err.status === 200)) throw err;
      return { file, title: null, description: null, keywords: null };
    }
    return content && { file, ...pageText(content.contentType, content.bytes) };
  }

  // Walks back from `height` to the highest block whose stored hash ord still has, and drops everything above it
  async function rewind(height) {
    let h = height;
    while (h >= start && db.hashAt(h) !== null && db.hashAt(h) !== (await ord.blockhash(h))) h--;
    const fork = h + 1;
    db.rollback(fork);
    stats.reorgs++;
    log(`reorg: dropped blocks from ${fork} (stored tip was ${height})`);
    return fork;
  }

  // Stores blocks up to `limit`, reading ahead; returns the number stored
  async function catchUp(from, limit) {
    const pending = new Map();
    const want = (h) => {
      if (h > limit || pending.has(h)) return;
      const p = readBlock(h);
      p.catch(() => {}); // awaited below, or dropped on a reorg
      pending.set(h, p);
    };
    let stored = 0;
    let shown = Date.now();
    for (let h = from; h <= limit; h++) {
      for (let k = h; k < h + lookahead; k++) want(k);
      const block = await pending.get(h);
      pending.delete(h);
      if (h > start && block.prev !== db.hashAt(h - 1)) {
        await rewind(h - 1);
        return stored;
      }
      db.addBlock(block);
      stored++;
      stats.blocks++;
      stats.inscriptions += block.inscriptions.length;
      stats.candidates += block.candidates;
      stats.ops += block.ops.length;
      if (Date.now() - shown > 10_000) {
        shown = Date.now();
        log(`block ${h} of ${limit}: ${JSON.stringify(stats)}`);
      }
    }
    return stored;
  }

  /**
   * One pass: check the stored tip against ord, then store every block up to ord's tip (or `stop`).
   * @returns {Promise<{ stored: number, height: number|null, ordHeight: number|null }>}
   */
  async function step() {
    const ordHeight = await ord.blockheight();
    let tip = db.tip();
    if (tip && tip.hash !== (await ord.blockhash(tip.height))) {
      await rewind(tip.height);
      return { stored: 0, rewound: true, height: db.tip()?.height ?? null, ordHeight };
    }
    const from = tip ? tip.height + 1 : start;
    const limit = Math.min(ordHeight ?? -1, stop);
    const stored = from <= limit ? await catchUp(from, limit) : 0;
    tip = db.tip();
    return { stored, rewound: false, height: tip?.height ?? null, ordHeight };
  }

  /**
   * Follows ord until the signal aborts; with `once`, returns at the tip (or `stop`). Errors back off and retry;
   * with `once`, five in a row end the run.
   * @param {{ once?: boolean, signal?: AbortSignal, poll?: number }} [opts]
   */
  async function run({ once = false, signal, poll = 1000 } = {}) {
    let delay = poll;
    let failures = 0;
    while (!signal?.aborted) {
      let r;
      try {
        r = await step();
        failures = 0;
      } catch (err) {
        if (!(err instanceof Moved)) {
          stats.errors++;
          failures++;
          log(`error: ${err.message}`);
          if (once && failures >= MAX_ONCE_ERRORS) throw err;
        }
        await sleep(delay, signal);
        delay = Math.min(delay * 2, MAX_BACKOFF);
        continue;
      }
      if (r.stored > 0 || r.rewound) {
        delay = poll;
        continue;
      }
      if (once || (r.height !== null && r.height >= stop)) return r;
      await sleep(delay, signal);
      delay = Math.min(delay * 2, MAX_BACKOFF);
    }
    return null;
  }

  return { step, run, stats, readBlock };
}
