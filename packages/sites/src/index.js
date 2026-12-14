// ni-sites: the router page every site root inscribes, and starter templates for `ni site init`.

import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { contentTypeFor, normalizePath } from 'ni-protocol';

export { routerHtml, bundle } from './build.js';
export {
  isAbsoluteUrl, isHtml, joinPath, splitUrl, pageUrl, treeTarget, resolveUrl, rewriteCss, rewriteSrcset, readPin,
  readPath, esc, listing, retroPage,
} from '../router/router.js';

const TEMPLATES = fileURLToPath(new URL('../templates/', import.meta.url));

/** Names of the starter templates (folders under templates/). */
export function templates() {
  return readdirSync(TEMPLATES, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
}

/**
 * A starter site's files, ready for publishVersion: every file under templates/<name>, by tree path.
 * @param {string} name e.g. "home"
 * @returns {Object<string,{ body: Uint8Array, contentType: string }>} paths sorted, content types from contentTypeFor
 */
export function loadTemplate(name) {
  if (!templates().includes(name)) throw new Error(`no template "${name}" (have: ${templates().join(', ')})`);
  const dir = `${TEMPLATES}${name}/`;
  const paths = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((d) => d.isFile())
    .map((d) => `${d.parentPath ?? d.path}/${d.name}`.slice(dir.length).replace(/^\/+/, '')).sort();
  const files = {};
  for (const path of paths) {
    if (normalizePath(path) === null) throw new Error(`templates/${name}/${path} is not a valid tree path`);
    files[path] = { body: new Uint8Array(readFileSync(dir + path)), contentType: contentTypeFor(path) };
  }
  return files;
}
