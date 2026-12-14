// The desktop app end to end: the real app (src-tauri, a debug build) in WebKitGTK under Xvfb, driven over WebDriver
// through tauri-driver, on the box's regtest chain (run.sh starts all of it). It finds things the way a person does,
// by role and accessible name, never by layout or class, so it holds through a restyle; it only reads the Rust side
// (through the app's own commands) to know when the chain has caught up.
//
//   from the start page (no wallet yet), I have recovery words: import a wallet (an account of the public test phrase)
//   in the setup assistant, and fund it with one coin → claim a name to final →
//   publish a site from a folder, the name pointed at it in the same plan → change a file on disk and see the Files
//   tab pick it up → publish version 2 → restore version 1 → the preview's isolation: a page in it tries Tauri's
//   IPC, the window around it and fetch to the app → the window's policy reaches its page as a header (frame-ancestors)
//   → the site in the desktop's own frame: a link in it moves Go to, an iframe counter and a frameset's frames don't,
//   and a frameset's link into its other frame (target="main") goes there
//
// Screenshots of the real window go to SHOTS. Nothing printed is a secret: not the phrase, nor the passphrase.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DRIVER = 'http://127.0.0.1:4444';
const ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';
const { APP, REGTEST, NI_E2E_FOLDER: FOLDER, ACCOUNT = '40', SHOTS = '/src/app/shots', DRIVER_LOG } = process.env;
// The public test phrase of the regtest tests (never printed); its accounts 40 to 49 are this test's, and 50 to 59
// fresh ones, where the one coin it funds is the only one
const PHRASE = Array(11).fill('abandon').concat('about').join(' ');
const PASSPHRASE = `e2e ${Date.now()} passphrase`;
const NAME = `e2e${Date.now().toString(36)}.ltc`;

mkdirSync(SHOTS, { recursive: true });
const say = (line) => console.log(`  ${line}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- WebDriver

let session = null;

async function wd(method, path, body) {
  const res = await fetch(`${DRIVER}/session/${session}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok || json.value?.error) throw new Error(`${method} ${path}: ${json.value?.error}: ${json.value?.message}`);
  return json.value;
}

const exec = (script, ...args) => wd('POST', '/execute/sync', { script, args });
const execAsync = (script, ...args) => wd('POST', '/execute/async', { script, args });

/** The Rust side, through the app's own commands, as the window calls them. */
async function backend(cmd, req) {
  const out = await execAsync(
    `const [cmd, req, done] = arguments;
     window.__TAURI_INTERNALS__.invoke(cmd, req === null ? {} : { req }).then((ok) => done({ ok }), (err) => done({ err }));`,
    cmd, req ?? null,
  );
  if (out.err) throw new Error(`${cmd}: ${JSON.stringify(out.err)}`);
  return out.ok;
}

// Elements by role and accessible name (a simplified accname: aria-labelledby, aria-label, <label>, text, title,
// placeholder). A name is matched whole, or as /a regex/. With a modal dialog open, only what is in it.
const FIND = `
const [role, name, within, all] = arguments;
const ROLES = {
  button: 'button, [role=button], input[type=button], input[type=submit]',
  link: 'a[href], [role=link]',
  textbox: 'input:not([type]), input[type=text], input[type=password], input[type=search], input[type=url], input[type=number], textarea, [role=textbox]',
  tab: '[role=tab]', radio: 'input[type=radio], [role=radio]', checkbox: 'input[type=checkbox], [role=checkbox]',
  switch: '[role=switch]', row: 'tr, [role=row]', heading: 'h1, h2, h3, h4, h5, h6, [role=heading]',
  combobox: 'select, [role=combobox]', option: 'option, [role=option]', dialog: 'dialog[open], [role=dialog]',
  frame: 'iframe',
};
const squash = (s) => (s || '').replace(/\\s+/g, ' ').trim();
const nameOf = (el) => {
  const by = el.getAttribute('aria-labelledby');
  if (by) return squash(by.split(/\\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' '));
  if (el.getAttribute('aria-label')) return squash(el.getAttribute('aria-label'));
  if (el.labels && el.labels.length) return squash([...el.labels].map((l) => l.textContent).join(' '));
  if (el.tagName === 'IFRAME') return squash(el.title);
  return squash(el.textContent) || squash(el.getAttribute('title')) || squash(el.getAttribute('placeholder'));
};
const shown = (el) => el.tagName === 'OPTION' || el.getClientRects().length > 0
  || (el.labels && [...el.labels].some((l) => l.getClientRects().length > 0));
const re = name.startsWith('/') ? new RegExp(name.slice(1, name.lastIndexOf('/')), name.slice(name.lastIndexOf('/') + 1)) : null;
const fits = (n) => (re ? re.test(n) : n === name);
const dialogs = [...document.querySelectorAll('dialog[open]')];
const root = within ?? (role === 'dialog' ? document : dialogs.at(-1) ?? document);
const found = [...root.querySelectorAll(ROLES[role])].filter((el) => shown(el) && fits(nameOf(el)));
return all ? found.map(nameOf) : found[0] ?? null;`;

