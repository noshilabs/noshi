// The pages the Rust core inscribes, copied into crates/ni-core/assets/ byte for byte: the router page every new site
// root is (routerHtml()), and the starter templates of `ni site init`. ni-core compiles them in (include_str!,
// include_bytes!), so run this after changing the router, ni-protocol's modules it bundles, or a template;
// test/rust-assets.test.js fails until then.
//   node tools/rust-assets.mjs           writes them
//   node tools/rust-assets.mjs --check   exits 1 when they differ

import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { routerHtml } from '../src/build.js';
import { loadTemplate, templates } from '../src/index.js';

export const ASSETS = fileURLToPath(new URL('../../../crates/ni-core/assets/', import.meta.url));

/** What crates/ni-core/assets/ must hold: relative path → bytes. */
export function expected() {
  const files = new Map([['router.html', Buffer.from(routerHtml())]]);
  for (const name of templates()) {
    for (const [path, { body }] of Object.entries(loadTemplate(name))) {
      files.set(`templates/${name}/${path}`, Buffer.from(body));
    }
  }
  return files;
}

/** What crates/ni-core/assets/ holds now: relative path → bytes. */
export function present(dir = ASSETS) {
  const files = new Map();
  let entries = [];
  try {
    entries = readdirSync(dir, { recursive: true, withFileTypes: true });
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  for (const entry of entries.filter((e) => e.isFile())) {
    const full = join(entry.parentPath ?? entry.path, entry.name);
    files.set(full.slice(dir.length).split('\\').join('/'), readFileSync(full));
  }
  return files;
}

/** The paths that differ, are missing or are extra. */
export function drift(dir = ASSETS) {
  const want = expected();
  const have = present(dir);
  const paths = new Set([...want.keys(), ...have.keys()]);
  return [...paths].filter((p) => !want.get(p) || !have.get(p) || !want.get(p).equals(have.get(p))).sort();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--check')) {
    const paths = drift();
    if (paths.length) {
      console.error(`crates/ni-core/assets differ: ${paths.join(', ')} (node packages/sites/tools/rust-assets.mjs)`);
      process.exit(1);
    }
    console.log('crates/ni-core/assets are up to date');
  } else {
    rmSync(join(ASSETS, 'templates'), { recursive: true, force: true });
    for (const [path, bytes] of expected()) {
      mkdirSync(dirname(join(ASSETS, path)), { recursive: true });
      writeFileSync(join(ASSETS, path), bytes);
    }
    console.log(`wrote ${[...expected().keys()].join(', ')} to crates/ni-core/assets/`);
  }
}
