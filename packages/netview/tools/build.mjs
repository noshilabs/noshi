// Writes the page into dist/: static/, plus what it shares with the app, copied as they are (never edited there):
// the design tokens (apps/desktop/ui/src/ui/tokens.css) and the icons (apps/desktop/ui/src/ui/icons/svg).
// Fails if the page uses a token the app doesn't define, or anything inline that the CSP would block.
//   node tools/build.mjs [--out <dir>]

import { existsSync, mkdirSync, readFileSync, readdirSync, copyFileSync, rmSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('..', import.meta.url));
const MONO_UI = fileURLToPath(new URL('../../../apps/desktop/ui/src/ui/', import.meta.url));
const APP_UI = existsSync(`${MONO_UI}tokens.css`) ? MONO_UI : `${HERE}vendor/ui/`;

/** Builds the page into `dir` (default: dist/); returns the files written. */
export function build(dir = `${HERE}dist`) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(`${dir}/icons`, { recursive: true });
  for (const name of readdirSync(`${HERE}static`)) copyFileSync(`${HERE}static/${name}`, `${dir}/${name}`);
  copyFileSync(`${APP_UI}tokens.css`, `${dir}/tokens.css`);
  const icons = readdirSync(`${APP_UI}icons/svg`).filter((n) => /^[a-z-]+-(16|32)\.svg$/.test(n));
  for (const name of icons) copyFileSync(`${APP_UI}icons/svg/${name}`, `${dir}/icons/${name}`);

  // Every token the page uses is the app's (or its own)
  const tokens = readFileSync(`${dir}/tokens.css`, 'utf8');
  const css = readFileSync(`${dir}/netview.css`, 'utf8');
  const defined = new Set([...`${tokens}\n${css}`.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
  const missing = [...new Set([...css.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1]))].filter((t) => !defined.has(t));
  if (missing.length) throw new Error(`netview.css uses tokens the app doesn't define: ${missing.join(', ')}`);
  // Every icon the page names exists
  const named = [...`${readFileSync(`${dir}/index.html`, 'utf8')}\n${readFileSync(`${dir}/netview.js`, 'utf8')}`
    .matchAll(/icons\/([a-z-]+-(?:16|32))\.svg/g)].map((m) => `${m[1]}.svg`);
  const absent = named.filter((n) => !icons.includes(n));
  if (absent.length) throw new Error(`no such icons in the app: ${absent.join(', ')}`);
  // Nothing inline: the CSP allows this origin's files only
  const html = readFileSync(`${dir}/index.html`, 'utf8');
  if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(html) || /<style\b/i.test(html) || /\sstyle=/i.test(html) ||
    /\son[a-z]+=/i.test(html)) {
    throw new Error('index.html has an inline script, style or handler');
  }
  return [...readdirSync(dir).filter((n) => n !== 'icons'), `icons/ (${icons.length})`];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values: args } = parseArgs({ options: { out: { type: 'string', default: `${HERE}dist` } } });
  for (const name of build(args.out.replace(/\/+$/, ''))) console.log(name);
}
