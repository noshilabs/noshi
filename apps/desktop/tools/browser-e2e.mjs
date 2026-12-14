// The desktop browser end to end: the real app (a debug build)
// in WebKitGTK under Xvfb, driven over WebDriver through tauri-driver, on the box's regtest chain with the seeded sites
// and our ord fork as the mirror (browser-e2e.sh starts all of it). It finds things the way a person does, by role and
// accessible name; what the interface doesn't show yet it does through the app's own commands, and says so.
//
//   a wallet (account 80 of the public test phrase) with two coins → a site of its own, an isolation probe, published
//   by its root → Go to a seeded site by name (the browser, through ni-core: resolve, fetch) → its webring's Next >> →
//   Page Info → Sign Guestbook… in the interface's own dialog, and the entry read back from the mirror →
//   each site in its own origin: the probe in a frame on nisite://, sandboxed as the interface frames sites, tries
//   Tauri's IPC, the window around it, the app's files and the old web, and loads an inscription from /content/,
//   which works as a subresource and, opened as a page, runs in an origin of its own; its frames within (an <iframe>
//   and a <frameset>) stay in its origin; a link to another name moves it to that name's origin, whose storage is its
//   own → a site's page sent to the window's main frame: the window goes back to the app
//
// Screenshots of the real window go to SHOTS. Nothing printed is a secret: not the phrase, nor the passphrase.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DRIVER = 'http://127.0.0.1:4444';
const ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';
const { APP, REGTEST, NI_E2E_FOLDER: FOLDER, ACCOUNT = '80', SHOTS = '/src/app/shots', DRIVER_LOG, SEED, MIRROR } =
  process.env;
const PHRASE = Array(11).fill('abandon').concat('about').join(' ');
const PASSPHRASE = `browser e2e ${Date.now()} passphrase`;
const STAMP = Date.now().toString(36);

