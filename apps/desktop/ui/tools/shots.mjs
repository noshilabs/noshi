// ni-desktop-ui — screenshots of every screen and the main flows (the name-first setup from an empty window to a
// claim and a backup, the setup assistant, an agent's request and one out of date, a claim walked to final, a page
// edited as it looks (Composer: Normal, HTML Source, Preview, a link) and a publish, a restore), the browser (the start
// page, the Guide's pages, Go to's completion, Page Info and the Wayback strip, View Source and Remix, webrings and
// joining, guestbooks signed and kept, bookmarks and history, Litecoin live, a draft, Help),
// the menus, Find, Add coins, Preferences, the agents' setup wizard, mainnet's guards and the icon set, at 1440×900
// and 390×844, in both looks (Platinum and Classic), from the production build served under the strict CSP as a
// header. Any CSP violation, page error, console error or page wider than the window fails the run. Chromium by
// default; the desktop app runs in WebKit, so --engine webkit checks there.
//
//   npm run build && NI_PLAYWRIGHT=/path/to/playwright-core/index.mjs node tools/shots.mjs --out <dir>
//     [--only <word in the shot's name>] [--vp 1440|390] [--look platinum|classic] [--engine chromium|webkit]
//     [--dist <a build's folder, default dist/>]
//
// The mock runs with ?mock=manual,fast: no automatic blocks and no latency, so the script mines blocks itself and the
// pictures come out the same every time.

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
const OUT = arg('--out', fileURLToPath(new URL('../shots/', import.meta.url)));
const ONLY = arg('--only', null);
const ONLY_VP = arg('--vp', null);
const ONLY_LOOK = arg('--look', null);
const ENGINE = arg('--engine', 'chromium');
const DIST = arg('--dist', fileURLToPath(new URL('../dist/', import.meta.url))).replace(/\/?$/, '/');
const playwright = await import(process.env.NI_PLAYWRIGHT ?? 'playwright-core');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.gif': 'image/gif', '.json': 'application/json',
};

// The app's pages get the policy as a header too; the preview shell keeps its own (it must run inline code)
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
const problems = [];
let count = 0;

const VIEWPORTS = [
  { tag: '1440', width: 1440, height: 900, mobile: false },
  { tag: '390', width: 390, height: 844, mobile: true },
];
const LOOKS = ['platinum', 'graphite', 'graphite-dark', 'classic'];

async function context(vp, look) {
  const ctx = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    deviceScaleFactor: vp.mobile ? 2 : 1,
    // WebKit has no isMobile; the width is what matters
    ...(ENGINE === 'chromium' ? { isMobile: vp.mobile } : {}),
    hasTouch: vp.mobile,
    reducedMotion: 'reduce',
  });
  await ctx.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__csp.push({ text: `${e.violatedDirective} ${e.blockedURI || ''} ${e.sample || ''}`.trim(), file: e.sourceFile || '' });
    });
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push(`${vp.tag}-${look} page error: ${e.message}`));
  page.on('console', (m) => {
    // WebKit also logs each refused style to the console, without its source: the violation events above say whose
    if (m.type() === 'error' && !(ENGINE === 'webkit' && m.text().startsWith('Refused to apply a stylesheet'))) {
      problems.push(`${vp.tag}-${look} console: ${m.text()}`);
    }
  });
  return { ctx, page };
}

const settle = (page, ms = 250) => page.waitForTimeout(ms);

// Hiding the caret means a style element in the page, which WebKit holds to the page's CSP (and reports)
const CARET = ENGINE === 'webkit' ? 'initial' : 'hide';

/**
 * In WebKit, Playwright's screenshot itself adds a style the policy refuses: those reports name no file. Anything
 * the app does has its script's URL, so nothing of the app's is let through by this.
 */
const fromPlaywright = (file) => ENGINE === 'webkit' && !file;

