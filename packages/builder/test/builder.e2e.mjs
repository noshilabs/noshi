// The builder in headless Chromium, through the playground, on the shared Litecoin regtest chain with our ord fork
// and the Node indexer for names: a new wallet, play coins, a name claimed in two steps, a template, version 1,
// an edit, version 2, the history, version 1 restored as version 3, and the name serving it. Screenshots of each
// step at desktop and phone width go to $NI_SHOTS (default: a temp folder). Skipped unless NI_REGTEST_RPC and
// NI_REGTEST_ORD are set:
//   ../wallet/tools/regtest.sh run node --test test/builder.e2e.mjs
// Account 0 of the public regtest-only "abandon … about" phrase tops up the faucet (account 15) when it is low; the
// visitor's wallet is new every run. NI_INDEXER_DB keeps the index between runs (faster). NI_REGTEST_INDEXER=<url>
// uses that indexer and mirror instead of the Node indexer, such as our ord fork, which serves the same API.

import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { walletFromMnemonic, makeOrd, makeRpc, utxos, planSend, signSend } from 'ni-wallet';
import { loadTemplate } from 'ni-sites';

const { NI_REGTEST_RPC: RPC, NI_REGTEST_ORD: ORD, NI_REGTEST_RPC_USER: USER, NI_REGTEST_RPC_PASS: PASS } =
  process.env;
const HERE = fileURLToPath(new URL('..', import.meta.url));
const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
// Playwright isn't a dependency of the builder: NI_PLAYWRIGHT names its playwright-core (its index.mjs, or the package)
const PLAYWRIGHT = process.env.NI_PLAYWRIGHT ?? 'playwright-core';
const SHOTS = process.env.NI_SHOTS ?? join(tmpdir(), 'ni-builder-shots');
const BLOCK_INTERVAL = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const account = (n) => walletFromMnemonic(PHRASE, { network: 'regtest', account: n });
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

async function freePort() {
  const server = createServer().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const { port } = server.address();
  await new Promise((r) => server.close(r));
  return port;
}

async function until(fn, what, seconds = 120) {
  for (let i = 0; i < seconds * 2; i++) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await sleep(500);
  }
  throw new Error(`timed out waiting for ${what}`);
}

