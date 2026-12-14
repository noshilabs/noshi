// ni-wallet — a small client for an ord server (ours, or any Litecoin ord gateway).
//
// JSON endpoints need `Accept: application/json`; without it ord answers with HTML. Listing an address's outputs
// (`/outputs/<address>`) needs a server started with --index-addresses. Not found is null, not an error, because
// "this output is spent" or "not indexed yet" is an answer the caller handles.

const JSON_HEADERS = { Accept: 'application/json' };

/**
 * @param {string} base e.g. 'http://127.0.0.1:8080'
 * @param {{ fetch?: Function }} [opts] inject fetch for tests or other runtimes
 */
export function makeOrd(base, { fetch = globalThis.fetch } = {}) {
  const root = String(base).replace(/\/+$/, '');
  if (typeof fetch !== 'function') throw new TypeError('makeOrd needs a fetch implementation');

  async function get(path, headers) {
    const res = await fetch(`${root}${path}`, { headers });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`ord ${path}: HTTP ${res.status}`);
    return res;
  }
  const json = async (path) => {
    const res = await get(path, JSON_HEADERS);
    return res ? res.json() : null;
  };
  const enc = encodeURIComponent;

  return Object.freeze({
    /** The server origin, for code that reads the same gateway itself (ni-protocol's fetchVersion). */
    base: root,
    fetch,
    /** Server status (height, index flags such as address_index). */
    status: () => json('/status'),
    /** The index's block height, as a number (null before the first block). */
    async blockheight() {
      const res = await get('/blockheight');
      return res ? Number(await res.text()) : null;
    },
    /** An address's outputs; `type` is any | cardinal | inscribed | runic (all but any need ord's --index-runes). */
    outputs: (address, type = 'cardinal') => json(`/outputs/${enc(address)}?type=${enc(type)}`),
    /** One output ('txid:vout'): value, inscriptions, runes, spent. */
    output: (outpoint) => json(`/output/${enc(outpoint)}`),
    inscription: (id) => json(`/inscription/${enc(id)}`),
    /** Child ids, 100 per page: { ids, more, page }. */
    children: (id, page) => json(`/r/children/${enc(id)}${page == null ? '' : `/${enc(page)}`}`),
    /** A gallery's item ids, 100 per page: { ids, more, page }. */
    gallery: (id, page) => json(`/gallery/${enc(id)}${page == null ? '' : `/${enc(page)}`}`),
    /** Galleries, newest first: { ids, more, page_index }. */
    galleries: (page) => json(`/galleries${page == null ? '' : `/${enc(page)}`}`),
    /** Raw content; null if there is no such inscription. */
    async content(id) {
      const res = await get(`/content/${enc(id)}`);
      if (!res) return null;
      return { contentType: res.headers.get('content-type'), bytes: new Uint8Array(await res.arrayBuffer()) };
    },
  });
}
