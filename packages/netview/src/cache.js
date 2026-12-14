// ni-netview — the caches between visitors and the node. Every read is shared: callers at the same moment wait for
// one call, and its answer (or its error) is reused for a short while, so a crowd costs the node what one visitor does.

/**
 * One value, shared. `ttl` is in ms, or a function of how long the last call took (slow calls are made less often).
 * @template T
 * @param {() => Promise<T>} fn
 * @param {{ ttl?: number | ((ms: number) => number), now?: () => number }} [opts]
 * @returns {(() => Promise<T>) & { peek: () => T | undefined, clear: () => void }}
 */
export function memo(fn, { ttl = 2000, now = Date.now } = {}) {
  let value;
  let error = null;
  let until = -Infinity;
  let pending = null;
  const get = () => {
    if (pending) return pending;
    if (now() < until) return error ? Promise.reject(error) : Promise.resolve(value);
    const start = now();
    pending = (async () => fn())().then((v) => {
      value = v;
      error = null;
    }, (err) => {
      error = err;
    }).then(() => {
      until = now() + (typeof ttl === 'function' ? ttl(now() - start) : ttl);
      pending = null;
      if (error) throw error;
      return value;
    });
    return pending;
  };
  get.peek = () => value;
  get.clear = () => {
    until = -Infinity;
  };
  return get;
}

/**
 * Many values by key, each shared as with memo, the least recently used dropped past `max`. Arguments after the key
 * go to `fn` on a miss (how to read it), and play no part in the key.
 * @template T
 * @param {(key: string, ...args: any[]) => Promise<T>} fn
 * @param {{ max?: number, ttl?: number | ((value: T) => number), now?: () => number }} [opts] ttl may depend on the
 *   value (Infinity: keep it); errors are kept for errorTtl
 */
export function keyed(fn, { max = 100, ttl = Infinity, errorTtl = 2000, now = Date.now } = {}) {
  const entries = new Map();
  return function get(key, ...args) {
    const hit = entries.get(key);
    if (hit) {
      entries.delete(key);
      entries.set(key, hit);
      if (hit.pending) return hit.pending;
      if (now() < hit.until) return hit.error ? Promise.reject(hit.error) : Promise.resolve(hit.value);
    }
    const entry = { until: -Infinity };
    entry.pending = (async () => fn(key, ...args))().then((value) => {
      Object.assign(entry, { value, error: null, until: now() + (typeof ttl === 'function' ? ttl(value) : ttl) });
    }, (error) => {
      Object.assign(entry, { error, until: now() + errorTtl });
    }).then(() => {
      entry.pending = null;
      if (entry.error) throw entry.error;
      return entry.value;
    });
    entries.delete(key);
    entries.set(key, entry);
    while (entries.size > max) entries.delete(entries.keys().next().value);
    return entry.pending;
  };
}

/**
 * At most `n` calls at once; the rest wait their turn, and past `queue` waiting a call fails at once.
 * @param {number} n
 * @param {{ queue?: number }} [opts]
 */
export function limiter(n, { queue = Infinity } = {}) {
  let running = 0;
  const waiting = [];
  const next = () => {
    if (running >= n || !waiting.length) return;
    running++;
    const { fn, resolve, reject } = waiting.shift();
    (async () => fn())().then(resolve, reject).finally(() => {
      running--;
      next();
    });
  };
  return (fn) => new Promise((resolve, reject) => {
    if (waiting.length >= queue) return reject(Object.assign(new Error('busy, try again in a moment'), { busy: true }));
    waiting.push({ fn, resolve, reject });
    next();
  });
}
