// ni — a site folder as publishVersion's `files`: every file under it by relative path, with its content type.
// Skipped: dotfiles and dot-folders (.ni.json, .git, .DS_Store) and node_modules. `.ni.json` remembers the site's
// root and its last version, so `ni site publish` needs no flags the second time.

import { readdir, readFile, lstat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { normalizePath, contentTypeFor, MAX_TREE_ENTRIES } from 'ni-protocol';
import { readJson, writeJson } from './config.js';

const STATE = '.ni.json';
/** A 3.5" floppy: the size GeoCities-style sites are meant to fit (PROTOCOL.md, open question 5). */
export const FLOPPY = 1_474_560;

/**
 * Reads a site folder.
 * @param {string} dir
 * @returns {Promise<{ files: Object<string,{ body: Uint8Array, contentType: string }>, bytes: number }>}
 */
export async function readSiteDir(dir) {
  const files = {};
  let bytes = 0;
  async function walk(folder) {
    for (const entry of (await readdir(folder, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const full = join(folder, entry.name);
      // Symlinks could reach outside the folder (or loop); a site is plain files
      if ((await lstat(full)).isSymbolicLink()) throw new Error(`${full} is a symlink; copy the file in instead`);
      if (entry.isDirectory()) {
        await walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      const path = relative(dir, full).split(sep).join('/');
      if (normalizePath(path) !== path) throw new Error(`"${path}" can't be a site path (see PROTOCOL.md, commit)`);
      const body = new Uint8Array(await readFile(full));
      if (!body.length) throw new Error(`${path} is empty; ord can't serve an empty file`);
      files[path] = { body, contentType: contentTypeFor(path) };
      bytes += body.length;
      if (Object.keys(files).length > MAX_TREE_ENTRIES) throw new Error(`More than ${MAX_TREE_ENTRIES} files`);
    }
  }
  await walk(dir);
  if (!Object.keys(files).length) throw new Error(`${dir} has no files`);
  if (!files['index.html']) throw new Error(`${dir} has no index.html (the page a site opens with)`);
  return { files, bytes };
}

/**
 * What `.ni.json` remembers: { network, root, commit, ids, pending }, or {} for a new site.
 * @param {string} dir
 */
export async function readState(dir) {
  return readJson(join(dir, STATE), {});
}

/**
 * @param {string} dir
 * @param {object} state
 */
export async function writeState(dir, state) {
  await writeJson(join(dir, STATE), state);
}
