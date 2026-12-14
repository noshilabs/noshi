// Writes the builder into dist/: app.js (src/ and its packages, bundled by esbuild), the static files, parts.json
// (the router page and the starter templates, from ni-sites) and config.json.
//   node tools/build.mjs [--config <file>] [--out <dir>]

import { mkdirSync, readFileSync, readdirSync, writeFileSync, copyFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { routerHtml, templates, loadTemplate } from 'ni-sites';

const HERE = fileURLToPath(new URL('..', import.meta.url));
const { values: args } = parseArgs({ options: { config: { type: 'string', default: `${HERE}config.json` },
  out: { type: 'string', default: `${HERE}dist` } } });
const out = args.out.replace(/\/+$/, '');
// Shown in the template picker; a template without an entry shows its folder name
const ABOUT = {
  home: { title: 'GeoCities home page', about: 'Starfield, a beveled box and a webring bar.' },
  links: { title: 'Cool links', about: 'A page of your favorite sites, in sections.' },
  fan: { title: 'Fan club', about: 'For a band, a show or a game, with a guestbook.' },
  recipes: { title: 'Recipe box', about: 'Recipes on cards, one page each.' },
};
// The picker's order: these first, then any other template by name
const ORDER = ['home', 'links', 'fan', 'recipes'];
const rank = (id) => (ORDER.includes(id) ? ORDER.indexOf(id) : ORDER.length);

mkdirSync(out, { recursive: true });
await build({
  entryPoints: [`${HERE}src/app.js`],
  outfile: `${out}/app.js`,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  legalComments: 'eof',
  // One copy of @noble/hashes for the builder and ni-wallet's packages, which would bring their own
  alias: { '@noble/hashes': `${HERE}node_modules/@noble/hashes` },
  logLevel: 'warning',
});
for (const name of readdirSync(`${HERE}static`)) copyFileSync(`${HERE}static/${name}`, `${out}/${name}`);

const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const parts = {
  router: routerHtml(),
  templates: Object.fromEntries(templates().sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
    .map((id) => [id, { title: ABOUT[id]?.title ?? id,
    about: ABOUT[id]?.about ?? '', files: Object.fromEntries(Object.entries(loadTemplate(id))
      .map(([path, f]) => [path, b64(f.body)])) }])),
};
writeFileSync(`${out}/parts.json`, JSON.stringify(parts));
const config = JSON.parse(readFileSync(args.config, 'utf8'));
writeFileSync(`${out}/config.json`, JSON.stringify(config, null, 2) + '\n');

for (const name of readdirSync(out).sort()) {
  const bytes = readFileSync(`${out}/${name}`);
  const sha = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  console.log(`${name.padEnd(14)} ${String(statSync(`${out}/${name}`).size).padStart(8)} bytes  sha256 ${sha}…`);
}
