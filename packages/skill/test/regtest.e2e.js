// ni end to end on the Litecoin regtest chain with our ord fork, the way an agent would use it: create a wallet,
// get coins, publish a site, register and point a name, ship version 2, run a webring, recover stuck commits, send
// everything back. The NI indexer (packages/indexer) runs alongside, so names resolve and the gateway serves the site
// under its name. Skipped unless NI_REGTEST_RPC and NI_REGTEST_ORD are set:
//   ../wallet/tools/regtest.sh run node --test test/regtest.e2e.js
// NI_REGTEST_INDEXER=<url> uses that indexer instead, such as our ord fork, which serves the same API.
// The faucet is the regtest-only "abandon … about" wallet (account 0), refilled by mining when it runs low. Every
// other wallet is new on each run; nothing printed here is a secret.

import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeOrd, makeRpc, utxos, planInscribe, signPlan, walletAddresses } from 'ni-wallet';
import { fetchVersion, encodeOp, nameOp, NAME_COMMIT } from 'ni-protocol';
import { routerHtml } from 'ni-sites';
import { openKeystore, watchKeystore } from '../src/keystore.js';
import * as journal from '../src/journal.js';

const { NI_REGTEST_RPC: RPC, NI_REGTEST_ORD: ORD, NI_REGTEST_RPC_USER: USER, NI_REGTEST_RPC_PASS: PASS } =
  process.env;
