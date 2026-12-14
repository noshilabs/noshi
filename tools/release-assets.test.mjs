// tools/release-assets.mjs: the installers' download address, the update feed, the signature check and SHA256SUMS.
//   node --test tools/*.test.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkSignature, feed, prepare, signedVersion, stamp, sums, verifyAll } from './release-assets.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const KIT = join(ROOT, 'packages/skill/kit');
const DOWNLOAD = 'https://github.com/owner/repo/releases/latest/download';
const ASSETS = 'https://github.com/owner/repo/releases/download/v0.2.0';

// A key made for these tests only (`tauri signer generate`, its secret half thrown away), and a feed it signed with
// `tauri signer sign --app-version 0.2.0`: the same vector as crates/ni-cli/src/update.rs's tests.
const KEY =
  'dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDQ2Q0IxN0YyRDA4QkM0NkUKUldSdXhJdlE4aGZMUmhuSlZTSlgvdkVGU1RBZkR5K2tnc2xwQ0s5SHdtTFRPNkoySi9NSSs1S2oK';
const FEED = '{\n  "version": "0.2.0",\n  "notes": "test",\n  "pub_date": "2026-12-09T00:00:00Z",\n  "platforms": {}\n}\n';
const SIG =
  'dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVSdXhJdlE4aGZMUnZDZDdDNmVGVmVTTkJpQTltd29TSTNLaFRNc0UzV2NZOUxTSXhsMDJDNW1DRGdza0t5eGJ4cFZVckZka0lqeVZ0NzRIWFc4alFlbUpzZTdFazl3YXd3PQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk2ODQ4MDM1CWZpbGU6bGF0ZXN0Lmpzb24JdmVyc2lvbjowLjIuMApETzJYNUZhZEJSYnpaVGwreS9vK2swbFFjblU1dnRTdmNtQ2RpSXZleDliQzE5Q1J1REhiV2hmVzBJY3d1SlB1UklJU1pXR1BHWnNKVU9EcWxqVHlDQT09Cg==';

/** A .sig's shape with this trusted comment (no real signature: the feed only reads the comment). */
const fakeSig = (version) =>
  Buffer.from(
    `untrusted comment: signature from tauri secret key\nRUQ=\ntrusted comment: timestamp:1\tfile:x\tversion:${version}\nAA==\n`,
  ).toString('base64');

test('the installers get the download address on their one line, and still parse', () => {
  const sh = stamp(readFileSync(join(KIT, 'install.sh'), 'utf8'), 'sh', DOWNLOAD);
  assert.match(sh, new RegExp(`^DOWNLOAD_DEFAULT=${DOWNLOAD}$`, 'm'));
  const dir = mkdtempSync(join(tmpdir(), 'noshi-stamp-'));
  writeFileSync(join(dir, 'install.sh'), sh);
  assert.equal(spawnSync('sh', ['-n', join(dir, 'install.sh')]).status, 0);
  const ps1 = stamp(readFileSync(join(KIT, 'install.ps1'), 'utf8'), 'ps1', DOWNLOAD);
  assert.match(ps1, new RegExp(`^\\s+\\$DownloadDefault = '${DOWNLOAD}'$`, 'm'));
  for (const bad of ['http://example.com', 'https://x/"; rm -rf ~', "https://x/'", 'https://x/a b', 'https://x/']) {
    assert.throws(() => stamp(sh, 'sh', bad), /https address/);
  }
  assert.throws(() => stamp('echo hi\n', 'sh', DOWNLOAD), /0 download lines/);
});

test('the feed lists every updater artifact under the keys Tauri looks for', () => {
  const dir = mkdtempSync(join(tmpdir(), 'noshi-feed-'));
  const made = [
    'noshi-app-aarch64-apple-darwin.app.tar.gz',
    'noshi-app-x86_64-apple-darwin.app.tar.gz',
    'noshi-app-x86_64-unknown-linux-gnu.AppImage',
    'noshi-app-x86_64-unknown-linux-gnu.deb',
    'noshi-app-aarch64-unknown-linux-gnu.AppImage',
    'noshi-app-x86_64-pc-windows-msvc-setup.exe',
  ];
  for (const name of made) {
    writeFileSync(join(dir, name), 'pretend');
    writeFileSync(join(dir, `${name}.sig`), fakeSig('0.2.0'));
  }
  writeFileSync(join(dir, 'noshi-x86_64-unknown-linux-musl.tar.gz'), 'not an updater artifact');
  const latest = feed(dir, { version: '0.2.0', assets: ASSETS, notes: 'n', date: new Date('2026-12-09T01:02:03.456Z') });
  assert.equal(latest.pub_date, '2026-12-09T01:02:03Z');
  assert.deepEqual(Object.keys(latest.platforms).sort(), [
    'darwin-aarch64', 'darwin-aarch64-app', 'darwin-x86_64', 'darwin-x86_64-app', 'linux-aarch64',
    'linux-aarch64-appimage', 'linux-x86_64', 'linux-x86_64-appimage', 'linux-x86_64-deb', 'windows-x86_64',
    'windows-x86_64-nsis',
  ]);
  assert.equal(latest.platforms['linux-x86_64-deb'].url, `${ASSETS}/noshi-app-x86_64-unknown-linux-gnu.deb`);
  assert.equal(latest.platforms['windows-x86_64'].signature, fakeSig('0.2.0'));

  writeFileSync(join(dir, 'noshi-app-x86_64-unknown-linux-gnu.deb.sig'), fakeSig('0.1.0'));
  assert.throws(() => feed(dir, { version: '0.2.0', assets: ASSETS }), /for version 0\.1\.0, not 0\.2\.0/);
  writeFileSync(join(dir, 'noshi-app-x86_64-unknown-linux-gnu.deb.sig'), fakeSig('0.2.0'));
  writeFileSync(join(dir, 'noshi-app-aarch64-unknown-linux-gnu.deb'), 'no signature beside it');
  assert.throws(() => feed(dir, { version: '0.2.0', assets: ASSETS }), /has no .*\.sig/);
  assert.equal(feed(mkdtempSync(join(tmpdir(), 'noshi-none-')), { version: '0.2.0', assets: ASSETS }), null);
  const unsigned = mkdtempSync(join(tmpdir(), 'noshi-unsigned-'));
  writeFileSync(join(unsigned, 'noshi-app-aarch64-apple-darwin.app.tar.gz'), 'unsigned build');
  assert.equal(feed(unsigned, { version: '0.2.0', assets: ASSETS }), null);
  assert.equal(signedVersion(fakeSig('1.2.3')), '1.2.3');
});

