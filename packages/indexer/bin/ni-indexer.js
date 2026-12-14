#!/usr/bin/env node
// ni-indexer: follow ord, keep the NI index in SQLite, serve /ni/*.
//   ni-indexer --ord <url> --db <file> [--chain mainnet|testnet|regtest] [--start <h>] [--port 8090]
//              [--host 127.0.0.1] [--once] [--rebuild] [--sites-domain <domain>] [--hits <file> | --no-hits]
//              [--trust-proxy]
// --once indexes up to ord's tip, prints the counts as JSON and exits (no server). --rebuild empties the index first.
// Visit counts are kept in --hits (default: the index's file + .hits.json), which --rebuild leaves alone.

import { rmSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { ACTIVATION } from 'ni-protocol';
import { makeOrd, openDb, makeSync, makeResolver, makeHits, parseSitesDomain, serve } from '../src/index.js';

const USAGE = 'usage: ni-indexer --ord <url> --db <file> [--chain mainnet|testnet|regtest] [--start <h>] ' +
  '[--port 8090] [--host 127.0.0.1] [--once] [--rebuild] [--sites-domain <domain>] [--hits <file> | --no-hits] ' +
  '[--trust-proxy]';

function fail(message) {
  console.error(`ni-indexer: ${message}\n${USAGE}`);
  process.exit(2);
}

let args;
try {
  ({ values: args } = parseArgs({ options: {
    ord: { type: 'string' }, db: { type: 'string' }, chain: { type: 'string', default: 'mainnet' },
    start: { type: 'string' }, port: { type: 'string', default: '8090' },
    host: { type: 'string', default: '127.0.0.1' },
    once: { type: 'boolean', default: false }, rebuild: { type: 'boolean', default: false },
    'sites-domain': { type: 'string' }, hits: { type: 'string' }, 'no-hits': { type: 'boolean', default: false },
    'trust-proxy': { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  } }));
} catch (err) {
  fail(err.message);
}
if (args.help) {
  console.log(USAGE);
  process.exit(0);
}
if (!args.ord || !args.db) fail('--ord and --db are required');
if (!Object.hasOwn(ACTIVATION, args.chain)) fail(`unknown chain "${args.chain}"`);
const start = args.start === undefined ? ACTIVATION[args.chain] : Number(args.start);
if (start === null) fail(`${args.chain}'s activation height is not fixed yet; pass --start`);
if (!Number.isSafeInteger(start) || start < 0) fail('--start must be a block height');
const port = Number(args.port);
if (!Number.isInteger(port) || port < 0 || port > 65535) fail('--port must be a port number');
let sites = null;
try {
  sites = args['sites-domain'] === undefined ? null : parseSitesDomain(args['sites-domain']);
} catch (err) {
  fail(err.message);
}
if (args.hits !== undefined && args['no-hits']) fail('--hits and --no-hits are each other\'s opposite');
const hitsFile = args.hits ?? (args.db === ':memory:' ? null : `${args.db}.hits.json`);

const log = (msg) => console.error(`${new Date().toISOString()} ${msg}`);
if (args.rebuild) for (const suffix of ['', '-wal', '-shm']) rmSync(args.db + suffix, { force: true });
const db = openDb(args.db);
const ord = makeOrd(args.ord);
let sync;
try {
  sync = makeSync({ ord, db, chain: args.chain, start, log });
} catch (err) {
  fail(err.message);
}

if (args.once) {
  const t0 = performance.now();
  const r = await sync.run({ once: true });
  const seconds = (performance.now() - t0) / 1000;
  console.log(JSON.stringify({ height: r?.height ?? null, ord_height: r?.ordHeight ?? null,
    seconds: +seconds.toFixed(1),
    blocks_per_second: +(sync.stats.blocks / seconds).toFixed(2), ...sync.stats, ...db.counts() }));
  ord.close();
  db.close();
} else {
  const controller = new AbortController();
  const hits = args['no-hits'] ? null : makeHits({ file: hitsFile, log });
  const server = await serve({ db, ord, resolver: makeResolver({ db, ord }), chain: args.chain, start, hits, sites,
    trustProxy: args['trust-proxy'] }, { port, host: args.host });
  const where = `http://${args.host}:${server.address().port}/ni/`;
  log(`indexing ${args.chain} from ${start} (ord ${args.ord}); serving ${where}`);
  const stop = () => {
    controller.abort();
    server.close();
    hits?.flush();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  await sync.run({ signal: controller.signal });
  ord.close();
  db.close();
}
