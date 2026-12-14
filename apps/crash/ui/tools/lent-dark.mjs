// crash-ui — src/lent-dark.css, made from the desktop interface's tokens: its Graphite look's dark scheme, given to
// the pages noshi lends from it and shows as its own (.cr-sheet: history, search) and the pieces it lends onto its own
// pages (.cr-lent: a ring's Join and its keeper's tools), and to nothing else.
// The sheets that slide in (.cr-panel) and the dialogs stay light, on the dark app. A test (src/lent-dark.test.ts) fails when the file is behind the tokens.
//
//   node tools/lent-dark.mjs      (writes src/lent-dark.css)

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const TOKENS = fileURLToPath(new URL('../../../desktop/ui/src/ui/tokens.css', import.meta.url));
export const OUT = fileURLToPath(new URL('../src/lent-dark.css', import.meta.url));
const DARK = ":root[data-finish='graphite'][data-scheme='dark'] {";

/** The looks noshi wears, in the order the tokens give them: each one's tokens stand unless a later one's replace them. */
const WORN = [':root', ":root[data-look='platinum']", ":root[data-finish='graphite']"];

/** `--name: value` pairs of a block's body. */
function declared(body) {
  const out = new Map();
  for (const part of body.replace(/\/\*[\s\S]*?\*\//g, '').split(';')) {
    const at = part.indexOf(':');
    const name = part.slice(0, at).trim();
    if (at > 0 && name.startsWith('--')) out.set(name, part.slice(at + 1).trim().replace(/\s+/g, ' '));
  }
  return out;
}

/**
 * The file's text, from the tokens' text: the dark scheme's own tokens, then every token of the looks noshi wears
 * that is made from another token (`--title-fg: var(--ink)`). Those were worked out at the root, from the light
 * tokens, and are inherited as they came out: said again here, they are worked out from the dark ones.
 */
export function make(tokens) {
  const from = tokens.indexOf(DARK);
  if (from < 0) throw new Error("tokens.css has no Graphite dark scheme any more");
  const end = tokens.indexOf('\n}', from);
  const body = tokens.slice(from + DARK.length, end).replace(/^\n/, '');
  const dark = declared(body);
  const made = new Map();
  for (const block of tokens.matchAll(/(?:^|\n)(:root[^{\n]*?)\s*\{([^}]*)\}/g)) {
    if (!WORN.includes(block[1].trim())) continue;
    for (const [name, value] of declared(block[2])) {
      if (dark.has(name)) continue;
      if (value.includes('var(--')) made.set(name, value);
      else made.delete(name);
    }
  }
  const again = [...made].map(([name, value]) => `  ${name}: ${value};`).join('\n');
  return `/* crash-ui — made by tools/lent-dark.mjs, not by hand: the desktop interface's Graphite dark scheme (ui/tokens.css),
   for the pages noshi shows as its own. */
.cr-sheet, .cr-lent {
${body}
  /* made from the tokens above: said again so they are worked out from them here */
${again}
}
`;
}

/** The file as it is, and as the tokens would make it now (for the test). */
export const state = () => ({ file: readFileSync(OUT, 'utf8'), made: make(readFileSync(TOKENS, 'utf8')) });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(OUT, make(readFileSync(TOKENS, 'utf8')));
  console.log(`wrote ${OUT}`);
}
