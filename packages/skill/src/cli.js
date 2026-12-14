// ni — The New Internet from the command line: a wallet, sites with versions, names and webrings on Litecoin.
//
// Every command that spends first shows what it will inscribe or send and what that costs, then needs --yes (or a
// "y" at a terminal); --dry-run only shows it. --json prints one JSON object, for agents. The recovery phrase is
// never printed, except by `ni wallet backup` to a person at a terminal. Coins come in at receive(0), inscriptions go
// to receive(1), and each spend's change to a change address of its own (ni-wallet's addresses.js, as the Rust ni
// does it, in the same addresses.json).

import { parseArgs } from 'node:util';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import {
  generateMnemonic, makeOrd, makeRpc, makeEsplora, utxos, createSite, publishVersion, registerName, setName,
  createRing, updateRing, broadcast, broadcastRegistration, planSend, signSend,
  planRecovery, signRecovery, commitStatus, walletAddresses, usedChange, seenChange, changeIndex, GAP,
} from 'ni-wallet';
import { isInscriptionId, normalizeName, fetchVersions } from 'ni-protocol';
import { loadConfig, setConfig, rpcLogin, readJson, writeJson, KEYS } from './config.js';
import { createKeystore, keystoreExists, keystoreInfo, openKeystore, revealMnemonic, watchKeystore } from
  './keystore.js';
import * as journal from './journal.js';
import { readSiteDir, readState, writeState, FLOPPY } from './sitedir.js';
import { parseLtc, formatLtc, formatLit, formatBytes } from './format.js';

export const USAGE = `ni — sites, names and webrings on Litecoin (The New Internet)

  ni status                                       network, servers, heights, wallet address
  ni config [set <key> <value>]                   ${KEYS.join(', ')}
  ni wallet create [--words 12|24]                new encrypted wallet (passphrase: NI_PASSPHRASE or a prompt)
  ni wallet import                                from a recovery phrase on stdin
  ni wallet address | balance                     receive address; spendable LTC and inscriptions held
  ni wallet send <address> <LTC|all>              pay from spendable coins (never from inscriptions)
  ni wallet recover [--rebroadcast]               sweep back commits whose reveal never confirmed
  ni wallet backup                                show the recovery phrase (a terminal only)
  ni site init <dir> [--template home]            a starter home page
  ni site publish <dir> [--root <id>] [-m <msg>] [--ring <id>]…
                                                  the first run inscribes the root; later runs a new version
  ni site log <dir|root>                          every version
  ni name register <name>                         claim a name (any TLD: alice.ltc, bob.com); waits a block
  ni name set <name> --site <dir|root> [--record key=value]…
  ni name show <name>                             (needs an indexer)
  ni ring create <title> --member <name|root>…
  ni ring update <ring> --title <title> --member <name|root>…
  ni ring show <ring>                             (needs an indexer)

  Spending commands: --yes to go ahead, --dry-run to only show the plan, --fee-rate <litoshis/vB>.
  Everywhere: --json, --network mainnet|testnet|regtest|playground, --home <dir> (default ~/.ni, or NI_HOME).`;

const OPTIONS = {
  json: { type: 'boolean' },
  yes: { type: 'boolean', short: 'y' },
  'dry-run': { type: 'boolean' },
  'fee-rate': { type: 'string' },
  network: { type: 'string' },
  home: { type: 'string' },
  root: { type: 'string' },
  message: { type: 'string', short: 'm' },
  ring: { type: 'string', multiple: true },
  site: { type: 'string' },
  record: { type: 'string', multiple: true },
  registration: { type: 'string' },
  member: { type: 'string', multiple: true },
  title: { type: 'string' },
  template: { type: 'string' },
  force: { type: 'boolean' },
  words: { type: 'string' },
  rebroadcast: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
};

class CliError extends Error {
  constructor(message, { exitCode = 1, details } = {}) {
    super(message);
    this.exitCode = exitCode;
    this.details = details;
  }
}

const usageError = (text) => new CliError(`${text}\n\n${USAGE}`);

// --- input and output ---

function ask(question, { hidden = false } = {}) {
  return new Promise((done) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    // Echo the question, not the typing
    if (hidden) rl._writeToOutput = (s) => (s.includes(question) ? rl.output.write(question) : undefined);
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      done(answer);
    });
  });
}

