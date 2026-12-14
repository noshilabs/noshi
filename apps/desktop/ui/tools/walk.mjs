// ni-desktop-ui — a short walk through the newest flows, checked step by step, in WebKit by default (the desktop app's
// engine): a page edited as it looks (Composer's Normal view: a heading and a paragraph changed, a link added and
// undone, the HTML source typed into), the Edit menu, a guestbook signed, and an entry hidden by the site's owner.
// Each step checks what the mock's source or guestbook holds afterwards, not just the screen. Like tools/shots.mjs it
// serves a build under the strict CSP as a header, and a CSP violation, page error or console error fails the walk.
//
//   npm run build && NI_PLAYWRIGHT=/path/to/playwright-core/index.mjs node tools/walk.mjs --out <dir>
//     [--engine webkit|chromium] [--look platinum|classic] [--dist <a build's folder, default dist/>]

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cspPolicy } from '../csp.mjs';

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const OUT = arg('--out', fileURLToPath(new URL('../shots/walk/', import.meta.url)));
const ENGINE = arg('--engine', 'webkit');
const LOOK = arg('--look', 'platinum');
const DIST = arg('--dist', fileURLToPath(new URL('../dist/', import.meta.url))).replace(/\/?$/, '/');
const playwright = await import(process.env.NI_PLAYWRIGHT ?? 'playwright-core');

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  let path = normalize(decodeURIComponent(url.pathname)).replace(/^\/+/, '');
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
const browser = await playwright[ENGINE].launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
await ctx.addInitScript(() => {
  window.__csp = [];
  document.addEventListener('securitypolicyviolation', (e) => {
    window.__csp.push({ text: `${e.violatedDirective} ${e.blockedURI || ''}`.trim(), file: e.sourceFile || '' });
  });
});
const page = await ctx.newPage();
const problems = [];
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
page.on('console', (m) => {
  // WebKit also logs each refused style without its source: the violation events say whose (tools/shots.mjs)
  if (m.type() === 'error' && !(ENGINE === 'webkit' && m.text().startsWith('Refused to apply a stylesheet'))) problems.push(`console: ${m.text()}`);
});

const mac = process.platform === 'darwin';
const mod = mac ? 'Meta' : 'Control';
const settle = (ms = 300) => page.waitForTimeout(ms);
let n = 0;
const shot = async (name) => {
  const csp = await page.evaluate(() => window.__csp.splice(0));
  for (const v of csp) if (v.file) problems.push(`${name} CSP: ${v.text} ${v.file}`);
  await page.screenshot({ path: join(OUT, `${ENGINE}-${String(++n).padStart(2, '0')}-${name}.png`) });
};
const step = (words) => console.log(`  ${words}`);
/** The page's source as the mock keeps it: what Publish would inscribe. */
const source = () => page.evaluate(async () => (await window.__niMock.readFile({ id: 'site_home', path: 'index.html' })).text);
/** Waits for the draft to say something, as the editor saves a moment after typing stops. */
async function sourceTo(check, what) {
  for (let i = 0; i < 40; i++) {
    const s = await source();
    if (check(s)) return s;
    await settle(150);
  }
  assert.fail(`the source never ${what}`);
}
const dialog = () => page.locator('dialog[open]');
const mine = () => page.evaluate(() => window.__niMock.mine(1));

