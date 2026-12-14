// ni-builder — a small key-value store on IndexedDB, on the builder's own origin: the sealed wallet, drafts, and
// what the builder remembers about a wallet's sites and names (a pending name's signed reveal among them). Values are
// structured-cloned, so drafts keep their Uint8Array bodies. memoryStore() is the same API for tests.

const STORE = 'kv';

function request(req) {
  return new Promise((done, fail) => {
    req.onsuccess = () => done(req.result);
    req.onerror = () => fail(req.error);
  });
}

/**
 * @param {string} [name] the database
 * @returns {Promise<{ get: Function, set: Function, del: Function, keys: Function }>}
 */
export async function openStore(name = 'ni-builder') {
  const open = indexedDB.open(name, 1);
  open.onupgradeneeded = () => open.result.createObjectStore(STORE);
  const db = await request(open);
  const run = (mode, fn) => request(fn(db.transaction(STORE, mode).objectStore(STORE)));
  return {
    get: async (key) => (await run('readonly', (s) => s.get(key))) ?? null,
    set: (key, value) => run('readwrite', (s) => s.put(value, key)),
    del: (key) => run('readwrite', (s) => s.delete(key)),
    keys: async (prefix = '') => (await run('readonly', (s) => s.getAllKeys())).filter((k) => k.startsWith(prefix)),
  };
}

/** The same API in memory (tests, or a browser without IndexedDB). */
export function memoryStore() {
  const map = new Map();
  return {
    get: async (key) => (map.has(key) ? structuredClone(map.get(key)) : null),
    set: async (key, value) => void map.set(key, structuredClone(value)),
    del: async (key) => void map.delete(key),
    keys: async (prefix = '') => [...map.keys()].filter((k) => k.startsWith(prefix)),
  };
}