async function readAll(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

/** The real terminal; tests pass their own. */
export function processIo() {
  return {
    env: process.env,
    interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
    ask,
    stdin: () => readAll(process.stdin),
  };
}

async function passphrase(io) {
  if (io.env.NI_PASSPHRASE) return io.env.NI_PASSPHRASE;
  if (!io.interactive) throw new CliError('Set NI_PASSPHRASE, or run ni in a terminal to type the passphrase');
  return io.ask('Wallet passphrase: ', { hidden: true });
}

async function newPassphrase(io) {
  if (io.env.NI_PASSPHRASE) return io.env.NI_PASSPHRASE;
  if (!io.interactive) throw new CliError('Set NI_PASSPHRASE, or run ni in a terminal to choose a passphrase');
  const first = await io.ask('New passphrase (8+ characters): ', { hidden: true });
  if (first !== await io.ask('Again: ', { hidden: true })) throw new CliError('The passphrases differ');
  return first;
}

// Shows what a spending command will do, then asks; --yes skips the question, and without a terminal the command
// stops with exit code 2 and the summary, for an agent to show the user before running it again with --yes
async function confirm(io, flags, summary) {
  if (!flags.json) summary.forEach((line) => io.out(line));
  if (flags.yes) return;
  if (io.interactive && !flags.json) {
    if (/^y(es)?$/i.test((await io.ask('Go ahead? [y/N] ')).trim())) return;
    throw new CliError('Cancelled; nothing was sent');
  }
  throw new CliError('Not sent: show this to the user, and run the command again with --yes if they agree',
    { exitCode: 2, details: { summary } });
}

// --- servers ---

async function servers(cfg) {
  if (!cfg.ord) {
    throw new CliError(`No ord server for ${cfg.network}: ni config set ord <url> (one with --index-addresses and ` +
      '--index-runes, like a New Internet mirror)');
  }
  const ord = makeOrd(cfg.ord);
  const rpc = cfg.rpc ? makeRpc(cfg.rpc, (await rpcLogin(cfg)) ?? {}) : null;
  const esplora = cfg.esplora ? makeEsplora(cfg.esplora) : null;
  return { ord, rpc, sender: rpc ?? esplora, esplora };
}

async function feeRateFor(cfg, flags, { rpc, esplora }) {
  if (flags['fee-rate'] !== undefined) {
    const n = Number(flags['fee-rate']);
    if (!Number.isFinite(n) || n < 1 || n > 1000) throw new CliError('--fee-rate must be 1 to 1000 litoshis/vB');
    return n;
  }
  if (cfg.feeRate) return cfg.feeRate;
  const estimate = rpc ? (await rpc.estimateSmartFee(6))?.litPerVb : esplora ? await esplora.feeRate() : null;
  return Math.min(1000, Math.max(1, Math.ceil(estimate ?? 1)));
}

// --- the wallet's addresses: the change addresses spends used, per network, in addresses.json ---

async function changeOf(cfg) {
  return (await readJson(cfg.files.addresses, {}))[cfg.network];
}

async function saveChange(cfg, change) {
  const all = await readJson(cfg.files.addresses, {});
  if (JSON.stringify(all[cfg.network]) === JSON.stringify(change)) return;
  await mkdir(cfg.home, { recursive: true, mode: 0o700 });
  await writeJson(cfg.files.addresses, { ...all, [cfg.network]: change });
}

// A wallet new to this home finds its change addresses that hold coins among the first GAP, once
async function discoverChange(cfg, wallet, ord) {
  const known = await changeOf(cfg);
  if (known) return known;
  let change = { change: 0, live: [] };
  for (let i = 0; i < GAP; i++) {
    const address = wallet.change(i).address;
    const listed = (await ord.outputs(address, 'any')) ?? [];
    if (listed.some((o) => o.indexed && !o.spent && o.address === address)) change = usedChange(change, i);
  }
  await saveChange(cfg, change);
  return change;
}

// A plan's change addresses are used once it is signed: the next spend's change goes past them
async function usedChangeOf(cfg, ctx, addresses) {
  let change = (await changeOf(cfg)) ?? { change: 0, live: [] };
  for (const address of addresses.filter(Boolean)) {
    const index = changeIndex(ctx.wallet, address, change.change + 1);
    if (index !== null) change = usedChange(change, index);
  }
  await saveChange(cfg, change);
}

// Everything a spending command needs: the servers, the open wallet, the fee rate, and where inscriptions and change
// go
async function connect(io, cfg, flags) {
  const s = await servers(cfg);
  if (!s.sender) {
    throw new CliError(`Nothing to send with on ${cfg.network}: ni config set rpc <url> (a node), or esplora <url>`);
  }
  const wallet = await openKeystore(cfg.files.keystore, await passphrase(io), cfg.chain);
  const a = walletAddresses(wallet, await discoverChange(cfg, wallet, s.ord));
  const ctx = { wallet, ord: s.ord, network: cfg.chain, feeRate: await feeRateFor(cfg, flags, s), sender: s.sender,
    address: a.inscriptions, changeAddress: a.change, addresses: a.watched };
  // utxos() asks the node about mempool spends and young coinbases; without a node it trusts ord
  if (s.rpc) ctx.rpc = s.rpc;
  return ctx;
}

async function indexer(cfg, path) {
  if (!cfg.indexer) throw new CliError(`No indexer for ${cfg.network}: ni config set indexer <url of a mirror>`);
  const res = await fetch(`${cfg.indexer}${path}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new CliError(`${cfg.indexer}${path}: HTTP ${res.status}`);
  return res.json();
}

// --- sending ---

const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));

// Journal first (so a crash can't lose a signed commit), then the node, then the journal again
async function sendFlow(ctx, cfg, kind, flow) {
  const { plan, hex } = flow;
  await recordFlow(cfg, kind, flow);
  await usedChangeOf(cfg, ctx, [plan.commit.change?.address]);
  const sent = await broadcast({ rpc: ctx.sender }, hex);
  await journal.update(cfg.files.journal, plan.commit.txid, { state: 'sent' });
  return sent;
}

// A flow with a reveal window (a name) is journaled with it, so `ni wallet recover` knows when its reveal still counts
function recordFlow(cfg, kind, { plan, hex, window }) {
  return journal.record(cfg.files.journal, {
    kind,
    network: cfg.network,
    commit: pick(plan.commit, ['txid', 'vout', 'value', 'address', 'tree']),
    reveal: { txid: plan.reveal.txid },
    ids: plan.ids,
    ...(window ? { window } : {}),
    hex: { commit: hex.commitHex, reveal: hex.revealHex },
  });
}


// A name (ni-wallet's broadcastRegistration): the commit, then its reveal at once. The journal says 'committed' in
// between, so a stopped ni can be resumed or swept by `ni wallet recover`.
async function sendRegistration(io, ctx, cfg, reg) {
  const id = reg.plan.commit.txid;
  await recordFlow(cfg, 'name', reg);
  await usedChangeOf(cfg, ctx, [reg.plan.commit.change?.address]);
  const sent = await broadcastRegistration({ rpc: ctx.sender }, reg.hex, {
    onCommit: async () => {
      await journal.update(cfg.files.journal, id, { state: 'committed' });
    },
  });
  await journal.update(cfg.files.journal, id, { state: 'sent' });
  return sent;
}

async function sendOne(ctx, txHex) {
  const verdict = await ctx.sender.testMempoolAccept(txHex);
  if (!verdict?.allowed) throw new CliError(`The node refuses it: ${verdict?.['reject-reason'] ?? 'unknown'}`);
  return ctx.sender.sendRawTransaction(txHex);
}

const sum = (plans, f) => plans.reduce((n, p) => n + f(p), 0);

// A tip is ni-wallet's ctx.tip, which ni never sets; a plan that has one shows it on its own line
function costLines(ctx, plans) {
  const fees = sum(plans, (p) => p.fees);
  const postage = sum(plans, (p) => p.postage);
  const tip = sum(plans, (p) => p.tip?.value ?? 0);
  const total = sum(plans, (p) => p.total);
  const vsize = sum(plans, (p) => p.commit.vsize + p.reveal.vsize);
  return [
    `  fees      ${formatLit(fees)} litoshis (${formatLit(vsize)} vB at ${ctx.feeRate} lit/vB)`,
    `  postage   ${formatLit(postage)} litoshis (stays in the outputs that hold your inscriptions)`,
    ...(tip ? [`  tip       ${formatLit(tip)} litoshis (a gift to The New Internet)`] : []),
    `  total     ${formatLit(total)} litoshis = ${formatLtc(total)} LTC`,
  ];
}

const costJson = (ctx, plans) => {
  const tip = sum(plans, (p) => p.tip?.value ?? 0);
  return { feeRate: ctx.feeRate, fees: sum(plans, (p) => p.fees), postage: sum(plans, (p) => p.postage),
    ...(tip ? { tip } : {}), total: sum(plans, (p) => p.total) };
};

// Funding for a second flow in the same block: what the first doesn't spend, plus its change
async function fundingAfter(ctx, plan) {
  const spent = new Set(plan.commit.inputs.map((u) => `${u.txid}:${u.vout}`));
  const rest = (await utxos(ctx)).filter((u) => !spent.has(`${u.txid}:${u.vout}`));
  return plan.commit.change ? [...rest, plan.commit.change] : rest;
}

// --- commands ---

async function cmdStatus({ cfg }) {
  const s = cfg.ord ? await servers(cfg) : {};
  const status = { network: cfg.network, home: cfg.home, ord: cfg.ord, rpc: cfg.rpc, indexer: cfg.indexer };
  const tryIt = async (fn) => {
    try {
      return await fn();
    } catch (err) {
      return `error: ${err.message}`;
    }
  };
  if (s.ord) status.ordHeight = await tryIt(() => s.ord.blockheight());
  if (s.rpc) status.nodeHeight = await tryIt(() => s.rpc.getBlockCount());
  if (cfg.indexer) status.indexerHeight = await tryIt(async () => (await indexer(cfg, '/ni/api/status'))?.height);
  if (await keystoreExists(cfg.files.keystore)) {
    status.address = (await keystoreInfo(cfg.files.keystore)).addresses[cfg.chain];
  }
  const lines = Object.entries(status).map(([k, v]) => `${k.padEnd(14)}${v ?? '-'}`);
  return { lines, json: status };
}

async function cmdConfig({ cfg, args }) {
  const [verb, key, value] = args;
  if (verb === 'set') {
    if (!key) throw usageError('ni config set <key> <value>');
    await setConfig(cfg, key, value ?? null);
    return { lines: [`${key} = ${value ?? '(cleared)'}`], json: { [key]: value ?? null } };
  }
  if (verb !== undefined && verb !== 'show') throw usageError(`Unknown: ni config ${verb}`);
  const shown = { home: cfg.home, network: cfg.network, ...pick(cfg, KEYS.slice(1)),
    rpcLogin: cfg.rpcAuth ? (cfg.rpcAuth.cookie ? `cookie ${cfg.rpcAuth.cookie}` : 'NI_RPC_USER/NI_RPC_PASS') : null };
  return { lines: Object.entries(shown).map(([k, v]) => `${k.padEnd(10)}${v ?? '-'}`), json: shown };
}

async function walletCreated(cfg, created) {
  return {
    lines: [
      `Wallet created: ${cfg.files.keystore} (encrypted with your passphrase)`,
      `Address on ${cfg.network}: ${created.addresses[cfg.chain]}`,
      'Back up its recovery phrase now: run `ni wallet backup` yourself, in a terminal, and write the words down.',
      'Anyone with the phrase can spend this wallet. ni never prints it anywhere else.',
    ],
    json: { keystore: cfg.files.keystore, network: cfg.network, address: created.addresses[cfg.chain] },
  };
}

async function cmdWalletCreate({ io, cfg, flags }) {
  const words = Number(flags.words ?? 12);
  if (words !== 12 && words !== 24) throw new CliError('--words must be 12 or 24');
  if (await keystoreExists(cfg.files.keystore)) throw new CliError(`A wallet already exists: ${cfg.files.keystore}`);
  const pass = await newPassphrase(io);
  return walletCreated(cfg, await createKeystore(cfg.files.keystore, generateMnemonic(words === 24 ? 256 : 128), pass));
}

async function cmdWalletImport({ io, cfg }) {
  if (await keystoreExists(cfg.files.keystore)) throw new CliError(`A wallet already exists: ${cfg.files.keystore}`);
  const phrase = io.interactive ? await io.ask('Recovery phrase: ', { hidden: true }) : await io.stdin();
  const pass = await newPassphrase(io);
  return walletCreated(cfg, await createKeystore(cfg.files.keystore, phrase, pass));
}

async function cmdWalletAddress({ cfg }) {
  const { addresses } = await keystoreInfo(cfg.files.keystore);
  return { lines: [addresses[cfg.chain]], json: { network: cfg.network, address: addresses[cfg.chain] } };
}

async function cmdWalletBalance({ cfg }) {
  const info = await keystoreInfo(cfg.files.keystore);
  const { ord, rpc } = await servers(cfg);
  // every address of the wallet worth looking at, from its public key; an older keystore without one: its first two
  const watch = await watchKeystore(cfg.files.keystore, cfg.chain);
  const change = watch ? await discoverChange(cfg, watch, ord) : null;
  const addresses = watch ? walletAddresses(watch, change).watched
    : [info.addresses[cfg.chain], info.change[cfg.chain]];
  let spendable = 0;
  let pending = 0;
  const inscriptions = [];
  const holding = new Set();
  for (const address of addresses) {
    for (const o of (await ord.outputs(address, 'cardinal')) ?? []) {
      if (!o.indexed || o.spent || o.inscriptions?.length || Object.keys(o.runes ?? {}).length) continue;
      const [txid, vout] = o.outpoint.split(':');
      const live = rpc ? await rpc.getTxOut(txid, Number(vout)) : true;
      if (!live) continue;
      if (live.coinbase && live.confirmations < 100) pending += o.value;
      else spendable += o.value;
      holding.add(address);
    }
    for (const o of (await ord.outputs(address, 'inscribed')) ?? []) {
      inscriptions.push(...(o.inscriptions ?? []));
      holding.add(address);
    }
  }
  // the older change addresses holding nothing any more are let go
  if (watch) {
    const indices = [...holding].map((a) => changeIndex(watch, a, change.change + 1)).filter((i) => i !== null);
    await saveChange(cfg, seenChange(change, indices));
  }
  return {
    lines: [
      `spendable     ${formatLtc(spendable)} LTC`,
      ...(pending ? [`maturing      ${formatLtc(pending)} LTC (mined coins wait 100 blocks)`] : []),
      `inscriptions  ${inscriptions.length}`,
    ],
    json: { network: cfg.network, spendable, maturing: pending, inscriptions },
  };
}

async function cmdWalletSend({ io, cfg, flags, args }) {
  const [to, amountText] = args;
  if (!to || !amountText) throw usageError('ni wallet send <address> <LTC|all>');
  const amount = amountText === 'all' ? 'all' : parseLtc(amountText);
  const ctx = await connect(io, cfg, flags);
  const plan = planSend({ network: cfg.chain, feeRate: ctx.feeRate, to, amount,
    funding: { utxos: await utxos(ctx), changeAddress: ctx.changeAddress } });
  const summary = [
    `Send ${formatLtc(plan.amount)} LTC to ${to}`,
    `  fee       ${formatLit(plan.fee)} litoshis (${plan.vsize} vB at ${ctx.feeRate} lit/vB)`,
    `  total     ${formatLtc(plan.total)} LTC${plan.change ? `, change ${formatLtc(plan.change.value)} back` : ''}`,
  ];
  const json = { to, amount: plan.amount, fee: plan.fee, total: plan.total, txid: plan.txid };
  if (flags['dry-run']) return { lines: summary, json: { dryRun: true, summary, ...json } };
  await confirm(io, flags, summary);
  const signed = signSend(plan, ctx.wallet);
  await journal.record(cfg.files.journal, { kind: 'send', network: cfg.network, txid: plan.txid,
    hex: { tx: signed.hex } });
  await usedChangeOf(cfg, ctx, [plan.change?.address]);
  await sendOne(ctx, signed.hex);
  await journal.update(cfg.files.journal, plan.txid, { state: 'sent' });
  return { lines: [`Sent: ${plan.txid}`], json };
}

async function cmdWalletRecover({ io, cfg, flags }) {
  const ctx = await connect(io, cfg, flags);
  if (!ctx.rpc) throw new CliError('ni wallet recover needs a node (ni config set rpc <url>) to see what is stuck');
  const stuck = [];
  const resent = [];
  for (const e of await journal.entries(cfg.files.journal)) {
    if (e.network !== cfg.network || !e.commit || e.state === 'recovered') continue;
    // Spent (in a block or the mempool): the reveal went through. Unknown: never sent, nothing to recover
    const status = await commitStatus(ctx.rpc, e.commit);
    if (!status) continue;
    if (flags.rebroadcast && e.hex?.reveal) {
      try {
        await sendOne(ctx, e.hex.reveal);
        resent.push(e.reveal.txid);
        continue;
      } catch {
        // the reveal can't go through any more (its parent moved, …): sweep it
      }
    }
    stuck.push(e);
  }
  if (!stuck.length) {
    const lines = resent.map((t) => `Sent the reveal again: ${t}`);
    if (!lines.length) lines.push('Nothing to recover: every commit in the journal was revealed or swept.');
    return { lines, json: { resent, recovered: [] } };
  }
  const to = ctx.changeAddress;
  const plan = planRecovery({ network: cfg.chain, feeRate: ctx.feeRate, commits: stuck.map((e) => e.commit), to });
  const summary = [
    `Recover ${stuck.length} commit output${stuck.length > 1 ? 's' : ''} whose reveal never confirmed`,
    ...stuck.map((e) => `  ${e.kind.padEnd(8)}  ${e.commit.txid}:${e.commit.vout}  ` +
      `${formatLit(e.commit.value)} litoshis`),
    `  fee       ${formatLit(plan.fee)} litoshis; ${formatLtc(plan.amount)} LTC back to ${to}`,
    '  The inscriptions in them will not happen; publish again afterwards if you still want them.',
  ];
  const json = { commits: stuck.map((e) => e.commit.txid), amount: plan.amount, fee: plan.fee, txid: plan.txid,
    resent };
  if (flags['dry-run']) return { lines: summary, json: { dryRun: true, summary, ...json } };
  await confirm(io, flags, summary);
  const signed = signRecovery(plan, ctx.wallet);
  await journal.record(cfg.files.journal, { kind: 'recover', network: cfg.network, txid: plan.txid,
    hex: { tx: signed.hex } });
  await usedChangeOf(cfg, ctx, [to]);
  await sendOne(ctx, signed.hex);
  await journal.update(cfg.files.journal, plan.txid, { state: 'sent' });
  for (const e of stuck) await journal.update(cfg.files.journal, e.id, { state: 'recovered', recoveredBy: plan.txid });
  return { lines: [`Recovered: ${plan.txid}`], json };
}

async function cmdWalletBackup({ io, cfg, flags }) {
  if (flags.json || !io.interactive) {
    throw new CliError('ni wallet backup only shows the phrase to a person at a terminal, never to a pipe or an agent');
  }
  const words = (await revealMnemonic(cfg.files.keystore, await passphrase(io))).split(' ');
  io.out('Your recovery phrase. Write it on paper, keep it offline, and never type it into a website or a chat:');
  io.out('');
  for (let i = 0; i < words.length; i += 4) {
    io.out(words.slice(i, i + 4).map((w, j) => `${String(i + j + 1).padStart(2)}. ${w.padEnd(10)}`).join(' '));
  }
  io.out('');
  return { lines: [], json: {} };
}

async function sites() {
  try {
    return await import('ni-sites');
  } catch (err) {
    throw new CliError(`ni-sites is missing (npm install in packages/skill): ${err.message}`);
  }
}

async function cmdSiteInit({ cfg, flags, args }) {
  const [dir] = args;
  if (!dir) throw usageError('ni site init <dir>');
  const files = await (await sites()).loadTemplate(flags.template ?? 'home');
  let existing = [];
  try {
    existing = (await readdir(dir)).filter((n) => !n.startsWith('.'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  if (existing.length && !flags.force) throw new CliError(`${dir} isn't empty (--force writes over it)`);
  for (const [path, { body }] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), body);
  }
  const paths = Object.keys(files);
  return {
    lines: [`Wrote ${paths.length} files to ${dir}: ${paths.join(', ')}`, `Edit them, then: ni site publish ${dir}`],
    json: { dir: resolve(dir), files: paths, network: cfg.network },
  };
}

