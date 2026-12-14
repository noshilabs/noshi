// planVersion: what the wallet inscribes for the first version and for each update.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planVersion, sha256Hex, parseOp, filePath } from '../src/index.js';

const ROOT_TX = '1'.repeat(64);
const HEAD_ID = 'c'.repeat(64) + 'i0';
const OLD = 'd'.repeat(64);
const decode = (b) => new TextDecoder().decode(b);

const site = {
  'index.html': { body: '<h1>hi</h1>' },
  'about.html': { body: '<p>me</p>' },
  'css/site.css': { body: 'body{color:red}' },
  'img/me.gif': { body: Uint8Array.of(0x47, 0x49, 0x46, 0x38) }
};

async function hashes(files) {
  const out = {};
  for (const [p, f] of Object.entries(files)) out[p] = await sha256Hex(f.body);
  return out;
}

test('sha256Hex', async () => {
  assert.equal(await sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(await sha256Hex('abc'), await sha256Hex(new TextEncoder().encode('abc')));
});

test('first version: every file is new, refs follow tree order', async () => {
  const plan = await planVersion({ files: site, message: 'hello world', rings: ['e'.repeat(64) + 'i0'] });
  assert.deepEqual(plan.op, {
    p: 'ni', op: 'commit',
    tree: { 'about.html': 'i1', 'css/site.css': 'i2', 'img/me.gif': 'i3', 'index.html': 'i4' },
    message: 'hello world', rings: ['e'.repeat(64) + 'i0']
  });
  assert.equal(plan.inscriptions.length, 5);
  assert.equal(plan.inscriptions[0].role, 'commit');
  assert.equal(plan.inscriptions[0].contentType, 'application/json');
  assert.deepEqual(parseOp(plan.inscriptions[0].body, 'application/json'), plan.op);
  assert.deepEqual(plan.inscriptions.slice(1).map((i) => [i.role, i.path, i.contentType]), [
    ['file', 'about.html', 'text/html;charset=utf-8'],
    ['file', 'css/site.css', 'text/css'],
    ['file', 'img/me.gif', 'image/gif'],
    ['file', 'index.html', 'text/html;charset=utf-8']
  ]);
  assert.equal(decode(plan.inscriptions[4].body), '<h1>hi</h1>');
  assert.equal(plan.inscriptions[4].sha256, await sha256Hex('<h1>hi</h1>'));
  assert.deepEqual(plan.added, ['about.html', 'css/site.css', 'img/me.gif', 'index.html']);
  assert.deepEqual([plan.changed, plan.removed, plan.reused], [[], [], []]);
  assert.equal(plan.bytes, plan.inscriptions.reduce((n, i) => n + i.body.length, 0));
  // once inscribed as <tx>i0, the refs resolve to the files of the same reveal
  assert.equal(filePath(plan.op, ROOT_TX + 'i0', ''), ROOT_TX + 'i4');
});

test('an explicit content type wins over the extension', async () => {
  const plan = await planVersion({ files: { 'index.html': { body: '{}', contentType: 'text/plain' } } });
  assert.equal(plan.inscriptions[1].contentType, 'text/plain');
});

// HEAD as the first plan left it, inscribed in transaction OLD (so its refs resolve to OLD's files)
const head = { p: 'ni', op: 'commit', tree: { 'about.html': 'i1', 'css/site.css': 'i2', 'img/me.gif': 'i3', 'index.html': 'i4' } };
const headId = OLD + 'i0';

test('update: unchanged files are reused, a changed one is inscribed', async () => {
  const files = { ...site, 'index.html': { body: '<h1>hi again</h1>' } };
  const plan = await planVersion({ files, head, headId, headHashes: await hashes(site) });
  assert.deepEqual(plan.op, {
    p: 'ni', op: 'commit',
    tree: { 'about.html': OLD + 'i1', 'css/site.css': OLD + 'i2', 'img/me.gif': OLD + 'i3', 'index.html': 'i1' },
    parent: headId
  });
  assert.deepEqual(plan.inscriptions.map((i) => i.path ?? i.role), ['commit', 'index.html']);
  assert.deepEqual(plan.changed, ['index.html']);
  assert.deepEqual(plan.reused, ['about.html', 'css/site.css', 'img/me.gif']);
  assert.deepEqual([plan.added, plan.removed], [[], []]);
});

test('update: a removed file and an added file found in known', async () => {
  const files = { ...site, 'guestbook.html': { body: 'sign here' } };
  delete files['img/me.gif'];
  const known = { [await sha256Hex('sign here')]: 'f'.repeat(64) + 'i7' };
  const plan = await planVersion({ files, head, headId, headHashes: await hashes(site), known });
  assert.equal(plan.inscriptions.length, 1); // just the commit
  assert.equal(plan.op.tree['guestbook.html'], 'f'.repeat(64) + 'i7');
  assert.equal(plan.op.tree['img/me.gif'], undefined);
  assert.deepEqual(plan.added, ['guestbook.html']);
  assert.deepEqual(plan.removed, ['img/me.gif']);
  assert.deepEqual(plan.changed, []);
  assert.deepEqual(plan.reused, ['about.html', 'css/site.css', 'guestbook.html', 'index.html']);
});

test('without headHashes nothing can be proven unchanged, so files are inscribed again', async () => {
  const plan = await planVersion({ files: site, head, headId });
  assert.equal(plan.inscriptions.length, 5);
  assert.deepEqual(plan.changed, ['about.html', 'css/site.css', 'img/me.gif', 'index.html']);
});

test('identical new files are inscribed once and share a ref', async () => {
  const plan = await planVersion({ files: { 'a.html': { body: 'x' }, 'b.html': { body: 'x' }, 'c.txt': { body: 'x' } } });
  assert.deepEqual(plan.op.tree, { 'a.html': 'i1', 'b.html': 'i1', 'c.txt': 'i2' });
  assert.equal(plan.inscriptions.length, 3);
});

test('nothing to publish', async () => {
  await assert.rejects(planVersion({ files: site, head, headId, headHashes: await hashes(site), message: 'again' }),
    { message: 'nothing to publish' });
});

test('the same files with other rings: the commit alone, as ni-core plans it', async () => {
  const ring = 'f'.repeat(64) + 'i0';
  const plan = await planVersion({ files: site, head, headId, headHashes: await hashes(site), rings: [ring] });
  assert.equal(plan.inscriptions.length, 1);
  assert.deepEqual(plan.op.rings, [ring]);
  assert.deepEqual(plan.reused, Object.keys(site).sort());
});

test('bad input throws', async () => {
  await assert.rejects(planVersion({ files: {} }), RangeError);
  await assert.rejects(planVersion({ files: { '/index.html': { body: 'x' } } }), RangeError);
  await assert.rejects(planVersion({ files: { 'index.html': { body: 5 } } }), TypeError);
  await assert.rejects(planVersion({ files: site, head }), TypeError);
  await assert.rejects(planVersion({ files: site, known: { [await sha256Hex('<p>me</p>')]: 'i1' } }), TypeError);
});
