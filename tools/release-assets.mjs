// A release's own files, made from what the platform builds left in one folder (.github/workflows/release.yml runs it;
// it also runs here, on any folder of builds):
//   prepare  install.sh and install.ps1 with the download address written in; latest.json, the feed Tauri's updater
//            and `noshi`'s update check read, from the updater signatures the builds made (none: no feed, and no
//            update is offered); and the npm package (`npx noshi-app`) as a tarball, carrying those two installers.
//   verify   every updater signature in the folder (*.sig, latest.json.sig among them) checked against the update key,
//            as the updater will check it: Tauri's CLI only warns when the key it signed with isn't the app's.
//   sums     SHA256SUMS for every file in the folder, in sha256sum's format, as Bitcoin Core and ord publish them.
// Signing the feed (latest.json.sig) and the sums (SHA256SUMS.asc) is the workflow's, between and after these.
//   node tools/release-assets.mjs prepare --dir <builds> --version <x.y.z> --download <url> --assets <url> [--notes <text>]
//   node tools/release-assets.mjs verify --dir <builds> --pubkey <the update key's public half, as Tauri takes it>
//   node tools/release-assets.mjs sums --dir <builds>
// --download: where install.sh, install.ps1, SHA256SUMS and latest.json are served (the repository's NOSHI_DOWNLOAD_URL,
// or the GitHub release's latest/download); --assets: where this version's files are served, for the feed's links.

import { execFileSync } from 'node:child_process';
import { createHash, createPublicKey, verify as verifySignature } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const KIT = join(ROOT, 'packages/skill/kit');
const NPM = join(ROOT, 'packages/npm');

/**
 * The updater artifacts a build makes, by file name, and the feed's platform keys for each: Tauri's updater looks for
 * `{os}-{arch}-{installer}` first, then `{os}-{arch}` (tauri-plugin-updater, get_urls), so a .deb install finds its
 * .deb and everything else the AppImage, the app archive or the NSIS installer.
 */
export const UPDATERS = [
  [/^noshi-app-(aarch64|x86_64)-apple-darwin\.app\.tar\.gz$/, (arch) => [`darwin-${arch}`, `darwin-${arch}-app`]],
  [/^noshi-app-(aarch64|x86_64)-unknown-linux-gnu\.AppImage$/, (arch) => [`linux-${arch}`, `linux-${arch}-appimage`]],
  [/^noshi-app-(aarch64|x86_64)-unknown-linux-gnu\.deb$/, (arch) => [`linux-${arch}-deb`]],
  [/^noshi-app-(x86_64)-pc-windows-msvc-setup\.exe$/, (arch) => [`windows-${arch}`, `windows-${arch}-nsis`]],
];

/** The address an installer may be given: https, and nothing a shell or PowerShell string would read as code. */
function checkUrl(url, what) {
  if (!/^https:\/\/[A-Za-z0-9._~:/%+-]+$/.test(url) || url.endsWith('/')) {
    throw new Error(`${what} must be an https address with no trailing slash, quotes or spaces: ${url}`);
  }
}

/**
 * An installer with its download address written in: the one line that holds it, which must be there exactly once.
 * @param {string} text the installer
 * @param {'sh' | 'ps1'} kind
 * @param {string} download
 */
export function stamp(text, kind, download) {
  checkUrl(download, '--download');
  const line = kind === 'sh' ? /^DOWNLOAD_DEFAULT=.*$/gm : /^(\s*)\$DownloadDefault = '.*'$/gm;
  const found = text.match(line) ?? [];
  if (found.length !== 1) throw new Error(`install.${kind} has ${found.length} download lines, not 1`);
  return text.replace(line, (_, indent) => (kind === 'sh' ? `DOWNLOAD_DEFAULT=${download}` : `${indent}$DownloadDefault = '${download}'`));
}

/**
 * The version a Tauri updater signature was made for: its trusted comment's `version:` field (tauri signer sign
 * --app-version, which Tauri's own bundling also writes). The signature itself is checked by the updater.
 * @param {string} signature the .sig file: the base64 of a minisign signature file
 */