function versionLines(dir, v) {
  const list = (paths) => paths.join(', ') || '-';
  return [
    `  new       ${list([...v.added, ...v.changed].filter((p) => !v.reused.includes(p)))}`,
    ...(v.reused.length ? [`  reused    ${list(v.reused)} (already on-chain)`] : []),
    ...(v.removed.length ? [`  removed   ${list(v.removed)}`] : []),
    `  inscribe  ${v.inscriptions.length} inscription${v.inscriptions.length > 1 ? 's' : ''} ` +
      `(${formatBytes(v.bytes)}), the commit included`,
  ];
}

async function cmdSitePublish({ io, cfg, flags, args }) {
  const dir = args[0];
  if (!dir) throw usageError('ni site publish <dir>');
  const { files, bytes } = await readSiteDir(dir);
  const state = await readState(dir);
  if (state.network && state.network !== cfg.network && !flags.root) {
    throw new CliError(`${dir} was published on ${state.network}, not ${cfg.network} (--root to publish anyway)`);
  }
  let rootId = flags.root ?? (state.network === cfg.network ? state.root : null) ?? null;
  if (rootId && !isInscriptionId(rootId)) throw new CliError(`--root ${rootId} is not an inscription id`);
  const ctx = await connect(io, cfg, flags);
  // A version still waiting for its block would be published over again on top of the old HEAD
  if (rootId && state.pending && rootId === state.root && !(await ctx.ord.inscription(state.pending.commit))) {
    throw new CliError(`The last version (${state.pending.commit}) isn't in a block yet; publish again after the ` +
      'next block (Litecoin makes one every 2.5 minutes, on average)');
  }
  const message = flags.message;
  const rings = flags.ring;
  const flows = [];
  let summary;
  if (!rootId) {
    const site = await createSite(ctx, { html: (await sites()).routerHtml() });
    const v1 = await publishVersion(ctx, { rootId: site.rootId, root: site.location, head: null, files, message,
      rings, funding: await fundingAfter(ctx, site.plan) });
    flows.push(['site', site], ['version', v1]);
    rootId = site.rootId;
    summary = [`Publish ${dir} as a new site: a root (the router page, ${site.rootId}) and version 1`,
      ...versionLines(dir, v1.version)];
  } else {
    const v = await publishVersion(ctx, { rootId, files, message, rings });
    flows.push(['version', v]);
    summary = [`Publish ${dir} as the next version of ${rootId}`, ...versionLines(dir, v.version)];
  }
  if (bytes > FLOPPY) summary.push(`  note      ${formatBytes(bytes)} is more than a floppy (1.44 MB)`);
  summary.push(...costLines(ctx, flows.map(([, f]) => f.plan)));
  const last = flows.at(-1)[1];
  const json = { root: rootId, commit: last.commitId, files: last.ids, ...costJson(ctx, flows.map(([, f]) => f.plan)) };
  if (flags['dry-run']) return { lines: summary, json: { dryRun: true, summary, ...json } };
  await confirm(io, flags, summary);

  for (const [kind, flow] of flows) await sendFlow(ctx, cfg, kind, flow);
  await writeState(dir, { network: cfg.network, root: rootId, commit: last.commitId, files: last.ids,
    pending: { commit: last.commitId, reveal: last.plan.reveal.txid } });
  const urls = [`${cfg.ord}/content/${rootId}`, ...(cfg.indexer ? [`${cfg.indexer}/ni/${rootId}/`] : [])];
  return {
    lines: [`Published. Site root: ${rootId}`, `  version   ${last.commitId}`,
      ...urls.map((u) => `  open      ${u}`), '  It shows once the next block is mined.'],
    json: { ...json, urls },
  };
}

