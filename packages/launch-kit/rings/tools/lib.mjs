// What build, fill, the preview and the checks share: where things are, the tokens a home carries until its ids
// exist, filling them, and the made-up ids the preview uses in their place.
import { createHash } from 'node:crypto';
import { RINGS, KIT, KINDS } from './rings.mjs';
import { parts } from './parts.mjs';
import * as hoods from './pages/neighborhoods.mjs';
import * as plain from './pages/plain.mjs';
import * as era from './pages/era.mjs';
import * as ours from './pages/ours.mjs';

export { RINGS, KIT, KINDS };
/** launch-kit/, where the kit's pieces are */
export const KIT_DIR = new URL('../../', import.meta.url).pathname;
/** launch-kit/rings/ */
export const DIR = new URL('../', import.meta.url).pathname;
export const ID_RE = /^[0-9a-f]{64}i\d+$/;
const TOKEN_RE = /\{\{(ring|kit:[\w.-]+)\}\}/g;
/** An id as inscribed: 64 hex digits, i, and the index in its reveal; the sizes here assume an index under 10. */
export const ID_LENGTH = 66;

const DESIGNS = { ...hoods, ...plain, ...era, ...ours };
const camel = (slug) => slug.replace(/-(\w)/g, (_, c) => c.toUpperCase());

/** A ring's home page as it will be inscribed, its {{tokens}} still in it. */
export function template(ring) {
  const design = DESIGNS[camel(ring.slug)];
  if (!design) throw new Error(`no design for ${ring.slug} (pages/*.mjs exports ${camel(ring.slug)})`);
  return design(parts(ring));
}

/** The tokens a page carries, each once. */
export const tokens = (html) => [...new Set([...html.matchAll(TOKEN_RE)].map((m) => m[1]))];

/**
 * A page with its tokens replaced by ids: `ring` the ring's id, `kit` each launch-kit piece's. Throws on a missing or
 * malformed id, and on anything that still looks like a token afterwards.
 */
export function fill(html, { ring, kit = {} }) {
  const out = html.replace(TOKEN_RE, (_, token) => {
    const id = token === 'ring' ? ring : kit[token.slice(4)];
    if (!ID_RE.test(id ?? '')) throw new Error(`no inscription id for {{${token}}}`);
    return id;
  });
  if (out.includes('{{')) throw new Error('a {{ is left after filling');
  return out;
}

/** Bytes of a string as UTF-8. */
export const size = (text) => Buffer.byteLength(text, 'utf8');

/** A page's size once filled: each token becomes an id of ID_LENGTH characters. */
export const filledSize = (html) => size(html.replace(TOKEN_RE, 'x'.repeat(ID_LENGTH)));

/** A made-up id for the preview (never on any chain): a hash of what it stands for. */
export const previewId = (key) => createHash('sha256').update(`noshi rings preview: ${key}`).digest('hex') + 'i0';

/** Every id the preview stands in with. */
export function previewIds() {
  return {
    directory: previewId('directory'),
    kit: Object.fromEntries(KIT.map((f) => [f, previewId(`kit ${f}`)])),
    rings: Object.fromEntries(RINGS.map((r) => [r.slug, previewId(`ring ${r.slug}`)])),
    homes: Object.fromEntries(RINGS.map((r) => [r.slug, previewId(`home ${r.slug}`)])),
    members: Object.fromEntries(RINGS.map((r) => [r.slug, previewId(`member list ${r.slug}`)])),
  };
}
