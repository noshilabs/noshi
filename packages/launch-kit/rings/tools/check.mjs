// Opens the directory and every ring home in Chrome, filled with the preview's made-up ids and served by its stand-in
// gateway, three ways: desktop (1280x800) and phone (390x844) against a mirror, and desktop against a plain gateway
// (no /ni/ routes, so the member list comes from ord's recursion and the ring links stay hidden). Records page
// errors, console errors and warnings, every request to another host (blocked and counted), 404s other than the
// plain gateway's /ni/ ones, sideways scrolling and pictures that don't load, and checks the member list was filled
// and the ring links show only where a mirror answers. Then screenshots each and makes a contact sheet.
//
//   PLAYWRIGHT=<playwright-core/index.mjs> SHOTS=<folder> SHEET=<png> node tools/check.mjs
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright-core');
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { preview, links } from './preview.mjs';
import { RINGS } from './lib.mjs';

const OUT = (process.env.SHOTS ?? `${tmpdir()}/rings-shots`).replace(/\/?$/, '/');
const SHEET = process.env.SHEET ?? `${OUT}contact-sheet.png`;
mkdirSync(OUT, { recursive: true });

const serve = (mirror) => new Promise((done) => {
  const handle = preview({ mirror });
  const server = createServer((req, res) => { if (!handle(req, res)) res.writeHead(404).end(); }).listen(0, '127.0.0.1', () => done(server));
});
const mirror = await serve(true), plain = await serve(false);
const base = (server) => `http://127.0.0.1:${server.address().port}`;

const pages = [['directory', 'The neighborhoods', links.directory], ...RINGS.map((r) => [r.slug, r.title, links[r.slug]])];
const passes = [
  { name: 'desktop', server: mirror, ctx: { viewport: { width: 1280, height: 800 } } },
  { name: 'phone', server: mirror, ctx: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  { name: 'plain', server: plain, ctx: { viewport: { width: 1280, height: 800 } } },
];

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const report = {};
for (const pass of passes) {
  const origin = base(pass.server);
  for (const [slug, title, path] of pages) {
    const ctx = await browser.newContext(pass.ctx);
    const page = await ctx.newPage();
    const errors = [], outside = [], missing = [];
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith(origin + '/')) return route.continue();
      outside.push(url);
      return route.abort();
    });
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() !== 'error' && m.type() !== 'warning') return;
      // a plain gateway answers the mirror's /ni/ routes with 404: the page asks once, expects it, and goes on
      if (pass.name === 'plain' && /status of 404/.test(m.text())) return;
      errors.push(`${m.type()}: ${m.text()}`);
    });
    page.on('response', (r) => {
      if (r.status() >= 400 && !(pass.name === 'plain' && new URL(r.url()).pathname.startsWith('/ni/'))) missing.push(`${r.status()} ${r.url()}`);
    });
    await page.goto(origin + path, { waitUntil: 'networkidle' });
    await page.waitForTimeout(250);
    const seen = await page.evaluate((isDirectory) => {
      const list = document.getElementById('members');
      const items = list ? [...list.querySelectorAll('li')].map((li) => li.textContent.trim()) : [];
      return {
        title: document.title,
        items,
        filled: isDirectory ? null : items.length > 0 && !/keeper/.test(items[0]),
        nav: isDirectory ? null : !document.getElementById('ringnav')?.hidden,
        links: isDirectory ? document.querySelectorAll('a.t').length : null,
        // wider than the page (clientWidth: the layout width a phone keeps even when content spills), and the
        // elements that spill, by tag and class, unless a box that clips them is in the way
        sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
        spill: [...document.body.querySelectorAll('*')].filter((e) => {
          const r = e.getBoundingClientRect();
          if (!r.width || r.right <= document.documentElement.clientWidth + 1) return false;
          for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') return false;
          return true;
        }).slice(0, 4).map((e) => e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.split(' ')[0] : '')),
        broken: [...document.images].filter((i) => !i.complete || i.naturalWidth === 0).map((i) => i.getAttribute('src')),
        bytes: new TextEncoder().encode(document.documentElement.outerHTML).length,
      };
    }, slug === 'directory');
    const problems = [...errors, ...outside.map((u) => `outside request: ${u}`), ...missing.map((u) => `failed: ${u}`)];
    if (seen.sideways || seen.spill.length) problems.push(`wider than the screen: ${seen.spill.join(', ') || 'the page'}`);
    if (seen.broken.length) problems.push(`pictures not loaded: ${seen.broken.join(', ')}`);
    if (seen.filled === false) problems.push('member list not filled');
    if (slug !== 'directory' && seen.nav !== (pass.name !== 'plain')) problems.push(`ring links ${seen.nav ? 'shown' : 'hidden'} on a ${pass.name === 'plain' ? 'plain gateway' : 'mirror'}`);
    if (slug === 'directory' && seen.links !== RINGS.length) problems.push(`${seen.links} of ${RINGS.length} rings linked`);
    await page.screenshot({ path: `${OUT}${slug}-${pass.name}.jpg`, type: 'jpeg', quality: 82 });
    if (pass.name === 'desktop') await page.screenshot({ path: `${OUT}${slug}-full.jpg`, type: 'jpeg', quality: 70, fullPage: true });
    (report[slug] ??= { title })[pass.name] = { problems, items: seen.items, nav: seen.nav, links: seen.links };
    await ctx.close();
  }
}