export function signedVersion(signature) {
  const text = Buffer.from(signature.trim(), 'base64').toString('utf8');
  const comment = text.split('\n').find((line) => line.startsWith('trusted comment: '));
  return comment
    ?.slice('trusted comment: '.length)
    .split('\t')
    .find((field) => field.startsWith('version:'))
    ?.slice('version:'.length);
}

/**
 * latest.json in Tauri's static format, from the updater signatures in `dir`; null when there are none.
 * @param {string} dir
 * @param {{ version: string, assets: string, notes?: string, date?: Date }} release
 */
export function feed(dir, { version, assets, notes = '', date = new Date() }) {
  checkUrl(assets, '--assets');
  const names = readdirSync(dir).sort();
  if (!names.some((name) => name.endsWith('.sig'))) return null;
  const platforms = {};
  for (const name of names) {
    for (const [pattern, keys] of UPDATERS) {
      const match = name.match(pattern);
      if (!match) continue;
      let signature;
      try {
        signature = readFileSync(join(dir, `${name}.sig`), 'utf8').trim();
      } catch {
        throw new Error(`${name} has no ${name}.sig: build it with the update key, or leave it out`);
      }
      const signed = signedVersion(signature);
      if (signed?.replace(/^v/, '') !== version) {
        throw new Error(`${name}.sig is for version ${signed ?? '(none)'}, not ${version}`);
      }
      for (const key of keys(match[1])) platforms[key] = { signature, url: `${assets}/${name}` };
    }
  }
  if (!Object.keys(platforms).length) return null;
  return { version, notes, pub_date: date.toISOString().replace(/\.\d{3}Z$/, 'Z'), platforms };
}

/**
 * Everything `prepare` writes into `dir`.
 * @returns {string[]} the files written
 */