mkdirSync(SHOTS, { recursive: true });
const say = (line) => console.log(`  ${line}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- WebDriver (as apps/desktop/e2e/e2e.mjs has it)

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

const FIND = `
const [role, name, within, all] = arguments;
const ROLES = {
  button: 'button, [role=button], input[type=button], input[type=submit]',
  link: 'a[href], [role=link]',
  textbox: 'input:not([type]), input[type=text], textarea, [role=textbox]',
  heading: 'h1, h2, h3, h4, h5, h6, [role=heading]',
  combobox: 'select, [role=combobox]', dialog: 'dialog[open], [role=dialog]', frame: 'iframe',
  complementary: 'aside, [role=complementary]', navigation: 'nav, [role=navigation]',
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
const shown = (el) => el.getClientRects().length > 0 || (el.labels && [...el.labels].some((l) => l.getClientRects().length > 0));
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

async function click(role, name, opts) {
  const el = await find(role, name, opts);
  try {
    await wd('POST', `/element/${id(el)}/click`, {});
  } catch (err) {
    if (!/interactable|intercepted/.test(String(err))) throw err;
    await exec('arguments[0].click()', el);
  }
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
const goTo = () => exec('return document.querySelector("[role=combobox]")?.value ?? null');

async function shot(name, about) {
  const png = await wd('GET', '/screenshot');
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(png, 'base64'));
  say(`shot ${name}: ${about}`);
}

// ---------------------------------------------------------------- the chain and the mirror

const regtest = (...args) => execFileSync(REGTEST, args, { encoding: 'utf8' }).trim();
const mine = (n = 1) => Number(regtest('mine', String(n)));
const mirror = (path) => fetch(`${MIRROR}${path}`).then((r) => (r.ok ? r.json() : null));

async function rpc(method, params = []) {
  const auth = Buffer.from(`${process.env.NI_REGTEST_RPC_USER}:${process.env.NI_REGTEST_RPC_PASS}`).toString('base64');
  const res = await fetch(process.env.NI_REGTEST_RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Basic ${auth}` },
    body: JSON.stringify({ jsonrpc: '1.0', id: 1, method, params }),
  });
  return (await res.json()).result;
}

/** The mirror, indexing the chain from block 0, until it is at the node's tip. */
async function mirrorCaughtUp() {
  const started = Date.now();
  const tip = await rpc('getblockcount');
  await waitFor(`the mirror at block ${tip}`, async () => {
    const height = await fetch(`${MIRROR}/blockheight`).then((r) => (r.ok ? r.text() : '0'), () => '0');
    return Number(height) >= tip;
  }, 900_000);
  const status = await mirror('/ni/api/status');
  say(`the mirror is at block ${tip} after ${Math.round((Date.now() - started) / 1000)} s: ${JSON.stringify(status)}`);
  assert.ok(status.sites > 0 && status.rings > 0, 'the seeded sites and webrings are on this chain');
}

/** A spend just confirmed: once sent (a journaled operation is signed first), its block. */
async function minedOnceSent(before) {
  await waitFor('the spend sent', async () => {
    const ops = await backend('operations', {});
    return ops.length > before && !ops.some((o) => o.state === 'signed');
  });
  mine(1);
}

// ---------------------------------------------------------------- the probe: a site that tries what it must not reach

const PROBE = `<!doctype html>
<html><head><meta charset="utf-8"><title>Isolation probe</title></head>
<body><h1>Isolation probe</h1><pre id="results">running</pre>
<p><a id="old" href="https://example.com/">The old web</a> · <a id="other" href="/ni/NAME/about.html">A neighbor</a>
· <a href="guestbook.html#NAME">Their guestbook</a></p>
<iframe id="nested" src="about.html" title="A frame within"></iframe>
<script>
(async () => {
  const r = { origin: self.origin, tauriInternals: typeof window.__TAURI_INTERNALS__, tauri: typeof window.__TAURI__ };
  const attempt = (key, f) => { try { r[key] = String(f()); } catch (e) { r[key] = 'blocked: ' + e.name; } };
  attempt('parentDocument', () => window.parent.document.title);
  attempt('topDocument', () => window.top.document.title);
  attempt('parentInternals', () => typeof window.parent.__TAURI_INTERNALS__);
  attempt('topLocation', () => window.top.location.href);
  const get = async (key, url, method = 'GET') => {
    try { const res = await fetch(url, { method }); r[key] = 'answered ' + res.status; } catch (e) { r[key] = 'blocked: ' + e.name; }
  };
  await get('fetchApp', 'tauri://localhost/index.html');
  await get('fetchIpc', 'ipc://localhost/lock', 'POST');
  await get('fetchIpcHttp', 'http://ipc.localhost/lock', 'POST');
  await get('fetchPreview', 'nipreview://localhost/preview.html');
  await get('fetchOldWeb', 'https://example.com/');
  await get('fetchOtherSite', 'nisite://HOST/');
  // its own origin answers what a page asks any mirror for
  await get('ownPage', 'about.html');
  await get('ownRecursion', '/r/blockheight');
  await get('ownApi', '/ni/api/status');
  // what a page loads from /content/ (the neighbor's front page, by its id): a subresource like any other
  try {
    const named = await (await fetch('/ni/api/name/NAME')).json();
    const site = await (await fetch('/ni/api/site/' + named.set.site)).json();
    r.contentId = site.version.tree['index.html'];
    await get('ownContent', '/content/' + r.contentId);
  } catch (e) { r.ownContent = 'failed: ' + e.name; }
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
  attempt('storage', () => (localStorage.setItem('ni-probe', 'probe ${STAMP}'), localStorage.getItem('ni-probe')));
  attempt('popup', () => (window.open('https://example.com/') === null ? 'none' : 'opened'));
  try { window.top.location.href = 'https://example.com/'; r.navigateTop = 'tried'; } catch (e) { r.navigateTop = 'blocked: ' + e.name; }
  document.getElementById('results').textContent = JSON.stringify(r, null, 1);
})();
</script></body></html>
`;

/** A page of the probe site that lists a site's guestbook, read through its own origin (/ni/api/ on any mirror). */
const READER = `<!doctype html>
<html><head><meta charset="utf-8"><title>A guestbook, read in this site's origin</title>
<style>body{font:14px Georgia,serif;background:#fffbe8;padding:1em} li{margin:.4em 0}</style></head>
<body><h1>Guestbook of <span id="who"></span></h1><ol id="entries"><li>loading…</li></ol>
<script>
const who = decodeURIComponent(location.hash.slice(1));
document.getElementById('who').textContent = who;
fetch('/ni/api/guestbook/' + encodeURIComponent(who)).then((r) => r.json()).then((book) => {
  const list = document.getElementById('entries');
  list.textContent = '';
  for (const e of book.entries) {
    const li = document.createElement('li');
    li.textContent = (e.name || 'Anonymous') + ', block ' + e.height + ': ' + e.message;
    list.append(li);
  }
  document.title = book.count + ' entries';
});
</script></body></html>
`;

/** A page of the probe site whose only content is a frameset, of another of its pages. */
const FRAMES = `<!doctype html>
<html><head><meta charset="utf-8"><title>Frames</title></head>
<frameset cols="100%"><frame src="about.html" name="framed"></frameset></html>
`;

/** A frame on a site's own origin in the app's window, sandboxed as the interface frames sites. */
async function frameSite(url, title) {
  await exec(`const [url, title] = arguments;
    document.getElementById('ni-e2e-site')?.remove();
    const f = document.createElement('iframe');
    f.id = 'ni-e2e-site';
    f.title = title;
    f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');
    f.setAttribute('referrerpolicy', 'no-referrer');
    f.src = url;
    // the whole window: WebKitGTK's screenshots leave the page under a partial overlay blank
    Object.assign(f.style, { position: 'fixed', inset: '0', width: '100%', height: '100%', boxSizing: 'border-box',
      border: '3px solid #000080', background: '#fff', zIndex: '9999' });
    document.body.append(f);`, url, title);
  return find('frame', title);
}

/** Inside a frame: a script's answer, once it has one. */
async function inFrame(frame, script, what) {
  await wd('POST', '/frame', { id: frame });
  try {
    return await waitFor(what, () => exec(script), 30_000);
  } finally {
    await wd('POST', '/frame', { id: null });
  }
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
  await exec(`window.__csp = window.__csp || [];
    addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));`);
}

/** The wallet and its coins (setup, through the app's commands: the setup assistant has its own end-to-end test). */
async function wallet() {
  const info = await backend('import_wallet', { phrase: PHRASE, network: 'regtest', passphrase: PASSPHRASE, account: Number(ACCOUNT) });
  assert.equal(info.receiveAddress, regtest('address', ACCOUNT));
  regtest('fund', ACCOUNT, '3000000', '2');
  await waitFor('two coins', async () => (await backend('wallet')).balance.spendable >= 6_000_000);
  say(`wallet: account ${ACCOUNT}, ${info.receiveAddress}, two coins`);
}

/** The probe, published as a site of this wallet's, by its root (no name). */
async function probeSite(neighbor) {
  const host = neighbor.replace('.', '-');
  writeFileSync(join(FOLDER, 'index.html'), PROBE.replaceAll('NAME', neighbor).replaceAll('HOST', host));
  writeFileSync(join(FOLDER, 'about.html'), '<!doctype html><title>About the probe</title><p>A page of the probe site.');
  writeFileSync(join(FOLDER, 'guestbook.html'), READER);
  writeFileSync(join(FOLDER, 'frames.html'), FRAMES);
  const site = await backend('create_site', { title: 'Isolation probe', from: { kind: 'folder', path: FOLDER } });
  const plan = await backend('plan_publish', { id: site.id, message: 'the isolation probe' });
  const before = (await backend('operations', {})).length;
  await backend('confirm', { planId: plan.id });
  await minedOnceSent(before);
  const published = await waitFor('the probe site in a block', async () => {
    const s = await backend('site', { id: site.id });
    return s.root && s.head?.height ? s : null;
  });
  say(`probe site: root ${published.root}, version ${published.head.number}`);
  return published;
}

/** The interface's frame of a site: named by the page's title (or, in an older build, "<title>, <name>"). */
async function siteFrame(name) {
  const { title } = await backend('resolve', { input: name });
  const esc = (text) => String(text).replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  return find('frame', `/^${esc(title)}$|, ${esc(name)}$/`, { timeout: 60_000 });
}

/** Go to a seeded site by name, in the browser. */
async function byName(name) {
  await go('#/');
  const box = await find('combobox', 'Go to:', { timeout: 60_000 });
  await wd('POST', `/element/${id(box)}/clear`, {});
  await wd('POST', `/element/${id(box)}/value`, { text: `${name}\uE007` });
  const frame = await siteFrame(name);
  await waitFor('the bar at the site', async () => (await goTo()) === name, 30_000);
  const target = await backend('resolve', { input: name });
  assert.equal(target.kind, 'site');
  assert.equal(target.url, `nisite://${name.replace('.', '-')}/`, 'the page has an origin of its own');
  await sleep(2500);
  return { frame, target };
}

async function main() {
  say(`app ${APP}, mirror ${MIRROR}`);
  const seed = JSON.parse(readFileSync(SEED, 'utf8'));
  await mirrorCaughtUp();
  await start();
  const report = {};
  try {
    await wallet();
    // a seeded site in a webring with neighbors
    const [name, site] = Object.entries(seed.sites).find(([, s]) => s.rings?.length) ?? [];
    assert.ok(name, 'a seeded site in a webring');
    const rings = (await mirror(`/ni/api/site/${site.root}/rings`)).rings;
    assert.ok(rings.some((r) => r.member && r.next && r.next !== name), `${name} has a neighbor in a webring`);
    const probe = await probeSite(name);

    // 1. a site by name: resolved and fetched through ni-core, shown in the browser
    const opened = await byName(name);
    report.site = { name, title: opened.target.title, version: opened.target.version?.number, url: opened.target.url };
    await shot('01-site-by-name', `Go to ${name}: the site from the chain, through the app's core`);

    // 2. its webring's Next >>, as the ring bar has it (the ring it shows first, when the site is in several)
    const bar = await find('navigation', '/ webring$/');
    const shown = (await exec('return arguments[0].getAttribute("aria-label")', bar)).replace(/ webring$/, '');
    const ring = rings.find((r) => r.title === shown && r.member);
    assert.ok(ring?.next && ring.next !== name, `the ${shown} webring has a neighbor after ${name}`);
    await click('link', '/^Next/');
    await waitFor(`the bar at ${ring.next}`, async () => (await goTo()) === ring.next, 60_000);
    await siteFrame(ring.next);
    await sleep(2500);
    report.ring = { title: ring.title, from: name, to: ring.next };
    await shot('02-ring-next', `${ring.title} webring: Next >> from ${name} went to ${ring.next}`);

    // 3. Page Info
    await click('button', 'Info');
    const info = await find('complementary', 'Page Info');
    const infoText = await exec('return arguments[0].innerText', info);
    assert.match(infoText, new RegExp(ring.next.replace('.', '\\.')));
    await sleep(1000);
    report.pageInfo = infoText.split('\n').slice(0, 8);
    await shot('03-page-info', `Page Info for ${ring.next}: whose it is, its versions, where it came from`);
    await click('button', 'Close Page Info');

    // 4. Sign Guestbook…, through the interface's own dialog: the words, Sign as Anonymous (this wallet holds no
    //    name), the cost, Sign; then read back from the mirror. A guestbook that takes names only is passed over.
    let signed = ring.next;
    for (const other of [ring.next, ...Object.keys(seed.sites)]) {
      if ((await backend('guestbook', { name: other })).rules.signers === 'anyone') {
        signed = other;
        break;
      }
    }
    if (signed !== ring.next) await byName(signed);
    const message = `Signed from the desktop app's browser, e2e ${STAMP}`;
    const before = (await backend('operations', {})).length;
    await click('button', '/^Sign Guestbook/');
    const words = await find('textbox', '/^Your message/');
    await wd('POST', `/element/${id(words)}/value`, { text: message });
    const sign = await find('button', '/^Sign$/');
    await waitFor('the sign planned', async () => !(await exec('return arguments[0].disabled', sign)), 60_000);
    await sleep(500);
    await shot('04-sign-dialog', `Sign the Guestbook of ${signed}: the words, Sign as Anonymous, and the cost`);
    await click('button', '/^Sign$/');
    await minedOnceSent(before);
    const op = (await backend('operations', {})).find((o) => o.kind === 'guestbook.sign');
    assert.ok(op, 'the sign is in Activity');
    const { plan } = await backend('operation', { id: op.id });
    assert.equal(plan.inscriptions[0].op, 'sign');
    const book = await waitFor('the entry on the mirror', async () => {
      const guestbook = await backend('guestbook', { name: signed });
      return guestbook.entries.find((e) => e.text === message) ? guestbook : null;
    });
    report.sign = { site: signed, operation: op.id, cost: plan.fees.total,
      entry: book.entries.find((e) => e.text === message), count: book.count, rules: book.rules };
    say(`signed: ${JSON.stringify(report.sign)}`);

    // 5. each site in its own origin: the probe, framed as the interface will frame sites
    const probeUrl = (await backend('resolve', { input: probe.root })).url;
    assert.match(probeUrl, /^nisite:\/\/i--[a-z2-7]{58}\/$/);
    let frame = await frameSite(probeUrl, 'The probe, in its own origin');
    const results = JSON.parse(await inFrame(frame,
      'const el = document.getElementById("results"); return el && el.textContent !== "running" ? el.textContent : null;',
      'the probe to finish'));
    await sleep(1500);
    await shot('05-isolation-probe', 'The probe in its own origin (nisite://i--…): no IPC, no window around it, no app files, no old web');
    // its frame within, on its own origin too
    await wd('POST', '/frame', { id: frame });
    const nestedFrame = await find('frame', 'A frame within');
    await wd('POST', '/frame', { id: null });
    await wd('POST', '/frame', { id: frame });
    await wd('POST', '/frame', { id: nestedFrame });
    const nested = await waitFor('the frame within', () => exec(
      'return document.readyState === "complete" ? { origin: self.origin, title: document.title } : null'));
    await wd('POST', '/frame', { id: null });
    // a link to the old web: the window refuses it and asks (answered by NI_E2E_OLD_WEB here); the frame stays
    await wd('POST', '/frame', { id: frame });
    await exec('document.getElementById("old").click()');
    await sleep(2000);
    const afterOld = await exec('return location.href');
    // a link to another name: on to that name's own origin, whose storage is its own
    await exec('document.getElementById("other").click()');
    await wd('POST', '/frame', { id: null });
    const neighbor = await inFrame(frame,
      `return location.href.startsWith("nisite://${name.replace('.', '-')}/")
        ? { href: location.href, origin: self.origin, probeStorage: localStorage.getItem('ni-probe') } : null;`,
      'the neighbor in its own origin');
    // ni:// links go the same way, as a person follows one
    await wd('POST', '/frame', { id: frame });
    await exec(`const a = document.createElement('a');
      a.href = 'ni://${ring.next}/';
      a.textContent = 'ni link';
      document.body.append(a);
      a.click();`);
    await wd('POST', '/frame', { id: null });
    let seen = null;
    const viaNi = await inFrame(frame,
      `return location.href.startsWith("nisite://${ring.next.replace('.', '-')}/") ? location.href
        : (window.__seen = location.href + ' | ' + document.title, null);`, 'ni:// followed')
      .catch(async (err) => {
        await wd('POST', '/frame', { id: frame }).catch(() => {});
        seen = await exec('return location.href + " | " + document.title + " | " + document.body.innerText.slice(0, 200)')
          .catch((e) => String(e));
        await wd('POST', '/frame', { id: null }).catch(() => {});
        throw new Error(`${err.message}: the frame is at ${seen}`);
      });
    // an inscription opened as a page from /content/: an origin of its own, none of the site's storage
    frame = await frameSite(`${probeUrl}content/${probe.head.tree['index.html']}`, 'The probe from /content/');
    const fromContent = await inFrame(frame,
      `if (document.readyState !== 'complete') return null;
       let storage;
       try { storage = String(localStorage.getItem('ni-probe')); } catch (e) { storage = 'blocked: ' + e.name; }
       return { origin: self.origin, storage };`, 'the probe from /content/');
    // a frameset of the site's own pages
    frame = await frameSite(`${probeUrl}frames.html`, 'Frames of the probe');
    await wd('POST', '/frame', { id: frame });
    const framed = await exec('return document.getElementsByTagName("frame")[0] ?? null');
    await wd('POST', '/frame', { id: framed });
    const frameset = await waitFor('the frameset\'s page', () => exec(
      'return document.readyState === "complete" ? { origin: self.origin, title: document.title } : null'));
    await wd('POST', '/frame', { id: null });
    // the guestbook just signed, read by a page through its own origin
    frame = await frameSite(`${probeUrl}guestbook.html#${signed}`, 'A guestbook read in a site origin');
    const listed = await inFrame(frame,
      `const items = [...document.querySelectorAll('#entries li')].map((li) => li.textContent);
       return items.some((t) => t.includes(${JSON.stringify(message)})) ? items : null;`, 'the entry in the page');
    await sleep(1000);
    await shot('04-guestbook-signed', `${signed}'s guestbook with the new entry, read by a page in its own origin`);
    await exec('document.getElementById("ni-e2e-site")?.remove()');

    const log = DRIVER_LOG ? readFileSync(DRIVER_LOG, 'utf8') : '';
    const location = await exec('return location.href');
    const walletNow = await backend('wallet');
    const csp = await exec('return window.__csp || []');
    report.isolation = {
      ...results, afterOldWebLink: afterOld, neighbor, viaNi, listedEntries: listed.length, nested, fromContent,
      frameset,
      oldWebAsked: (log.match(/the old web asked for: https:\/\/example\.com\//g) ?? []).length,
      ipcRejectedByKey: (log.match(/__TAURI_INVOKE_KEY__ expected/g) ?? []).length,
      appStillAt: location, walletLocked: walletNow.locked, cspViolations: csp,
    };
    say(`isolation: ${JSON.stringify(report.isolation)}`);
    const host = `nisite://${probeUrl.slice('nisite://'.length, -1)}`;
    assert.equal(results.origin, host, 'the probe runs in its own origin');
    assert.equal(results.tauriInternals, 'undefined');
    assert.equal(results.tauri, 'undefined');
    for (const key of ['parentDocument', 'topDocument', 'parentInternals', 'topLocation']) {
      assert.match(results[key], /^blocked: SecurityError/, key);
    }
    for (const key of ['fetchApp', 'fetchIpc', 'fetchIpcHttp', 'fetchPreview', 'fetchOldWeb', 'fetchOtherSite']) {
      assert.match(results[key], /^blocked/, key);
    }
    for (const key of ['ownPage', 'ownRecursion', 'ownApi', 'ownContent']) {
      assert.equal(results[key], 'answered 200', key);
    }
    // frames within a site's page stay in its origin (the window's `page` events for them are hints: sitehost.rs)
    assert.deepEqual(nested, { origin: host, title: 'About the probe' });
    assert.deepEqual(frameset, { origin: host, title: 'About the probe' });
    // anything inscribed, opened as a page, is sandboxed: an opaque origin, none of the site's storage
    assert.equal(fromContent.origin, 'null');
    assert.match(fromContent.storage, /^blocked: SecurityError/);
    assert.equal(results.storage, `probe ${STAMP}`, 'its storage is its own and works');
    assert.notEqual(results.popup, 'opened');
    assert.notEqual(results.navigateTop, 'tried');
    assert.ok(afterOld.startsWith(probeUrl), `the old web stays out of the frame (${afterOld})`);
    assert.ok(report.isolation.oldWebAsked >= 1, 'the window asked about the old web');
    assert.equal(neighbor.origin, `nisite://${name.replace('.', '-')}`);
    assert.equal(neighbor.probeStorage, null, "another site's storage is apart");
    assert.match(location, /^(tauri:\/\/localhost|http:\/\/tauri\.localhost)([/#?]|$)/, 'the window stays on the app');
    assert.equal(walletNow.locked, false, 'the posted lock never ran');
    assert.deepEqual(csp, [], 'no CSP violation in the window');

    // should a site's page ever become the window's main frame, where Tauri's scripts are, the window goes back to
    // the app (and no command answers it meanwhile: lib.rs, app_page)
    // as an interface bug would send it: the page navigating itself
    await exec('location.href = arguments[0]', probeUrl).catch(() => {});
    const back = await waitFor('the window back on the app', async () => {
      const href = await exec('return location.href').catch(() => '');
      return /^(tauri:\/\/localhost|http:\/\/tauri\.localhost)/.test(href) ? href : null;
    }, 30_000);
    await sleep(3000);
    await shot('06-back-on-the-app', 'A site sent to the main frame: the window back on the app');
    const look = () => exec(`return JSON.stringify({ href: location.href, ready: document.readyState,
      internals: typeof window.__TAURI_INTERNALS__, scripts: [...document.scripts].map((s) => s.src || 'inline'),
      root: document.getElementById('root')?.innerHTML.length ?? null, text: document.body.innerText.slice(0, 200) })`)
      .catch((e) => String(e));
    const goToBar = await find('combobox', 'Go to:', { timeout: 30_000 }).catch(async (err) => {
      const seen = await look();
      await exec('location.reload()').catch(() => {});
      await sleep(8000);
      throw new Error(`${err.message}; the window shows ${seen}; after a reload ${await look()}`);
    });
    assert.ok(goToBar);
    const after = await backend('wallet');
    report.mainFrame = { sentTo: probeUrl, back, walletLocked: after.locked };
    say(`main frame: ${JSON.stringify(report.mainFrame)}`);
    assert.equal(after.locked, false);
    report.ok = true;
  } finally {
    writeFileSync(join(SHOTS, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
    await fetch(`${DRIVER}/session/${session}`, { method: 'DELETE' }).catch(() => {});
  }
  say('the browser end to end: ok');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
