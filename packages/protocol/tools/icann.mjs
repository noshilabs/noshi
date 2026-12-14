// Writes src/icann.js from the pinned IANA list in ni-protocol (packages/ord/ord/crates/ni-protocol/src/icann-tlds.txt), the one copy
// both implementations read. Run it after replacing that file; test/vectors.test.js checks the two still agree.
// Usage: node tools/icann.mjs

import { readFileSync, writeFileSync } from 'node:fs';

const list = readFileSync(new URL('../../ord/ord/crates/ni-protocol/src/icann-tlds.txt', import.meta.url), 'utf8');
const [version, ...tlds] = list.trim().split('\n');
const words = tlds.map((t) => t.toLowerCase()).join(' ');
writeFileSync(new URL('../src/icann.js', import.meta.url), `// The TLDs ICANN has delegated, which NI names can't use (PROTOCOL.md, Names): IANA's list, pinned in ni-protocol
// (packages/ord/ord/crates/ni-protocol/src/icann-tlds.txt). Written by tools/icann.mjs; don't edit.
// ${version.replace(/^#\s*/, '')}

const WORDS = '${words}';

let tlds;

/** Whether ICANN has delegated \`tld\` (lowercase), as of the pinned list. */
export function isIcannTld(tld) {
  tlds ??= new Set(WORDS.split(' '));
  return tlds.has(tld);
}
`);
