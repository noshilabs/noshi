// crash-ui — smoothness and weight, measured: does every screen hold its frame rate, still and while it scrolls?
//
// For each screen it lets the page settle, then for a few seconds either leaves it alone or scrolls it at a steady
// pace from top to bottom, and reports:
//
//   fps           frames a second the page produced (Chrome here draws at 60; a display at 120 would show more)
//   worst ms      the longest any one frame took
//   slow frames   how many took longer than 20 ms: each is a frame the eye sees dropped at 60 a second
//   busy %        how much of the time the main thread was working
//   frames, MB    how many site frames are alive on the screen (while it was measured, then once it has rested),
//                 and the page's memory
//
// It also says what the app fetches to show its start page.
//
//   NI_PLAYWRIGHT=/path/to/playwright-core/index.mjs node tools/perf-bench.mjs [--only <part of a name>] [--seconds 3]
//
// More than 3 slow frames in a hundred, on any screen, fails it (exit 1).

import { readdir, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chrome, serve, VIEW } from './harness.mjs';

const args = process.argv.slice(2);
const arg = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const ONLY = arg('--only', '');
const SECONDS = Number(arg('--seconds', 3));
const SLOW_MS = 20;
const SLOW_LIMIT = 3;

// each: where to be, what scrolls there (null: leave it alone), and how to get there when the address can't say
const SCREENS = [
  ['start page, still', '#/', null],
  ['start page, scrolling', '#/', '.cr-home'],
  ['every webring, scrolling', '#/browse/about:rings', '.cr-home'],
  ['a webring, scrolling', '#/', '.cr-home', (p) => p.click('.cr-hood >> nth=6')],
  ['a site, still', '#/browse/scry.ltc', null],
  ['the Activity sheet, scrolling', '#/activity', '.cr-panel__body'],
].filter(([name]) => !ONLY || name.includes(ONLY));

const { base, close } = await serve();
const browser = await chrome();
const rows = [];
let failed = false;
for (const [name, hash, scroller, reach] of SCREENS) {
  const page = await browser.newPage({ viewport: VIEW });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  await page.goto(base);
  await page.waitForSelector('.cr-bar');
  await page.evaluate((h) => { location.hash = h; }, hash);
  if (reach) { await page.waitForTimeout(1500); await reach(page); }
  await page.waitForTimeout(3500);
  const metric = async (key) => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === key).value;
  const busy0 = await metric('TaskDuration');
  // frame times from the page's own animation frames, while it is left alone or scrolled at a steady pace
  const frames = await page.evaluate(({ scroller, ms }) => new Promise((done) => {
    const el = scroller ? document.querySelector(scroller) : null;
    const far = el ? el.scrollHeight - el.clientHeight : 0;
    const times = [];
    let first = 0, last = 0;
    const tick = (now) => {
      if (!first) first = now; else times.push(now - last);
      last = now;
      const t = (now - first) / ms;
      // down to the bottom and back: both directions of a scroll
      if (el) el.scrollTop = far * (t < 0.5 ? t * 2 : 2 - t * 2);
      if (t < 1) requestAnimationFrame(tick); else done({ times, far });
    };
    requestAnimationFrame(tick);
  }), { scroller, ms: SECONDS * 1000 });
  const busy = (await metric('TaskDuration')) - busy0;
  const slow = frames.times.filter((t) => t > SLOW_MS).length;
  const during = await page.evaluate(() => document.querySelectorAll('iframe').length);
  // pictures wait for a scroll to rest: a moment later they have filled in
  await page.waitForTimeout(2500);
  const state = await page.evaluate(() => ({ frames: document.querySelectorAll('iframe').length }));
  const row = {
    screen: name,
    fps: Math.round(frames.times.length / SECONDS),
    'worst ms': Math.round(Math.max(...frames.times)),
    'slow frames': `${slow} of ${frames.times.length}`,
    'busy %': Math.round((100 * busy) / SECONDS),
    frames: during === state.frames ? state.frames : `${during}, then ${state.frames}`,
    MB: Math.round((await metric('JSHeapUsedSize')) / 1048576),
    'scrolled px': Math.round(frames.far),
  };
  if ((100 * slow) / frames.times.length > SLOW_LIMIT) failed = true;
  rows.push(row);
  await page.close();
}
console.table(rows);

// what the app fetches to show its start page: every script the page asked for by the time it had settled, less the
// demo network (which the app on a real network never asks for)
const assets = fileURLToPath(new URL('../dist/assets/', import.meta.url));
const sizes = new Map(await Promise.all((await readdir(assets)).map(async (f) => [f, (await stat(assets + f)).size])));
const page = await browser.newPage({ viewport: VIEW });
await page.goto(base);
await page.waitForSelector('.cr-now__shot');
await page.waitForTimeout(1500);
const asked = await page.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name.split('/').pop()));
await page.close();
const scripts = [...new Set(asked)].filter((f) => f.endsWith('.js') && sizes.has(f));
const demo = (f) => /^(seed|mock|fixtures)-/.test(f);
const kb = (files) => `${Math.round(files.reduce((n, f) => n + sizes.get(f), 0) / 1024)} KB`;
console.log(`to show the start page: ${kb(scripts.filter((f) => !demo(f)))} of script in ${scripts.filter((f) => !demo(f)).length} files, ${kb([...sizes.keys()].filter((f) => f.endsWith('.css')))} of styles; the demo network, only when shown: ${kb(scripts.filter(demo))}`);
console.log(failed ? `More than ${SLOW_LIMIT} slow frames in a hundred: see the rows above.` : `Every screen held its frames (no more than ${SLOW_LIMIT} slow in a hundred).`);
await browser.close();
close();
process.exit(failed ? 1 : 0);