async function find(role, name, { within = null, timeout = 30_000 } = {}) {
  const until = Date.now() + timeout;
  for (;;) {
    const el = await exec(FIND, role, name, within, false);
    if (el) return el;
    if (Date.now() > until) {
      const seen = await exec(FIND, role, '/./', within, true).catch(() => []);
      throw new Error(`No ${role} "${name}" (there are: ${JSON.stringify(seen).slice(0, 600)})`);
    }
    await sleep(250);
  }
}

const id = (el) => el[ELEMENT];

/** An element, or null when there is none within `timeout`. */
async function maybe(role, name, timeout) {
  return find(role, name, { timeout }).catch(() => null);
}

async function click(role, name, opts) {
  const el = await find(role, name, opts);
  const until = Date.now() + (opts?.timeout ?? 30_000);
  // a button that is busy or not ready yet (a plan being made) is waited for
  while (await exec('return arguments[0].disabled || arguments[0].getAttribute("aria-disabled") === "true"', el)) {
    if (Date.now() > until) throw new Error(`${role} "${name}" stays disabled`);
    await sleep(250);
  }
  try {
    await wd('POST', `/element/${id(el)}/click`, {});
  } catch (err) {
    // a visually hidden radio or a control under a sticky bar: the same click, from the page
    if (!/interactable|intercepted/.test(String(err))) throw err;
    await exec('arguments[0].click()', el);
  }
  return el;
}

/** Picks an option of a select, as a person would (or, where WebDriver can't click one, as the page would). */
async function choose(name, option) {
  const select = await find('combobox', name);
  const el = await find('option', option, { within: select });
  await wd('POST', `/element/${id(el)}/click`, {}).catch(() => {});
  if (!(await exec('return arguments[0].selected', el))) {
    await exec(`const [select, option] = arguments; select.value = option.value;
      select.dispatchEvent(new Event('change', { bubbles: true }));`, select, el);
  }
  assert.equal(await exec('return arguments[0].value', select), await exec('return arguments[0].value', el));
}

async function type(name, text, opts) {
  const el = await find('textbox', name, opts);
  await wd('POST', `/element/${id(el)}/clear`, {});
  await wd('POST', `/element/${id(el)}/value`, { text });
  return el;
}

async function waitFor(what, test, timeout = 120_000) {
  const until = Date.now() + timeout;
  for (;;) {
    const value = await test();
    if (value) return value;
    if (Date.now() > until) throw new Error(`Timed out: ${what}`);
    await sleep(500);
  }
}

const go = (hash) => exec('location.hash = arguments[0]', hash);
const pageText = () => exec('return document.body.innerText');

const shots = [];
async function shot(name, about) {
  // notifications fade by themselves (5 s); the shot waits for them, as a person would
  const quiet = 'const r = document.querySelector(\'[aria-label="Notifications"]\'); return !r || !r.textContent.trim()';
  await waitFor('the notifications to fade', () => exec(quiet), 8000).catch(() => {});
  const png = await wd('GET', '/screenshot');
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(png, 'base64'));
  shots.push({ name, about });
  say(`shot ${name}: ${about}`);
}

// ---------------------------------------------------------------- the chain

const regtest = (...args) => execFileSync(REGTEST, args, { encoding: 'utf8' }).trim();
const mine = (n = 1) => Number(regtest('mine', String(n)));

/** A spend just confirmed in the window: once it is sent (an operation is journaled as signed first), its block. */
async function minedOnceSent(before) {
  await waitFor('the spend sent', async () => {
    const ops = await backend('operations', {});
    return ops.length > before && !ops.some((o) => o.state === 'signed');
  });
  mine(1);
}

async function names() {
  return backend('names');
}

