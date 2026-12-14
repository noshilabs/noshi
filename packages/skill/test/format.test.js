// LTC amounts in and out, and site folders as files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseLtc, formatLtc, formatBytes } from '../src/format.js';
import { readSiteDir } from '../src/sitedir.js';

test('parseLtc and formatLtc: exact to the litoshi', () => {
  assert.equal(parseLtc('0.01'), 1_000_000);
  assert.equal(parseLtc('1'), 100_000_000);
  assert.equal(parseLtc(' 0.00010496 '), 10_496);
  assert.equal(parseLtc('84000000'), 8_400_000_000_000_000);
  for (const bad of ['0', '0.000000001', '-1', '1e-3', '.5', '01', 'all', '']) assert.throws(() => parseLtc(bad));
  assert.equal(formatLtc(10_496), '0.00010496');
  assert.equal(formatLtc(250_000_000), '2.50000000');
  assert.equal(formatBytes(830), '830 B');
  assert.equal(formatBytes(1234), '1.2 KB');
});

test('readSiteDir: files by path with their types; dotfiles and node_modules skipped; bad sites refused', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ni-site-'));
  await mkdir(join(dir, 'css'));
  await mkdir(join(dir, 'node_modules'));
  await mkdir(join(dir, '.git'));
  await writeFile(join(dir, 'index.html'), '<h1>hi</h1>');
  await writeFile(join(dir, 'css', 'site.css'), 'body{}');
  await writeFile(join(dir, '.ni.json'), '{}');
  await writeFile(join(dir, '.DS_Store'), 'x');
  await writeFile(join(dir, 'node_modules', 'x.js'), 'x');
  await writeFile(join(dir, '.git', 'HEAD'), 'x');
  const { files, bytes } = await readSiteDir(dir);
  assert.deepEqual(Object.keys(files).sort(), ['css/site.css', 'index.html']);
  assert.equal(files['index.html'].contentType, 'text/html;charset=utf-8');
  assert.equal(files['css/site.css'].contentType, 'text/css');
  assert.equal(bytes, 17);

  await writeFile(join(dir, 'what?.html'), 'x');
  await assert.rejects(readSiteDir(dir), /can't be a site path/);
  const empty = await mkdtemp(join(tmpdir(), 'ni-site-'));
  await writeFile(join(empty, 'about.html'), 'x');
  await assert.rejects(readSiteDir(empty), /no index.html/);
});