async function shot(page, vp, look, name, { full = false, toasts = false } = {}) {
  if (ONLY && !name.includes(ONLY)) return;
  if (!toasts) {
    await page.evaluate(() => {
      for (const b of document.querySelectorAll('.toast button[aria-label="Dismiss"]')) b.click();
    });
  }
  await settle(page, 120);
  const csp = await page.evaluate(() => window.__csp.splice(0));
  for (const v of csp) if (!fromPlaywright(v.file)) problems.push(`${vp.tag}-${look} ${name} CSP: ${v.text} ${v.file}`.trim());
  // the window never scrolls sideways: a page wider than it gives WebKit both scrollbars and cuts the bottom bar
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (wide > 0) problems.push(`${vp.tag}-${look} ${name}: the page is ${wide}px wider than the window`);
  const path = join(OUT, `${vp.tag}-${look}-${name}.png`);
  if (full) {
    // The page scrolls inside the window's page, not the document: grow the window to the content instead
    const height = await page.evaluate(() => {
      const p = document.querySelector('.screen, .page, .front, .live');
      return Math.ceil((p?.scrollHeight ?? 0) + (p?.getBoundingClientRect().top ?? 0) + 30);
    });
    await page.setViewportSize({ width: vp.width, height: Math.max(vp.height, height) });
    await settle(page, 400);
    await page.screenshot({ path, caret: CARET });
    await page.setViewportSize({ width: vp.width, height: vp.height });
  } else {
    await page.screenshot({ path, caret: CARET });
  }
  count++;
}

let LOOK = 'platinum';

async function open(page, hash, { fresh = false, query = '', wait = '.app' } = {}) {
  await page.goto(`${BASE}?mock=manual,fast${fresh ? ',fresh' : ''}${query}&theme=${LOOK}#${hash}`);
  await page.waitForSelector(wait, { timeout: 10_000 });
  await settle(page, 300);
}

/** Opens a menu of the menu bar. */
const menu = (page, name) => page.getByRole('menuitem', { name, exact: true }).click();

/** Opens a route inside the running app (keeps the mock's state). */
async function go(page, hash) {
  await page.evaluate((h) => {
    location.hash = h;
  }, hash);
  await settle(page, 250);
}

const mine = (page, n = 1) => page.evaluate((k) => window.__niMock.mine(k), n);
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

/** Waits until the open dialog has worked out its cost. */
const costed = (page) => page.waitForSelector('dialog[open] .cost__total', { timeout: 10_000 });

