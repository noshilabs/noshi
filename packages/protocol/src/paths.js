// NI protocol v0: file paths in commit trees, and the content type a file gets from its extension.
//
// Paths are what a page links to (`<a href="about.html">`), so they are kept to characters that need no escaping in a
// URL path. That way the path in a link, in the tree and on the gateway is the same string, with no decoding step for
// two implementations to disagree on.

export const MAX_PATH_BYTES = 255;
export const MAX_TREE_ENTRIES = 1000;

// RFC 3986 pchar without pct-encoded: no '%', '?', '#', '\', spaces or control characters, and ASCII only, so the
// UTF-8 byte length is the string length
const SEGMENT_RE = /^[A-Za-z0-9._~!$&'()*+,;=:@-]+$/;

/**
 * Canonical form of a tree path. Paths are case-sensitive and nothing is rewritten: a path is either canonical
 * already or invalid.
 * @param {string} p e.g. "css/site.css"
 * @returns {string|null} null for a leading '/', empty, '.' or '..' segments, characters outside the URL pchar set,
 *   or more than MAX_PATH_BYTES bytes
 */
export function normalizePath(p) {
  if (typeof p !== 'string' || p.length === 0 || p.length > MAX_PATH_BYTES) return null;
  for (const segment of p.split('/')) {
    if (segment === '.' || segment === '..' || !SEGMENT_RE.test(segment)) return null;
  }
  return p;
}

const TYPES = {
  html: 'text/html;charset=utf-8',
  htm: 'text/html;charset=utf-8',
  css: 'text/css',
  js: 'text/javascript',
  mjs: 'text/javascript',
  json: 'application/json',
  txt: 'text/plain;charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  gif: 'image/gif',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  mid: 'audio/midi',
  midi: 'audio/midi',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  wasm: 'application/wasm',
  md: 'text/markdown;charset=utf-8',
  csv: 'text/csv;charset=utf-8',
  xml: 'application/xml',
  yaml: 'application/yaml',
  yml: 'application/yaml',
  toml: 'application/toml',
  py: 'text/x-python',
  bmp: 'image/bmp',
  flac: 'audio/flac',
  mp4: 'video/mp4',
  webm: 'video/webm',
  woff: 'font/woff',
  otf: 'font/otf',
  glb: 'model/gltf-binary',
  gltf: 'model/gltf+json',
  pdf: 'application/pdf',
  epub: 'application/epub+zip',
  zip: 'application/zip',
  gz: 'application/gzip',
  tar: 'application/x-tar',
  '7z': 'application/x-7z-compressed',
  exe: 'application/vnd.microsoft.portable-executable',
  apk: 'application/vnd.android.package-archive',
  jar: 'application/java-archive',
  nes: 'application/x-nes-rom',
  sfc: 'application/vnd.nintendo.snes.rom',
  smc: 'application/vnd.nintendo.snes.rom',
  gb: 'application/x-gameboy-rom',
  gbc: 'application/x-gameboy-color-rom',
  gba: 'application/x-gba-rom',
  n64: 'application/x-n64-rom',
  z64: 'application/x-n64-rom',
  nds: 'application/vnd.nintendo.nitro.rom',
  gen: 'application/x-genesis-rom',
  sms: 'application/x-sms-rom',
  gg: 'application/x-gamegear-rom'
};

/**
 * Content type to inscribe a file with, by extension (case-insensitive). The text types match ord's own table, so
 * files inscribed by us and by `ord wallet inscribe` look the same. Every other type is the one IANA has registered
 * for the format, or where it has none, the one freedesktop's shared-mime-info gives it (a console's ROM,
 * `application/x-nes-rom`).
 * @param {string} path
 * @returns {string} "application/octet-stream" for unknown extensions
 */
export function contentTypeFor(path) {
  const name = String(path).split('/').pop();
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  return Object.hasOwn(TYPES, ext) ? TYPES[ext] : 'application/octet-stream';
}
