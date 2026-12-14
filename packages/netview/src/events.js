// ni-netview — live updates over server-sent events (GET /api/events). One loop reads the shared caches while anyone
// listens and writes the same bytes to every listener, so a visitor costs the node nothing of their own. Events:
//   node     /api/node, when it changes          blocks   /api/blocks?count=8, when anything in it changes
//   mempool  /api/mempool, when it changes       index    /api/index, when it changes
// plus a comment every `heartbeat` ms so proxies keep the stream open. Listeners are capped in all and per visitor,
// and so is what waits to be sent to them: past 1 MiB for one, or `maxBuffered` for all together, the listeners holding
// the most are dropped first (they reconnect and get the current state), so slow readers can't fill the memory.

export const LIVE_BLOCKS = 8;
const PER_CLIENT = 1 << 20;

/**
 * @param {object} netview makeNetview
 * @param {{ interval?: number, heartbeat?: number, maxClients?: number, maxPerVisitor?: number,
 *   maxBuffered?: number }} [opts] maxBuffered: bytes waiting for all listeners together
 */
export function makeEvents(netview, { interval = 2000, heartbeat = 15_000, maxClients = 500, maxPerVisitor = 8,
  maxBuffered = 32 << 20 } = {}) {
  const clients = new Set();
  const perVisitor = new Map();
  const last = new Map(); // event → the data last sent
  let loop = null;
  let beat = null;
  let ticking = false;
  let ticks = 0;

  function write(res, chunk) {
    // A listener that stopped reading is dropped before its buffer grows further
    if (res.writableLength > PER_CLIENT) return res.destroy();
    res.write(chunk);
  }

  // What waits for all listeners together: past maxBuffered, the ones holding the most go first
  function trim() {
    let total = 0;
    for (const res of clients) total += res.writableLength;
    if (total <= maxBuffered) return;
    const slow = [...clients].sort((a, b) => b.writableLength - a.writableLength);
    for (const res of slow) {
      if (total <= maxBuffered) break;
      total -= res.writableLength;
      res.destroy();
    }
  }

  function emit(event, value) {
    const data = JSON.stringify(value);
    if (last.get(event) === data) return;
    last.set(event, data);
    const chunk = `event: ${event}\ndata: ${data}\n\n`;
    for (const res of clients) write(res, chunk);
    trim();
  }

  async function tick() {
    if (ticking) return;
    ticking = true;
    try {
      const reads = [
        ['node', netview.node()],
        ['blocks', netview.blocks(LIVE_BLOCKS)],
        ['mempool', netview.mempool()],
      ];
      // The indexes move with the blocks; every fifth round is enough
      if (ticks++ % 5 === 0 || !last.has('index')) reads.push(['index', netview.index()]);
      // They run at once but are awaited in turn: one that fails while an earlier one is awaited must not count as
      // unhandled, which ends the process (and the playground's, where it is mounted)
      for (const [, read] of reads) read.catch(() => {});
      for (const [event, read] of reads) {
        try {
          const value = await read;
          // `updated` and the node's uptime change every round; only a real change is news
          const { updated, uptime, ...rest } = value;
          if (last.get(`${event}:body`) === JSON.stringify(rest)) continue;
          last.set(`${event}:body`, JSON.stringify(rest));
          emit(event, value);
        } catch (err) {
          emit(event, { error: err.message.replace(/^\w+: /, '') });
          last.delete(`${event}:body`);
        }
      }
    } finally {
      ticking = false;
    }
  }

  function start() {
    if (loop) return;
    loop = setInterval(tick, interval);
    beat = setInterval(() => {
      for (const res of clients) write(res, ': ping\n\n');
    }, heartbeat);
    tick();
  }

  function stop() {
    clearInterval(loop);
    clearInterval(beat);
    loop = null;
    beat = null;
  }

  /**
   * Adds a listener, or answers 503 when there are too many.
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {string} visitor the visitor's address
   * @returns {boolean} whether it was added
   */
  function add(req, res, visitor) {
    if (clients.size >= maxClients || (perVisitor.get(visitor) ?? 0) >= maxPerVisitor) return false;
    clients.add(res);
    perVisitor.set(visitor, (perVisitor.get(visitor) ?? 0) + 1);
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no', 'X-Content-Type-Options': 'nosniff' });
    res.write('retry: 5000\n\n');
    // What the others have seen so far; the next round brings the rest
    for (const [event, data] of last) if (!event.includes(':')) res.write(`event: ${event}\ndata: ${data}\n\n`);
    req.socket.setTimeout(0);
    const done = () => {
      if (!clients.delete(res)) return;
      const n = perVisitor.get(visitor) - 1;
      if (n > 0) perVisitor.set(visitor, n);
      else perVisitor.delete(visitor);
      if (!clients.size) {
        stop();
        last.clear(); // stale once nobody listens; the next listener starts fresh
      }
    };
    res.on('close', done);
    res.on('error', done);
    if (!loop) start();
    return true;
  }

  function close() {
    stop();
    for (const res of clients) res.end();
    clients.clear();
    perVisitor.clear();
  }

  return { add, close, tick, get size() { return clients.size; } };
}
