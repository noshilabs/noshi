// Serves the launch kit on this machine: node tools/serve.mjs [port], then open http://localhost:4340/
// The front page is a gallery the server makes (no file of the kit's): first the launch rings (rings/, made by
// rings/tools/build.mjs), each home filled with made-up ids and served by a stand-in gateway (rings/tools/preview.mjs,
// which also answers /content/, /r/children/ and a mirror's /ni/ routes for them), then the first websites, the demo
// network's sites, by webring, as apps/crash/ui/tools/export-sites.ts wrote them into sites/ (run it first; the
// folder is made again, never edited), then the kit's own small pieces. A tile plays its page only while it is on the screen, so the graphics cards'
// limit on live WebGL pages is never reached; each opens on its own in a new tab, as it would at its address.
import { createServer } from 'node:http';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { preview, links } from '../rings/tools/preview.mjs';
import { KINDS } from '../rings/tools/rings.mjs';

const KIT = new URL('../', import.meta.url).pathname;
const PORT = Number(process.argv[2] ?? process.env.PORT ?? 4340);
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml', '.md': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.js': 'text/javascript', '.css': 'text/css', '.glsl': 'text/plain; charset=utf-8', '.json': 'application/json',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.glb': 'model/gltf-binary', '.pdf': 'application/pdf', '.z3': 'application/octet-stream',
};
/** The demo network's order: its own neighborhoods first, the old web's after. */
const ORDER = ['Demoscene', 'Studios', 'Arcade', 'Vectors', 'Chainworks', 'Occult', 'Plain Text', 'Museum', 'Litecoin', 'Business',
  'Area 51', 'Athens', 'Heartland', 'Newcomers', "What's Cool"];

const bytes = (n) => n.toLocaleString('en-US');
const gateway = preview({ mirror: true });
const esc = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// the launch rings: the directory, then each ring's home by kind, as rings/manifest.json lists them
const ringsPart = () => {
  const made = join(KIT, 'rings', 'manifest.json');
  if (!existsSync(made)) return '<h1>The launch rings</h1><p>Not built yet: node rings/tools/build.mjs.</p>';
  const m = JSON.parse(readFileSync(made, 'utf8'));
  const card = (href, top, size, text) => `<a class="t" href="${href}" target="_blank"><span class="v"><iframe data-src="${href}" tabindex="-1"></iframe></span>`
    + `<span class="n">${esc(top)}<b>${size}</b></span><span class="d">${esc(text)}</span></a>`;
  const home = (r) => card(links[r.slug], `${r.n}. ${r.title}`, `${bytes(r.files.find((f) => f.step === 'page').bytes)} bytes`,
    `${r.day1 ? 'Day one · ' : ''}${r.membership === 'closed' ? 'Closed · ' : ''}${r.description}`);
  const t = m.totals.all;
  return `<h1>The launch rings</h1>
<p>${m.rings.length} webrings, each a ring op and a home site, children of one directory page: ${t.inscriptions} inscriptions, ${bytes(t.bytes)} bytes
(${bytes(t.routerBytes)} of them the homes' router roots). The ${m.totals.day1.rings} for day one are marked. Each home is shown filled with made-up ids, its member list
answered by a stand-in mirror. <a href="/rings/README.md" style="color:inherit">README</a> · <a href="/rings/manifest.json" style="color:inherit">manifest.json</a></p>
<h2>The directory</h2><div class="g">${card(links.directory, 'The neighborhoods', `${bytes(m.directory.bytes)} bytes`, 'neighborhoods.html: every ring is its child')}</div>
${KINDS.map((k) => `<h2>${esc(k.title)}</h2><div class="g">${m.rings.filter((r) => r.kind === k.id).map(home).join('')}</div>`).join('\n')}`;
};

