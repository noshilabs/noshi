// Checks the built docs in Chrome through the local server (node landing/tools/serve.mjs): every page loads with no
// page error and no missing file, every link inside the docs goes to a page and a part that exist, every picture
// loads, and nothing is wider than a phone at 390 pixels. Exits 1 on any problem.
//
//   NI_PLAYWRIGHT=<playwright-core/index.mjs> node docs/tools/check.mjs [http://localhost:4321/docs/]
const { chromium } = await import(process.env.NI_PLAYWRIGHT ?? 'playwright-core');
import { readFile } from 'node:fs/promises';
const BASE = process.argv[2] ?? 'http://localhost:4321/docs/';
const nav = JSON.parse(await readFile(new URL('../src/nav.json', import.meta.url), 'utf8')).flatMap(g => g.pages);
const urls = nav.map((s, i) => new URL(i ? `${s}/` : '', BASE).href);
const b = await chromium.launch({ channel: 'chrome', headless: true });
const problems = [], ids = {}, links = [];
for (const [w, h] of [[1440, 900], [390, 844]]) {
  const page = await b.newPage({ viewport: { width: w, height: h } });
  page.on('pageerror', e => problems.push(`${page.url()}: ${e.message}`));
  page.on('response', r => { if (r.status() >= 400) problems.push(`${r.status()} ${r.url()} (from ${page.url()})`); });
  for (const url of urls) {
    await page.goto(url, { waitUntil: 'load' });
    // lazy pictures load once scrolled to
    await page.evaluate(async () => { for (const i of document.images) { i.loading = 'eager'; if (!i.complete) await new Promise(r => { i.onload = i.onerror = r; }); } });
    const r = await page.evaluate(() => ({
      ids: [...document.querySelectorAll('[id]')].map(e => e.id),
      links: [...document.querySelectorAll('a[href]')].map(a => a.href),
      broken: [...document.images].filter(i => !i.naturalWidth).map(i => i.src),
      wide: document.documentElement.scrollWidth > innerWidth + 1,
    }));
    if (w === 1440) { ids[url] = r.ids; links.push(...r.links.map(l => [url, l])); }
    for (const i of r.broken) problems.push(`${url}: picture doesn't load: ${i}`);
    if (r.wide) problems.push(`${url}: wider than the window at ${w}px`);
  }
  await page.close();
}
for (const [from, l] of links) {
  const u = new URL(l);
  if (!u.href.startsWith(BASE)) continue;
  const page = u.origin + u.pathname;
  if (!ids[page]) { problems.push(`${from}: link to a page that isn't there: ${l}`); continue; }
  if (u.hash && !ids[page].includes(decodeURIComponent(u.hash.slice(1)))) problems.push(`${from}: link to a part that isn't there: ${l}`);
}
await b.close();
console.log(problems.length ? [...new Set(problems)].join('\n') : `docs: ${urls.length} pages at two widths, ${links.length} links, all fine`);
process.exit(problems.length ? 1 : 0);
