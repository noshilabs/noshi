// The docs' screenshots, one entry each: the file name in docs/img, the app's route, what to do there first, and the
// part of the window to keep. shots.mjs takes them; see it for how to run. Panels open as a sheet on the right of the
// window and dialogs in the middle of it: a shot of one keeps just that part (plus a margin), so its words stay readable
// at the docs' width. The demo's state is in apps/desktop/ui/src/backend/mock.ts.

const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const settle = (page, ms = 300) => page.waitForTimeout(ms);
const mine = (page, n = 1) => page.evaluate(k => window.__niMock.mine(k), n);
/** Waits until the open dialog has worked out its cost. */
const costed = page => page.waitForSelector('dialog[open] .cost__total', { timeout: 10_000 });
/** The topmost open dialog: a dialog opened from a panel sits over it. */
const top = page => page.locator('dialog[open]').last();
const menu = async (page, name) => { await page.locator('.cr-menubar').getByRole('menuitem', { name, exact: true }).first().click(); await settle(page); };

/** The part of the window an element takes, with a margin, kept inside the window. */
async function around(page, selector, pad = 16) {
  const el = typeof selector === 'string' ? page.locator(selector).last() : selector;
  const r = await el.boundingBox();
  const vp = page.viewportSize();
  const x = Math.max(0, r.x - pad), y = Math.max(0, r.y - pad);
  return { x, y, width: Math.min(vp.width - x, r.width + 2 * pad), height: Math.min(vp.height - y, r.height + 2 * pad) };
}
/** The panel, down to the end of what is in it: a short screen doesn't bring the empty sheet under it. */
async function panel(page) {
  const box = await around(page, 'dialog.cr-panel[open]', 0);
  const end = await page.evaluate(() => {
    const p = [...document.querySelectorAll('dialog.cr-panel[open]')].at(-1);
    let low = 0;
    for (const el of p.querySelectorAll('*')) {
      const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
      if (!r.height || cs.visibility === 'hidden' || r.height > innerHeight * .8) continue;
      if (el.children.length && !/^(INPUT|BUTTON|TEXTAREA|SELECT|TR|IMG|svg)$/.test(el.tagName)) continue;
      low = Math.max(low, r.bottom);
    }
    return low;
  });
  return { ...box, height: Math.min(box.height, Math.max(320, end + 24 - box.y)) };
}
const dialogClip = (pad = 12) => page => around(page, top(page), pad);