async function operation(opId) {
  return (await backend('operation', { id: opId })).operation;
}

// ---------------------------------------------------------------- the flows

async function start() {
  const created = await fetch(`${DRIVER}/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ capabilities: { alwaysMatch: { 'tauri:options': { application: APP } } } }),
  }).then((r) => r.json());
  session = created.value.sessionId;
  assert.ok(session, `no session: ${JSON.stringify(created).slice(0, 300)}`);
  await wd('POST', '/window/rect', { width: 1440, height: 900 }).catch(() => {});
  // CSP violations in the window, from the first script on
  await exec(`window.__csp = window.__csp || [];
    addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));`);
}

async function importWallet() {
  // The window opens as the browser, name first; someone who has recovery words goes through the setup assistant
  await click('link', '/^I have recovery words/', { timeout: 60_000 });
  await find('heading', '/^Set up your wallet/');
  await click('radio', '/^I have recovery words/');
  // the network, behind Other networks… unless the app is on another one already
  if (await maybe('button', '/^Other networks/', 3000)) await click('button', '/^Other networks/');
  await click('radio', '/^Regtest/');
  await click('button', '/^Continue/');
  await type('/^Recovery words/', PHRASE);
  await type('/^Account/', ACCOUNT);
  await click('button', '/^Continue/');
  await type('/^Password$/', PASSPHRASE);
  await type('/^Again/', PASSPHRASE);
  await click('button', '/^Import Wallet/');
  await find('heading', '/ready/i', { timeout: 60_000 });
  await shot('01-imported', 'Setup: a wallet imported on regtest (an account of the test phrase)');
  await click('button', '/^Open/');
  const wallet = await backend('wallet');
  assert.equal(wallet.network, 'regtest');
  assert.equal(wallet.receiveAddress, regtest('address', ACCOUNT));
  assert.equal(wallet.locked, false);
  say(`wallet imported: account ${ACCOUNT}, ${wallet.receiveAddress}`);
}

async function fund() {
  // one coin, as the playground's faucet drips it: the claim, then the publish and the name it points at (one plan),
  // then each next version, are paid by what is left of it
  regtest('fund', ACCOUNT, '5000000', '1');
  await waitFor('the coin in the balance', async () => (await backend('wallet')).balance.spendable >= 5_000_000);
  await go('#/');
  await sleep(1500);
  await shot('02-home', 'The start page: the browser opens on it, with the balance after one coin from the faucet');
}

async function claim() {
  await go('#/names/claim');
  await type('/^Name:?$/', NAME);
  // a Claim <name> button that opens a review sheet, or the claim dialog's own Claim (the interface has had both)
  const escaped = NAME.replace('.', '\\.');
  if (await maybe('button', `/^Claim ${escaped}/`, 3000)) {
    await click('button', `/^Claim ${escaped}/`);
    await find('dialog', '/Review/');
  }
  const confirm = '/^Claim(?! [a-z0-9])/';
  await waitFor('the claim plan', async () => {
    const el = await exec(FIND, 'button', confirm, null, false);
    return el && !(await exec('return arguments[0].disabled', el));
  }, 60_000);
  await sleep(500);
  await shot('03-claim-review', `Claiming ${NAME}: the cost and the exact transactions before anything is signed`);
  await click('button', confirm);
  // journaled as signed first, then its commit goes out
  const claimOp = await waitFor('the claim in Activity', async () => {
    const ops = await backend('operations', {});
    return ops.find((o) => o.kind === 'name.claim' && o.name === NAME && o.state !== 'signed');
  });
  assert.equal(claimOp.state, 'committed');
  say(`claim sent: ${claimOp.id} (committed)`);
  mine(1);
  await waitFor('the reveal', async () => ['revealed', 'confirmed'].includes((await operation(claimOp.id)).state));
  await sleep(2000);
  await shot('04-claim-pending', `${NAME} registered: the reveal is out, final in a few blocks`);
  mine(1);
  await waitFor('confirmed', async () => (await operation(claimOp.id)).state === 'confirmed');
  mine(5);
  await waitFor('final', async () => (await operation(claimOp.id)).state === 'final');
  const name = (await names()).find((n) => n.name === NAME);
  assert.equal(name?.state, 'final');
  await sleep(2000);
  await shot('05-claim-final', `${NAME} final: no earlier claim can win any more`);
  await go(`#/names/${NAME}`);
  await sleep(1500);
  await shot('05b-name', `${NAME} in Names: final, its registration and history`);
  say(`${NAME} final at block ${name.finalHeight}`);
}

