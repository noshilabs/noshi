// Fills the ring homes with the ids that exist once things are inscribed: node tools/fill.mjs ids.json [out]
//
// ids.json, written as the inscribing goes (README.md has the order):
//   { "kit":   { "button-webring.svg": "<id>", … },     the launch kit's pictures (step 0)
//     "directory": "<id>",                              the neighborhoods page (step 1)
//     "rings": { "area51": "<id>", … },                 each ring (step 2)
//     "homes": { "area51": "<root id>", … } }           each home site's root (step 4)
//
// For every ring with an id it writes out/<slug>/index.html, the page to publish (step 4), alone in its folder: the
// folder is the site. For every ring whose home has a root it writes out/members/<slug>.json, the keeper's first
// update (step 5): the exact bytes `noshi ring update` inscribes, to check it against. It refuses a malformed id, a
// page that still holds a token, and a filled page over 8 KB. Nothing here talks to a network.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { RINGS, KIT, DIR, ID_RE, fill, size } from './lib.mjs';

const P = await import(new URL('../../../protocol/src/index.js', import.meta.url));
const [file, outArg] = process.argv.slice(2);
if (!file) {
  console.error('usage: node tools/fill.mjs ids.json [out]');
  process.exit(2);
}
const ids = JSON.parse(readFileSync(file, 'utf8'));
const out = resolve(outArg ?? DIR + 'out');
const bad = (what, id) => id !== undefined && !ID_RE.test(id) && `${what}: "${id}" is not an inscription id`;
const errors = [
  bad('directory', ids.directory),
  ...KIT.map((f) => bad(`kit ${f}`, ids.kit?.[f])),
  ...RINGS.flatMap((r) => [bad(`ring ${r.slug}`, ids.rings?.[r.slug]), bad(`home ${r.slug}`, ids.homes?.[r.slug])]),
].filter(Boolean);
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}

let pages = 0, lists = 0;
for (const r of RINGS) {
  const ring = ids.rings?.[r.slug];
  if (!ring) continue;
  const html = fill(readFileSync(`${DIR}${r.slug}/index.html`, 'utf8'), { ring, kit: ids.kit ?? {} });
  if (size(html) > 8192) throw new Error(`${r.slug}: ${size(html)} bytes filled`);
  mkdirSync(`${out}/${r.slug}`, { recursive: true });
  writeFileSync(`${out}/${r.slug}/index.html`, html);
  pages++;
  const home = ids.homes?.[r.slug];
  if (!home) continue;
  // what `noshi ring update <ring> --title <title> --member <home root>` inscribes
  mkdirSync(`${out}/members`, { recursive: true });
  writeFileSync(`${out}/members/${r.slug}.json`, P.encodeOp(P.ringOp({ title: r.title, members: [home] })).body);
  lists++;
}
console.log(`${pages} homes filled, ${lists} member lists written, in ${out}`);
const missing = RINGS.filter((r) => !ids.rings?.[r.slug]).map((r) => r.slug);
if (missing.length) console.log(`no ring id yet: ${missing.join(', ')}`);
