// The agent kit, as the playground serves it (ni-playground --docs <dir>): SKILL.md, skill.zip (new-internet/SKILL.md),
// llms.txt, openapi.json, install.sh (with the playground's download address written in, given --download-url), and
// download/ with noshi's Linux builds (tools/release.sh: noshi-<target>.tar.gz, the names install.sh fetches) and their
// SHA256SUMS. It also copies SKILL.md
// to crates/ni-cli/assets/, which the Rust ni installs for Claude Code (`ni agents connect claude-code --write`);
// test/kit.test.js fails until the copy is the same.
//   node tools/kit.mjs [--out <dir>] [--download <dir with the BINARIES>] [--download-url <where download/ is served>]
//   node tools/kit.mjs --check            exits 1 when the Rust ni's copy of SKILL.md differs

import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { crc32 } from 'node:zlib';
import { stamp } from '../../../tools/release-assets.mjs';

const HERE = fileURLToPath(new URL('..', import.meta.url));
export const SKILL = join(HERE, 'SKILL.md');
export const RUST_SKILL = join(HERE, '../../crates/ni-cli/assets/SKILL.md');
export const KIT = join(HERE, 'kit');
/** The builds the playground offers, by name: what install.sh fetches on Linux (`noshi-<target>.tar.gz`). */
export const BINARIES = ['noshi-x86_64-unknown-linux-musl.tar.gz', 'noshi-aarch64-unknown-linux-musl.tar.gz'];

/**
 * A zip of files, stored (no compression): what skill clients read.
 * @param {Array<[string, Uint8Array]>} files path in the zip, bytes
 * @returns {Buffer}
 */
export function zip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  // 1980-01-01 00:00, so the same files make the same zip
  const time = 0;
  const date = (0 << 9) | (1 << 5) | 1;
  for (const [path, data] of files) {
    const name = Buffer.from(path);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(10, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x031e, 4);
    central.writeUInt16LE(10, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, Buffer.from(data));
    centrals.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * Writes the kit to `out`.
 * @param {string} out
 * @param {string} [download] a folder with the builds (BINARIES); download/ is left out without one
 * @param {string} [downloadUrl] where download/ is served, written into install.sh (else it needs NOSHI_DOWNLOAD)
 * @returns {string[]} the files written, relative to out
 */
export function build(out, download, downloadUrl) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const skill = readFileSync(SKILL);
  writeFileSync(join(out, 'SKILL.md'), skill);
  writeFileSync(join(out, 'skill.zip'), zip([['new-internet/SKILL.md', skill]]));
  for (const name of ['llms.txt', 'openapi.json']) copyFileSync(join(KIT, name), join(out, name));
  const install = readFileSync(join(KIT, 'install.sh'), 'utf8');
  writeFileSync(join(out, 'install.sh'), downloadUrl ? stamp(install, 'sh', downloadUrl) : install);
  const written = ['SKILL.md', 'skill.zip', 'llms.txt', 'openapi.json', 'install.sh'];
  if (download) {
    mkdirSync(join(out, 'download'), { recursive: true });
    const sums = [];
    for (const name of BINARIES.filter((n) => readdirSync(download).includes(n))) {
      const bytes = readFileSync(join(download, name));
      writeFileSync(join(out, 'download', name), bytes, { mode: 0o644 });
      sums.push(`${sha256(bytes)}  ${name}`);
      written.push(`download/${name}`);
    }
    writeFileSync(join(out, 'download', 'SHA256SUMS'), `${sums.join('\n')}\n`);
    written.push('download/SHA256SUMS');
  }
  return written;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { out: { type: 'string' }, download: { type: 'string' },
    'download-url': { type: 'string' }, check: { type: 'boolean' } } });
  const same = (() => {
    try {
      return readFileSync(RUST_SKILL).equals(readFileSync(SKILL));
    } catch {
      return false;
    }
  })();
  if (values.check) {
    if (!same) {
      console.error('crates/ni-cli/assets/SKILL.md differs from SKILL.md: node packages/skill/tools/kit.mjs');
      process.exit(1);
    }
    console.log('crates/ni-cli/assets/SKILL.md is up to date');
  } else {
    copyFileSync(SKILL, RUST_SKILL);
    const out = values.out ?? join(HERE, 'dist', 'kit');
    console.log(`${build(out, values.download, values['download-url']).join(', ')} → ${out}`);
  }
}