const gallery = () => {
  const files = readdirSync(KIT).filter((f) => /\.(html|svg)$/.test(f)).sort();
  const piece = (f) => {
    const live = f.endsWith('.svg') ? `<img src="/${f}" alt="">` : `<iframe data-src="/${f}" tabindex="-1"></iframe>`;
    return `<a class="t" href="/${f}" target="_blank"><span class="v">${live}</span><span class="n">${f}<b>${bytes(statSync(join(KIT, f)).size)} bytes</b></span></a>`;
  };
  const kit = [
    ['Shaders', files.filter((f) => f.endsWith('.html') && !f.startsWith('home-') && f !== 'webring.html')],
    ['1997 web graphics', files.filter((f) => f.endsWith('.svg') || f === 'webring.html')],
    ['Starter pages', files.filter((f) => f.startsWith('home-'))],
  ];
  const listing = join(KIT, 'sites', 'sites.json');
  let sites = '';
  let summary = 'The demo network\'s sites are not exported yet: run apps/crash/ui/tools/export-sites.ts.';
  if (existsSync(listing)) {
    const made = JSON.parse(readFileSync(listing, 'utf8'));
    // each site under its first ring; a site of no ring last
    const by = new Map();
    for (const site of made.sites) {
      const ring = site.rings[0] ?? 'No ring';
      by.set(ring, [...(by.get(ring) ?? []), site]);
    }
    const rings = [...by.keys()].sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99));
    const tile = (site) => {
      const href = `/sites/${encodeURIComponent(site.folder)}/index.html`;
      return `<a class="t" href="${href}" target="_blank"><span class="v"><iframe data-src="${href}" tabindex="-1"></iframe></span>`
        + `<span class="n">${esc(site.name)}<b>${bytes(site.bytes)} bytes</b></span><span class="d">${esc(site.title)}${site.files.length > 1 ? ` · ${site.files.length} files` : ''}</span></a>`;
    };
    sites = rings.map((ring) => `<h2>${esc(ring)}</h2>`
      + `<div class="g">${by.get(ring).map(tile).join('')}</div>`).join('\n');
    summary = `${made.sites.length} sites, ${bytes(made.once)} bytes with each shared file once (the graphics runtime, three.js and the type are one inscription each, named by every tree that uses them).`;
  }
  // the first websites: one site, archive/first-websites (tools/archive/build.py), its master list and each backup
  const master = join(KIT, 'archive', 'first-websites', 'ARCHIVE.json');
  const first = existsSync(master) ? JSON.parse(readFileSync(master, 'utf8')) : null;
  const at = (path) => `/archive/first-websites/files/${path.split('/').map(encodeURIComponent).join('/')}`;
  const card = (href, view, top, size, text) => `<a class="t" href="${href}" target="_blank"><span class="v"><iframe data-src="${view}" tabindex="-1"></iframe></span>`
    + `<span class="n">${esc(top)}<b>${size}</b></span><span class="d">${esc(text)}</span></a>`;
  const archived = first ? [card(at('index.html'), at('index.html'), 'The master list', `${bytes(first.bytes)} bytes · ${first.files} files`, first.metadata.description)]
    .concat(first.entries.map((x) => card(at(x.start), at(x.start), x.metadata.created, `${bytes(x.bytes)} bytes · ${x.files} file${x.files === 1 ? '' : 's'}`, x.metadata.title))) : [];
  return `<!doctype html><meta charset="utf-8"><title>noshi launch kit</title><link rel="icon" href="data:,">
<style>
  body { margin: 0; padding: 28px 32px 60px; background: #0a0b0d; color: #fff; font: 13px/1.4 -apple-system, system-ui, sans-serif; }
  h1 { margin: 0; font: 600 20px/1.2 inherit; } p { margin: 6px 0 0; color: #858586; max-width: 90ch; }
  h1.part { margin-top: 48px; }
  h2 { margin: 32px 0 12px; font: 600 13px inherit; color: #858586; text-transform: uppercase; letter-spacing: 0.06em; }
  .g { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 14px; }
  .t { display: block; color: inherit; text-decoration: none; background: #18191b; }
  .t:hover { background: #26272a; }
  .v { display: grid; place-items: center; aspect-ratio: 4 / 3; overflow: hidden; background: #fff; }
  .v iframe { width: 300%; height: 300%; border: 0; transform: scale(0.3333); pointer-events: none; flex: none; }
  .v img { max-width: 86%; max-height: 80%; }
  .n { display: flex; justify-content: space-between; gap: 8px; padding: 8px 10px 0; }
  .n:last-child { padding-bottom: 8px; }
  .n b { font-weight: 400; color: #858586; font-variant-numeric: tabular-nums; }
  .d { display: block; padding: 2px 10px 9px; color: #858586; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style>
${ringsPart()}
<h1 class="part">The first websites</h1>
<p>One site: a master list, with each site's credit (who, when, source, rights), over the backups, byte for byte, oldest first.</p>
<div class="g" style="margin-top:14px">${archived.join('')}</div>
<h1 class="part">The demo network's sites</h1>
<p>${summary} Each opens on its own in a new tab.</p>
${sites}
<h1 class="part">The kit's small pieces</h1>
<p>${files.length} files, ${bytes(files.reduce((sum, f) => sum + statSync(join(KIT, f)).size, 0))} bytes in all. The notes are in <a href="/README.md" style="color:inherit">README.md</a>.</p>
${kit.map(([title, list]) => `<h2>${title}</h2><div class="g">${list.map(piece).join('')}</div>`).join('\n')}
<script>
  // a page plays only while its tile is on the screen: off it, the frame is emptied
  const seen = new IntersectionObserver((tiles) => {
    for (const { target, isIntersecting } of tiles) {
      if (isIntersecting && !target.src) target.src = target.dataset.src;
      else if (!isIntersecting && target.src) target.removeAttribute('src');
    }
  }, { rootMargin: '120px' });
  document.querySelectorAll('iframe[data-src]').forEach((frame) => seen.observe(frame));
</script>`;
};

createServer((req, res) => {
  if (gateway(req, res)) return;
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path === '/') return res.writeHead(200, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-cache' }).end(gallery());
  const name = normalize(path).replace(/^\/+/, '');
  // the kit's own files at its top, the exported sites under sites/, the rings (not their tools): nothing else
  const archive = /^archive\/[\w-]+\/files\//.test(name) && !name.includes('..');
  const ring = name.startsWith('rings/') && !name.startsWith('rings/tools/') && !name.includes('..');
  const allowed = /^[\w.-]+$/.test(name) || (name.startsWith('sites/') && !name.includes('..')) || archive || ring;
  // the first sites' files often have no ending, or one of their own (.index, .help): they were served as HTML
  const type = TYPES[extname(name)] ?? (archive ? 'text/html; charset=iso-8859-1' : undefined);
  if (!allowed || !type || name.startsWith('tools/')) return res.writeHead(404).end('Not here.');
  let body;
  try {
    body = readFileSync(join(KIT, name));   // read first: a folder, or a missing file, is a 404 before any header
  } catch {
    return res.writeHead(404).end('Not here.');
  }
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' }).end(body);
}).listen(PORT, '127.0.0.1', () => console.log(`launch kit: http://localhost:${PORT}/`));
