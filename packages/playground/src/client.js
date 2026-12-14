// ni-playground — for pages on the playground's origin (the builder). The playground never serves ord's /content
// (nothing inscribed may run on the origin that holds the wallet); it serves an inscription's bytes from
// /api/content/<id> as a download, with ord's content type in X-Content-Type. contentFetch puts them back the way
// ni-wallet's makeOrd and ni-protocol's gateway reads expect: makeOrd(origin, { fetch: contentFetch() }) and
// fetchVersion(root, {}, { base: origin, fetch: contentFetch() }). No Node imports: this runs in a browser.

/**
 * A fetch that reads /content/<id> from /api/content/<id>; everything else goes through unchanged.
 * @param {Function} [fetch]
 * @returns {Function}
 */
export function contentFetch(fetch = globalThis.fetch) {
  return async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.url, globalThis.location?.href);
    const m = /^\/content\/([0-9a-f]{64}i\d+)$/.exec(url.pathname);
    if (!m) return fetch(input, init);
    const res = await fetch(new URL(`/api/content/${m[1]}`, url), init);
    if (!res.ok) return res;
    const headers = new Headers({ 'content-type': res.headers.get('x-content-type') ?? 'application/octet-stream' });
    return new Response(await res.arrayBuffer(), { status: 200, headers });
  };
}
