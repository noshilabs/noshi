// Records a tour of the real noshi interface (its production build on the demo network, ?mock=manual,fast) as
// screencast frames with their times: the start page, then the Demoscene, Occult and games webrings. See make-video.sh.
const { chromium } = await import(process.env.NI_PLAYWRIGHT ?? 'playwright-core');
import { createServer } from 'node:http';
import { readFile, stat, writeFile, mkdir, rm } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
const DIST = process.env.NOSHI_UI_DIST ?? new URL('../../../apps/crash/ui/dist/', import.meta.url).pathname;
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  let p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '');
  if (!p || p.endsWith('/')) p += 'index.html';
  const f = join(DIST, p);
  try {
    if (!(await stat(f)).isFile()) throw 0;
    let body = await readFile(f);
    // the demos start with their HUD hidden (frame rate, this machine's GPU), as pressing H would leave them
    if (extname(f) === '.js' && body.includes('opts.hud !== false')) body = Buffer.from(body.toString().replaceAll('opts.hud !== false', 'opts.hud === true'));
    res.writeHead(200, { 'Content-Type': T[extname(f)] ?? 'application/octet-stream' }).end(body);
  }
  catch { res.writeHead(404).end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}/`;
const OUT = process.argv[2];
await rm(OUT, { recursive: true, force: true }); await mkdir(OUT, { recursive: true });
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const W = 1440, H = 900;
const page = await b.newPage({ viewport: { width: W, height: H } });
const errs = []; page.on('pageerror', e => errs.push(e.message));
const wait = ms => page.waitForTimeout(ms);
// Headless Chrome can screencast less of the page than its viewport: 159 left 87 px off the bottom (1440×813), and
// make-video.sh stopped at the odd height. A frame's metadata says what the screencast sees; the window is grown by
// what it misses until it sees the whole page, measured each time rather than taken as 87.
const cdp = await page.context().newCDPSession(page);
const seen = () => new Promise((resolve) => {
  cdp.once('Page.screencastFrame', async ({ metadata, sessionId }) => {
    await cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    await cdp.send('Page.stopScreencast');
    resolve({ width: Math.round(metadata.deviceWidth), height: Math.round(metadata.deviceHeight) });
  });
  cdp.send('Page.startScreencast', { format: 'jpeg', quality: 50, maxWidth: W, maxHeight: H });
});
await page.goto(`${BASE}?mock=manual,fast#/`); await page.waitForSelector('.cr-home');
for (let tries = 0; ; tries++) {
  const { width, height } = await seen();
  if (width === W && height === H) break;
  if (tries === 3) throw new Error(`the screencast sees ${width}×${height} of the ${W}×${H} page, after growing the window three times`);
  const { windowId, bounds } = await cdp.send('Browser.getWindowForTarget');
  await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width: bounds.width + W - width, height: bounds.height + H - height } });
  console.log(`the screencast saw ${width}×${height}: the window grows by ${W - width}×${H - height}`);
  await wait(300);
}
const go = async (name) => { await page.evaluate(h => { location.hash = h; }, name ? `#/browse/${name}.ltc` : '#/'); };
const quiet = async () => { const c = page.locator('[aria-label*="ismiss"], [title*="ismiss"]').first(); if (await c.count()) await c.click().catch(() => {}); };
const SITES = ['chrome', 'tunnel', 'fractal', 'sigil', 'scry', 'ward', 'breachline', 'beltline', 'hashwell', 'pixel'];

await wait(1500); await quiet();
// warm every site once, so nothing compiles on camera
for (const n of SITES) { await go(n); await wait(1800); }
await go(''); await wait(2500); await quiet(); await page.mouse.move(1430, 450);

const frames = []; const marks = []; const sizes = new Set();
let t0 = null;
cdp.on('Page.screencastFrame', async ({ data, metadata, sessionId }) => {
  cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  sizes.add(`${Math.round(metadata.deviceWidth)}×${Math.round(metadata.deviceHeight)}`);
  if (t0 === null) t0 = metadata.timestamp;
  const i = frames.length; frames.push(metadata.timestamp - t0);
  writeFile(join(OUT, `f${String(i).padStart(5, '0')}.jpg`), Buffer.from(data, 'base64'));
});
const mark = (label) => marks.push({ label, t: t0 === null ? 0 : (Date.now() / 1000 - t0) });
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
await wait(300);
const find = async (text, name) => {
  await page.keyboard.press('Meta+k'); await wait(350);
  await page.keyboard.type(text, { delay: 95 }); await wait(650);
  await page.keyboard.press('Enter'); await wait(200);
  if (!(await page.evaluate(n => location.hash.includes(n), name))) await go(name); // if Enter chose something else
  await page.mouse.move(1430, 450);
};

mark('home'); await wait(3000);
mark('demoscene'); await find('chrome', 'chrome'); await wait(4500);
await go('tunnel'); await wait(3500);
await go('fractal'); await wait(3500);
mark('occult'); await find('sigil', 'sigil'); await wait(4500);
await go('scry'); await wait(4000);
await go('ward'); await wait(3000);
mark('games'); await find('breachline', 'breachline'); await wait(4000);
await go('beltline'); await wait(3500);
await go('hashwell'); await wait(3000);
// the Arcade: 2048 (pixel.ltc), played a few moves
await go('pixel'); await wait(900);
const site = page.locator('.cr-frame').first();
const box = await site.boundingBox();
if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height * .6);
for (const k of ['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'ArrowRight', 'ArrowDown', 'ArrowLeft']) {
  await page.keyboard.press(k); await wait(330);
}
await page.mouse.move(1430, 450); await wait(900);
mark('end'); await go(''); await wait(2500);
await cdp.send('Page.stopScreencast'); await wait(500);
const end = Date.now() / 1000 - t0;
await writeFile(join(OUT, 'times.json'), JSON.stringify({ frames, end, marks, size: [W, H] }));
console.log('frames', frames.length, 'seconds', end.toFixed(1), 'fps', (frames.length / end).toFixed(1), 'errors', [...new Set(errs)]);
console.log(marks.map(m => `${m.label}@${m.t.toFixed(1)}`).join(' '));
await b.close(); server.close();
// every frame the whole page, or the video would be cut or stretched
if (sizes.size !== 1 || !sizes.has(`${W}×${H}`)) { console.error(`the screencast's frames were ${[...sizes].join(', ')}, not ${W}×${H}`); process.exit(1); }
