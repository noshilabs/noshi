#!/usr/bin/env node
// ni-playground: the public playground on our regtest chain (README.md).
//   ni-playground [--builder <dir>] [--docs <dir>] [--ord <url>] [--indexer <url>] [--rpc <url>] [--rpc-cookie <file>]
//                 [--host 127.0.0.1] [--port 8095] [--block-interval 30] [--faucet-amount 0.05]
//                 [--faucet-cooldown 3600] [--trust-proxy]
//                 [--miner-address <address>] [--netview] [--explorer <url>] [--seed <seed.json>]
// The environment can set NI_ORD, NI_INDEXER, NI_RPC, NI_RPC_COOKIE, NI_HOST and NI_PORT. The node's login comes
// only from NI_RPC_USER and NI_RPC_PASS or a cookie file, never from the command line, and is never logged.
// NI_FAUCET_MNEMONIC overrides the faucet's phrase (default: the public regtest test phrase, accounts 15 and 16).
// --netview serves "Litecoin, live" for this chain at /network/ and /api/network/ (packages/netview), linking to
// --explorer when given. --seed is what tools/seed-playground.mjs wrote with --out: /api/playground then says the
// chain's directory, the inscription whose children are its featured neighborhoods.

import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { walletFromMnemonic, makeOrd, makeRpc, isAddress } from 'ni-wallet';
import { mount, makeRpc as makeNodeRpc } from 'ni-netview';
import { serve, makeFaucet, startMiner } from '../src/index.js';

const USAGE = 'usage: ni-playground [--builder <dir>] [--docs <dir>] [--ord <url>] [--indexer <url>] [--rpc <url>] ' +
  '[--rpc-cookie <file>] [--host 127.0.0.1] [--port 8095] [--block-interval 30] [--faucet-amount 0.05] ' +
  '[--faucet-cooldown 3600] [--trust-proxy] ' +
  '[--miner-address <address>] [--netview] [--explorer <url>] [--seed <seed.json>]';
// Public and regtest-only: every agent's tests derive their wallets from it (accounts 15 and 16 are the playground's)
const TEST_PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const FAUCET_ACCOUNT = 15;
const env = process.env;

function fail(message) {
  console.error(`ni-playground: ${message}\n${USAGE}`);
  process.exit(2);
}

let args;
try {
  ({ values: args } = parseArgs({ options: {
    builder: { type: 'string' }, docs: { type: 'string' }, ord: { type: 'string' }, indexer: { type: 'string' },
    rpc: { type: 'string' },
    'rpc-cookie': { type: 'string' }, host: { type: 'string' }, port: { type: 'string' },
    'block-interval': { type: 'string', default: '30' }, 'faucet-amount': { type: 'string', default: '0.05' },
    'faucet-cooldown': { type: 'string', default: '3600' },
    'trust-proxy': { type: 'boolean', default: false },
    'miner-address': { type: 'string' }, netview: { type: 'boolean', default: false }, explorer: { type: 'string' },
    seed: { type: 'string' },
    help: { type: 'boolean', default: false },
  } }));
} catch (err) {
  fail(err.message);
}
if (args.help) {
  console.log(USAGE);
  process.exit(0);
}

const url = (value, what) => {
  let u;
  try {
    u = new URL(value);
  } catch {
    fail(`${what} must be a URL`);
  }
  if (u.username || u.password) fail(`put no login in ${what}; use NI_RPC_USER and NI_RPC_PASS, or a cookie file`);
  return String(value).replace(/\/+$/, '');
};
const whole = (value, what, min = 0) => {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < min) fail(`${what} must be a whole number ≥ ${min}`);
  return n;
};
const ord = url(args.ord ?? env.NI_ORD ?? 'http://127.0.0.1:28081', '--ord');
const indexer = url(args.indexer ?? env.NI_INDEXER ?? ord, '--indexer');
const rpcUrl = url(args.rpc ?? env.NI_RPC ?? 'http://127.0.0.1:29443', '--rpc');
const explorer = args.explorer === undefined ? undefined : url(args.explorer, '--explorer');
const port = whole(args.port ?? env.NI_PORT ?? '8095', '--port');
const host = args.host ?? env.NI_HOST ?? '127.0.0.1';
const blockInterval = whole(args['block-interval'], '--block-interval');
const cooldown = whole(args['faucet-cooldown'], '--faucet-cooldown');
const m = /^(0|[1-9][0-9]{0,7})(?:\.([0-9]{1,8}))?$/.exec(args['faucet-amount']);
const amount = m ? Number(m[1]) * 1e8 + Number((m[2] ?? '').padEnd(8, '0')) : 0;
if (!(amount > 0 && amount <= 1e8)) fail('--faucet-amount must be an LTC amount up to 1 (like 0.05)');