export function prepare(dir, { version, download, assets, notes }) {
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error(`not a version: ${version}`);
  const written = [];
  const sh = stamp(readFileSync(join(KIT, 'install.sh'), 'utf8'), 'sh', download);
  const ps1 = stamp(readFileSync(join(KIT, 'install.ps1'), 'utf8'), 'ps1', download);
  writeFileSync(join(dir, 'install.sh'), sh, { mode: 0o755 });
  writeFileSync(join(dir, 'install.ps1'), ps1);
  written.push('install.sh', 'install.ps1');

  const latest = feed(dir, { version, assets, notes });
  if (latest) {
    writeFileSync(join(dir, 'latest.json'), `${JSON.stringify(latest, null, 2)}\n`);
    written.push('latest.json');
  }

  // the npm package, at this version, with the stamped installers in it (what its prepack would copy)
  const work = mkdtempSync(join(tmpdir(), 'noshi-npm-'));
  try {
    cpSync(NPM, work, { recursive: true, filter: (path) => !/(\.tgz|install\.(sh|ps1))$/.test(path) });
    const pkg = JSON.parse(readFileSync(join(work, 'package.json'), 'utf8'));
    pkg.version = version;
    delete pkg.scripts?.prepack;
    writeFileSync(join(work, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
    writeFileSync(join(work, 'install.sh'), sh, { mode: 0o755 });
    writeFileSync(join(work, 'install.ps1'), ps1);
    const packed = execFileSync('npm', ['pack', '--silent', '--pack-destination', resolve(dir)], { cwd: work, encoding: 'utf8' })
      .trim()
      .split('\n')
      .pop();
    written.push(packed);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return written;
}

/** The lines of a base64 minisign file (a Tauri public key or .sig), decoded. */
function minisignLines(encoded) {
  return Buffer.from(encoded.trim(), 'base64').toString('utf8').split('\n');
}

/**
 * Whether `signature` (a Tauri .sig file) is the key's over `data`, minisign's way: the key id matches, the signature
 * is Ed25519 over the data's BLAKE2b-512 ("ED", which Tauri's signer makes), and the global signature covers the
 * trusted comment. Returns the trusted comment; throws on anything else.
 * @param {Buffer} data
 * @param {string} signature
 * @param {string} pubkey
 */
export function checkSignature(data, signature, pubkey) {
  const keyBytes = Buffer.from(minisignLines(pubkey)[1] ?? '', 'base64');
  if (keyBytes.length !== 42 || keyBytes.subarray(0, 2).toString() !== 'Ed') throw new Error('not a minisign public key');
  const key = createPublicKey({
    key: { kty: 'OKP', crv: 'Ed25519', x: keyBytes.subarray(10).toString('base64url') },
    format: 'jwk',
  });
  const lines = minisignLines(signature);
  const sig = Buffer.from(lines[1] ?? '', 'base64');
  const trusted = lines[2]?.startsWith('trusted comment: ') ? lines[2].slice('trusted comment: '.length) : null;
  const global = Buffer.from(lines[3] ?? '', 'base64');
  if (sig.length !== 74 || trusted === null || global.length !== 64) throw new Error('not a minisign signature');
  if (sig.subarray(0, 2).toString() !== 'ED') throw new Error('not a prehashed (ED) signature');
  if (!sig.subarray(2, 10).equals(keyBytes.subarray(2, 10))) throw new Error('signed with another key');
  const digest = createHash('blake2b512').update(data).digest();
  if (!verifySignature(null, digest, key, sig.subarray(10))) throw new Error("the signature doesn't check out");
  if (!verifySignature(null, Buffer.concat([sig.subarray(10), Buffer.from(trusted)]), key, global)) {
    throw new Error("the trusted comment's signature doesn't check out");
  }
  return trusted;
}

/**
 * Checks every .sig in `dir` against its file and the key, and that each names `version` when one is given.
 * @returns {string[]} the files checked
 */
export function verifyAll(dir, pubkey, version) {
  const checked = [];
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.sig')).sort()) {
    const file = name.slice(0, -'.sig'.length);
    const trusted = checkSignature(readFileSync(join(dir, file)), readFileSync(join(dir, name), 'utf8'), pubkey);
    const signed = trusted.split('\t').find((f) => f.startsWith('version:'))?.slice('version:'.length);
    if (version && signed?.replace(/^v/, '') !== version) {
      throw new Error(`${name} is for version ${signed ?? '(none)'}, not ${version}`);
    }
    checked.push(file);
  }
  return checked;
}

/** SHA256SUMS for every file in `dir` but the sums and their signature, sorted by name. */
export function sums(dir) {
  const lines = readdirSync(dir)
    .filter((name) => !/^SHA256SUMS/.test(name) && statSync(join(dir, name)).isFile())
    .sort()
    .map((name) => `${createHash('sha256').update(readFileSync(join(dir, name))).digest('hex')}  ${name}`);
  writeFileSync(join(dir, 'SHA256SUMS'), `${lines.join('\n')}\n`);
  return lines;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      dir: { type: 'string' },
      version: { type: 'string' },
      download: { type: 'string' },
      assets: { type: 'string' },
      notes: { type: 'string', default: '' },
      pubkey: { type: 'string' },
    },
  });
  try {
    if (!values.dir) throw new Error('--dir is required');
    if (positionals[0] === 'prepare') {
      for (const key of ['version', 'download', 'assets']) if (!values[key]) throw new Error(`--${key} is required`);
      for (const file of prepare(values.dir, values)) console.log(`wrote ${file}`);
      if (!readdirSync(values.dir).includes('latest.json')) {
        console.log('no updater signatures: no latest.json, so no update will be offered for this release');
      }
    } else if (positionals[0] === 'verify') {
      if (!values.pubkey) throw new Error('--pubkey is required');
      const checked = verifyAll(values.dir, values.pubkey, values.version);
      if (!checked.length) throw new Error('no signatures to check');
      for (const file of checked) console.log(`signed by the update key: ${file}`);
    } else if (positionals[0] === 'sums') {
      for (const line of sums(values.dir)) console.log(line);
    } else {
      throw new Error('prepare, verify or sums');
    }
  } catch (err) {
    console.error(`release-assets.mjs: ${err.message}`);
    process.exit(1);
  }
}
