// crash-ui — screenshots of the new shell on the mock, from the production build under the strict CSP as a header
// (as the desktop interface's tools/shots.mjs takes them): the start page, Go Anywhere, sites in their own colors with
// their menus (by pointer and by keyboard), page info, the webring dock, the whole window, a panel, and the
// neighborhoods (demos, the museum, the arcade, the chain, the occult, plain text, business, litecoin). Page errors
// fail the run. `--only gpu` takes just the neighborhoods, and `--only <part of a
// name>[,<another>]` just the ones it matches.
//
//   npm run build && NI_PLAYWRIGHT=/path/to/playwright-core/index.mjs node tools/shots.mjs --out <dir> [--engine chromium|webkit]

import { createServer } from 'node:http';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cspPolicy } from '../../../desktop/ui/csp.mjs';

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const OUT = arg('--out', fileURLToPath(new URL('../shots/', import.meta.url)));
const ENGINE = arg('--engine', 'chromium');
const ONLY = arg('--only', '');
const DIST = fileURLToPath(new URL('../dist/', import.meta.url));
const playwright = await import(process.env.NI_PLAYWRIGHT ?? 'playwright-core');

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  let path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '');
  if (!path || path.endsWith('/')) path += 'index.html';
  const file = join(DIST, path);
  if (!file.startsWith(DIST)) return res.writeHead(403).end();
  try {
    if (!(await stat(file)).isFile()) throw new Error('not a file');
    const headers = { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' };
    if (path === 'index.html') headers['Content-Security-Policy'] = cspPolicy({ header: true });
    res.writeHead(200, headers).end(await readFile(file));
  } catch {
    res.writeHead(404).end('not found');
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}/`;

await mkdir(OUT, { recursive: true });
// the real GPU (Metal, through ANGLE), so the demos draw as they would in the app
const browser = await playwright[ENGINE].launch(ENGINE === 'chromium' ? { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] } : {});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const problems = [];
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
const wait = (ms) => page.waitForTimeout(ms);
const shot = async (name) => {
  await wait(350);
  await page.screenshot({ path: join(OUT, `${name}.png`) });
  console.log(name);
};

const site = async (name) => {
  await page.goto(`${BASE}?mock=manual,fast&at=${name}#/browse/${name}`);
  await page.waitForSelector('.cr-frame');
  await wait(1500);
};

if (!ONLY) {
  await page.goto(`${BASE}?mock=manual,fast#/`);
  await page.waitForSelector('.cr-home');
  await wait(1500);
  await shot('01-home');

  await page.keyboard.press('Meta+k');
  await page.keyboard.type('bob');
  await shot('02-go-anywhere');
  await page.keyboard.press('Escape');

  // the bar in each site's own color
  await site('bob.ltc');
  await shot('03-bob-gingham');
  await page.click('.cr-menu__title >> text=Go');
  await shot('04-bob-go-menu');
  await page.keyboard.press('ArrowRight');
  await shot('05-bob-page-menu-keyboard');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Meta+i');
  await shot('06-bob-page-info');
  await page.keyboard.press('Escape');
  await page.mouse.move(720, 897);
  await wait(400);
  await shot('07-bob-webring-dock');
  await page.mouse.move(720, 400);

  await site('pixel.ltc');
  await shot('08-pixel-black');
  await site('carol.ltc');
  await shot('09-carol-navy');
  await site('garden.ltc');
  await shot('10-garden');
  await page.keyboard.press('Control+Meta+f');
  await wait(400);
  await shot('11-garden-full-window');
  await page.keyboard.press('Control+Meta+f');

  await page.goto(`${BASE}?mock=manual,fast&at=sites#/sites`);
  await wait(1200);
  await shot('15-panel-sites');
}