let login = {};
if (env.NI_RPC_USER || env.NI_RPC_PASS) {
  login = { user: env.NI_RPC_USER ?? '', password: env.NI_RPC_PASS ?? '' };
} else if (args['rpc-cookie'] ?? env.NI_RPC_COOKIE) {
  const file = args['rpc-cookie'] ?? env.NI_RPC_COOKIE;
  const text = (await readFile(file, 'utf8').catch((err) => fail(`can't read the cookie file: ${err.code}`))).trim();
  const colon = text.indexOf(':');
  if (colon < 0) fail(`${file} is not a cookie file`);
  login = { user: text.slice(0, colon), password: text.slice(colon + 1) };
}

const log = (msg) => console.error(`${new Date().toISOString()} ${msg}`);
const phrase = env.NI_FAUCET_MNEMONIC || TEST_PHRASE;
const wallet = walletFromMnemonic(phrase, { network: 'regtest', account: FAUCET_ACCOUNT });
// Blocks pay the faucet unless they go elsewhere: once the subsidy is gone they are empty coins it would have to list
const minerAddress = args['miner-address'];
if (minerAddress !== undefined && !isAddress(minerAddress, 'regtest')) {
  fail('--miner-address must be a regtest address');
}

const rpc = makeRpc(rpcUrl, login);
let chain;
try {
  chain = (await rpc.call('getblockchaininfo')).chain;
} catch (err) {
  fail(`the node at ${rpcUrl} doesn't answer: ${err.message}`);
}
if (chain !== 'regtest') fail(`the node is on ${chain}: the playground only runs on regtest`);

const faucet = makeFaucet({ wallet, ord: makeOrd(ord), rpc, amount, cooldown, log });
const settings = {
  network: 'regtest',
  faucet: { address: faucet.address, amount, cooldown },
  blockInterval,
};
// The network view gets netview's own client: its calls time out (15 s), so a stuck node can't hold its visitors
const netview = args.netview ? mount({ page: '/network', api: '/api/network', rpc: makeNodeRpc(rpcUrl, login), ord,
  indexer, explorer, trustProxy: args['trust-proxy'] }) : undefined;
// The directory the seed made (tools/seed-playground.mjs --out), read anew each time: a reseed makes another
const directory = () => {
  if (!args.seed) return null;
  try {
    const id = JSON.parse(readFileSync(args.seed, 'utf8')).directory;
    return typeof id === 'string' && /^[0-9a-f]{64}i\d+$/.test(id) ? id : null;
  } catch {
    return null;
  }
};
const server = await serve({ ord, indexer, rpc, faucet, settings, directory, builder: args.builder, docs: args.docs,
  trustProxy: args['trust-proxy'], netview }, { port, host });
const miner = startMiner({ rpc, address: minerAddress ?? faucet.address, interval: blockInterval, log });
log(`serving http://${host}:${server.address().port}/ (ord ${ord}, indexer ${indexer}, node ${rpcUrl}` +
  `${netview ? '; the network view at /network/' : ''}); ` +
  (blockInterval ? `a block every ${blockInterval} s to ${minerAddress ?? `the faucet ${faucet.address}`}` :
    'not mining'));
const stop = () => {
  miner.stop();
  netview?.close();
  server.close();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