async function siteRoot(cfg, arg, what) {
  if (!arg) throw usageError(`${what}: which site? (a folder published with ni, or a root inscription id)`);
  if (isInscriptionId(arg)) return arg;
  const state = await readState(arg);
  if (!state.root) throw new CliError(`${arg} is not a site root id or a published site folder`);
  if (state.network !== cfg.network) throw new CliError(`${arg} was published on ${state.network}`);
  return state.root;
}

async function cmdSiteLog({ cfg, args }) {
  const root = await siteRoot(cfg, args[0], 'ni site log');
  const { ord } = await servers(cfg);
  const versions = await fetchVersions(root, { base: ord.base });
  const lines = versions.length
    ? versions.map((v) => `v${String(v.number).padEnd(4)} ${v.id}  block ${v.height}  ` +
      `${Object.keys(v.op.tree).length} files${v.op.message ? `  "${v.op.message}"` : ''}`)
    : ['No versions yet.'];
  return { lines, json: { root, versions: versions.map((v) => ({ id: v.id, number: v.number, height: v.height,
    message: v.op.message ?? null, files: Object.keys(v.op.tree).length })) } };
}

function nameArg(arg) {
  const name = normalizeName(arg ?? '');
  if (!name) throw new CliError(`"${arg ?? ''}" is not a name: label.tld, like alice.ltc (PROTOCOL.md, name)`);
  return name;
}