// the neighborhoods on the GPU, each site edge to edge and the bar gone black for it: the Demoscene (and one of its
// demos with the party screen on, P), the Museum at more than one moment, and the vector games playing themselves
const skipped = (as) => ONLY && ONLY !== 'gpu' && !ONLY.split(',').some((part) => as.includes(part));
/** The frame (at any depth) that runs the runtime. */
const gpuFrame = async () => {
  for (let i = 0; i < 100; i++) {
    for (const f of page.frames()) if (await f.evaluate(() => !!window.noshiGpu).catch(() => false)) return f;
    await wait(100);
  }
  throw new Error('no GPU frame');
};
// `seconds` in: waited out for a program, which keeps its own time, and jumped to for a scene (`seek`)
const gpu = async (name, as, seconds, { seek = false, key = '' } = {}) => {
  if (skipped(as)) return;
  await page.goto(`${BASE}?mock=manual,fast&at=${as}#/browse/${name}.ltc`);
  await page.waitForSelector('.cr-frame');
  const frame = await gpuFrame();
  if (seek) {
    await wait(1200);
    await frame.evaluate((to) => window.noshiGpu.seek(to), seconds);
    await wait(500);
  } else await wait(seconds * 1000);
  if (key) {
    await page.mouse.click(720, 450);
    await page.keyboard.press(key);
    await wait(600);
  }
  await shot(as);
};
for (const demo of ['chrome', 'tunnel', 'fractal', 'horizon', 'sponge']) await gpu(demo, `16-demo-${demo}`, 3.5);
// the teapot at the last of its six ways
await gpu('teapot', '16-demo-teapot', 33, { seek: true });
// the ones that keep buffers are what they are some seconds in
for (const demo of ['fluid', 'lorenz', 'cornell']) await gpu(demo, `16-demo-${demo}`, 15);
await gpu('chrome', '18-demo-chrome-crt', 3.5, { key: 'p' });
await gpu('wonders', '19-wonders-giza', 8, { seek: true });
await gpu('wonders', '20-wonders-gardens', 19, { seek: true });
await gpu('wonders', '21-wonders-colossus', 63, { seek: true });
await gpu('micrographia', '22-micrographia', 6, { seek: true });
await gpu('micrographia', '23-micrographia-head', 24, { seek: true });
await gpu('arpa', '24-arpa-1969', 5, { seek: true });
await gpu('arpa', '25-arpa-platforms', 57, { seek: true });
await gpu('arpa', '26-arpa-rings', 76, { seek: true });
await gpu('differential', '27-differential', 16);
await gpu('orphans', '28-orphans', 7);
await gpu('hashwell', '29-hashwell', 9);
// Chainworks and the Occult, on the runtime
await gpu('merkle', '31-merkle', 9);
await gpu('halving', '32-halving', 11);
await gpu('longest', '33-longest', 8);
await gpu('sigil', '34-sigil', 7);
await gpu('scry', '35-scry', 17, { seek: true });
await gpu('ward', '36-ward', 8);
// Plain Text: pages with no runtime, so there's only the clock to wait on
const plain = async (name, as, seconds, key = '') => {
  if (skipped(as)) return;
  await page.goto(`${BASE}?mock=manual,fast&at=${as}#/browse/${name}.ltc`);
  await page.waitForSelector('.cr-frame');
  await wait(seconds * 1000);
  if (key) {
    await page.mouse.click(720, 450);
    await page.keyboard.press(key);
    await wait(400);
  }
  await shot(as);
};
await plain('genesis', '37-genesis', 4);
await plain('genesis', '38-genesis-next-nonce', 4, 'Space');
await plain('columns', '39-columns-plasma', 4);
await plain('columns', '40-columns-torus', 14.5);
await plain('mempool', '41-mempool', 8);
// the benchmark as it stands before it's run
await plain('bench', '61-benchmark', 2);
// Business: eight made-up companies' sites in the manner of 1996, some in HTML 3.2 and nothing else
for (const [i, name] of ['upright', 'mirrorball', 'featherstone', 'lanternhall', 'cuthbert', 'perspicil', 'amberwain', 'galena'].entries()) {
  await plain(name, `${50 + i}-business-${name}`, 2);
}
// Litecoin: the founding post, the ledger and the papers, made from the chain's own sources
for (const [i, name] of ['founding', 'ledger', 'papers'].entries()) await plain(name, `${58 + i}-litecoin-${name}`, 2);
if (!skipped('home-neighborhoods')) {
  await page.goto(`${BASE}?mock=manual,fast&at=ring#/`);
  await page.waitForSelector('.cr-home');
  await wait(3500);
  await shot('30-home-live');
  await page.evaluate(() => document.querySelector('.cr-hoods')?.scrollIntoView({ block: 'end' }));
  await shot('17-home-neighborhoods');
  // and a whole neighborhood, opened from there
  for (const [ring, as] of [['Chainworks', '43-ring-chainworks'], ['Occult', '44-ring-occult'], ['Plain Text', '45-ring-plain-text']]) {
    await page.goto(`${BASE}?mock=manual,fast&at=${as}#/`);
    await page.click(`.cr-hood:has-text("${ring}")`);
    await wait(3500);
    await shot(as);
  }
}

await browser.close();
server.close();
if (problems.length) {
  console.log(problems.join('\n'));
  process.exitCode = 1;
}