export const SHOTS = [
  // ---------------------------------------------------------------- the window
  { name: 'start', route: '/' },
  {
    name: 'menu-go', route: '/', steps: page => menu(page, 'Go'),
    clip: async page => ({ ...(await around(page, '.cr-menu__list', 40)), x: 0, y: 0, width: 760 }),
  },
  {
    name: 'action-center', route: '/',
    steps: async page => { await page.getByRole('button', { name: /Action Center|Notifications/ }).first().click(); await settle(page, 500); },
    clip: async page => ({ x: 760, y: 0, width: 680, height: 560 }),
  },

  // ---------------------------------------------------------------- browsing
  {
    name: 'go-anywhere', route: '/',
    steps: async page => { await page.keyboard.press(`${mod}+k`); await settle(page, 900); },
    clip: async page => around(page, 'dialog.cr-omnibox[open]', 30),
  },
  {
    name: 'go-claim', route: '/',
    steps: async page => { await page.keyboard.press(`${mod}+k`); await page.keyboard.type('maya', { delay: 40 }); await settle(page, 1200); },
    clip: async page => around(page, 'dialog.cr-omnibox[open]', 30),
  },
  { name: 'free-name', route: '/browse/zoe.ltc', settle: 1200, clip: { x: 368, y: 40, width: 860, height: 300 } },
  { name: 'site-dock', route: '/browse/alice.ltc', settle: 2000 },
  { name: 'webrings', route: '/browse/about:rings', settle: 1500 },
  { name: 'files', route: '/browse/about:files', settle: 1500 },
  {
    name: 'file-open', route: '/browse/about:files', settle: 1200,
    steps: async page => { await settle(page, 1200); await page.locator('.cr-files button, .cr-files a').filter({ has: page.locator('img') }).first().click(); await settle(page, 900); },
  },
  {
    name: 'page-info', route: '/browse/alice.ltc', settle: 900,
    steps: async page => { await settle(page, 1500); await page.keyboard.press(`${mod}+i`); await settle(page, 700); },
  },
  { name: 'old-version', route: '/browse/alice.ltc@1', settle: 2000, clip: { x: 0, y: 0, width: 1440, height: 520 } },

  // ---------------------------------------------------------------- the wallet
  { name: 'setup-how', route: '/start', fresh: true, settle: 900, clip: page => around(page, '.installer__window', 28) },
  {
    name: 'setup-words', route: '/start', fresh: true,
    steps: async page => { await page.getByRole('button', { name: /^Continue/ }).click(); await page.waitForSelector('.phrase'); },
    clip: page => around(page, '.installer__window', 28),
  },
  { name: 'wallet', route: '/wallet', clip: panel },
  { name: 'receive', route: '/wallet?tab=receive', clip: panel },
  { name: 'send', route: '/wallet?tab=send', clip: panel },
  { name: 'coins', route: '/wallet?tab=coins', clip: panel },
  { name: 'activity', route: '/activity/op_claim_lab', clip: panel },
  { name: 'security', route: '/wallet?tab=security', clip: panel },
  { name: 'tokens', route: '/tokens', settle: 1200, clip: panel },
  { name: 'tokens-ltc20', route: '/tokens?tab=ltc20', settle: 1200, clip: panel },
  {
    // a rune send at a custom 50 lit/vB, far above what the demo network asks: the review's warning
    name: 'fee-warning', route: '/tokens',
    steps: async page => {
      await settle(page, 1200);
      const to = await page.evaluate(() => window.__niMock.receiveAddress({}));
      const send = page.locator('.panel:has(.panel__title:text-is("Send runes"))');
      await send.locator('input[inputmode="decimal"]').fill('10');
      await send.locator('input[placeholder$="1…"]').fill(to);
      await send.getByRole('button', { name: /Review/ }).click();
      await costed(page);
      await top(page).getByRole('button', { name: /Details/ }).click(); await settle(page, 400);
      await top(page).locator('label:has-text("Custom")').click();
      await top(page).locator('input[aria-label^="Custom speed"]').fill('50'); await settle(page, 1200);
    },
    clip: dialogClip(),
  },

  // ---------------------------------------------------------------- making things
  {
    name: 'claim', route: '/browse/zoe.ltc',
    steps: async page => { await settle(page, 900); await page.getByRole('button', { name: /^Claim zoe\.ltc/ }).click(); await costed(page); await settle(page, 500); },
    clip: dialogClip(),
  },
  {
    name: 'claim-details', route: '/browse/zoe.ltc',
    steps: async page => {
      await settle(page, 900); await page.getByRole('button', { name: /^Claim zoe\.ltc/ }).click(); await costed(page);
      await top(page).getByRole('button', { name: 'Details >>' }).click(); await settle(page, 500);
    },
    clip: dialogClip(),
  },
  {
    name: 'claim-walk', route: '/browse/zoe.ltc',
    steps: async page => {
      await settle(page, 900); await page.getByRole('button', { name: /^Claim zoe\.ltc/ }).click(); await costed(page);
      await page.keyboard.press(`${mod}+Enter`); await page.waitForSelector('dialog[open] .walk'); await settle(page, 1300);
      await mine(page); await settle(page, 600);
    },
    clip: dialogClip(),
  },
  {
    name: 'name-points', route: '/names/alice.ltc', clip: panel,
  },
  { name: 'new-site', route: '/sites/new', clip: panel },
  { name: 'sites', route: '/sites', clip: panel },
  { name: 'site-edit', route: '/sites/site_home', settle: 1800, clip: panel },
  { name: 'site-files', route: '/sites/site_home?tab=files', clip: panel },
  {
    name: 'publish', route: '/sites/site_home?tab=publish',
    steps: async page => { await top(page).getByLabel('What changed?').fill('A new guestbook link'); await costed(page); await settle(page, 600); },
    clip: dialogClip(),
  },
  { name: 'history', route: '/sites/site_home?tab=history', clip: panel },
  { name: 'inscribe', route: '/inscribe', clip: panel },
  {
    name: 'inscribe-files', route: '/inscribe',
    steps: async page => { await top(page).getByText('Files', { exact: true }).first().click(); await settle(page, 400); },
    clip: panel,
  },
  { name: 'guestbook', route: '/browse/guestbook:alice.ltc', settle: 1500 },
  {
    name: 'guestbook-sign', route: '/browse/guestbook:alice.ltc',
    steps: async page => {
      await settle(page, 1200); await page.getByRole('button', { name: /^Sign the Guestbook/ }).first().click(); await settle(page, 400);
      await top(page).getByLabel('Your message').fill('Love the stars! Come see my aquarium.'); await settle(page, 700);
    },
    clip: dialogClip(),
  },

  // ---------------------------------------------------------------- agents
  { name: 'agent-request', route: '/agents', clip: panel },
  { name: 'agent-setup', route: '/agents?tab=setup', clip: panel },
  { name: 'allowances', route: '/agents?tab=allowances', clip: panel },
  { name: 'audit', route: '/agents?tab=audit', clip: panel },
  { name: 'preferences-network', route: '/settings?tab=advanced', clip: panel },
];
