// ni-desktop-ui — tree paths and content types, as packages/protocol/src/paths.js defines them (the core has the
// same rules in ni-protocol). The interface uses them to check names while typing and to pick an editor mode.

export const MAX_PATH_BYTES = 255;
export const MAX_TREE_ENTRIES = 1000;
/** A 3.5" floppy: the size sites are meant to fit (packages/skill/src/sitedir.js). */
export const FLOPPY = 1_474_560;

const SEGMENT_RE = /^[A-Za-z0-9._~!$&'()*+,;=:@-]+$/;

/** The path when it is canonical, else null: no leading '/', no '.' or '..', URL-safe characters only. */
export function normalizePath(p: string): string | null {
  if (typeof p !== 'string' || p.length === 0 || p.length > MAX_PATH_BYTES) return null;
  for (const segment of p.split('/')) {
    if (segment === '.' || segment === '..' || !SEGMENT_RE.test(segment)) return null;
  }
  return p;
}

/**
 * The aliases a version's tree holds (`site publish --alias`): paths the draft doesn't have that name the same
 * inscription as a path it does, alias → that path. The publish dialog keeps them for the next version.
 */
export function treeAliases(tree: Record<string, string>, live: ReadonlySet<string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [path, id] of Object.entries(tree)) {
    if (live.has(path)) continue;
    const same = Object.entries(tree).find(([other, x]) => x === id && live.has(other));
    if (same) out[path] = same[0];
  }
  return out;
}

/**
 * What is wrong with an alias, as the core checks it (plan_version_with): a path of its own, not one of the site's
 * files, naming a file of the site that isn't an alias itself. Null when it is fine or not typed yet.
 */
export function aliasProblem(alias: string, path: string, files: ReadonlySet<string>, aliases: ReadonlySet<string>): string | null {
  const a = alias.trim().replace(/^\/+/, '');
  if (!a) return null;
  if (normalizePath(a) !== a) return "That can't be a site path: letters, digits and . _ ~ - between slashes.";
  if (files.has(a)) return `${a} is a file of the site already.`;
  if (aliases.has(path)) return `${path} is an alias itself: pick the file's own path.`;
  if (!files.has(path)) return 'Pick a file of the site.';
  return null;
}

const TYPES: Record<string, string> = {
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
  gg: 'application/x-gamegear-rom',
};

/** The content type a file is inscribed with, by extension: the protocol library's table (packages/protocol, paths.js). */
export function contentTypeFor(path: string): string {
  const name = String(path).split('/').pop() ?? '';
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  return Object.hasOwn(TYPES, ext) ? TYPES[ext]! : 'application/octet-stream';
}

export const isHtml = (path: string): boolean => contentTypeFor(path).startsWith('text/html');

/** True for a file the editor opens as text. */
export function isTextType(contentType: string): boolean {
  return contentType.startsWith('text/') || /^application\/(json|javascript|xml|yaml|toml)|^image\/svg\+xml/.test(contentType);
}

export const isImageType = (contentType: string): boolean => contentType.startsWith('image/');

/** "HTML", "CSS", "PNG": a content type in a few letters, for tables. */
export function shortType(contentType: string): string {
  const base = contentType.split(';')[0]!.trim();
  const known: Record<string, string> = {
    'text/html': 'HTML', 'text/css': 'CSS', 'text/javascript': 'JS', 'application/json': 'JSON',
    'text/plain': 'Text', 'image/svg+xml': 'SVG', 'image/png': 'PNG', 'image/gif': 'GIF', 'image/jpeg': 'JPEG',
    'image/webp': 'WebP', 'image/avif': 'AVIF', 'audio/mpeg': 'MP3', 'font/woff2': 'WOFF2',
    'application/octet-stream': 'Binary',
  };
  return known[base] ?? base;
}

/** The editor language for a path. */
export function editorLanguage(path: string): 'html' | 'css' | 'javascript' | 'json' | 'text' {
  const t = contentTypeFor(path);
  if (t.startsWith('text/html') || t === 'image/svg+xml') return 'html';
  if (t === 'text/css') return 'css';
  if (t === 'text/javascript') return 'javascript';
  if (t === 'application/json') return 'json';
  return 'text';
}
