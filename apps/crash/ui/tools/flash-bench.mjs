// crash-ui — loading states, measured: does the screen flash when the place changes, and how long until it settles?
//
// For each change of place (start page to a site, a site to the next in its ring, a site back to the start page, a
// tool's sheet, a ring's page…) it watches the page area from the press until it has settled, a sample every few
// milliseconds, and reports:
//
//   white    how much more of the page was near white, at any sample, than both where it started and where it
//            ended (percent of the page). This is the blink of a page loading: a white box where a page will be.
//            A page that is itself light at the start or the end has none.
//   flash    the brightest a sample got above both ends (0–255), and `dip` the darkest below both. A site that is
//            running on the page changes these by itself, so they are for reading, not for passing or failing.
//   settled  milliseconds from the press until the screen stopped changing.
//
// It runs the production build (npm run build first) on the demo network, in the installed Chrome:
//
//   NI_PLAYWRIGHT=/path/to/playwright-core/index.mjs node tools/flash-bench.mjs [--runs 3] [--only <part of a name>] [--cold] [--trace]
//
// --cold measures with nothing loaded ahead and nothing fetched kept (src/cold.ts): what a change of place costs
// from nothing.
//
// White over 4 percent of the page, in any run, fails it (exit 1).

import { inflateSync } from 'node:zlib';
import { chrome, serve, VIEW } from './harness.mjs';

const args = process.argv.slice(2);
const arg = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const RUNS = Number(arg('--runs', 3));
const ONLY = arg('--only', '');
const LIMIT = 4;
const { base: BASE, close } = await serve(args.includes('--cold') ? '?cold' : '');

/**
 * The mean brightness (0–255) of a PNG, and how much of it is near white (0–1), as Chrome writes a screenshot: 8 bits
 * a channel, RGB or RGBA, not interlaced.
 */
function brightness(png) {
  let at = 8, width = 0, height = 0, channels = 4;
  const data = [];
  while (at < png.length) {
    const size = png.readUInt32BE(at);
    const kind = png.toString('latin1', at + 4, at + 8);
    if (kind === 'IHDR') { width = png.readUInt32BE(at + 8); height = png.readUInt32BE(at + 12); channels = png[at + 17] === 2 ? 3 : 4; }
    if (kind === 'IDAT') data.push(png.subarray(at + 8, at + 8 + size));
    at += size + 12;
  }
  const raw = inflateSync(Buffer.concat(data));
  const row = width * channels;
  const line = new Uint8Array(row), before = new Uint8Array(row);
  let sum = 0, white = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (row + 1)];
    for (let x = 0; x < row; x++) {
      const v = raw[y * (row + 1) + 1 + x];
      const a = x >= channels ? line[x - channels] : 0, b = before[x], c = x >= channels ? before[x - channels] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      line[x] = (v + (filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : filter === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) : 0)) & 255;
    }
    for (let x = 0; x < row; x += channels) {
      const luma = 0.2126 * line[x] + 0.7152 * line[x + 1] + 0.0722 * line[x + 2];
      sum += luma;
      if (luma > 235) white += 1;
    }
    before.set(line);
  }
  return { mean: sum / (width * height), white: white / (width * height) };
}

const browser = await chrome();
// three thin bands across the page area, under the bar and clear of the footer strip: cheap to read, and a flash
// anywhere on the page crosses at least one
const BANDS = [150, 400, 650].map((y) => ({ x: 40, y, width: VIEW.width - 80, height: 3 }));

/** The page area now: its brightness, and how much of it is near white. */
async function look(page) {
  const bands = (await Promise.all(BANDS.map((clip) => page.screenshot({ clip, type: 'png' })))).map(brightness);
  return { mean: bands.reduce((n, b) => n + b.mean, 0) / bands.length, white: bands.reduce((n, b) => n + b.white, 0) / bands.length };
}

/** Watches from `press` until the screen has stopped changing (or 3 s): a sample every few milliseconds. */
async function watch(page, press, ownWhite) {
  const start = { ...(await look(page)), ownWhite };
  const t0 = Date.now();
  await press();
  const samples = [{ ms: 0, ...start }];
  let still = 0;
  while (Date.now() - t0 < 3000 && still < 12) {
    const now = await look(page);
    still = Math.abs(now.mean - samples[samples.length - 1].mean) < 0.6 ? still + 1 : 0;
    samples.push({ ms: Date.now() - t0, ...now });
  }
  return samples;
}