describe('builder on regtest', { skip: !(RPC && ORD) && 'set NI_REGTEST_RPC and NI_REGTEST_ORD' }, () => {
  const rpc = RPC && makeRpc(RPC, { user: USER, password: PASS });
  const ord = ORD && makeOrd(ORD);
  const name = `b${Math.random().toString(36).slice(2, 9)}.ltc`;
  const dir = mkdtempSync(join(tmpdir(), 'ni-builder-e2e-'));
  const procs = [];
  const logs = { indexer: '', playground: '' };
  let browser;
  let page;
  let base;
  let mirror;
  let shot = 0;
  const shots = [];

  // A full-page screenshot resizes the viewport, and headless Chromium then leaves the sandboxed preview blank: so
  // the viewport is made as tall as the page instead, and `redraw` draws the step again at that size
  async function snap(label, { redraw = false } = {}) {
    shot++;
    for (const [kind, size] of [['desktop', DESKTOP], ['phone', PHONE]]) {
      await page.setViewportSize(size);
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      await page.setViewportSize({ width: size.width, height: Math.max(size.height, height) });
      if (redraw) await page.evaluate(() => dispatchEvent(new HashChangeEvent('hashchange')));
      await sleep(redraw ? 1500 : 500);
      const file = join(SHOTS, `${String(shot).padStart(2, '0')}-${label}-${kind}.png`);
      await page.screenshot({ path: file });
      shots.push(file);
    }
    await page.setViewportSize(DESKTOP);
  }

  const text = async (url) => {
    const res = await fetch(url);
    return res.ok ? res.text() : null;
  };
  const go = async (step) => {
    await page.evaluate((s) => (location.hash = s), step);
    await page.locator('main').getByText('Loading…').waitFor({ state: 'detached' }).catch(() => {});
  };

  before(async () => {
    mkdirSync(SHOTS, { recursive: true });
    // The faucet's mined coins wait 100 blocks; a top-up to its change address is spendable once mined
    const faucet = account(15);
    const funder = { wallet: account(0), ord, rpc, network: 'regtest', feeRate: 1 };
    const coins = (await utxos({ wallet: faucet, ord, rpc, network: 'regtest' }))
      .filter((u) => u.address === faucet.change(0).address);
    if (coins.reduce((n, u) => n + u.value, 0) < 20_000_000) {
      const topUp = signSend(planSend({ network: 'regtest', feeRate: 1, to: faucet.change(0).address,
        amount: 100_000_000, funding: { utxos: await utxos(funder), changeAddress: funder.wallet.change(0).address } }),
      funder.wallet);
      await rpc.sendRawTransaction(topUp.hex);
    }

    if (process.env.NI_REGTEST_INDEXER) {
      mirror = process.env.NI_REGTEST_INDEXER;
    } else {
      // The Node indexer, from block 0
      const indexerPort = await freePort();
      mirror = `http://127.0.0.1:${indexerPort}`;
      const db = process.env.NI_INDEXER_DB ?? join(dir, 'index.db');
      const indexer = spawn(process.execPath, [join(HERE, '../indexer/bin/ni-indexer.js'), '--ord', ORD, '--db', db,
        '--chain', 'regtest', '--port', String(indexerPort)], { env: { PATH: process.env.PATH } });
      indexer.stderr.on('data', (d) => (logs.indexer += d));
      procs.push(indexer);
    }
    const tip = await ord.blockheight();
    await until(async () => (await (await fetch(`${mirror}/ni/api/status`)).json()).height >= tip, 'the indexer', 300);

    // The builder, built with this run's mirror, served by the playground
    const config = join(dir, 'config.json');
    writeFileSync(config, JSON.stringify({ network: 'regtest', playground: true, mirror }));
    execFileSync(process.execPath, [join(HERE, 'tools/build.mjs'), '--config', config, '--out', join(dir, 'dist')]);
    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    // The login goes through the env only, as in production
    const playground = spawn(process.execPath, [join(HERE, '../playground/bin/ni-playground.js'), '--ord', ORD,
      '--rpc', RPC, '--indexer', mirror, '--builder', join(dir, 'dist'), '--port', String(port),
      '--block-interval', String(BLOCK_INTERVAL), '--faucet-cooldown', '600'],
    { env: { PATH: process.env.PATH, NI_RPC_USER: USER, NI_RPC_PASS: PASS } });
    playground.stderr.on('data', (d) => (logs.playground += d));
    procs.push(playground);
    await until(async () => (await fetch(`${base}/api/playground`)).ok, 'the playground', 30);

    const { chromium } = await import(PLAYWRIGHT);
    browser = await chromium.launch({ headless: true });
    page = await (await browser.newContext({ viewport: DESKTOP })).newPage();
    page.on('pageerror', (err) => console.error('page error:', err.message));
    page.on('console', (m) => m.type() === 'error' && console.error('console:', m.text()));
  });

  after(async () => {
    await browser?.close();
    for (const p of procs) p.kill();
    rmSync(dir, { recursive: true, force: true });
    console.log(JSON.stringify({ e2e: { name, shots: SHOTS, count: shots.length } }));
  });

  test('a new wallet', async () => {
    await page.goto(base);
    await page.getByRole('heading', { name: 'Find your name' }).waitFor();
    await snap('start');
    await page.getByRole('button', { name: 'Create wallet' }).click();
    await page.getByLabel('Choose a passphrase').fill('playground pass');
    await page.getByLabel('Type it again').fill('playground pass');
    await page.getByRole('dialog').getByRole('button', { name: 'Create wallet' }).click();
    await page.getByRole('dialog').getByText('Your address').waitFor({ timeout: 30_000 });
    await snap('wallet');
    await page.getByRole('button', { name: 'Close' }).click();
  });

  test('play coins from the funding box, then a name claimed in two steps', async () => {
    await page.getByLabel('Your name on The New Internet').fill(name.replace('.ltc', ''));
    await page.getByRole('button', { name: 'Search' }).click();
    await page.getByText('is available!').waitFor();
    await snap('name-available');
    await page.getByRole('button', { name: `Claim ${name}` }).click();
    // An empty wallet: the summary, a QR code for what's missing, and the faucet
    await page.getByText(/^Add [0-9.]+ LTC to continue$/).waitFor({ timeout: 30_000 });
    const confirm = page.locator('main').getByRole('button', { name: `Claim ${name}` });
    assert.equal(await confirm.isDisabled(), true);
    assert.match(await page.locator('main .fund img').getAttribute('alt'),
      /^QR code for litecoin:rltc1p[0-9a-z]+\?amount=/);
    await snap('name-fund');
    await page.locator('main').getByRole('button', { name: 'Get play coins' }).click();
    await page.getByText('play LTC are on the way').waitFor();
    // The page waits for the coins and carries on
    await until(async () => (await confirm.count()) === 1 && await confirm.isEnabled(), 'the coins', 90);
    await snap('name-summary');
    await confirm.click();
    await page.getByText(/Locking in/).waitFor();
    await snap('name-claiming');
    await page.getByText(/Yours\. Final at block \d+/).waitFor({ timeout: 180_000 });
    await snap('name-yours');
  });

  test('pick a template and publish version 1', async () => {
    await go('build');
    await page.getByRole('button', { name: /GeoCities home page/ }).click();
    await page.getByLabel('Editing index.html').waitFor();
    const frame = page.frameLocator('#preview').frameLocator('iframe');
    await frame.getByText('Welcome to My Home Page!').waitFor();
    await snap('build-template', { redraw: true });
    await page.getByRole('button', { name: 'Next: Publish' }).click();
    const publish = page.getByRole('button', { name: 'Publish my site' });
    await until(async () => (await publish.count()) === 1 && await publish.isEnabled(), 'the publish summary', 60);
    assert.equal(await page.getByLabel(`Point ${name} at this site`).isChecked(), true);
    await snap('publish-v1-summary');
    await publish.click();
    await page.getByText('Your site is live!').waitFor({ timeout: 180_000 });
    await snap('publish-v1-live');
    const home = new TextDecoder().decode(loadTemplate('home')['index.html'].body);
    assert.equal(await text(`${mirror}/ni/${name}/`), home);
  });

  test('edit, then publish version 2', async () => {
    await go('build');
    const code = page.getByLabel('Editing index.html');
    await code.fill((await code.inputValue()).replace('Welcome to My Home Page!', 'Welcome to version two!'));
    await page.frameLocator('#preview').frameLocator('iframe').getByText('Welcome to version two!').waitFor();
    await snap('build-edit', { redraw: true });
    await go('publish');
    await page.getByLabel('What changed?').fill('A new welcome');
    const publish = page.getByRole('button', { name: 'Publish new version' });
    await until(async () => (await publish.count()) === 1 && await publish.isEnabled()
      && (await page.locator('main table').textContent()).includes('index.html'), 'the v2 summary', 60);
    await snap('publish-v2-summary');
    await publish.click();
    await page.getByText('Your site is live!').waitFor({ timeout: 180_000 });
    assert.match(await text(`${mirror}/ni/${name}/`), /Welcome to version two!/);
  });

  test('history shows two versions, and compares them', async () => {
    await go('history');
    const rows = page.locator('main table tbody tr');
    await until(async () => (await rows.count()) === 2, 'two versions', 30);
    assert.match(await rows.nth(0).textContent(), /#2A new welcome/);
    await page.getByRole('button', { name: 'Compare' }).click();
    await page.getByRole('button', { name: 'Show changes' }).click();
    await page.locator('pre.diff .add').first().waitFor();
    assert.match(await page.locator('pre.diff').textContent(), /\+ <h1>~\*~ Welcome to version two! ~\*~<\/h1>/);
    await snap('history');
  });

  test('restore version 1 as version 3, and the name serves it', async () => {
    await page.getByRole('button', { name: 'Restore #1' }).click();
    const restore = page.getByRole('button', { name: 'Restore version 1' });
    await until(async () => (await restore.count()) === 1 && await restore.isEnabled(), 'the restore summary', 60);
    assert.match(await page.locator('main').textContent(), /all already on-chain/);
    await snap('restore-summary');
    await restore.click();
    await page.getByText('Version 1 is back, as version 3.').waitFor({ timeout: 180_000 });
    await snap('restore-done');
    const home = new TextDecoder().decode(loadTemplate('home')['index.html'].body);
    assert.equal(await text(`${mirror}/ni/${name}/`), home);
    assert.match(await text(`${mirror}/ni/${name}@2/`), /Welcome to version two!/);
    const api = await (await fetch(`${mirror}/ni/api/name/${name}`)).json();
    const site = await (await fetch(`${mirror}/ni/api/site/${api.set.site}`)).json();
    assert.deepEqual(site.versions.map((v) => v.number), [1, 2, 3]);
    assert.equal(site.versions[2].message, 'Restored version 1');
  });

  test('settings and the single-file page render', async () => {
    await go('settings');
    await page.getByRole('heading', { name: `Your name: ${name}` }).waitFor();
    await snap('settings');
    await go('file');
    await page.getByRole('heading', { name: 'Inscribe a single file' }).waitFor();
    await snap('file');
  });
});
