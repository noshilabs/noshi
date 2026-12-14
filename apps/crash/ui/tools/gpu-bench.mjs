// crash-ui — how much of the GPU a site gets in noshi. Each demo runs twice on the real GPU (Metal, through ANGLE):
// alone in a plain tab, and as a site inside noshi (the sandboxed frame in the sandboxed preview, under the bar).
// Both draw the same frames at the same full resolution, each finished on the GPU before the next (noshiGpu.bench),
// so the numbers measure GPU work and nothing caps them at the display's refresh. noshi hides its bar (⌃⌘F), so both
// draw the same pixels; its share is the plain tab's time per pixel over noshi's.
//
//   npm run build && NI_PLAYWRIGHT=/path/to/playwright-core/index.mjs node tools/gpu-bench.mjs [--frames 60] [--runs 3]

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cspPolicy } from '../../../desktop/ui/csp.mjs';

const args = process.argv.slice(2);
const arg = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const FRAMES = Number(arg('--frames', 60));
const RUNS = Number(arg('--runs', 3));
const DIST = fileURLToPath(new URL('../dist/', import.meta.url));
const SRC = fileURLToPath(new URL('../src/demoscene/', import.meta.url));
const playwright = await import(process.env.NI_PLAYWRIGHT ?? 'playwright-core');
const DEMOS = ['chrome', 'tunnel', 'fractal', 'horizon', 'fluid', 'lorenz', 'cornell', 'wonders', 'micrographia', 'arpa'];

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
const runtime = await readFile(join(SRC, 'noshi-gpu.js'), 'utf8');
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  // the plain tab: the same page a demo site serves, on its own
  if (url.pathname.startsWith('/alone/')) {
    const name = url.pathname.slice(7);
    const scene = await readFile(join(SRC, `${name}.glsl`), 'utf8');
    return res.writeHead(200, { 'Content-Type': TYPES['.html'] }).end(`<!doctype html><meta charset="utf-8"><body>
<script type="x-shader/x-fragment" id="scene">${scene}</script><script>${runtime}</script>
<script>NoshiGPU.run({ title: '${name}', scroller: 'GREETINGS', palette: 'vga', scene: document.getElementById('scene').textContent });</script>`);
  }
  let path = normalize(decodeURIComponent(url.pathname)).replace(/^\/+/, '');
  if (!path) path = 'index.html';
  const file = join(DIST, path);
  try {
    if (!file.startsWith(DIST) || !(await stat(file)).isFile()) throw new Error('no');
    const headers = { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' };
    if (path === 'index.html') headers['Content-Security-Policy'] = cspPolicy({ header: true });
    res.writeHead(200, headers).end(await readFile(file));
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}/`;

const browser = await playwright.chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const viewport = { width: 1440, height: 900 };

/** The frame (at any depth) that runs the demo. */
async function demoFrame(page) {
  for (let i = 0; i < 100; i++) {
    for (const f of page.frames()) {
      if (await f.evaluate(() => !!window.noshiGpu).catch(() => false)) return f;
    }
    await page.waitForTimeout(100);
  }
  throw new Error('no demo frame');
}

async function measure(url, { wholeWindow = false } = {}) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 2 });
  await page.goto(url);
  const f = await demoFrame(page);
  // View > Hide Menu Bar: the same pixels as the plain tab
  if (wholeWindow) {
    await page.keyboard.press('Control+Meta+f');
    await page.waitForTimeout(400);
  }
  await page.waitForTimeout(800);
  const best = [];
  for (let r = 0; r < RUNS; r++) best.push(await f.evaluate((n) => window.noshiGpu.bench(n), FRAMES));
  await page.close();
  best.sort((a, b) => a.msPerFrame - b.msPerFrame);
  return best[0];
}

const rows = [];
for (const name of DEMOS) {
  const alone = await measure(`${BASE}alone/${name}`);
  const crash = await measure(`${BASE}?mock=manual,fast#/browse/${name}.ltc`, { wholeWindow: true });
  rows.push({ name, alone, crash });
  console.log(`${name.padEnd(8)} plain tab ${alone.msPerFrame.toFixed(2).padStart(6)} ms (${alone.width}x${alone.height})   ` +
    `in noshi ${crash.msPerFrame.toFixed(2).padStart(6)} ms (${crash.width}x${crash.height})   ` +
    `noshi's share ${((alone.msPerFrame / alone.width / alone.height) / (crash.msPerFrame / crash.width / crash.height) * 100).toFixed(1)}%`);
}
console.log(`GPU: ${rows[0].alone.renderer}. ${FRAMES} frames a run, the best of ${RUNS}.`);
await browser.close();
server.close();
