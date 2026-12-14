// Serves the launch kit, opens every file in headless Chrome four ways (normal, reduced motion, WebGL off,
// thumbnail size), records page errors, console errors and warnings, and every request other than the file itself
// (both from the page and as the server saw it), then screenshots each at 800x600 and builds a contact sheet.
// Playwright from wherever it is installed: PLAYWRIGHT, a path to playwright-core's index.mjs
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright-core');
import { createServer } from 'node:http';
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { extname } from 'node:path';

const KIT = new URL('../', import.meta.url).pathname;
// screenshots go to a folder outside the kit: SHOTS, or the system's temporary folder
const OUT = process.env.SHOTS ?? `${(await import('node:os')).tmpdir()}/launch-kit-shots/`;
mkdirSync(OUT, { recursive: true });
const only = process.argv[2] ? new RegExp(process.argv[2]) : null;
const files = readdirSync(KIT).filter(f => /\.(html|svg)$/.test(f) && (!only || only.test(f))).sort();
const TYPES = { '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml' };

const seen = [];
const server = createServer((req, res) => {
  seen.push(req.url);
  if (req.url === '/favicon.ico') { res.writeHead(204); return res.end(); }  // logged above; counted for HTML pieces
  const name = decodeURIComponent(req.url.split('?')[0].slice(1));
  try { const body = readFileSync(KIT + name); res.writeHead(200, { 'content-type': TYPES[extname(name)] || 'application/octet-stream' }); res.end(body); }
  catch { res.writeHead(404); res.end(); }
}).listen(0);
const port = server.address().port;
const exe = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const passes = [
  { name: 'normal', args: [], ctx: { viewport: { width: 800, height: 600 } }, shot: '' },
  { name: 'reduced', args: [], ctx: { viewport: { width: 800, height: 600 }, reducedMotion: 'reduce' }, shot: '-reduced' },
  { name: 'nogl', args: ['--disable-webgl', '--disable-3d-apis'], ctx: { viewport: { width: 800, height: 600 } }, shot: '-nogl' },
  { name: 'embed', args: [], ctx: { viewport: { width: 800, height: 600 } }, shot: '-embed', embed: true },
  { name: 'thumb', args: [], ctx: { viewport: { width: 200, height: 150 } }, shot: '-thumb' },
];
const report = {};
for (const pass of passes) {
  const browser = await chromium.launch({ executablePath: exe, headless: true, args: pass.args });
  for (const f of files) {
    const r = (report[f] ||= {});
    const ctx = await browser.newContext(pass.ctx);
    const page = await ctx.newPage();
    const errs = [], reqs = [];
    page.on('pageerror', e => errs.push('pageerror: ' + e.message));
    page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text()); });
    page.on('request', q => { if (q.url() !== `http://localhost:${port}/${f}`) reqs.push(q.url()); });
    const before = seen.length;
    if (pass.embed) {
      // the piece as another page would use it: an <img> for an SVG, an <iframe> for HTML, inside a page with an icon
      const tag = f.endsWith('.svg') ? `<img src="/${f}" style="width:380px;height:280px;object-fit:contain;background:#fff">` : `<iframe src="/${f}" style="width:380px;height:280px;border:0"></iframe>`;
      await page.route('**/__wrap', r => r.fulfill({ contentType: 'text/html', body: `<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><body style="margin:0;background:#888">${tag}` }));
      page.removeAllListeners('request');
      page.on('request', q => { const u = q.url(); if (u !== `http://localhost:${port}/${f}` && !u.endsWith('/__wrap')) reqs.push(u); });
      await page.goto(`http://localhost:${port}/__wrap`, { waitUntil: 'load' });
    } else
    await page.goto(`http://localhost:${port}/${f}`, { waitUntil: 'load' });
    await page.waitForTimeout(pass.name === 'normal' ? 1800 : 900);
    if (await page.evaluate(() => !!document.querySelector('parsererror'))) errs.push('parsererror: the XML does not parse');
    // resize check: shrink and grow, the picture should follow
    if (pass.name === 'normal') { await page.setViewportSize({ width: 420, height: 700 }); await page.waitForTimeout(200); await page.setViewportSize({ width: 800, height: 600 }); await page.waitForTimeout(300); }
    await page.screenshot({ path: OUT + f.replace(/\.\w+$/, '') + pass.shot + '.png' });
    const server = seen.slice(before).filter(u => u !== '/' + f && !(f.endsWith('.svg') && u === '/favicon.ico'));
    r[pass.name] = { errors: errs, requests: reqs, server };
    await ctx.close();
  }
  await browser.close();
}
server.close();

let bad = 0;
for (const f of files) {
  const r = report[f];
  const e = Object.values(r).reduce((n, p) => n + p.errors.length, 0), q = Object.values(r).reduce((n, p) => n + p.requests.length + p.server.length, 0);
  const size = readFileSync(KIT + f).length;
  if (e || q) bad++;
  console.log(`${f.padEnd(24)} ${String(size).padStart(5)} B  errors ${e}  requests ${q}` + (e || q ? '  ' + JSON.stringify(r) : ''));
}
console.log(bad ? `${bad} file(s) with problems` : 'all clean');
writeFileSync(OUT + '../report.json', JSON.stringify(report, null, 1));

// contact sheet: every normal shot with its name, then the fallback and reduced shots small
const cell = (f, s, w) => `<figure><img src="shots/${f.replace(/\.\w+$/, '')}${s}.png" width="${w}"><figcaption>${f}${s}</figcaption></figure>`;
const sheet = `<!doctype html><meta charset="utf-8"><style>body{margin:8px;background:#222;color:#ccc;font:11px sans-serif;display:flex;flex-wrap:wrap;gap:6px}figure{margin:0}img{display:block;border:1px solid #444}</style>` +
  files.map(f => cell(f, '', 266)).join('');
writeFileSync(OUT + '../contact.html', sheet);
const sheet2 = `<!doctype html><meta charset="utf-8"><style>body{margin:8px;background:#222;color:#ccc;font:10px sans-serif;display:flex;flex-wrap:wrap;gap:6px}figure{margin:0}img{display:block;border:1px solid #444}</style>` +
  files.map(f => cell(f, '-nogl', 160) + cell(f, '-reduced', 160) + cell(f, '-thumb', 160)).join('');
writeFileSync(OUT + '../contact-fallbacks.html', sheet2);
const b = await chromium.launch({ executablePath: exe, headless: true });
const p = await b.newPage({ viewport: { width: 1660, height: 900 } });
await p.goto('file://' + OUT + '../contact.html'); await p.waitForTimeout(300);
await p.screenshot({ path: OUT + '../contact.png', fullPage: true });
await p.goto('file://' + OUT + '../contact-fallbacks.html'); await p.waitForTimeout(300);
await p.screenshot({ path: OUT + '../contact-fallbacks.png', fullPage: true });
await b.close();