async function cmdNameRegister({ io, cfg, flags, args }) {
  const name = nameArg(args[0]);
  const summary = [`Register ${name}`];
  if (cfg.indexer) {
    const taken = await indexer(cfg, `/ni/api/name/${encodeURIComponent(name)}`);
    if (taken?.registration) {
      throw new CliError(`${name} is taken (registration ${taken.registration.id}); the first one counts`);
    }
    summary.push('  free      according to the indexer at ' + cfg.indexer);
  } else {
    summary.push('  free?     unknown: no indexer configured (ni config set indexer <url>); only the first counts');
  }
  const ctx = await connect(io, cfg, flags);
  const reg = await registerName(ctx, { name });
  summary.push('  yours     once it is in a block, unless someone inscribed the name first',
    ...costLines(ctx, [reg.plan]));
  const json = { name, registration: reg.registrationId, ...costJson(ctx, [reg.plan]) };
  if (flags['dry-run']) return { lines: summary, json: { dryRun: true, summary, ...json } };
  await confirm(io, flags, summary);
  await sendRegistration(io, ctx, cfg, reg);
  const names = await readJson(cfg.files.names, {});
  names[cfg.network] = { ...names[cfg.network], [name]: { registration: reg.registrationId } };
  await writeJson(cfg.files.names, names);
  return {
    lines: [`Claimed ${name}: ${reg.registrationId}`,
      '  yours once it is in a block, unless someone inscribed the name first',
      `  Point it at a site: ni name set ${name} --site <dir|root>`],
    json,
  };
}

