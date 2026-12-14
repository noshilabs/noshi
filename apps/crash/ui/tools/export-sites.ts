// crash-ui — writes every site of noshi's demo network out as files: the same sites the demo shows (the base webrings,
// the eight neighborhoods of demoscene/seed.ts, the people and games of demoscene/people.ts), each its newest version,
// each file under the path its tree gives it. A file several trees name (the graphics runtime, three.js, the
// Demoscene's type) is written into each tree, so that every site opens on its own, and named once in the manifest
// with the sites that share it: on a chain it is one inscription every one of those trees names.
//
//   node_modules/.bin/vite-node --config vite.config.ts tools/export-sites.ts <folder>
//
// It writes <folder>/<site>/... and <folder>/sites.json; the folder is emptied first.

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { seedState } from '@ni/backend/fixtures';
import { seedDemoscene } from '../src/demoscene/seed';
import { seedPeople } from '../src/demoscene/people';

const out = resolve(process.argv[2] ?? '');
if (!process.argv[2]) throw new Error('Say where: tools/export-sites.ts <folder>');

const s = seedState('mainnet', Date.parse('2026-11-12T12:00:00Z'), false);
seedPeople(s, seedDemoscene(s));

/** A site's folder: its name, with what a file name can't hold made plain. */
const folderOf = (name: string): string => name.replace(/[^\w.-]+/g, '-');

rmSync(out, { recursive: true, force: true });
const named = new Map<string, { path: string; sites: string[]; bytes: number }>();
const sites = [];
for (const site of s.web) {
  const version = site.versions.at(-1);
  if (!version) continue;
  const rings = version.rings.map((id) => s.rings.find((r) => r.id === id)?.title).filter(Boolean);
  let bytes = 0;
  const files: { path: string; bytes: number; type: string }[] = [];
  for (const [path, id] of Object.entries(version.tree)) {
    const blob = s.contents.get(id);
    if (!blob) continue;
    const file = join(out, folderOf(site.name), path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, blob.body);
    bytes += blob.body.length;
    files.push({ path, bytes: blob.body.length, type: blob.contentType });
    const seen = named.get(id) ?? { path, sites: [], bytes: blob.body.length };
    seen.sites.push(site.name);
    named.set(id, seen);
  }
  sites.push({ name: site.name, folder: folderOf(site.name), title: site.title, rings, version: version.number, message: version.message ?? null, bytes, files });
}
// what more than one tree names: inscribed once, on a chain
const shared = [...named.values()].filter((f) => f.sites.length > 1).map(({ path, sites: by, bytes }) => ({ path, bytes, sites: by }));
const ringsOut = s.rings.map((r) => ({ title: r.title, members: r.members }));
const total = sites.reduce((sum, site) => sum + site.bytes, 0);
const once = [...named.values()].reduce((sum, f) => sum + f.bytes, 0);
writeFileSync(join(out, 'sites.json'), JSON.stringify({ made: new Date().toISOString(), bytes: total, once, sites, shared, rings: ringsOut }, null, 2));
console.log(`${sites.length} sites, ${total.toLocaleString('en-US')} bytes as written, ${once.toLocaleString('en-US')} with each shared file once; ${shared.length} files shared between trees`);