const BIN = fileURLToPath(new URL('../bin/ni.js', import.meta.url));
const INDEXER_BIN = fileURLToPath(new URL('../../indexer/bin/ni-indexer.js', import.meta.url));
const FAUCET_PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const PASSPHRASE = 'e2e passphrase, regtest only';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe('ni on regtest', { skip: !(RPC && ORD) && 'set NI_REGTEST_RPC and NI_REGTEST_ORD' }, () => {
  const rpc = RPC && makeRpc(RPC, { user: USER, password: PASS });
  const ord = ORD && makeOrd(ORD);
  const env = { PATH: process.env.PATH, NI_NETWORK: 'regtest', NI_ORD: ORD, NI_RPC: RPC, NI_RPC_USER: USER,
    NI_RPC_PASS: PASS, NI_PASSPHRASE: PASSPHRASE };
  const name = `e2e${Date.now().toString(36)}.ltc`;
  let faucetHome;
  let home;
  let faucet;
  let me;
  let dir;
  let site;
  let v2;
  let ring;
  let indexer;
  let indexerUrl;
  const results = [];

  // One ni command; JSON out. Exit codes other than `ok` fail with ni's own error message (never the env)
  function ni(h, args, { ok = [0], stdin = '' } = {}) {
    return new Promise((done, fail) => {
      const child = spawn(process.execPath, [BIN, ...args, '--json'], { env: { ...env, NI_HOME: h } });
      let out = '';
      let err = '';
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (err += d));
      child.on('close', (code) => {
        if (!ok.includes(code)) return fail(new Error(`ni ${args.join(' ')} → ${code}: ${err.trim()}`));
        done({ code, json: out.trim() ? JSON.parse(out) : {}, err });
      });
      child.stdin.end(stdin);
    });
  }

  async function mine(n = 1) {
    await rpc.generateToAddress(n, faucet);
    const height = await rpc.getBlockCount();
    for (let i = 0; i < 240; i++) {
      if ((await ord.blockheight()) >= height) return height;
      await sleep(250);
    }
    throw new Error(`ord did not reach ${height}`);
  }

  // The indexer at ord's height: it polls, so give it a moment after each block
  async function synced(tries = 240) {
    const height = await ord.blockheight();
    for (let i = 0; i < tries; i++) {
      const status = await (await fetch(`${indexerUrl}/ni/api/status`)).json().catch(() => null);
      if (status?.height >= height) return;
      await sleep(250);
    }
    throw new Error(`the indexer did not reach ${height}`);
  }

  // Until fn() is true, checking every 250 ms
  async function until(fn, what, tries = 240) {
    for (let i = 0; i < tries; i++) {
      if (await fn()) return;
      await sleep(250);
    }
    throw new Error(`timed out waiting for ${what}`);
  }

  async function freePort() {
    const server = createServer().listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const { port } = server.address();
    await new Promise((r) => server.close(r));
    return port;
  }

  const check = (what, fn) => test(what, async () => {
    try {
      await fn();
      results.push(['pass', what]);
    } catch (err) {
      results.push(['FAIL', what]);
      throw err;
    }
  });

  before(async () => {
    faucetHome = await mkdtemp(join(tmpdir(), 'ni-faucet-'));
    home = await mkdtemp(join(tmpdir(), 'ni-e2e-'));
    dir = join(await mkdtemp(join(tmpdir(), 'ni-site-')), 'mysite');
    faucet = (await ni(faucetHome, ['wallet', 'import'], { stdin: FAUCET_PHRASE })).json.address;
    const { spendable } = (await ni(faucetHome, ['wallet', 'balance'])).json;
    if (spendable < 100_000_000) await mine(101);

    if (process.env.NI_REGTEST_INDEXER) {
      indexerUrl = process.env.NI_REGTEST_INDEXER;
    } else {
      // The whole chain from block 0 into a new database: its answers are the protocol's, not this run's
      const port = await freePort();
      indexerUrl = `http://127.0.0.1:${port}`;
      indexer = spawn(process.execPath, [INDEXER_BIN, '--ord', ORD, '--db', join(home, 'index.db'), '--chain',
        'regtest', '--port', String(port)], { stdio: 'ignore' });
    }
    env.NI_INDEXER = indexerUrl;
    await synced(2400); // about 14 blocks a second from block 0
  });

  after(() => indexer?.kill());

  check('wallet create, then funded by the faucet with ni wallet send', async () => {
    me = (await ni(home, ['wallet', 'create'])).json.address;
    assert.match(me, /^rltc1p/);
    const sent = await ni(faucetHome, ['wallet', 'send', me, '0.5', '--yes']);
    assert.match(sent.json.txid, /^[0-9a-f]{64}$/);
    await mine();
    assert.equal((await ni(home, ['wallet', 'balance'])).json.spendable, 50_000_000);
  });

  check('site init, then publish: needs --yes (exit 2, with the summary), dry run, then the root and v1', async () => {
    const init = await ni(home, ['site', 'init', dir]);
    assert.ok(init.json.files.includes('index.html'));
    const asked = await ni(home, ['site', 'publish', dir], { ok: [2] });
    assert.match(asked.json.summary.join('\n'), /new site/);
    const dry = await ni(home, ['site', 'publish', dir, '--dry-run']);
    assert.equal(dry.json.dryRun, true);
    site = (await ni(home, ['site', 'publish', dir, '-m', 'first', '--yes'])).json;
    assert.ok(site.root && site.commit);
    await mine();
    const root = await ord.content(site.root);
    assert.equal(new TextDecoder().decode(root.bytes), routerHtml());
    const head = await fetchVersion(site.root, {}, { base: ORD });
    assert.equal(head.id, site.commit);
    assert.deepEqual(Object.keys(head.op.tree).sort(), Object.keys(site.files).sort());
  });

  check('name register: commit, a block, reveal; then set to the site folder (from names.json)', async () => {
    // ni waits for the commit's block before it reveals: mine it once the journal says the commit is out
    const running = ni(home, ['name', 'register', name, '--yes']);
    const committed = async () => (await journal.entries(join(home, 'journal')))
      .some((e) => e.kind === 'name' && e.state === 'committed');
    await until(committed, 'the name commit');
    const commitHeight = await mine();
    const reg = (await running).json;
    // (other tests may mine on this chain too, so the commit's block is ours or an earlier one)
    assert.ok(reg.commitHeight <= commitHeight);
    assert.equal(reg.finalHeight, reg.commitHeight + NAME_COMMIT.maxAge);
    await mine();
    const revealed = await ord.inscription(reg.registration);
    assert.ok(revealed.height > reg.commitHeight && revealed.height <= reg.finalHeight, 'revealed in the window');
    await synced();
    const again = await ni(faucetHome, ['name', 'register', name.toUpperCase(), '--yes'], { ok: [1] });
    assert.match(again.json.error, /is taken/);
    const set = (await ni(home, ['name', 'set', name, '--site', dir, '--record', `ltc=${me}`, '--yes'])).json;
    assert.equal(set.registration, reg.registration);
    assert.equal(set.site, site.root);
    await mine();
    assert.deepEqual((await ord.inscription(set.set)).parents, [reg.registration]);
    await synced();
    const shown = (await ni(home, ['name', 'show', name])).json;
    assert.equal(shown.registration.id, reg.registration);
    // inscriptions go to the wallet's inscription address, apart from its coins
    const inscriptions = (await watchKeystore(join(home, 'wallet.json'), 'regtest')).receive(1).address;
    assert.equal(shown.registration.owner, inscriptions);
    assert.equal(shown.set.site, site.root);
    assert.deepEqual(shown.set.records, { ltc: me });
  });

  check('version 2: only the changed file is inscribed; a third publish waits for the block', async () => {
    const about = join(dir, 'about.html');
    await writeFile(about, (await readFile(about, 'utf8')).replace('</body>', '<p>Version 2!</p></body>'));
    v2 = (await ni(home, ['site', 'publish', dir, '-m', 'second', '--yes'])).json;
    assert.notEqual(v2.files['about.html'], site.files['about.html']);
    for (const p of Object.keys(site.files)) if (p !== 'about.html') assert.equal(v2.files[p], site.files[p]);
    const early = await ni(home, ['site', 'publish', dir, '--yes'], { ok: [1] });
    assert.match(early.json.error, /isn't in a block yet/);
    await mine();
    const log = (await ni(home, ['site', 'log', dir])).json.versions;
    assert.deepEqual(log.map((v) => [v.number, v.id, v.message]),
      [[1, site.commit, 'first'], [2, v2.commit, 'second']]);
  });

  check('the gateway serves the site under its name: HEAD, @1, and a 301 to the folder', async () => {
    await synced();
    const file = async (path) => {
      const res = await fetch(`${indexerUrl}/ni/${path}`, { redirect: 'manual' });
      return { status: res.status, location: res.headers.get('location'), text: await res.text() };
    };
    const onChain = async (id) => new TextDecoder().decode((await ord.content(id)).bytes);
    assert.equal((await file(`${name}/about.html`)).text, await onChain(v2.files['about.html']));
    assert.equal((await file(`${name}@1/about.html`)).text, await onChain(site.files['about.html']));
    assert.equal((await file(`${name}/`)).text, await onChain(v2.files['index.html']));
    assert.equal((await file(`${site.root}/css/style.css`)).text, await onChain(v2.files['css/style.css']));
    const bare = await file(name);
    assert.equal(bare.status, 301);
    assert.equal(bare.location, `/ni/${name}/`);
    assert.equal((await file(`${name}/nope.html`)).status, 404);
  });

  check('ring create and update', async () => {
    ring = (await ni(home, ['ring', 'create', 'E2E', 'Ring', '--member', name, '--yes'])).json;
    await mine();
    const update = (await ni(home, ['ring', 'update', ring.ring, '--title', 'E2E Ring', '--member', name,
      '--member', site.root, '--yes'])).json;
    await mine();
    assert.deepEqual((await ord.inscription(update.update)).parents, [ring.ring]);
    await synced();
    const shown = (await ni(home, ['ring', 'show', ring.ring])).json;
    assert.equal(shown.title, 'E2E Ring');
    // the ring's own list (`members` are the sites that list it back, none here)
    assert.deepEqual(shown.sites.map((s) => s.member), [name, site.root]);
  });

  check('wallet recover: --rebroadcast sends a lost reveal; a name waits out its window, then is swept', async () => {
    const wallet = await openKeystore(join(home, 'wallet.json'), PASSPHRASE, 'regtest');
    // the coins are at the change addresses ni's spends used (addresses.json)
    const change = JSON.parse(await readFile(join(home, 'addresses.json'), 'utf8')).regtest;
    const ctx = { wallet, ord, rpc, network: 'regtest', feeRate: 1, addresses: walletAddresses(wallet, change).watched };
    // Commits sent without their reveals, as if ni had crashed between them. 'late' is a name: its reveal only
    // counts within NAME_COMMIT.maxAge blocks of its commit
    const stuck = [];
    let funding = await utxos(ctx);
    for (const label of ['lost', 'swept', 'late']) {
      const { contentType, body } = encodeOp(nameOp(`${label}-${name}`));
      const plan = planInscribe({ network: 'regtest', feeRate: 1, recoveryPubkey: wallet.recoveryPubkey,
        funding: { utxos: funding, changeAddress: wallet.change(0).address },
        outputs: [{ address: wallet.receive(0).address, inscriptions: [{ contentType, body }] }] });
      const hex = signPlan(plan, wallet);
      await rpc.sendRawTransaction(hex.commitHex);
      await journal.record(join(home, 'journal'), { kind: 'name', network: 'regtest',
        commit: { txid: plan.commit.txid, vout: 0, value: plan.commit.value, address: plan.commit.address,
          tree: plan.commit.tree },
        reveal: { txid: plan.reveal.txid }, ids: plan.ids, ...(label === 'late' ? { window: NAME_COMMIT } : {}),
        hex: { commit: hex.commitHex, reveal: label === 'swept' ? undefined : hex.revealHex } });
      const spent = new Set(plan.commit.inputs.map((u) => `${u.txid}:${u.vout}`));
      funding = [...funding.filter((u) => !spent.has(`${u.txid}:${u.vout}`)), plan.commit.change];
      stuck.push(plan);
    }
    await mine();
    // In its window, the name is left alone: it could still be revealed
    const early = (await ni(home, ['wallet', 'recover', '--dry-run'])).json;
    assert.deepEqual(early.commits, [stuck[0].commit.txid, stuck[1].commit.txid]);
    assert.deepEqual(early.pending, [stuck[2].commit.txid]);
    // Past it (commit + maxAge blocks), its reveal is never sent: it is swept
    await mine(NAME_COMMIT.maxAge);
    const out = (await ni(home, ['wallet', 'recover', '--rebroadcast', '--yes'])).json;
    assert.deepEqual(out.resent, [stuck[0].reveal.txid]);
    assert.deepEqual(out.commits, [stuck[1].commit.txid, stuck[2].commit.txid]);
    assert.deepEqual(out.pending, []);
    await mine();
    assert.equal(await rpc.getTxOut(stuck[1].commit.txid, 0), null);
    assert.equal(await rpc.getTxOut(stuck[2].commit.txid, 0), null);
    assert.ok(await ord.inscription(stuck[0].ids[0]), 'the rebroadcast reveal is indexed');
    const nothing = (await ni(home, ['wallet', 'recover', '--yes'])).json;
    assert.deepEqual(nothing.recovered, []);
  });

  check('send everything back: no spendable coins left, the inscriptions stay', async () => {
    const before = (await ni(home, ['wallet', 'balance'])).json;
    const sent = (await ni(home, ['wallet', 'send', faucet, 'all', '--yes'])).json;
    assert.equal(sent.total, before.spendable);
    await mine();
    const after = (await ni(home, ['wallet', 'balance'])).json;
    assert.equal(after.spendable, 0);
    assert.ok(after.inscriptions.includes(site.root) && after.inscriptions.includes(v2.commit));
  });

  test('summary', async () => {
    for (const [verdict, what] of results) console.log(`${verdict}  ${what}`);
    // For a look afterwards (screenshots, a browser): what this run published
    if (process.env.NI_E2E_OUT && site) {
      await writeFile(process.env.NI_E2E_OUT, JSON.stringify({ name, root: site.root, v1: site.commit,
        v2: v2?.commit, ring: ring?.ring }, null, 2));
    }
  });
});
