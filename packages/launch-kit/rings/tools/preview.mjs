// A stand-in for an ord gateway, for looking at the rings before anything is inscribed: made-up ids (lib.mjs,
// previewIds) for the directory, the kit's pictures, each ring, its home and its first member list, served the way
// ord serves them (/content/<id>, /r/children/<id>/<page>). With `mirror`, it also answers what a mirror adds
// (/ni/api/status, /ni/api/ring/<id>, the /ni/ring/ links); without, those are 404s, as on a plain gateway, so the
// pages' fallback through ord's recursion can be seen too. Files are read on every request: a rebuild shows at once.
import { readFileSync } from 'node:fs';
import { RINGS, KIT, KIT_DIR, DIR, fill, previewIds } from './lib.mjs';

export const ids = previewIds();
const HTML = 'text/html; charset=utf-8';

/** What each made-up id serves: [content type, () => body]. */
const content = new Map([[ids.directory, [HTML, () => readFileSync(DIR + 'neighborhoods.html')]]]);
for (const f of KIT) content.set(ids.kit[f], ['image/svg+xml', () => readFileSync(KIT_DIR + f)]);
for (const r of RINGS) {
  content.set(ids.rings[r.slug], ['application/json', () => readFileSync(`${DIR}${r.slug}/ring.json`)]);
  content.set(ids.members[r.slug], ['application/json', () => JSON.stringify({ p: 'ni', op: 'ring', title: r.title, members: [ids.homes[r.slug]] })]);
  // a gateway shows the home through the site's router; the preview serves the page itself
  content.set(ids.homes[r.slug], [HTML, () => fill(readFileSync(`${DIR}${r.slug}/index.html`, 'utf8'), { ring: ids.rings[r.slug], kit: ids.kit })]);
}
const children = new Map([[ids.directory, RINGS.map((r) => ids.rings[r.slug])]]);
const bySlugRing = new Map(RINGS.map((r) => [ids.rings[r.slug], r]));
for (const r of RINGS) children.set(ids.rings[r.slug], [ids.members[r.slug]]);

/** The preview's link to each page: the directory, then the homes by slug. */
export const links = { directory: `/content/${ids.directory}`, ...Object.fromEntries(RINGS.map((r) => [r.slug, `/content/${ids.homes[r.slug]}`])) };

/** A request handler: true when it answered, false to let the caller go on. */
export function preview({ mirror = true } = {}) {
  const send = (res, status, type, body, extra = {}) => { res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-cache', ...extra }).end(body); return true; };
  const json = (res, value) => send(res, 200, 'application/json', JSON.stringify(value));
  return (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    let m;
    if ((m = /^\/content\/([0-9a-f]{64}i\d+)$/.exec(path))) {
      const hit = content.get(m[1]);
      return hit ? send(res, 200, hit[0], hit[1]()) : send(res, 404, 'text/plain', 'Not here.');
    }
    if ((m = /^\/r\/children\/([0-9a-f]{64}i\d+)(?:\/(\d+))?$/.exec(path))) {
      const page = Number(m[2] ?? 0);
      return json(res, { ids: page === 0 ? children.get(m[1]) ?? [] : [], more: false, page });
    }
    if (!path.startsWith('/ni/')) return false;
    if (!mirror) return send(res, 404, 'text/plain', 'No index here.');
    if (path === '/ni/api/status') return json(res, { chain: 'preview' });
    if ((m = /^\/ni\/api\/ring\/([0-9a-f]{64}i\d+)$/.exec(path)) && bySlugRing.has(m[1])) {
      const r = bySlugRing.get(m[1]);
      const home = ids.homes[r.slug];
      return json(res, { id: m[1], title: r.title, members: [{ site: home, name: null, title: `${r.title} webring` }],
        asking: [], sites: [{ member: home, site: home, listed: true }] });
    }
    if ((m = /^\/ni\/ring\/([0-9a-f]{64}i\d+)\/(?:list|random|next|prev)$/.exec(path)) && bySlugRing.has(m[1])) {
      return send(res, 302, 'text/plain', '', { Location: `/content/${ids.homes[bySlugRing.get(m[1]).slug]}` });
    }
    return send(res, 404, 'text/plain', 'Not here.');
  };
}