async function registrationOf(cfg, flags, name) {
  if (flags.registration) {
    if (!isInscriptionId(flags.registration)) throw new CliError('--registration must be an inscription id');
    return flags.registration;
  }
  const mine = (await readJson(cfg.files.names, {}))[cfg.network]?.[name]?.registration;
  if (mine) return mine;
  const found = cfg.indexer ? await indexer(cfg, `/ni/api/name/${encodeURIComponent(name)}`) : null;
  if (found?.registration?.id) return found.registration.id;
  throw new CliError(`Can't find ${name}'s registration: pass --registration <id> (or configure an indexer)`);
}

function recordsOf(flags) {
  const records = {};
  for (const pair of flags.record ?? []) {
    const eq = pair.indexOf('=');
    if (eq < 1) throw new CliError(`--record ${pair}: use key=value`);
    records[pair.slice(0, eq)] = pair.slice(eq + 1);
  }
  return Object.keys(records).length ? records : undefined;
}

async function cmdNameSet({ io, cfg, flags, args }) {
  const name = nameArg(args[0]);
  const site = await siteRoot(cfg, flags.site, 'ni name set --site');
  const records = recordsOf(flags);
  const registrationId = await registrationOf(cfg, flags, name);
  const ctx = await connect(io, cfg, flags);
  const set = await setName(ctx, { registrationId, site, records });
  const summary = [`Point ${name} at ${site}`, ...(records ? [`  records   ${JSON.stringify(records)}`] : []),
    `  replaces  the name's earlier records (the newest set wins)`, ...costLines(ctx, [set.plan])];
  const json = { name, registration: registrationId, site, records: records ?? null, set: set.setId,
    ...costJson(ctx, [set.plan]) };
  if (flags['dry-run']) return { lines: summary, json: { dryRun: true, summary, ...json } };
  await confirm(io, flags, summary);
  await sendFlow(ctx, cfg, 'set', set);
  return { lines: [`Set: ${set.setId}`, '  It takes effect once mined.'], json };
}