async function run(vp, look) {
  LOOK = look;
  const { ctx, page } = await context(vp, look);
  const s = (name, o) => shot(page, vp, look, name, o);
  const dialog = () => page.locator('dialog[open]');
  /** The browser's frame is up, full size. */
  const frameShown = () => page.waitForFunction(() => {
    const f = document.querySelector('.browse__frame');
    return !!f && f.getBoundingClientRect().height > 100;
  }, null, { timeout: 10_000 });

  // ---------------------------------------------------------------- the name-first setup: no wallet, a name first
  // the window opens as the browser, with nothing to set up; the components say how to get a wallet
  await open(page, '/', { fresh: true });
  await page.waitForSelector('.front');
  await settle(page, 900);
  await s('web-start-new');
  await go(page, '/wallet');
  await s('nowallet-wallet');
  await go(page, '/');
  await page.getByLabel('Get your own name:').fill('maya');
  await page.getByRole('button', { name: 'Check' }).click();
  await page.waitForSelector('.corner__found');
  await settle(page, 300);
  await s('web-start-getname');
  // Make It Mine: a playground wallet, quietly, play coins on their way, and the claim's review once they are in
  await page.getByRole('button', { name: 'Make It Mine' }).click();
  await page.waitForSelector('dialog[open]');
  await settle(page, 700);
  await s('start-claim-coming', { toasts: true });
  await mine(page);
  await costed(page);
  await s('start-claim-review');
  await page.keyboard.press(`${mod}+Enter`);
  await page.waitForSelector('dialog[open] .walk');
  await settle(page, 900);
  await s('start-claim-walk');
  await dialog().getByText('Close', { exact: true }).click();
  await settle(page, 300);
  await s('start-keep');
  // mainnet waits for a backup
  await go(page, '/settings?tab=advanced');
  await page.getByRole('radio', { name: /^Mainnet Litecoin/ }).click({ force: true });
  await settle(page, 300);
  await s('settings-mainnet-backup');
  // Back Up: the words, a check, a password
  await dialog().getByRole('button', { name: 'Back Up…' }).click();
  await page.waitForSelector('dialog[open] .phrase');
  await settle(page, 300);
  await s('backup-words');
  await dialog().getByText('I wrote them down, in order').click();
  await dialog().getByRole('button', { name: 'Continue' }).click();
  const words = ['orbit', 'velvet', 'canyon', 'mirror', 'select', 'harbor', 'ticket', 'lunar', 'fabric', 'pepper', 'outdoor', 'swallow'];
  for (const i of [2, 6, 10]) {
    await dialog().locator('.quiz__q').filter({ hasText: `Word ${i + 1}` }).getByRole('button', { name: words[i], exact: true }).click();
  }
  await settle(page, 200);
  await s('backup-check');
  await dialog().getByRole('button', { name: 'Check' }).click();
  await dialog().getByLabel('Password', { exact: true }).fill('correct horse');
  await dialog().getByLabel('Again').fill('correct horse');
  await s('backup-password');
  await dialog().getByRole('button', { name: 'Save Password' }).click();
  await page.waitForSelector('dialog[open] .backup__done');
  await s('backup-done');
  await dialog().getByRole('button', { name: 'Done' }).click();

  // ---------------------------------------------------------------- the setup assistant, for words someone has
  await open(page, '/start', { fresh: true, query: '&assistant=1', wait: '.installer' });
  await s('setup-how');
  await page.getByRole('button', { name: /^Other networks/ }).click();
  await settle(page, 200);
  await s('setup-networks');
  await page.getByRole('button', { name: /^Continue/ }).click();
  await page.waitForSelector('.phrase');
  await s('setup-words');
  await page.getByText('I wrote them down, in order').click();
  await page.getByRole('button', { name: /^Continue/ }).click();
  for (const i of [2, 6, 10]) {
    await page.locator('.quiz__q').filter({ hasText: `Word ${i + 1}` }).getByRole('button', { name: words[i], exact: true }).click();
  }
  await settle(page, 200);
  await s('setup-check');
  await page.getByRole('button', { name: /^Continue/ }).click();
  await page.getByLabel('Password', { exact: true }).fill('correct horse');
  await page.getByLabel('Again').fill('correct horse');
  await s('setup-password');
  await page.getByRole('button', { name: 'Create Wallet' }).click();
  await page.waitForSelector('.installer__done');
  await settle(page, 300);
  await s('setup-done');

  // ---------------------------------------------------------------- the seeded wallet: the start page
  await open(page, '/');
  await page.waitForSelector('.thumb__frame');
  await settle(page, 900);
  await s('web-start');
  if (!vp.mobile) await s('web-start-full', { full: true });
  // the Guide, the Bookmarks and Window menus
  if (!vp.mobile) {
    await page.getByRole('toolbar', { name: 'Browser toolbar' }).getByRole('button', { name: 'Guide' }).click();
    await settle(page, 300);
    await s('web-guide-menu');
    await page.keyboard.press('Escape');
  }
  await menu(page, 'Bookmarks');
  await settle(page, 300);
  await s('menu-bookmarks');
  await page.keyboard.press('Escape');
  await menu(page, 'Window');
  await settle(page, 300);
  await s('menu-window');
  await page.keyboard.press('Escape');
  // a name someone just claimed, before the blocks mined below make it final
  await go(page, '/browse/nova.ltc');
  await page.waitForSelector('.nobody');
  await s('web-pending');
  await go(page, '/');

  // the agent's request first, while its plan's coins are still unspent: the alert, the dialog, Details, ⌘↵
  await page.getByRole('button', { name: 'Review…' }).click();
  await costed(page);
  await s('request');
  await dialog().getByRole('button', { name: 'Details >>' }).click();
  await s('request-details');
  await page.keyboard.press(`${mod}+Enter`);
  await settle(page, 600);
  await s('request-approved', { toasts: true });

  // the menus and Add coins
  await menu(page, 'View');
  await page.getByRole('menuitem', { name: 'Appearance' }).hover();
  await settle(page, 400);
  await s('menu-view');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  // the wallet's own toolbar and menu, and the bar's Add coins
  await go(page, '/wallet');
  await page.getByRole('button', { name: 'Add coins', exact: true }).click();
  await settle(page, 200);
  await s('add-coins');
  await page.keyboard.press('Escape');

  // names
  await go(page, '/names');
  await s('names');
  await go(page, '/names/alice.ltc');
  await s('names-inspector');
  await go(page, '/names/lab.ltc');
  await s('names-pending');
  if (!vp.mobile) {
    await page.getByRole('button', { name: 'Change…' }).click();
    await s('names-records');
  }

  // claim from a free name's page in the browser: nobody lives here → the dialog → Claim → commit → reveal →
  // pending → final
  await go(page, '/browse/maya.ltc');
  await page.waitForSelector('.nobody');
  await settle(page, 300);
  await s('claim-find');
  await page.getByRole('button', { name: 'Claim maya.ltc…' }).click();
  await costed(page);
  await s('claim-review');
  await dialog().getByRole('button', { name: 'Details >>' }).click();
  await s('claim-review-details');
  // the transactions, every input and output, the change back to you among them
  await dialog().getByRole('button', { name: 'Show the transactions' }).click();
  await dialog().locator('.plan-details__raw').scrollIntoViewIfNeeded();
  await s('claim-review-txs');
  await page.keyboard.press(`${mod}+Enter`);
  await page.waitForSelector('dialog[open] .walk');
  await settle(page, 900);
  await s('claim-commit', { toasts: true });
  await mine(page);
  await settle(page, 300);
  await s('claim-reveal');
  await mine(page);
  await settle(page, 300);
  await s('claim-pending');
  await mine(page, 5);
  await settle(page, 400);
  await s('claim-final');
  await dialog().getByRole('button', { name: 'Open maya.ltc' }).click();
  await settle(page, 300);
  await s('claim-name');

  // a claim typed into its dialog, from the route (deep links, the Go menu)
  await go(page, '/names/claim');
  await page.getByLabel('Name:').fill('zed');
  await settle(page, 700);
  await s('claim-taken');
  await page.keyboard.press('Escape');

  // sites
  await go(page, '/sites');
  await s('sites');
  await go(page, '/sites/site_home?tab=files');
  await s('site-files');
  await go(page, '/sites/site_home');
  if (vp.mobile) await page.getByRole('radio', { name: 'Page' }).click();
  await page.waitForSelector('.composer__frame', { timeout: 10_000 });
  await page.waitForTimeout(900);
  await s('site-composer');
  // an edit as it looks: a sentence added to a paragraph, typed into the page, saved to the draft as it is typed
  const composed = page.frameLocator('.composer__frame').frameLocator('iframe');
  await composed.locator('p', { hasText: 'Old versions stay on-chain' }).click();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
  await page.keyboard.insertText(' New: a guestbook, and this line from the app.');
  await page.waitForTimeout(900);
  await s('site-editor');
  // the same page as its source, and as it will look
  await page.getByRole('tab', { name: 'HTML Source' }).click();
  await page.waitForSelector('.cm-editor', { timeout: 10_000 });
  await page.waitForTimeout(500);
  await s('site-source');
  await page.getByRole('tab', { name: 'Preview' }).click();
  await page.waitForTimeout(700);
  await s('site-preview');
  await page.getByRole('tab', { name: 'Normal' }).click();
  await page.waitForSelector('.composer__frame');
  await page.waitForTimeout(700);
  // a link, to a name
  await composed.locator('h1').first().click();
  await page.getByRole('button', { name: 'Link…' }).click();
  await dialog().getByRole('textbox', { name: 'Name' }).fill('bob.ltc');
  await settle(page, 200);
  await s('site-link');
  await page.keyboard.press('Escape');

  // publish: the dialog (?tab=publish, as the toolbar and File menu open it) → message → cost → ⌘↵ → history
  await go(page, '/sites/site_home?tab=publish');
  await page.getByLabel('What changed?').fill('A new marquee line');
  await settle(page, 600);
  await costed(page);
  await s('publish-review');
  await dialog().getByRole('button', { name: 'Details >>' }).click();
  await s('publish-review-details');
  await page.keyboard.press(`${mod}+Enter`);
  await settle(page, 1300);
  await s('publish-inflight', { toasts: true });
  // the publish's change is settling: the balance drops by the publish only, and Home doesn't say "Running low"
  await go(page, '/');
  await settle(page, 300);
  await s('settling-home');
  await go(page, '/sites/site_home?tab=history');
  await mine(page);
  await settle(page, 200);
  await s('history');

  // restore version 1
  await page.locator('tr', { hasText: 'v1' }).getByRole('button', { name: 'Restore' }).click();
  await costed(page);
  await s('restore-review');
  await page.keyboard.press(`${mod}+Enter`);
  await settle(page, 1300);
  await mine(page);
  await s('restore-done');

  await go(page, '/sites/new');
  await s('site-new');

  // a first publish: it says it's public and for good, then shows the site as everyone sees it, with Share
  await page.getByRole('radio', { name: /^Heartland/ }).check({ force: true });
  await settle(page, 300);
  await s('site-new-hood');
  await page.getByLabel('Title').fill("Maya's Corner");
  await page.getByRole('button', { name: 'Create Site' }).click();
  await page.waitForSelector('.composer, .cm-editor', { timeout: 10_000 });
  await page.getByRole('button', { name: 'Publish…' }).click();
  await page.getByLabel('What changed?').fill('First version');
  await settle(page, 600);
  await costed(page);
  await s('web-first-publish');
  await page.keyboard.press(`${mod}+Enter`);
  await page.waitForFunction(() => location.hash.includes('/browse/'));
  await settle(page, 800);
  await s('web-first-onitsway');
  await mine(page);
  await frameShown();
  await settle(page, 900);
  await s('web-first-live');

  // inscribe
  await go(page, '/inscribe');
  await s('inscribe-text');
  await page.locator('.inscribe__main').getByText('Files', { exact: true }).first().click();
  await page.locator('.inscribe input[type=file]').setInputFiles([
    { name: 'pixel-1.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#345d9d"/></svg>') },
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Inscribed from The New Internet app.\n'.repeat(12)) },
  ]);
  await settle(page, 300);
  await page.locator('.inscribe .details__toggle').click();
  await s('inscribe');
  // its review: each inscription with its tags in full, body and metadata apart
  await page.locator('.inscribe').getByLabel('title', { exact: true }).fill('Pixel one');
  await page.getByRole('button', { name: /^Review/ }).click();
  await costed(page);
  await dialog().getByRole('button', { name: 'Details >>' }).click();
  await settle(page, 200);
  await s('inscribe-review');
  await page.keyboard.press('Escape');

  // activity
  await go(page, '/activity');
  await s('activity');
  await go(page, '/activity/op_inscribe_stuck');
  await s('activity-stuck');

  // wallet
  for (const tab of ['receive', 'send', 'coins', 'inscriptions', 'security']) {
    await go(page, `/wallet?tab=${tab}`);
    await s(`wallet-${tab}`);
  }

  // agents
  for (const tab of ['requests', 'connected', 'allowances', 'audit', 'setup']) {
    await go(page, `/agents?tab=${tab}`);
    await s(`agents-${tab}`);
  }
  // an allowance's budget: a real field, Enter saves, Saved says so
  await go(page, '/agents?tab=allowances');
  const budget = page.getByLabel('Daily budget').first();
  await budget.fill('0.02');
  await budget.press('Enter');
  await settle(page, 400);
  await s('agents-allowance-saved');
  // the setup wizard: pick, add, connected, its allowance (Ask me), a test request
  await go(page, '/agents?tab=setup');
  for (const step of ['add', 'wait', 'allowance', 'test']) {
    await page.getByRole('button', { name: /^Continue/ }).click();
    await settle(page, 300);
    await s(`agents-setup-${step}`);
  }
  await page.evaluate(() => window.__niMock.agentAsks('claude-code'));
  await settle(page, 600);
  await s('agents-setup-asked');

  // preferences
  for (const tab of ['appearance', 'browser', 'fees', 'advanced']) {
    await go(page, `/settings?tab=${tab}`);
    await s(`settings-${tab}`);
  }
  // with Advanced on, each network's servers include its domain for site hosts
  await page.evaluate(() => window.__niMock.updateSettings({ advanced: true }));
  await settle(page, 300);
  await s('settings-advanced-on', { full: !vp.mobile });
  await page.evaluate(() => window.__niMock.updateSettings({ advanced: false }));

  // Find (⌘K)
  await go(page, '/');
  await page.keyboard.press(`${mod}+k`);
  await page.waitForSelector('.palette');
  await page.keyboard.type('zed');
  await settle(page, 500);
  await s('find');
  await page.keyboard.press('Escape');

  // ---------------------------------------------------------------- the browser: other people's sites, in the app
  // Go to, typed: it completes from recent places, bookmarks and your names, then from the index
  await go(page, '/');
  await page.getByRole('combobox', { name: 'Go to:' }).fill('re');
  await page.waitForSelector('[role=listbox] [role=option]');
  await settle(page, 500);
  await s('web-goto-complete');
  // a page of someone's site, with its webring bar under it
  await page.getByRole('combobox', { name: 'Go to:' }).fill('bob.ltc');
  await page.keyboard.press('Enter');
  await frameShown();
  await settle(page, 900);
  await s('web-site');
  // Page Info (⌘I): whose it is, the Wayback strip of every version, where it came from
  await page.keyboard.press(`${mod}+i`);
  await page.waitForSelector('.pageinfo');
  await settle(page, 400);
  await s('web-info');
  // a dot of the strip: version 2, under the yellow bar
  await page.getByRole('link', { name: /^Version 2,/ }).click();
  await page.waitForFunction(() => location.hash.includes('bob.ltc@2'));
  await frameShown();
  await settle(page, 900);
  await s('web-info-version');
  // Page Info closes with ⌘I, and its sheet on a phone with Esc too
  await page.keyboard.press(vp.mobile ? 'Escape' : `${mod}+i`);
  await settle(page, 300);
  // Back, held: the places of this window
  if (!vp.mobile) {
    await page.getByRole('button', { name: 'Back', exact: true }).click({ button: 'right' });
    await settle(page, 300);
    await s('web-back-list');
    await page.keyboard.press('Escape');
  }
  await go(page, '/browse/bob.ltc');
  await frameShown();
  await settle(page, 600);
  // a link inside the site, to another of its pages, then a link to another name
  await page.frameLocator('.browse__frame').frameLocator('iframe').getByRole('link', { name: 'Lake Monster Sightings' }).click();
  await page.waitForFunction(() => location.hash.includes('monster.html'));
  await settle(page, 700);
  await s('web-site-page');
  await page.frameLocator('.browse__frame').frameLocator('iframe').getByRole('link', { name: 'The Roswell Files' }).click();
  await page.waitForFunction(() => location.hash.includes('roswell.ltc'));
  await settle(page, 900);
  await s('web-link-name');
  // a fragment link stays in the page (it used to blank the preview)
  await go(page, '/browse/quotes.ltc');
  await frameShown();
  await settle(page, 700);
  await page.frameLocator('.browse__frame').frameLocator('iframe').getByRole('link', { name: 'Emily Dickinson, on hope' }).click();
  await settle(page, 400);
  await s('web-fragment');
  // a version pinned, the Wayback way
  await go(page, '/browse/bob.ltc@2/');
  await frameShown();
  await settle(page, 700);
  await s('web-pinned');
  // your own site, with changes that aren't live yet
  await go(page, '/browse/alice.ltc');
  await frameShown();
  await settle(page, 700);
  await s('web-yours');
  // no site: free, just claimed, claimed with nothing on it
  await go(page, '/browse/hello.ltc');
  await settle(page, 300);
  await s('web-free');
  await go(page, '/browse/zed.ltc');
  await settle(page, 300);
  await s('web-construction');
  // words: search results, names first and a free name last
  await go(page, '/browse/pixel');
  await settle(page, 300);
  await s('web-search');
  // the network's news and its webrings
  await go(page, '/browse/about:new');
  await settle(page, 300);
  await s('web-new');
  const area51 = await page.evaluate(() => window.__niMock.state.rings.find((r) => r.title === 'Area 51').id);
  await go(page, `/browse/${area51}`);
  await settle(page, 300);
  await s('web-ring');
  // guestbooks: a site's own page with the bar over it, every entry a page at a time, Sign the Guestbook…
  await go(page, '/browse/pluto.ltc/guestbook.html');
  await frameShown();
  await settle(page, 900);
  await s('web-guestbook-page');
  await go(page, '/browse/guestbook:pluto.ltc');
  await page.waitForSelector('.gbook__list');
  await settle(page, 300);
  await s('web-guestbook');
  await page.locator('.guide__more').getByRole('button', { name: 'More' }).click();
  await settle(page, 400);
  await page.getByRole('button', { name: 'Sign the Guestbook…' }).first().click();
  await dialog().locator('textarea').fill('Pluto forever! Greetings from alice.ltc.');
  await costed(page);
  await s('web-sign');
  await page.keyboard.press(`${mod}+Enter`);
  await settle(page, 1200);
  await mine(page);
  await settle(page, 400);
  await s('web-signed', { toasts: true });
  // your own: who can sign, what is hidden, Hide This Entry…
  await go(page, '/browse/guestbook:alice.ltc');
  await page.waitForSelector('.gbook__rules');
  await settle(page, 300);
  await s('web-guestbook-own');
  await page.getByRole('button', { name: /^Hide This Entry/ }).first().click();
  await costed(page);
  await s('web-guestbook-hide');
  await page.keyboard.press('Escape');
  // Share…: in the demo it says why there's no link
  await go(page, '/browse/alice.ltc');
  await frameShown();
  await menu(page, 'File');
  await page.getByRole('menuitem', { name: /^Share alice\.ltc/ }).click();
  await settle(page, 300);
  await s('web-share');
  await page.keyboard.press('Escape');
  // your draft, as only you can see it (Preview)
  await go(page, '/browse/alice.ltc?draft=site_home');
  await frameShown();
  await settle(page, 900);
  await s('web-draft');
  // Surf!: somewhere new, never yours
  await page.getByRole('button', { name: 'Surf!' }).click();
  await page.waitForFunction(() => !location.hash.includes('alice.ltc'));
  await frameShown();
  await settle(page, 900);
  await s('web-surf');
  // Find: a name typed goes there; words find sites
  await go(page, '/');
  await page.keyboard.press(`${mod}+k`);
  await page.waitForSelector('.palette');
  await page.keyboard.type('bait');
  await settle(page, 500);
  await s('web-find');
  await page.keyboard.press('Escape');
  // the Guide's pages, webrings and joining one
  await go(page, '/browse/about:cool');
  await page.waitForSelector('.thumb__frame');
  await settle(page, 900);
  await s('web-cool');
  await go(page, '/browse/about:rings');
  await settle(page, 400);
  await s('web-rings');
  const heartland = await page.evaluate(() => window.__niMock.state.rings.find((r) => r.title === 'Heartland').id);
  await go(page, `/browse/${heartland}`);
  await page.waitForSelector('.thumb__frame');
  await settle(page, 900);
  await s('web-ring-page');
  await page.getByRole('button', { name: 'Join…' }).first().click();
  // with several sites of yours, Join asks which one
  const which = page.getByRole('menuitem', { name: /^Home page/ });
  if (await which.count()) await which.click();
  await costed(page);
  await s('web-join');
  await page.keyboard.press('Escape');
  // View Source, then Remix: a new site of yours from its files
  await go(page, '/browse/view-source:bob.ltc/monster.html');
  await page.waitForSelector('.cm-editor', { timeout: 10_000 });
  await settle(page, 600);
  await s('web-source');
  await page.getByRole('button', { name: 'Remix…' }).first().click();
  await settle(page, 300);
  await s('web-remix');
  await dialog().getByRole('button', { name: 'Remix', exact: true }).click();
  await page.waitForFunction(() => location.hash.includes('/sites/site_'));
  await page.waitForSelector('.composer, .cm-editor', { timeout: 10_000 });
  await settle(page, 900);
  await s('web-remix-editor', { toasts: true });
  // Litecoin, live: the blocks, the mempool and fees, the node, the index, MWEB
  await go(page, '/browse/about:network');
  await page.waitForSelector('.cube');
  await settle(page, 500);
  await s('web-network');
  if (!vp.mobile) await s('web-network-full', { full: true });
  await page.locator('button.blk').nth(3).click();
  await settle(page, 300);
  await s('web-network-block');
  // history and bookmarks, on this computer only; a Cool Links page from the bookmarks
  await go(page, '/browse/about:history');
  await settle(page, 400);
  await s('web-history');
  await go(page, '/browse/about:bookmarks');
  await settle(page, 400);
  await s('web-bookmarks');
  await menu(page, 'Bookmarks');
  await page.getByRole('menuitem', { name: 'Make a Cool Links Page…' }).click();
  await settle(page, 400);
  await s('web-links');
  await page.keyboard.press('Escape');
  // Wallet > Copy Coin Address, in the wallet's own menu
  await go(page, '/wallet');
  await menu(page, 'Wallet');
  await settle(page, 300);
  await s('menu-wallet');
  await page.keyboard.press('Escape');

  // Help: its own page with an address, the Help menu, the keys
  await go(page, '/browse/about:help');
  await settle(page, 300);
  await s('web-help');
  await menu(page, 'Help');
  await settle(page, 300);
  await s('menu-help');
  await page.keyboard.press('Escape');
  await page.keyboard.press(`${mod}+/`);
  await settle(page, 300);
  await s('shortcuts');
  await page.keyboard.press('Escape');

  // a request that went out of date: you published the site's next version yourself; Redo asks the agent again
  await open(page, '/agents?tab=requests', { query: '&stale=1' });
  await page.evaluate(async () => {
    const m = window.__niMock;
    await m.writeFile({ id: 'site_home', path: 'about.html', text: '<!doctype html><title>About</title><p>About me, now.</p>' });
    const plan = await m.planPublish({ id: 'site_home', message: 'My own version 4' });
    await m.confirm({ planId: plan.id });
  });
  await page.waitForSelector('.stale__changes');
  await settle(page, 400);
  await s('agents-stale');
  await page.getByRole('button', { name: /^Ask Claude Code to Redo It/ }).click();
  await settle(page, 200);
  await s('agents-redoing');
  await page.waitForFunction(() => !document.querySelector('.request .spinner'), null, { timeout: 10_000 });
  await settle(page, 400);
  await s('agents-redone');
  // the audit log: your decisions as yours, each ask linked to its request, the plan made again with its txids
  await page.locator('.request').getByRole('button', { name: 'Decline' }).click();
  await settle(page, 400);
  await go(page, '/agents?tab=audit');
  await settle(page, 300);
  await s('agents-audit-decided');
  await page.getByRole('button', { name: /^The request: You declined/ }).first().click();
  await settle(page, 400);
  await s('request-history');
  await page.keyboard.press('Escape');

  // mainnet: a red window, "Real money" in the title and status bars, and in every review with dollars; over the line
  // a spend asks for the password again. Its wallet starts empty: coins come in from elsewhere first
  await open(page, '/', { query: '&network=mainnet' });
  await s('mainnet-home');
  await page.evaluate(() => window.__niMock.deposit(5_000_000));
  await mine(page);
  await go(page, '/names/claim?name=maya');
  await costed(page);
  await s('mainnet-review');
  await page.keyboard.press('Escape');
  await go(page, '/wallet?tab=send');
  const to = await page.evaluate(() => window.__niMock.state.wallet.receive.replace(/.$/, 'q'));
  await page.getByRole('textbox', { name: 'To', exact: true }).fill(to);
  await page.getByRole('textbox', { name: 'Amount', exact: true }).fill('0.02');
  await page.getByRole('button', { name: /^Review/ }).click();
  await costed(page);
  await s('mainnet-send-password');

  await ctx.close();
}

try {
  for (const vp of VIEWPORTS) {
    if (ONLY_VP && vp.tag !== ONLY_VP) continue;
    for (const look of LOOKS) if (!ONLY_LOOK || look === ONLY_LOOK) await run(vp, look);
  }
} finally {
  await browser.close();
  server.close();
}

console.log(`${count} screenshots in ${OUT}`);
if (problems.length) {
  console.log(`${problems.length} problems:`);
  for (const p of new Set(problems)) console.log(`  ${p}`);
  process.exitCode = 1;
} else {
  console.log('No CSP violations, page errors, console errors or pages wider than the window.');
}