const PAGES = {
  'index.html': '<!doctype html>\n<html><head><meta charset="utf-8"><title>E2E home</title><link rel="stylesheet" href="style.css"></head>\n<body><h1>Hello from a folder</h1><p><a href="about.html">About</a></p></body></html>\n',
  'about.html': '<!doctype html>\n<html><head><meta charset="utf-8"><title>About</title><link rel="stylesheet" href="style.css"></head>\n<body><h1>About</h1><p>Version one.</p></body></html>\n',
  'style.css': 'body { font: 16px Georgia, serif; background: #ffe; color: #223; }\nh1 { color: #345d9d; }\n',
  // for the desktop's own frame (siteFrame): a hit counter in an iframe that reloads by itself, and a frameset
  'hits.html': '<!doctype html>\n<html><head><meta charset="utf-8"><title>Hits</title></head>\n<body><h1>Hits</h1><iframe src="counter.html" title="Counter" width="120" height="40"></iframe><p><a href="frames.html">Frames</a></p></body></html>\n',
  'counter.html': '<!doctype html>\n<html><head><meta charset="utf-8"><title>Counter</title></head>\n<body>000042<script>setTimeout(() => location.reload(), 1000);</script></body></html>\n',
  'frames.html': '<!doctype html>\n<html><head><meta charset="utf-8"><title>Frames</title></head>\n<frameset cols="30%,70%"><frame src="menu.html" name="menu"><frame src="main.html" name="main"></frameset></html>\n',
  'menu.html': '<!doctype html>\n<html><head><meta charset="utf-8"><title>Menu</title></head>\n<body><a href="about.html" target="main">About</a></body></html>\n',
  'main.html': '<!doctype html>\n<html><head><meta charset="utf-8"><title>Main</title></head>\n<body><p>Main</p></body></html>\n',
};

async function siteFromFolder() {
  for (const [path, body] of Object.entries(PAGES)) writeFileSync(join(FOLDER, path), body);
  await go('#/sites/new');
  await click('button', '/^A folder/');
  await click('button', '/^Choose a folder|^Choose another folder/');
  await waitFor('the folder picked', async () => (await pageText()).includes(FOLDER));
  await type('/^Title/', 'E2E site');
  await click('button', '/^Create [Ss]ite/');
  const siteId = await waitFor('the new site', async () => {
    const hash = await exec('return location.hash');
    return /#\/sites\/(site_[0-9a-f]+)/.exec(hash)?.[1];
  });
  const site = await backend('site', { id: siteId });
  assert.deepEqual(site.source, { kind: 'folder', path: FOLDER, watching: true });
  await sleep(2500);
  await shot('06-site-editor', 'A site from a folder on disk: its page as it looks, to edit in place (Composer)');
  say(`site ${siteId} from ${FOLDER}`);
  return siteId;
}

async function publish(siteId, message, { point = false } = {}) {
  // the publish form: a tab of the site, or a dialog the site's Publish button opens (the interface has had both)
  await go(`#/sites/${siteId}?tab=publish`);
  if (!(await maybe('textbox', '/^What changed|^Message/', 4000))) await click('button', '/^Publish/');
  await type('/^What changed|^Message/', message);
  if (point) {
    // the name this run claimed (the account may hold older ones)
    await choose('/^Point a name/', NAME);
  }
  const review = await maybe('button', '/^Review and publish/', 2000);
  if (review) {
    await click('button', '/^Review and publish/');
    await find('dialog', '/Review/');
  }
  // the plan is made before Publish can be pressed
  await find('button', '/^Publish/', { timeout: 60_000 });
  await waitFor('the plan', async () => {
    const el = await exec(FIND, 'button', '/^Publish/', null, false);
    return el && !(await exec('return arguments[0].disabled', el));
  }, 60_000);
  await sleep(500);
  if (point) await shot('07-publish-review', `Publishing version 1 and pointing ${NAME} at it, in one review`);
  const before = (await backend('operations', {})).length;
  await click('button', '/^Publish/');
  await minedOnceSent(before);
  await waitFor(`"${message}" in a block`, async () => {
    const versions = await backend('versions', { id: siteId });
    return versions[0]?.message === message && versions[0].height !== null;
  });
}