async function cmdNameShow({ cfg, args }) {
  const name = nameArg(args[0]);
  const found = await indexer(cfg, `/ni/api/name/${encodeURIComponent(name)}`);
  if (!found) return { lines: [`${name} is not registered`], json: { name, registration: null } };
  const lines = [`${name}`, `  registration  ${found.registration.id} (owner ${found.registration.owner ?? '-'})`,
    // Only our ord fork says when a name is final; the Node indexer doesn't
    `  site          ${found.set?.site ?? '-'}`,
    ...(found.set?.records ? [`  records       ${JSON.stringify(found.set.records)}`] : [])];
  return { lines, json: found };
}

function membersOf(flags) {
  const members = flags.member ?? [];
  if (!members.length) throw new CliError('A ring needs at least one --member (a name or a site root id)');
  return members.map((m) => (isInscriptionId(m) ? m : nameArg(m)));
}

async function cmdRingCreate({ io, cfg, flags, args }) {
  const title = args.join(' ').trim();
  if (!title) throw usageError('ni ring create <title> --member <name|root>…');
  const members = membersOf(flags);
  const ctx = await connect(io, cfg, flags);
  const ring = await createRing(ctx, { title, members });
  const summary = [`Create the webring "${title}"`, `  members   ${members.join(', ')}`,
    ...costLines(ctx, [ring.plan])];
  const json = { ring: ring.ringId, title, members, ...costJson(ctx, [ring.plan]) };
  if (flags['dry-run']) return { lines: summary, json: { dryRun: true, summary, ...json } };
  await confirm(io, flags, summary);
  await sendFlow(ctx, cfg, 'ring', ring);
  return { lines: [`Ring: ${ring.ringId}`, '  Members join by listing it in their next version (--ring).'], json };
}

