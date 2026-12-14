// bin/ni-indexer.js: arguments, mainnet's missing activation height, and --once / --rebuild.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeOrd } from './fake-ord.js';
import { buildChain, START } from './fixture.js';

const BIN = new URL('../bin/ni-indexer.js', import.meta.url).pathname;
const run = (args) => new Promise((resolve) => {
  execFile(process.execPath, ['--no-warnings', BIN, ...args], (err, stdout, stderr) =>
    resolve({ code: err?.code ?? 0, stdout, stderr }));
});

test('mainnet needs --start; bad arguments exit 2', async () => {
  const r = await run(['--ord', 'http://127.0.0.1:1', '--db', ':memory:']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /mainnet's activation height is not fixed yet; pass --start/);
  assert.equal((await run(['--db', 'x'])).code, 2);
  assert.equal((await run(['--ord', 'x', '--db', 'x', '--chain', 'signet'])).code, 2);
});

test('--once indexes to the tip and prints counts; a different start needs --rebuild', async () => {
  const fake = await fakeOrd(buildChain().blocks);
  const dir = mkdtempSync(join(tmpdir(), 'ni-indexer-'));
  const db = join(dir, 'index.db');
  try {
    const args = ['--ord', fake.url, '--db', db, '--chain', 'regtest', '--start', String(START), '--once'];
    const r = await run(args);
    assert.equal(r.code, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.height, 5);
    assert.equal(out.ops, 12);
    assert.equal(out.blocks, 4);
    assert.equal((await run([...args.slice(0, 6), '--start', '0', '--once'])).code, 2);
    const again = JSON.parse((await run([...args.slice(0, 6), '--start', '0', '--once', '--rebuild'])).stdout);
    assert.equal(again.blocks, 6);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    await fake.close();
  }
});