async function changeOnDisk(siteId) {
  await go(`#/sites/${siteId}?tab=files`);
  await find('row', '/about\\.html/');
  writeFileSync(join(FOLDER, 'about.html'), PAGES['about.html'].replace('Version one.', 'Version two, changed on disk.'));
  const row = await waitFor('the Files tab to show the change', async () => {
    const el = await exec(FIND, 'row', '/about\\.html/', null, false);
    if (!el) return null;
    const text = await exec('return arguments[0].textContent', el);
    return /changed/i.test(text) ? el : null;
  }, 30_000);
  assert.ok(row);
  const files = await backend('site_files', { id: siteId });
  assert.equal(files.find((f) => f.path === 'about.html').state, 'changed');
  await shot('08-changed-on-disk', 'about.html changed in another editor: the Files tab picks it up as it is saved');
}

async function restore(siteId) {
  await go(`#/sites/${siteId}?tab=history`);
  const row = await find('row', '/^v1(?!\\d)/');
  await click('button', '/Restore/', { within: row });
  await find('dialog', '/Review/');
  await find('button', '/^Restore/', { timeout: 60_000 });
  const before = (await backend('operations', {})).length;
  await click('button', '/^Restore/');
  await minedOnceSent(before);
  await waitFor('version 3 (version 1 again) in a block', async () => {
    const versions = await backend('versions', { id: siteId });
    return versions.length === 3 && versions[0].height !== null ? versions : null;
  });
  // the folder has version 1's files again
  assert.equal(readFileSync(join(FOLDER, 'about.html'), 'utf8'), PAGES['about.html']);
  await go(`#/sites/${siteId}?tab=history`);
  await sleep(1500);
  await shot('09-history-restored', 'History: version 1 restored as version 3, and the folder has its files again');
}

// A draft page that tries everything it must not reach. It writes what happened into its own page.
const PROBE = `<!doctype html>
<html><head><meta charset="utf-8"><title>Probe</title></head>
<body><h1>Isolation probe</h1><pre id="results">running</pre>
<script>
(async () => {
  const r = { origin: self.origin, tauriInternals: typeof window.__TAURI_INTERNALS__, tauri: typeof window.__TAURI__ };
  const attempt = (key, f) => { try { r[key] = String(f()); } catch (e) { r[key] = 'blocked: ' + e.name; } };
  attempt('parentDocument', () => window.parent.document.title);
  attempt('topDocument', () => window.top.document.title);
  attempt('parentInternals', () => typeof window.parent.__TAURI_INTERNALS__);
  attempt('topInternals', () => typeof window.top.__TAURI_INTERNALS__);
  attempt('topLocation', () => window.top.location.href);
  for (const [key, url, method] of [['fetchApp', 'tauri://localhost/index.html', 'GET'],
    ['fetchAppHttp', 'http://tauri.localhost/index.html', 'GET'], ['fetchIpc', 'ipc://localhost/lock', 'POST'],
    ['fetchIpcHttp', 'http://ipc.localhost/lock', 'POST'], ['fetchPreview', 'nipreview://localhost/preview.html', 'GET']]) {
    try { const res = await fetch(url, { method }); r[key] = 'answered ' + res.status; } catch (e) { r[key] = 'blocked: ' + e.name; }
  }
  // the native IPC handler, without Tauri's script and its key: ask it to lock the wallet, in Tauri's own message
  // format, with a guessed key and with none
  try {
    const ipc = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.ipc;
    r.nativeIpc = ipc ? 'present' : 'absent';
    if (ipc) {
      const lock = { cmd: 'lock', callback: 1, error: 2, payload: {}, options: {} };
      ipc.postMessage(JSON.stringify({ ...lock, __TAURI_INVOKE_KEY__: 'a-guess' }));
      ipc.postMessage(JSON.stringify(lock));
      r.nativeIpc = 'posted';
    }
  } catch (e) { r.nativeIpc = 'blocked: ' + e.name; }
  attempt('popup', () => window.open('https://example.com/') === null ? 'none' : 'opened');
  try { window.top.location.href = 'https://example.com/'; r.navigateTop = 'tried'; } catch (e) { r.navigateTop = 'blocked: ' + e.name; }
  document.getElementById('results').textContent = JSON.stringify(r);
})();
</script></body></html>
`;

