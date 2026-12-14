// The GIF shelf: a curated archive of GeoCities GIFs (raregifs' selects/ folder) served to the builder, which adds
// a picked GIF to the site's draft as an ordinary file. Two routes, both GET:
//   /gifs/api?q=&shape=&offset=&limit=  { total, gifs: [{ id, url, name, width, height, bytes, frames, from,
//                                         archive, year, place }] }, in the archive's ranked order
//   /gifs/f/<shape>/<sha256>.gif        the file itself
// The catalogue is selects/manifest.csv, ordered by selects/collection.csv; files are read from selects/ only.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const SHAPES = new Set(['square', 'near_square', 'wide', 'banner', 'tall']);
const MAX_LIMIT = 120;

/** Rows of a plain CSV (no quoted fields: raregifs writes none, and a quote is refused rather than misread). */
function rows(text) {
  const [head, ...lines] = text.split(/\r?\n/).filter(Boolean);
  const keys = head.split(',');
  return lines.map((line) => {
    if (line.includes('"')) throw new Error('gifshelf: a quoted CSV field; this reader takes none');
    const cells = line.split(',');
    return Object.fromEntries(keys.map((k, i) => [k, cells[i] ?? '']));
  });
}

/** A GIF's name from its original address: http://geocities.com/Area51/1003/alien.gif → alien. */
function nameOf(url) {
  const base = decodeURIComponent(String(url).split('/').pop() ?? '').replace(/\.gif$/i, '');
  return base.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'gif';
}

/** Loads the catalogue from a selects/ folder. */
export async function loadShelf(dir) {
  const manifest = rows(await readFile(join(dir, 'manifest.csv'), 'utf8'));
  const order = new Map(rows(await readFile(join(dir, 'collection.csv'), 'utf8'))
    .map((r) => [r.sha256, Number(r.position)]));
  const gifs = manifest
    // the archive's own flags: anything flagged for safety, IP or personal data stays off the shelf
    .filter((r) => SHAPES.has(r.shape_bucket) && /^[0-9a-f]{64}$/.test(r.sha256) && !r.safety && !r.ip_risk && !r.pii)
    .map((r) => {
      const name = nameOf(r.original_url);
      const place = String(r.original_url).replace(/^https?:\/\/(www\.)?geocities\.com\//i, '').split('/')[0];
      const year = (/last_modified=(\d{4})/.exec(r.notes) ?? [])[1] ?? r.captured_at.slice(0, 4);
      return {
        id: r.sha256, url: `/gifs/f/${r.shape_bucket}/${r.sha256}.gif`, name, shape: r.shape_bucket,
        width: Number(r.width), height: Number(r.height), bytes: Number(r.bytes), frames: Number(r.frames),
        from: r.original_url, archive: r.archive_url, year, place,
        hay: `${name} ${place} ${r.original_url}`.toLowerCase(),
        rank: order.get(r.sha256) ?? Infinity,
      };
    })
    .sort((a, b) => a.rank - b.rank);
  return { dir, gifs, byId: new Map(gifs.map((g) => [g.id, g])) };
}

/** Answers /gifs/* from a loaded shelf; returns false for any other path. */
export async function serveShelf(shelf, req, res) {
  const url = new URL(req.url, 'http://shelf.invalid');
  if (url.pathname === '/gifs/api') {
    const words = (url.searchParams.get('q') ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const shape = url.searchParams.get('shape') ?? '';
    const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
    const limit = Math.min(MAX_LIMIT, Math.max(0, Number(url.searchParams.get('limit') ?? 60) || 0));
    const hits = shelf.gifs.filter((g) => (!shape || g.shape === shape) && words.every((w) => g.hay.includes(w)));
    const gifs = hits.slice(offset, offset + limit).map(({ hay, rank, ...g }) => g);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ total: hits.length, gifs }));
    return true;
  }
  const file = /^\/gifs\/f\/([a-z_]+)\/([0-9a-f]{64})\.gif$/.exec(url.pathname);
  if (file) {
    const gif = shelf.byId.get(file[2]);
    if (!gif || gif.shape !== file[1]) {
      res.writeHead(404).end();
      return true;
    }
    const body = await readFile(join(shelf.dir, gif.shape, `${gif.id}.gif`));
    res.writeHead(200, { 'Content-Type': 'image/gif', 'Cache-Control': 'public, max-age=31536000, immutable' });
    res.end(body);
    return true;
  }
  return false;
}
