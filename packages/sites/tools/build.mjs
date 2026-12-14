// Writes dist/router.html, the page to inscribe as a site root, and prints its size and sha256.
//   node tools/build.mjs

import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { routerHtml } from '../src/build.js';

const html = routerHtml();
const out = new URL('../dist/router.html', import.meta.url);
mkdirSync(new URL('.', out), { recursive: true });
writeFileSync(out, html);
const bytes = Buffer.byteLength(html);
console.log(`dist/router.html  ${bytes} bytes  sha256 ${createHash('sha256').update(html).digest('hex')}`);