function measure(samples) {
  const start = samples[0], end = samples[samples.length - 1];
  const hi = Math.max(start.mean, end.mean), lo = Math.min(start.mean, end.mean);
  const last = [...samples].reverse().find((s) => Math.abs(s.mean - end.mean) > 1.5);
  return {
    // white beyond what either place shows by itself (the place left, while it was looked at; the place reached, once
    // it had settled)
    white: Math.round(100 * Math.max(0, ...samples.map((s) => s.white - Math.max(start.ownWhite, start.white, ...samples.slice(-6).map((e) => e.white))))),
    flash: Math.round(Math.max(0, ...samples.map((s) => s.mean - hi))),
    dip: Math.round(Math.max(0, ...samples.map((s) => lo - s.mean))),
    settled: last ? last.ms : 0, from: Math.round(start.mean), to: Math.round(end.mean),
  };
}

const go = (page, hash) => page.evaluate((h) => { location.hash = h; }, hash);
/**
 * Opens a place and waits until it has stopped changing (its pictures have all arrived): what is measured after is
 * the change of place, not this place still loading.
 */
async function at(page, hash) {
  await go(page, hash);
  await page.waitForTimeout(600);
  let before = await look(page), white = before.white;
  for (let still = 0, tries = 0; still < 20 && tries < 120; tries++) {
    const now = await look(page);
    still = Math.abs(now.mean - before.mean) < 0.6 ? still + 1 : 0;
    white = Math.max(white, now.white);
    before = now;
  }
  // the most white this place showed while it was only being looked at: a site running on it may draw white itself
  return white;
}

// each: where to be first, and the press that changes the place
const CHANGES = [
  ['start page → the site on now (Visit)', '#/', (p) => p.click('.cr-now__visit')],
  ['start page → a small picture', '#/', (p) => p.click('.cr-tile >> nth=1')],
  ['start page → a light site', '#/', (p) => go(p, '#/browse/bob.ltc')],
  ['start page → a dark site', '#/', (p) => go(p, '#/browse/scry.ltc')],
  ['dark site → next in its ring', '#/browse/scry.ltc', (p) => p.click('.cr-dock [aria-label="Next site"]')],
  ['light site → next in its ring', '#/browse/bob.ltc', (p) => p.click('.cr-dock [aria-label="Next site"]')],
  ['dark site → start page', '#/browse/scry.ltc', (p) => go(p, '#/')],
  ['light site → start page', '#/browse/bob.ltc', (p) => go(p, '#/')],
  ['dark site → a light site', '#/browse/scry.ltc', (p) => go(p, '#/browse/bob.ltc')],
  ['light site → a dark site', '#/browse/bob.ltc', (p) => go(p, '#/browse/scry.ltc')],
  ['start page → a neighborhood', '#/', (p) => p.click('.cr-hood >> nth=6')],
  ['start page → every webring', '#/', (p) => p.click('.cr-hoods__foot a')],
  ['a neighborhood → one of its sites', '#/browse/about:rings', async (p) => { await p.click('.cr-rings__name >> nth=1'); await p.waitForTimeout(1500); await p.click('.cr-tiles--ring .cr-tile >> nth=0'); }],
  ['start page → the Wallet sheet', '#/', (p) => go(p, '#/wallet')],
  ['dark site → history', '#/browse/scry.ltc', (p) => go(p, '#/browse/about:history')],
].filter(([name]) => !ONLY || name.includes(ONLY));

const rows = [];
let failed = false;
for (const [name, from, press] of CHANGES) {
  const runs = [];
  for (let i = 0; i < RUNS; i++) {
    const page = await browser.newPage({ viewport: VIEW });
    await page.goto(BASE);
    await page.waitForSelector('.cr-bar');
    // a notification arriving over the page is not the page changing
    await page.evaluate(() => {
      const hide = () => document.querySelectorAll('.cr-toasts').forEach((t) => { t.style.display = 'none'; });
      hide();
      new MutationObserver(hide).observe(document.body, { childList: true, subtree: true });
    });
    const ownWhite = await at(page, from);
    const samples = await watch(page, () => press(page), ownWhite);
    if (args.includes('--trace')) console.log(name, samples.map((s) => `${s.ms}:${Math.round(s.mean)}/${Math.round(100 * s.white)}%`).join(' '));
    runs.push(measure(samples));
    await page.close();
  }
  const worst = (key) => Math.max(...runs.map((r) => r[key]));
  const median = (key) => runs.map((r) => r[key]).sort((a, b) => a - b)[runs.length >> 1];
  if (worst('white') >= LIMIT) failed = true;
  rows.push({ change: name, 'from → to': `${runs[0].from} → ${runs[0].to}`, 'white % (worst)': worst('white'), 'flash (worst)': worst('flash'), 'dip (worst)': worst('dip'), 'settled ms (median)': median('settled') });
}
console.table(rows);
console.log(failed ? `White over ${LIMIT} percent of the page: see the rows above.` : `No white blink in ${RUNS} runs of each (under ${LIMIT} percent of the page).`);
await browser.close();
close();
process.exit(failed ? 1 : 0);