test("a Tauri signature checks out against its key, and nothing else does", () => {
  assert.match(checkSignature(Buffer.from(FEED), SIG, KEY), /\tversion:0\.2\.0$/);
  assert.throws(() => checkSignature(Buffer.from(FEED.replace('0.2.0', '9.0.0')), SIG, KEY), /doesn't check out/);
  assert.throws(() => checkSignature(Buffer.from(FEED), fakeSig('0.2.0'), KEY), /not a minisign signature/);
  assert.throws(() => checkSignature(Buffer.from(FEED), SIG, 'AAAA'), /not a minisign public key/);
  // the same key with another id: a release signed with some other key than the one the app was built with
  const [comment, encoded] = Buffer.from(KEY, 'base64').toString('utf8').split('\n');
  const other = Buffer.from(encoded, 'base64');
  other[2] ^= 1;
  const otherKey = Buffer.from(`${comment}\n${other.toString('base64')}\n`).toString('base64');
  assert.throws(() => checkSignature(Buffer.from(FEED), SIG, otherKey), /signed with another key/);
  const dir = mkdtempSync(join(tmpdir(), 'noshi-verify-'));
  writeFileSync(join(dir, 'latest.json'), FEED);
  writeFileSync(join(dir, 'latest.json.sig'), SIG);
  assert.deepEqual(verifyAll(dir, KEY, '0.2.0'), ['latest.json']);
  assert.throws(() => verifyAll(dir, KEY, '0.3.0'), /for version 0\.2\.0, not 0\.3\.0/);
});

test('prepare writes the installers, the feed and the npm package; sums lists everything', () => {
  const dir = mkdtempSync(join(tmpdir(), 'noshi-prepare-'));
  writeFileSync(join(dir, 'noshi-app-x86_64-pc-windows-msvc-setup.exe'), 'pretend');
  writeFileSync(join(dir, 'noshi-app-x86_64-pc-windows-msvc-setup.exe.sig'), fakeSig('0.2.0'));
  const written = prepare(dir, { version: '0.2.0', download: DOWNLOAD, assets: ASSETS, notes: '' });
  assert.deepEqual(written, ['install.sh', 'install.ps1', 'latest.json', 'noshi-app-0.2.0.tgz']);
  const listing = spawnSync('tar', ['-tzf', join(dir, 'noshi-app-0.2.0.tgz')], { encoding: 'utf8' }).stdout;
  for (const file of ['install.sh', 'install.ps1', 'bin/install.js', 'bin/noshi.js', 'bin/run.js', 'package.json']) {
    assert.match(listing, new RegExp(`^package/${file.replace('.', '\\.')}$`, 'm'));
  }
  const packed = spawnSync('tar', ['-xzOf', join(dir, 'noshi-app-0.2.0.tgz'), 'package/install.sh'], { encoding: 'utf8' });
  assert.match(packed.stdout, new RegExp(`^DOWNLOAD_DEFAULT=${DOWNLOAD}$`, 'm'));
  const pkg = JSON.parse(
    spawnSync('tar', ['-xzOf', join(dir, 'noshi-app-0.2.0.tgz'), 'package/package.json'], { encoding: 'utf8' }).stdout,
  );
  assert.equal(pkg.version, '0.2.0');
  assert.deepEqual(Object.keys(pkg.bin).sort(), ['ni', 'noshi', 'noshi-app']);

  const lines = sums(dir);
  assert.equal(lines.length, readdirSync(dir).filter((n) => n !== 'SHA256SUMS').length);
  assert.match(readFileSync(join(dir, 'SHA256SUMS'), 'utf8'), /^([0-9a-f]{64} {2}\S+\n)+$/);
  assert.ok(lines.some((line) => line.endsWith('  latest.json')));
});

test('release workflow packs into a relative output directory and gives mainnet instructions', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'noshi-release-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const dist = join(cwd, 'dist');
  mkdirSync(dist);
  const result = spawnSync(
    process.execPath,
    [join(ROOT, 'tools/release-assets.mjs'), 'prepare', '--dir', 'dist', '--version', '0.1.1',
      '--download', DOWNLOAD, '--assets', ASSETS],
    { cwd, encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.ok(readdirSync(dist).includes('noshi-app-0.1.1.tgz'));
  for (const file of ['install.sh', 'install.ps1']) {
    const installer = readFileSync(join(dist, file), 'utf8');
    assert.match(installer, /Litecoin mainnet/);
    assert.doesNotMatch(installer, /playground|play money/i);
  }
});