try {
  await page.goto(`${BASE}?mock=manual,fast&theme=${LOOK}#/sites/site_home`);
  await page.waitForSelector('.composer__frame', { timeout: 15_000 });
  const frame = page.frameLocator('.composer__frame').frameLocator('iframe');
  await frame.locator('h1[contenteditable="true"]').waitFor({ timeout: 10_000 });
  await settle(500);
  const before = await source();
  await shot('composer-normal');
  step('Composer opens the page as it looks, in Normal, with its blocks editable');

  // a heading: all of its words, typed over
  await frame.locator('h1').first().click();
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.type("Alice's Corner of the Web");
  const headed = await sourceTo((s) => s.includes("<h1>Alice's Corner of the Web</h1>"), 'took the new heading');
  assert.equal(headed, before.replace(/<h1>[^<]*<\/h1>/, "<h1>Alice's Corner of the Web</h1>"), 'only the heading changed, byte for byte');
  await shot('heading');
  step('a heading typed over: only its words changed in the source');

  // a paragraph: words at its end
  const para = frame.locator('p', { hasText: 'Old versions stay on-chain' });
  await para.click();
  await page.keyboard.press(mac ? 'Meta+ArrowDown' : 'Control+End');
  await page.keyboard.type(' I teach fourth grade in Ohio.');
  const typed = await sourceTo((s) => s.includes('what it used to say. I teach fourth grade in Ohio.</p>'), 'took the paragraph');
  assert.equal(typed, headed.replace('what it used to say.</p>', 'what it used to say. I teach fourth grade in Ohio.</p>'));
  step('a paragraph typed into: the words went in at its end, the rest as it was');

  // a link on its last word, to a name
  await page.keyboard.press(mac ? 'Shift+Alt+ArrowLeft' : 'Control+Shift+ArrowLeft');
  await settle(300);
  await page.getByRole('button', { name: 'Link…' }).click();
  await dialog().getByRole('textbox', { name: 'Name' }).fill('bob.ltc');
  await shot('link-dialog');
  await dialog().getByRole('button', { name: 'Insert Link' }).click();
  const linked = await sourceTo((s) => /<a href="\/ni\/bob\.ltc\/">[^<]+<\/a><\/p>/.test(s), 'took the link');
  await settle(400);
  await shot('linked');
  step(`a link added: ${/<a href="\/ni\/bob\.ltc\/">[^<]+<\/a>/.exec(linked)[0]}`);

  // undo: the link goes, the words stay
  await page.getByRole('button', { name: 'Undo' }).click();
  const undone = await sourceTo((s) => !s.includes('/ni/bob.ltc/'), 'lost the link on Undo');
  assert.equal(undone, typed, 'Undo went back to the page as it was before the link');
  await frame.locator('p', { hasText: 'I teach fourth grade in Ohio.' }).waitFor();
  assert.equal(await frame.locator('a[href="/ni/bob.ltc/"]').count(), 0, 'the page shows it without the link');
  await shot('undone');
  step('Undo took the link out, in the source and on the page');

  // the Edit menu
  await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  await settle(300);
  for (const item of ['Undo', 'Redo', 'Cut', 'Copy', 'Paste', 'Select All', 'Find…']) {
    assert.ok(await page.getByRole('menuitem', { name: new RegExp(`^${item}`) }).count(), `the Edit menu has ${item}`);
  }
  await shot('edit-menu');
  await page.keyboard.press('Escape');
  step('the Edit menu has Undo, Redo, Cut, Copy, Paste, Select All and Find');

  // the source: one history with Normal, and a tag typed is what you get
  await page.getByRole('tab', { name: 'HTML Source' }).click();
  await page.waitForSelector('.cm-editor', { timeout: 10_000 });
  await settle(500);
  await page.locator('.cm-line', { hasText: '<!DOCTYPE' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type('<p>Hi</p>');
  const tagged = await sourceTo((s) => s.includes('Hi</p>'), 'took the typed paragraph');
  assert.match(tagged.split('\n')[0], /<p>Hi<\/p>$/, 'typing <p>Hi</p> gives one </p>');
  await shot('source-typed');
  await page.keyboard.press(`${mod}+z`);
  await sourceTo((s) => !s.includes('<p>Hi</p>'), 'went back on ⌘Z');
  step('the HTML source: typing <p>Hi</p> gave one </p>, and ⌘Z took it back');

  // a guestbook, signed
  await page.evaluate(() => {
    location.hash = '/browse/bob.ltc';
  });
  await page.waitForSelector('.browse__frame', { timeout: 10_000 });
  await settle(600);
  await page.getByRole('button', { name: 'Sign Guestbook…' }).click();
  await dialog().locator('textarea').fill('Hi Bob! The walleye recipe works. From alice.ltc.');
  await dialog().locator('.cost__total').waitFor({ timeout: 10_000 });
  assert.match(await dialog().innerText(), /stays with you as postage/);
  await shot('sign');
  await dialog().getByRole('button', { name: 'Sign', exact: true }).click();
  await settle(1200);
  await mine();
  await page.evaluate(() => {
    location.hash = '/browse/guestbook:bob.ltc';
  });
  await page.waitForSelector('.gbook__list', { timeout: 10_000 });
  const first = page.locator('.gbook__entry').first();
  await first.getByText('The walleye recipe works').waitFor({ timeout: 10_000 });
  assert.match(await first.innerText(), /alice\.ltc/);
  await shot('signed');
  step('bob.ltc\'s guestbook signed as alice.ltc: the entry is first once it is in a block');

  // an entry hidden by the owner
  await page.evaluate(() => {
    location.hash = '/browse/guestbook:alice.ltc';
  });
  await page.waitForSelector('.gbook__rules', { timeout: 10_000 });
  const book = () => page.evaluate(() => window.__niMock.guestbook({ name: 'alice.ltc' }));
  const was = await book();
  const target = page.locator('.gbook__entry').first();
  const words = await target.locator('.gbook__text').innerText();
  await target.getByRole('button', { name: /^Hide This Entry/ }).click();
  await dialog().locator('.cost__total').waitFor({ timeout: 10_000 });
  await shot('hide');
  await dialog().getByRole('button', { name: /^Change guestbook/ }).click();
  await settle(1200);
  await mine();
  await settle(600);
  const now = await book();
  assert.equal(now.hidden, was.hidden + 1);
  assert.ok(!now.entries.some((e) => e.text === words), 'the entry is left out');
  await page.getByText(`${now.hidden} entries hidden`).waitFor({ timeout: 10_000 });
  await shot('hidden');
  step(`an entry of alice.ltc's guestbook hidden: ${now.hidden} hidden now`);
} finally {
  await browser.close();
  server.close();
}

if (problems.length) {
  console.log(`${problems.length} problems:`);
  for (const p of new Set(problems)) console.log(`  ${p}`);
  process.exitCode = 1;
} else {
  console.log(`The walk passed in ${ENGINE}, with no CSP violations, page errors or console errors. Screenshots in ${OUT}`);
}
