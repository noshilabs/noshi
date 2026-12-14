// Screenshots for the docs, of the real noshi interface: its production build on the built-in demo network
// (?mock=manual,fast), served here and driven with Playwright in Chrome. Each shot is a route of the app and a few
// steps on it; they are saved as WebP in docs/img. Page errors are listed at the end.
//
//   NOSHI_UI_DIST=<the interface's dist/> NI_PLAYWRIGHT=<playwright-core/index.mjs> node docs/tools/shots.mjs [part of a name…]
//
// The interface is built by `npm run build` in apps/crash/ui. Shots are taken at 1440 by 900 and twice
// that density, then made 1600 pixels wide.

const { chromium } = await import(process.env.NI_PLAYWRIGHT ?? 'playwright-core');
import { createServer } from 'node:http';
import { readFile, stat, mkdir, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { extname, join, normalize } from 'node:path';
import { tmpdir } from 'node:os';

const DIST = process.env.NOSHI_UI_DIST ?? new URL('../../../apps/crash/ui/dist/', import.meta.url).pathname;
const IMG = new URL('../img/', import.meta.url).pathname;
const ONLY = process.argv.slice(2);
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  let p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '');
  if (!p || p.endsWith('/')) p += 'index.html';
  const f = join(DIST, p);
  try {
    if (!f.startsWith(DIST) || !(await stat(f)).isFile()) throw 0;
    let body = await readFile(f);
    // the demos start with their HUD hidden (frame rate, this machine's GPU), as pressing H would leave them
    if (extname(f) === '.js' && body.includes('opts.hud !== false')) body = Buffer.from(body.toString().replaceAll('opts.hud !== false', 'opts.hud === true'));
    res.writeHead(200, { 'Content-Type': T[extname(f)] ?? 'application/octet-stream' }).end(body);
  }
  catch { res.writeHead(404).end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}/`;

const { SHOTS } = await import('./shot-list.mjs');
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const errs = [], failed = [];
const TMP = join(tmpdir(), `noshi-docs-${process.pid}`);
await mkdir(TMP, { recursive: true }); await mkdir(IMG, { recursive: true });
for (const shot of SHOTS) {
  if (ONLY.length && !ONLY.some(o => shot.name.includes(o))) continue;
  // each shot starts from a fresh page, so one shot's dialogs and state don't leak into the next
  const ctx = await b.newContext({ viewport: shot.viewport ?? { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.on('pageerror', e => errs.push(`${shot.name}: ${e.message}`));
  await page.goto(`${BASE}?mock=${shot.fresh ? 'fresh,' : ''}manual,fast#${shot.route ?? '/'}`);
  const png = join(TMP, `${shot.name}.png`);
  try {
    // the window, or the setup assistant, which has no menu bar
    await page.waitForSelector('.cr-home, .cr-bar, .installer', { timeout: 15000 });
    await page.waitForTimeout(1200);
    // the demo opens with a notice or two: put them away
    for (const c of await page.locator('[aria-label*="ismiss"]').all()) await c.click({ timeout: 500 }).catch(() => {});
    if (shot.steps) await shot.steps(page);
    await page.waitForTimeout(shot.settle ?? 700);
    const clip = typeof shot.clip === 'function' ? await shot.clip(page) : shot.clip;
    await page.screenshot({ path: png, clip, animations: 'disabled', caret: 'hide' });
  } catch (e) {
    // one shot that can't be taken doesn't stop the others: it is listed at the end, and its old picture stays
    failed.push(`${shot.name}: ${e.message.split('\n')[0]}`);
    await ctx.close();
    continue;
  }
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', png, '-vf', `scale='min(${shot.width ?? 1600},iw)':-2:flags=lanczos`, '-c:v', 'libwebp', '-quality', '86', join(IMG, `${shot.name}.webp`)]);
  console.log(`docs/img/${shot.name}.webp`);
  await ctx.close();
}
await b.close(); server.close(); await rm(TMP, { recursive: true, force: true });
if (failed.length) console.log('not taken:\n  ' + failed.join('\n  '));
if (errs.length) console.log('page errors:\n  ' + [...new Set(errs)].join('\n  '));
