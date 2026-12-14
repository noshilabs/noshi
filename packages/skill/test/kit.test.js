// The agent kit: the skill in the Agent Skills format (and the Rust ni's copy of it, the same bytes), llms.txt,
// openapi.json, install.sh and skill.zip.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { KIT, RUST_SKILL, SKILL, build, zip } from '../tools/kit.mjs';

test('SKILL.md: Agent Skills front matter, and the Rust noshi installs the same bytes', () => {
  const text = readFileSync(SKILL, 'utf8');
  const front = /^---\n([\s\S]*?)\n---\n/.exec(text);
  assert.ok(front, 'front matter');
  const fields = Object.fromEntries(front[1].split('\n').map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1).trim()]));
  assert.equal(fields.name, 'new-internet');
  assert.match(fields.name, /^[a-z0-9-]{1,64}$/);
  assert.ok(fields.description.length > 50 && fields.description.length <= 1024, fields.description);
  for (const must of ['noshi --version', 'plan', 'confirm', 'litoshis', 'playground', 'Never ask for the recovery phrase',
    'noshi approve']) {
    assert.ok(text.includes(must), must);
  }
  assert.ok(readFileSync(RUST_SKILL).equals(readFileSync(SKILL)), 'run node packages/skill/tools/kit.mjs');
});

test('openapi.json: OpenAPI 3.1, every operation answers, every $ref resolves', () => {
  const doc = JSON.parse(readFileSync(join(KIT, 'openapi.json'), 'utf8'));
  assert.equal(doc.openapi, '3.1.0');
  const ids = new Set();
  for (const [path, item] of Object.entries(doc.paths)) {
    assert.ok(path.startsWith('/'), path);
    for (const [method, op] of Object.entries(item)) {
      assert.ok(['get', 'post'].includes(method), `${method} ${path}`);
      assert.ok(Object.keys(op.responses).length, `${method} ${path}`);
      assert.ok(!ids.has(op.operationId), op.operationId);
      ids.add(op.operationId);
      for (const name of path.match(/\{(\w+)\}/g) ?? []) {
        assert.ok(op.parameters?.some((p) => p.in === 'path' && `{${p.name}}` === name), `${path} ${name}`);
      }
    }
  }
  for (const route of ['/api/playground', '/api/faucet', '/api/tx', '/ni/api/name/{name}', '/outputs/{address}',
    '/SKILL.md', '/download/{file}']) {
    assert.ok(doc.paths[route], route);
  }
  const refs = JSON.stringify(doc).match(/"\$ref":"#\/components\/schemas\/(\w+)"/g) ?? [];
  for (const ref of refs) assert.ok(doc.components.schemas[ref.split('/').pop().slice(0, -1)], ref);
});

test('llms.txt and install.sh', () => {
  const llms = readFileSync(join(KIT, 'llms.txt'), 'utf8');
  assert.match(llms, /^# .+\n\n> .+/);
  for (const link of llms.match(/\]\(([^)]+)\)/g)) assert.match(link, /\]\(https:\/\//);
  const install = readFileSync(join(KIT, 'install.sh'), 'utf8');
  assert.ok(install.startsWith('#!/bin/sh\n'));
  assert.equal(spawnSync('sh', ['-n', join(KIT, 'install.sh')]).status, 0);
  assert.match(install, /SHA256SUMS/);
  assert.match(install, /\.local\/bin/);
});

test('skill.zip holds new-internet/SKILL.md, and the kit has every file', () => {
  const data = Buffer.from('hello');
  const z = zip([['new-internet/SKILL.md', data]]);
  assert.equal(z.readUInt32LE(0), 0x04034b50);
  assert.equal(z.readUInt32LE(14), crc32(data));
  assert.equal(z.subarray(30, 30 + 20).toString(), 'new-internet/SKILL.md'.slice(0, 20));
  assert.equal(z.readUInt32LE(z.length - 22), 0x06054b50);
  const out = mkdtempSync(join(tmpdir(), 'ni-kit-'));
  const bins = mkdtempSync(join(tmpdir(), 'ni-bins-'));
  writeFileSync(join(bins, 'noshi-x86_64-unknown-linux-musl.tar.gz'), 'pretend');
  const written = build(join(out, 'kit'), bins, 'https://play.example/download');
  assert.deepEqual(written, ['SKILL.md', 'skill.zip', 'llms.txt', 'openapi.json', 'install.sh',
    'download/noshi-x86_64-unknown-linux-musl.tar.gz', 'download/SHA256SUMS']);
  assert.match(readFileSync(join(out, 'kit', 'download', 'SHA256SUMS'), 'utf8'),
    /^[0-9a-f]{64} {2}noshi-x86_64-unknown-linux-musl\.tar\.gz\n$/);
  // the playground's install.sh knows where its downloads are; the repository's copy is left as it was
  const served = readFileSync(join(out, 'kit', 'install.sh'), 'utf8');
  assert.match(served, /^DOWNLOAD_DEFAULT=https:\/\/play\.example\/download$/m);
  assert.match(readFileSync(join(KIT, 'install.sh'), 'utf8'), /^DOWNLOAD_DEFAULT=$/m);
  // where unzip exists, it reads it back
  const listed = spawnSync('unzip', ['-l', join(out, 'kit', 'skill.zip')]);
  if (listed.status !== null && !listed.error) assert.match(String(listed.stdout), /new-internet\/SKILL\.md/);
});
