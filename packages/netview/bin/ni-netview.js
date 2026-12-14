#!/usr/bin/env node
// ni-netview: "Litecoin, live", a mirror's own node, mempool and index as a public page (README.md).
//   ni-netview [--rpc <url>] [--rpc-cookie <file>] [--ord <url>] [--indexer <url>] [--explorer <url>]
//              [--host 127.0.0.1] [--port 8096] [--trust-proxy] [--max-viewers 500]
// The environment can set NI_RPC, NI_RPC_COOKIE, NI_ORD, NI_INDEXER, NI_EXPLORER, NI_HOST and NI_PORT. The node's
// login comes only from NI_RPC_USER and NI_RPC_PASS or a cookie file, never from the command line, and is never
// logged. A cookie is read again when the node answers 401 (it writes a new one each time it starts).

import { access, constants } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { serve, makeRpc, RPC_CALLS } from '../src/index.js';

const USAGE = 'usage: ni-netview [--rpc <url>] [--rpc-cookie <file>] [--ord <url>] [--indexer <url>] ' +
  '[--explorer <url>] [--host 127.0.0.1] [--port 8096] [--trust-proxy] [--max-viewers 500]';
const env = process.env;

function fail(message) {
  console.error(`ni-netview: ${message}\n${USAGE}`);
  process.exit(2);
}

let args;
try {
  ({ values: args } = parseArgs({ options: {
    rpc: { type: 'string' }, 'rpc-cookie': { type: 'string' }, ord: { type: 'string' }, indexer: { type: 'string' },
    explorer: { type: 'string' }, host: { type: 'string' }, port: { type: 'string' },
    'trust-proxy': { type: 'boolean', default: false }, 'max-viewers': { type: 'string', default: '500' },
    help: { type: 'boolean', default: false },
  } }));
} catch (err) {
  fail(err.message);
}
if (args.help) {
  console.log(`${USAGE}\nRPC calls it makes (rpcwhitelist): ${RPC_CALLS.join(',')}`);
  process.exit(0);
}

const url = (value, what) => {
  let u;
  try {
    u = new URL(value);
  } catch {
    fail(`${what} must be a URL`);
  }
  if (!/^https?:$/.test(u.protocol)) fail(`${what} must be http or https`);
  if (u.username || u.password) fail(`put no login in ${what}; use NI_RPC_USER and NI_RPC_PASS, or a cookie file`);
  return String(value).replace(/\/+$/, '');
};
const whole = (value, what, min = 0) => {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < min) fail(`${what} must be a whole number ≥ ${min}`);
  return n;
};
const rpcUrl = url(args.rpc ?? env.NI_RPC ?? 'http://127.0.0.1:9332', '--rpc');
const ordValue = args.ord ?? env.NI_ORD;
const ord = ordValue ? url(ordValue, '--ord') : undefined;
const indexerValue = args.indexer ?? env.NI_INDEXER ?? ord;
const indexer = indexerValue ? url(indexerValue, '--indexer') : undefined;
const explorerValue = args.explorer ?? env.NI_EXPLORER;
const explorer = explorerValue ? url(explorerValue, '--explorer') : undefined;
const port = whole(args.port ?? env.NI_PORT ?? '8096', '--port');
const host = args.host ?? env.NI_HOST ?? '127.0.0.1';
const maxClients = whole(args['max-viewers'], '--max-viewers', 1);

let login = {};
if (env.NI_RPC_USER || env.NI_RPC_PASS) {
  login = { user: env.NI_RPC_USER ?? '', password: env.NI_RPC_PASS ?? '' };
} else if (args['rpc-cookie'] ?? env.NI_RPC_COOKIE) {
  const cookie = args['rpc-cookie'] ?? env.NI_RPC_COOKIE;
  await access(cookie, constants.R_OK).catch((err) => fail(`can't read the cookie file: ${err.code}`));
  login = { cookie };
}

const log = (msg) => console.error(`${new Date().toISOString()} ${msg}`);
const rpc = makeRpc(rpcUrl, login);
// A node that is down or still starting is shown as such; netview starts anyway
try {
  const { chain, blocks } = await rpc.call('getblockchaininfo');
  log(`node: ${chain}, block ${blocks}`);
} catch (err) {
  log(`node: ${err.message} (serving anyway)`);
}

const server = await serve({ rpc, ord, indexer, explorer, trustProxy: args['trust-proxy'], events: { maxClients } },
  { port, host });
log(`serving http://${host}:${server.address().port}/ (node ${rpcUrl}, ord ${ord ?? 'none'}, ` +
  `NI index ${indexer ?? 'none'})`);
const stop = () => {
  server.close();
  server.closeAllConnections();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