async function cmdRingUpdate({ io, cfg, flags, args }) {
  const [ringId] = args;
  if (!isInscriptionId(ringId ?? '')) throw usageError('ni ring update <ring id> --title <title> --member …');
  if (!flags.title) throw new CliError('--title is required (the whole ring is restated each time)');
  const members = membersOf(flags);
  const ctx = await connect(io, cfg, flags);
  const update = await updateRing(ctx, { ringId, title: flags.title, members });
  const summary = [`Update the webring ${ringId}`, `  title     ${flags.title}`, `  members   ${members.join(', ')}`,
    ...costLines(ctx, [update.plan])];
  const json = { ring: ringId, update: update.updateId, title: flags.title, members,
    ...costJson(ctx, [update.plan]) };
  if (flags['dry-run']) return { lines: summary, json: { dryRun: true, summary, ...json } };
  await confirm(io, flags, summary);
  await sendFlow(ctx, cfg, 'ring', update);
  return { lines: [`Ring updated: ${update.updateId}`], json };
}

async function cmdRingShow({ cfg, args }) {
  const [ringId] = args;
  if (!isInscriptionId(ringId ?? '')) throw usageError('ni ring show <ring id>');
  const ring = await indexer(cfg, `/ni/api/ring/${ringId}`);
  if (!ring) return { lines: [`${ringId} is not a ring`], json: { ring: null } };
  // the ring's own list, as its newest update has it
  return { lines: [`${ring.title}`, ...(ring.sites ?? []).map((s) => `  ${s.member}`)], json: ring };
}

const COMMANDS = {
  status: cmdStatus,
  config: cmdConfig,
  'wallet create': cmdWalletCreate,
  'wallet import': cmdWalletImport,
  'wallet address': cmdWalletAddress,
  'wallet balance': cmdWalletBalance,
  'wallet send': cmdWalletSend,
  'wallet recover': cmdWalletRecover,
  'wallet backup': cmdWalletBackup,
  'site init': cmdSiteInit,
  'site publish': cmdSitePublish,
  'site log': cmdSiteLog,
  'name register': cmdNameRegister,
  'name set': cmdNameSet,
  'name show': cmdNameShow,
  'ring create': cmdRingCreate,
  'ring update': cmdRingUpdate,
  'ring show': cmdRingShow,
};

/**
 * Runs one ni command.
 * @param {string[]} argv the arguments after `ni`
 * @param {object} [io] processIo() or a test double
 * @returns {Promise<number>} the exit code: 0 done, 1 error, 2 needs --yes
 */
export async function main(argv, io = processIo()) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (err) {
    io.err(`ni: ${err.message}`);
    return 1;
  }
  const { values: flags, positionals } = parsed;
  if (flags.help || !positionals.length) {
    (positionals.length || flags.help ? io.out : io.err)(USAGE);
    return flags.help ? 0 : 1;
  }
  const [group, action, ...rest] = positionals;
  const two = COMMANDS[`${group} ${action}`];
  const command = two ?? (group === 'status' || group === 'config' ? COMMANDS[group] : null);
  if (!command) {
    io.err(`ni: unknown command "${positionals.slice(0, 2).join(' ')}"\n\n${USAGE}`);
    return 1;
  }
  const args = two ? rest : positionals.slice(1);
  try {
    const cfg = await loadConfig({ env: io.env, home: flags.home, network: flags.network });
    const result = await command({ io, cfg, flags, args });
    if (flags.json) io.out(JSON.stringify(result.json, null, 2));
    else result.lines.forEach((line) => io.out(line));
    return 0;
  } catch (err) {
    if (flags.json) io.out(JSON.stringify({ error: err.message, ...err.details }, null, 2));
    io.err(`ni: ${err.message}`);
    return err.exitCode ?? 1;
  }
}

// Exported for tests
export { makeEsplora, recordsOf, costLines, costJson, CliError };
