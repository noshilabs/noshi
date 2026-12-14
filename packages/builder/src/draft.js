// ni-builder — the draft: a site's files while they are being edited, kept in the browser until published. Files
// are { body: Uint8Array, contentType } by tree path, the shape ni-wallet's publishVersion takes.

import { normalizePath, contentTypeFor, MAX_TREE_ENTRIES } from 'ni-protocol';

/** A 3.5" floppy: the size GeoCities-style sites are meant to fit (FLOPPY in packages/skill/src/sitedir.js). */
export const FLOPPY = 1_474_560;

const utf8 = new TextEncoder();
const utf8Decoder = new TextDecoder();

/** True for a file the editor shows as text (HTML, CSS, JS, JSON, SVG, plain text…). */
export function isTextPath(path) {
  const type = contentTypeFor(path);
  return /^text\//.test(type) || /^application\/(json|javascript)|^image\/svg\+xml/.test(type);
}

export const encodeText = (text) => utf8.encode(text);
export const decodeText = (bytes) => utf8Decoder.decode(bytes);

/** A file from text or bytes, typed by its path. */
export function makeFile(path, body) {
  return { body: typeof body === 'string' ? utf8.encode(body) : body, contentType: contentTypeFor(path) };
}

/** Bytes in all files. */
export function draftBytes(files) {
  return Object.values(files ?? {}).reduce((n, f) => n + f.body.length, 0);
}

/**
 * How full the floppy is.
 * @param {number} bytes
 * @returns {{ bytes: number, percent: number, over: boolean, left: number }}
 */
export function floppy(bytes) {
  return { bytes, percent: Math.min(100, Math.round((bytes / FLOPPY) * 1000) / 10), over: bytes > FLOPPY,
    left: FLOPPY - bytes };
}

const hidden = (path) => path.split('/').some((s) => s.startsWith('.') || s === 'node_modules');

/**
 * Dropped or chosen files added to a draft. A folder's own name is taken off (dropping "mysite/" gives
 * "index.html", not "mysite/index.html"); dotfiles and node_modules are skipped, as `ni site publish` does.
 * @param {object} files the draft's files (not changed)
 * @param {{ path: string, bytes: Uint8Array }[]} incoming paths with "/" (webkitRelativePath or a drop's entries)
 * @returns {{ files: object, added: string[], skipped: { path: string, why: string }[] }}
 */
export function addFiles(files, incoming) {
  const out = { ...files };
  const added = [];
  const skipped = [];
  const paths = incoming.map((f) => String(f.path).replace(/^\/+/, ''));
  const tops = new Set(paths.map((p) => (p.includes('/') ? p.split('/')[0] : '')));
  const strip = tops.size === 1 && !tops.has('') ? [...tops][0].length + 1 : 0;
  incoming.forEach((f, i) => {
    const path = paths[i].slice(strip);
    if (hidden(path)) return skipped.push({ path, why: 'hidden file' });
    if (normalizePath(path) !== path) {
      return skipped.push({ path, why: 'not a valid file name (letters, digits, - _ .)' });
    }
    if (!f.bytes.length) return skipped.push({ path, why: 'empty' });
    if (!Object.hasOwn(out, path) && Object.keys(out).length >= MAX_TREE_ENTRIES) {
      return skipped.push({ path, why: `more than ${MAX_TREE_ENTRIES} files` });
    }
    out[path] = makeFile(path, f.bytes);
    added.push(path);
  });
  return { files: sortFiles(out), added, skipped };
}

/** The same files, paths sorted (index.html first), so lists and plans don't depend on the order of edits. */
export function sortFiles(files) {
  const paths = Object.keys(files).sort((a, b) => (a === 'index.html' ? -1 : b === 'index.html' ? 1 : a < b ? -1 : 1));
  return Object.fromEntries(paths.map((p) => [p, files[p]]));
}

