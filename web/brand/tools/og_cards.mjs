#!/usr/bin/env node
// Generates matching 1200x630 Open Graph PNG cards for every noshi.cc surface using rsvg-convert.
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');

// Exact geometric "n" glyph from web/brand/icon_n_black.svg (viewBox 0 0 600 606)
const N_PATH =
  'M30 0 L90 0 A30 30 0 0 0 120 -30 L120 -436 A50 50 0 0 1 170 -486 L430 -486 ' +
  'A50 50 0 0 1 480 -436 L480 -30 A30 30 0 0 0 510 0 L570 0 A30 30 0 0 0 600 -30 ' +
  'L600 -436 A170 170 0 0 0 430 -606 L170 -606 A170 170 0 0 0 0 -436 L0 -30 A30 30 0 0 0 30 0 Z';

const esc = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function renderSvg({ product, line1, line2, tags, domain }) {
  if (domain === 'app.noshi.cc') {
    const brand = readFileSync(resolve(root, 'web/brand/noshi_wordmark.svg'), 'utf8');
    const wordmark = brand.match(/<g [\s\S]*<\/g>/)[0].replace('#000', '#080808');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
      <rect width="1200" height="630" fill="white"/>
      <g transform="translate(600 315) scale(.174) translate(-1454.6 417)">${wordmark}</g>
    </svg>`;
  }
  const tagsRow = tags
    .map((t, i) => `<tspan dx="${i === 0 ? 0 : 28}">${esc(t)}</tspan>`)
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <radialGradient id="glow" cx="12%" cy="14%" r="70%">
      <stop offset="0%" stop-color="#1c1e24" stop-opacity="0.72"/>
      <stop offset="100%" stop-color="#0b0c0e" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1200" height="630" fill="#0b0c0e"/>
  <rect width="1200" height="630" fill="url(#glow)"/>

  <!-- Top lockup: rounded white n tile + noshi + optional product label -->
  <g transform="translate(92, 84)">
    <rect x="0" y="0" width="94" height="94" rx="22" fill="#f3f3f1"/>
    <g transform="translate(21, 72) scale(0.0867)">
      <path d="${N_PATH}" fill="#0b0c0e"/>
    </g>
    <text x="122" y="65" fill="#f3f3f1" font-family="Inter, -apple-system, BlinkMacSystemFont, Helvetica Neue, sans-serif" font-size="52" font-weight="700" letter-spacing="-1.6">noshi${
      product ? `<tspan dx="16" fill="#84868c" font-weight="400">${esc(product)}</tspan>` : ''
    }</text>
  </g>

  <!-- Main 2-line lowercase headline -->
  <text x="92" y="330" fill="#f3f3f1" font-family="Inter, -apple-system, BlinkMacSystemFont, Helvetica Neue, sans-serif" font-size="66" font-weight="600" letter-spacing="-2.2">${esc(line1)}</text>
  <text x="92" y="408" fill="#8e9096" font-family="Inter, -apple-system, BlinkMacSystemFont, Helvetica Neue, sans-serif" font-size="66" font-weight="600" letter-spacing="-2.2">${esc(line2)}</text>

  <!-- Subtle hairline & footer row -->
  <line x1="92" y1="494" x2="1108" y2="494" stroke="#ffffff" stroke-opacity="0.09" stroke-width="1"/>
  <text x="92" y="544" fill="#d8d8d5" font-family="Inter, -apple-system, BlinkMacSystemFont, Helvetica Neue, sans-serif" font-size="25" font-weight="500" letter-spacing="-0.3">${tagsRow}</text>
  <text x="1108" y="544" text-anchor="end" fill="#7c7e85" font-family="SF Mono, Menlo, Consolas, monospace" font-size="22" font-weight="500">${esc(domain)}</text>
</svg>`;
}

const CARDS = [
  {
    out: resolve(root, 'web/landing/og.png'),
    product: '',
    line1: 'litecoin browser',
    line2: 'for the new internet.',
    tags: ['sites', 'names', 'runes', 'ltc-20'],
    domain: 'noshi.cc',
  },
  {
    out: resolve(root, '../newinternet/noshi-web/og.png'),
    product: 'wallet',
    line1: 'litecoin, ordinals, runes',
    line2: 'and ltc-20 for chrome.',
    tags: ['non-custodial', 'utxo safe', 'taproot'],
    domain: 'wallet.noshi.cc',
  },
  {
    out: resolve(root, 'apps/crash/ui/public/og.png'),
    domain: 'app.noshi.cc',
  },
  {
    out: resolve(root, 'packages/netview/static/og.png'),
    product: 'mempool',
    line1: 'live litecoin core node,',
    line2: 'mempool, blocks and mweb.',
    tags: ['blocks', 'inscriptions', 'ord index'],
    domain: 'mempool.noshi.cc',
  },
  {
    out: resolve(root, 'web/docs/og.png'),
    product: 'docs',
    line1: 'documentation for the',
    line2: 'noshi litecoin ecosystem.',
    tags: ['browser', 'wallet', 'market', 'cli'],
    domain: 'docs.noshi.cc',
  },
];

const domains = process.argv.slice(2);
for (const domain of domains) {
  if (!CARDS.some(card => card.domain === domain)) throw new Error(`Unknown card domain: ${domain}`);
}
for (const card of CARDS) {
  if (domains.length && !domains.includes(card.domain)) continue;
  mkdirSync(dirname(card.out), { recursive: true });
  const tmpSvg = `${card.out}.tmp.svg`;
  writeFileSync(tmpSvg, renderSvg(card), 'utf8');
  try {
    execFileSync('rsvg-convert', ['-w', '1200', '-h', '630', '-o', card.out, tmpSvg], { stdio: 'inherit' });
    console.log(`wrote ${card.out}`);
  } finally {
    unlinkSync(tmpSvg);
  }
}