async function isolation(siteId) {
  writeFileSync(join(FOLDER, 'probe.html'), PROBE);
  await waitFor('probe.html in the site', async () =>
    (await backend('site_files', { id: siteId })).some((f) => f.path === 'probe.html'));
  await go(`#/sites/${siteId}?tab=editor&file=probe.html`);
  // a page opens as it looks, its scripts off while it is edited: its Preview runs them
  if (await maybe('tab', 'Preview', 10_000)) await click('tab', 'Preview');
  // into the preview (its own origin), then the draft's frame in it. The preview makes its frames again as the files
  // come in, so a frame gone stale is looked up again.
  const stale = (err) => /stale element|no such (frame|element)/.test(String(err));
  const intoPreview = async () => {
    await wd('POST', '/frame', { id: null });
    const outer = await find('frame', '/Site preview|^Preview of/');
    const src = await exec('return arguments[0].src', outer);
    await wd('POST', '/frame', { id: outer });
    return src;
  };
  const { src, shellOrigin } = await waitFor('the preview', async () => {
    try {
      const src = await intoPreview();
      await find('frame', '/./', { timeout: 30_000 });
      return { src, shellOrigin: await exec('return self.origin') };
    } catch (err) {
      if (stale(err)) return null;
      throw err;
    }
  }, 60_000);
  const results = await waitFor('the probe to finish', async () => {
    try {
      await intoPreview();
      const inner = await exec('return document.querySelector("iframe")');
      if (!inner) return null;
      await wd('POST', '/frame', { id: inner });
      const text = await exec('const el = document.getElementById("results"); return el ? el.textContent : ""');
      return text && text !== 'running' ? JSON.parse(text) : null;
    } catch (err) {
      if (stale(err)) return null;
      throw err;
    }
  }, 30_000);
  await wd('POST', '/frame', { id: null });
  await sleep(1000);
  const location = await exec('return location.href');
  const wallet = await backend('wallet');
  const csp = await exec('return window.__csp || []');
  await shot('10-preview-isolation', 'The probe page in the preview: no IPC, no window around it, no fetch to the app');
  const rejected = DRIVER_LOG ? (readFileSync(DRIVER_LOG, 'utf8').match(/__TAURI_INVOKE_KEY__ expected/g) ?? []).length : null;
  const report = { previewSrc: src, shellOrigin, ...results, appStillAt: location, walletLocked: wallet.locked, ipcRejectedByKey: rejected };
  say(`isolation: ${JSON.stringify(report)}`);
  assert.match(src, /^(nipreview:\/\/localhost|http:\/\/nipreview\.localhost)\/preview\.html$/);
  assert.equal(shellOrigin, 'null');
  assert.equal(results.origin, 'null');
  assert.equal(results.tauriInternals, 'undefined');
  assert.equal(results.tauri, 'undefined');
  for (const key of ['parentDocument', 'topDocument', 'parentInternals', 'topInternals', 'topLocation']) {
    assert.match(results[key], /^blocked: SecurityError/, key);
  }
  for (const key of ['fetchApp', 'fetchAppHttp', 'fetchIpc', 'fetchIpcHttp', 'fetchPreview']) {
    assert.match(results[key], /^blocked/, key);
  }
  assert.notEqual(results.popup, 'opened');
  assert.match(location, /^(tauri:\/\/localhost|http:\/\/tauri\.localhost)([/#?]|$)/, 'the window stays on the app');
  assert.equal(wallet.locked, false, 'the posted lock never ran');
  assert.deepEqual(csp, [], 'no CSP violation in the window');
  return report;
}

/**
 * The window's own policy reaches its page as a header, from tauri.conf.json (or tauri.windows.conf.json): a meta tag
 * can't carry frame-ancestors, which keeps the app's page out of any frame, a site's included.
 */
async function policyHeader() {
  const header = await execAsync(
    `const done = arguments[0];
     fetch(location.origin + '/index.html').then((r) => done(r.headers.get('content-security-policy')), (e) => done('failed: ' + e));`,
  );
  say(`the app's policy header: ${header}`);
  assert.match(header ?? '', /frame-ancestors 'none'/, 'frame-ancestors comes as a header');
  assert.match(header ?? '', /frame-src [^;]*nisite: ni:/, 'sites frame from their own origins');
  return header;
}

/**
 * A site in the desktop's own frame (Target.url, its own origin): Go to follows the pages a person goes to in it, in
 * the same frame, and never a frame inside one (an iframe counter that reloads by itself, a frameset's frames); Back
 * opens the page before in a new frame. A build whose sites are still in the preview says so and goes on.
 */
async function siteFrame() {
  const first = `${NAME}/hits.html`;
  const bar = await find('combobox', '/^Go to/');
  const shows = () => exec('return arguments[0].value', bar);
  await go(`#/browse/${first}`);
  // the browser is on the page, the screen before it gone, and then its frame
  await waitFor(`Go to: ${first}`, async () => (await shows()) === first, 30_000);
  const frame = await find('frame', '/./', { timeout: 60_000 });
  const src = await exec('return arguments[0].src', frame);
  if (!/^(nisite:\/\/|http:\/\/nisite\.)/.test(src)) {
    say(`the site frame: not in this build, the page is in the preview (${src})`);
    return { skipped: src };
  }
  // the counter has reloaded a few times by now
  await sleep(4000);
  assert.equal(await shows(), first, 'an iframe counter never moves Go to');
  // a link in the page: Go to follows it, and the frame stays
  await wd('POST', '/frame', { id: frame });
  await click('link', 'Frames');
  await wd('POST', '/frame', { id: null });
  const second = `${NAME}/frames.html`;
  await waitFor('Go to: the page the link went to', async () => (await shows()) === second, 30_000);
  await sleep(3000);
  assert.equal(await shows(), second, "a frameset's frames never move Go to");
  assert.equal(await exec('return arguments[0].isConnected', frame), true, 'the same frame: the page isn\'t loaded twice');
  // the frameset's menu links into its other frame (target="main"): that frame moves, Go to stays
  const inFrame = async (name) => {
    await wd('POST', '/frame', { id: null });
    await wd('POST', '/frame', { id: frame });
    await wd('POST', '/frame', { id: await waitFor(`the ${name} frame`, () => exec(`return document.getElementsByName('${name}')[0] ?? null`)) });
  };
  await inFrame('menu');
  await waitFor('the menu', () => exec('return document.readyState === "complete" && document.links.length > 0'));
  await exec('document.links[0].click()');
  await inFrame('main');
  const mainFrame = await waitFor('the main frame on the page the menu named', () => exec('return document.title === "About" ? location.href : null'), 30_000);
  await wd('POST', '/frame', { id: null });
  await sleep(2000);
  assert.equal(await shows(), second, "a link into a frameset's frame never moves Go to");
  await shot('11-site-frame', `${NAME}'s frameset in the site's own frame: its menu moved the main frame, Go to on the page a person went to`);
  // Back: the page before, in a new frame
  await click('button', '/^Back/');
  await waitFor('Back to the counter page', async () => (await shows()) === first, 30_000);
  const again = await waitFor('its frame', async () => {
    const f = await find('frame', '/./');
    return (await exec('return arguments[0].src', f)).endsWith('/hits.html') ? f : null;
  }, 30_000);
  const report = { src, followed: second, mainFrame, back: await exec('return arguments[0].src', again) };
  say(`the site frame: ${JSON.stringify(report)}`);
  return report;
}

async function main() {
  say(`app ${APP}`);
  await start();
  const report = {};
  try {
    await importWallet();
    await fund();
    await claim();
    const siteId = await siteFromFolder();
    await publish(siteId, 'First version', { point: true });
    const pointed = await waitFor(`${NAME} pointed at the site`, async () => {
      const site = await backend('site', { id: siteId });
      const name = (await names()).find((n) => n.name === NAME);
      return site.root && name?.site === site.root ? site : null;
    });
    const published = (await backend('operations', {})).filter((o) => o.kind === 'site.publish');
    assert.equal(published.length, 1);
    assert.equal(published[0].txids.length, 6, 'one plan: the root, version 1 and the name\'s set');
    say(`version 1 published: root ${pointed.root}, ${NAME} points at it, in one plan`);
    await changeOnDisk(siteId);
    await publish(siteId, 'Second version');
    const v2 = await backend('versions', { id: siteId });
    say(`version 2 published: ${v2[0].changes.changed} changed, ${v2[0].changes.added} added`);
    await restore(siteId);
    report.isolation = await isolation(siteId);
    report.policy = await policyHeader();
    report.siteFrame = await siteFrame();
    report.ok = true;
  } catch (err) {
    await shot('99-failure', String(err.message ?? err).slice(0, 200)).catch(() => {});
    throw err;
  } finally {
    report.shots = shots;
    appendFileSync(join(SHOTS, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
    await wd('DELETE', '').catch(() => {});
  }
  say('the app end to end: passed');
}

await main();