/**
 * A file renamed (or moved to a folder: "blog/post.html").
 * @returns {object} the new files
 * @throws when the new path is invalid or taken
 */
export function renameFile(files, from, to) {
  const path = String(to ?? '').trim().replace(/^\/+/, '');
  if (normalizePath(path) !== path) throw new Error(`"${path}" can't be a file name: use letters, digits, - _ . and /`);
  if (path !== from && Object.hasOwn(files, path)) throw new Error(`There is already a file called ${path}`);
  const out = {};
  for (const [p, f] of Object.entries(files)) out[p === from ? path : p] = p === from ? makeFile(path, f.body) : f;
  return sortFiles(out);
}

/** A free name like "page.html", "page-2.html". */
export function freePath(files, wanted = 'page.html') {
  if (!Object.hasOwn(files, wanted)) return wanted;
  const dot = wanted.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [wanted.slice(0, dot), wanted.slice(dot)] : [wanted, ''];
  for (let n = 2; ; n++) if (!Object.hasOwn(files, `${stem}-${n}${ext}`)) return `${stem}-${n}${ext}`;
}

/** Why a draft can't be published yet, or null. */
/**
 * Adds a GIF from the shelf to the draft as img/<name>.gif and puts an <img> for it into `page`: at `caret` (an
 * offset into the page's text) when it is inside the body, else just before </body>. The src is relative to the page.
 * @returns {{ files: object, path: string }}
 */
export function insertGif(files, page, caret, gif, bytes) {
  const path = freePath(files, `img/${gif.name}.gif`);
  const out = { ...files, [path]: makeFile(path, bytes) };
  const target = files[page];
  if (target && isTextPath(page)) {
    const text = decodeText(target.body);
    const src = '../'.repeat(page.split('/').length - 1) + path;
    const alt = gif.name.replace(/[-_]+/g, ' ');
    const tag = `<img src="${src}" width="${gif.width}" height="${gif.height}" alt="${alt}">`;
    const end = text.search(/<\/body>/i);
    // a caret above <body> (in the head, or before <html>) is no place for a picture
    const open = /<body[^>]*>/i.exec(text);
    const start = open ? open.index + open[0].length : 0;
    const placed = Number.isInteger(caret) && caret >= start && caret <= text.length;
    const at = placed ? caret : end >= 0 ? end : text.length;
    const line = at === end ? `${tag}\n` : tag;
    out[page] = makeFile(page, text.slice(0, at) + line + text.slice(at));
  }
  return { files: sortFiles(out), path };
}

export function draftProblem(files) {
  const paths = Object.keys(files ?? {});
  if (!paths.length) return 'Your site has no files yet.';
  if (!Object.hasOwn(files, 'index.html')) return 'Your site needs an index.html: the page it opens with.';
  const empty = paths.find((p) => !files[p].body.length);
  if (empty) return `${empty} is empty; save something in it or delete it.`;
  return null;
}

/** A blank starter: one page. */
export function blankSite() {
  return {
    'index.html': makeFile('index.html', `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>My Page</title>
</head>
<body>
<h1>Hello, New Internet!</h1>
<p>Write anything here.</p>
</body>
</html>
`),
  };
}

const b64decode = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/**
 * The templates bundled into parts.json by the build (from packages/sites/templates).
 * @param {{ templates: Object<string,{ title: string, about: string, files: Object<string,string> }> }} parts
 *   bodies in base64
 * @returns {{ id: string, title: string, about: string, files: object }[]}
 */
export function readTemplates(parts) {
  const list = Object.entries(parts?.templates ?? {}).map(([id, t]) => ({ id, title: t.title, about: t.about,
    files: sortFiles(Object.fromEntries(Object.entries(t.files).map(([p, b]) => [p, makeFile(p, b64decode(b))]))) }));
  return [...list,
    { id: 'blank', title: 'Blank page', about: 'One empty page. Write your own HTML.', files: blankSite() }];
}
