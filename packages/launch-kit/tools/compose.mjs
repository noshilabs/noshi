// Builds the starter home pages from pages/*.html: each {{file.svg W H class}} becomes that kit SVG, inline.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
const KIT = new URL('../', import.meta.url).pathname;
const PAGES = new URL('./pages/', import.meta.url).pathname;
function inline(file, w, h, cls) {
  let s = readFileSync(KIT + file, 'utf8');
  const title = /<title>(.*?)<\/title>/.exec(s)[1];
  s = s.replace(/<title>.*?<\/title>/, '').replace(/<!--.*?-->/g, '')
    .replace(/@media\(prefers-reduced-motion:reduce\)\{\*\{animation:none!important\}\}/, '')
    .replace(/ xmlns="http:\/\/www.w3.org\/2000\/svg"/, '').replace(/\n/g, '');
  return s.replace('<svg ', `<svg width="${w}" height="${h}"${cls ? ` class="${cls}"` : ''} role="img" aria-label="${title}" `);
}
for (const f of readdirSync(PAGES)) {
  const html = readFileSync(PAGES + f, 'utf8').replace(/\{\{(\S+) (\d+) (\d+)(?: (\S+))?\}\}/g, (_, file, w, h, c) => inline(file, w, h, c));
  writeFileSync(KIT + f, html);
  console.log(f, Buffer.byteLength(html));
}