let bad = 0;
for (const [slug, , ] of pages) {
  const r = report[slug];
  const problems = passes.flatMap((p) => r[p.name].problems.map((x) => `${p.name}: ${x}`));
  if (problems.length) bad++;
  const what = slug === 'directory' ? `${r.desktop.links}/${r.plain.links} rings linked (mirror/plain)` : `list: ${r.desktop.items.join(' | ')}`;
  console.log(`${slug.padEnd(20)} ${problems.length ? 'PROBLEMS' : 'clean   '} ${what}${problems.length ? '\n    ' + problems.join('\n    ') : ''}`);
}
console.log(bad ? `${bad} page(s) with problems` : `all ${pages.length} pages clean in ${passes.length} passes`);
writeFileSync(`${OUT}report.json`, JSON.stringify(report, null, 1));

// the contact sheet: each page's first screen on a desktop and on a phone, side by side, with its number and name
const cell = ([slug, title], i) => `<figure><div><img src="${slug}-desktop.jpg" width="384" height="240"><img src="${slug}-phone.jpg" width="111" height="240"></div>`
  + `<figcaption><b>${i === 0 ? '' : i + '. '}${title}</b> ${slug === 'directory' ? 'neighborhoods.html' : slug}</figcaption></figure>`;
const sheet = `<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:20px;background:#1b1c1f;color:#d8d8da;font:12px -apple-system,system-ui,sans-serif;display:grid;grid-template-columns:repeat(4,max-content);gap:18px 16px}
h1{grid-column:1/-1;margin:0 0 4px;font-size:16px}figure{margin:0}figure div{display:flex;gap:4px}img{display:block;object-fit:cover;object-position:top;background:#fff}figcaption{margin-top:5px}b{color:#fff}</style>
<h1>noshi launch rings: the directory and 30 ring homes, desktop 1280&times;800 and phone 390&times;844 (first screen), ${new Date().toISOString().slice(0, 10)}</h1>${pages.map(cell).join('')}`;
writeFileSync(`${OUT}contact.html`, sheet);
const p = await browser.newPage({ viewport: { width: 2100, height: 1000 } });
await p.goto(`file://${OUT}contact.html`);
await p.waitForTimeout(400);
await p.screenshot({ path: SHEET, fullPage: true });
await browser.close();
mirror.close();
plain.close();
console.log(`contact sheet: ${SHEET}`);
