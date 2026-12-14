// The Rust core inscribes the same router page and templates as this package: crates/ni-core/assets/ must be what
// tools/rust-assets.mjs would write, byte for byte.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drift, expected } from '../tools/rust-assets.mjs';

test('crates/ni-core/assets match the router page and the templates', () => {
  assert.deepEqual(drift(), [], 'run node packages/sites/tools/rust-assets.mjs');
  assert.ok(expected().has('router.html'));
  assert.ok(expected().has('templates/home/index.html'));
});

test('drift notices a changed, a missing and an extra file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ni-assets-'));
  writeFileSync(join(dir, 'router.html'), 'not the router');
  writeFileSync(join(dir, 'extra.txt'), 'x');
  const paths = drift(`${dir}/`);
  assert.ok(paths.includes('router.html'));
  assert.ok(paths.includes('extra.txt'));
  assert.ok(paths.includes('templates/home/index.html'));
});
