// noshi's brand files, drawn from a few numbers: the wordmark (black and white SVG, 2400 px PNGs on black and on
// white) and the n and o tiles (black and white SVG, 1024 px PNGs).
//   node brand/tools/make.mjs        (from noshi-web; the PNGs need Google Chrome, which draws the SVGs headless)
// The drawing is this file: change a number here and run it again, rather than editing the pictures.
//
// The letters are the construction sheet's (noshi_construction_sheet.svg): stem S = 120, x-height 600 with an
// overshoot of 6, ascender 840, outer radius 170, inner 50, terminal 30. Each letter is drawn below as first designed,
// with a counter of 280; COUNTER widens every bowl and arch by moving its right-hand side. At 360 (3S) the n, o and h
// are 600 wide, as wide as the x-height is tall: square.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = join(dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const COUNTER = 360; // the n, o and h's counter: 280 as first drawn, 360 = 3S for a square n
const S_SHARE = 0.94; // the s is this share of the n's width, as the sheet sets
// Clear gaps between letters, as drawn (the sheet: equal capped white area; o|s kerned 12)
const GAPS = { no: 107.4, os: 95.4, sh: 99.5, hi: 122.9 };
const PAD = 300; // room round the wordmark in its SVG
// The tiles: the whole 1024 square, corners 230.4, the letter 1.12 times and centred; the white tile's black outline
const TILE = 1024, CORNER = 230.4, LETTER = 1.12, OUTLINE = 12.3, INSET = 6.1; // the outline's centre line

// The letters as first drawn (counter 280; n, o, h 520 wide, s 488), baseline at y = 0
const FIRST = {
  n: 'M30 0 L90 0 A30 30 0 0 0 120 -30 L120 -436 A50 50 0 0 1 170 -486 L350 -486 A50 50 0 0 1 400 -436 L400 -30 A30 30 0 0 0 430 0 L490 0 A30 30 0 0 0 520 -30 L520 -436 A170 170 0 0 0 350 -606 L170 -606 A170 170 0 0 0 0 -436 L0 -30 A30 30 0 0 0 30 0 Z',
  o: 'M170 6 L350 6 A170 170 0 0 0 520 -164 L520 -436 A170 170 0 0 0 350 -606 L170 -606 A170 170 0 0 0 0 -436 L0 -164 A170 170 0 0 0 170 6 Z M170 -114 L350 -114 A50 50 0 0 0 400 -164 L400 -436 A50 50 0 0 0 350 -486 L170 -486 A50 50 0 0 0 120 -436 L120 -164 A50 50 0 0 0 170 -114 Z',
  s: 'M458 -606 L170 -606 A170 170 0 0 0 0 -436 L0 -410 A170 170 0 0 0 170 -240 L318 -240 A50 50 0 0 1 368 -190 L368 -164 A50 50 0 0 1 318 -114 L30 -114 A30 30 0 0 0 0 -84 L0 -24 A30 30 0 0 0 30 6 L318 6 A170 170 0 0 0 488 -164 L488 -190 A170 170 0 0 0 318 -360 L170 -360 A50 50 0 0 1 120 -410 L120 -436 A50 50 0 0 1 170 -486 L458 -486 A30 30 0 0 0 488 -516 L488 -576 A30 30 0 0 0 458 -606 Z',
  h: 'M30 0 L90 0 A30 30 0 0 0 120 -30 L120 -436 A50 50 0 0 1 170 -486 L350 -486 A50 50 0 0 1 400 -436 L400 -30 A30 30 0 0 0 430 0 L490 0 A30 30 0 0 0 520 -30 L520 -436 A170 170 0 0 0 350 -606 L120 -606 L120 -810 A30 30 0 0 0 90 -840 L30 -840 A30 30 0 0 0 0 -810 L0 -30 A30 30 0 0 0 30 0 Z',
  i: 'M30 0 L90 0 A30 30 0 0 0 120 -30 L120 -570 A30 30 0 0 0 90 -600 L30 -600 A30 30 0 0 0 0 -570 L0 -30 A30 30 0 0 0 30 0 Z M45 -720 L75 -720 A45 45 0 0 0 120 -765 L120 -795 A45 45 0 0 0 75 -840 L45 -840 A45 45 0 0 0 0 -795 L0 -765 A45 45 0 0 0 45 -720 Z',
};
const FIRST_WIDTH = { n: 520, o: 520, s: 488, h: 520, i: 120 };

// Every point right of the letter's middle (x > 300) moves right by `by`: its right-hand stem, bowl or arch, whole.
// Only the points move; radii stay.
function widen(path, by) {
  const tokens = path.match(/[MLAZ]|-?\d+(?:\.\d+)?/g);
  const out = [];
  for (let k = 0; k < tokens.length; ) {
    const cmd = tokens[k++];
    const take = { M: 2, L: 2, A: 7, Z: 0 }[cmd];
    const args = tokens.slice(k, k + take).map(Number);
    k += take;
    if (take && args[take - 2] > 300) args[take - 2] = +(args[take - 2] + by).toFixed(1); // the point: the last two
    out.push(cmd + args.join(' '));
  }
  return out.join(' ');
}

const n = 520 + COUNTER - 280;
const width = { n, o: n, h: n, s: Math.floor(n * S_SHARE), i: 120 }; // 94% of 520 was drawn as 488
const glyph = Object.fromEntries(Object.keys(FIRST).map((c) => [c, widen(FIRST[c], width[c] - FIRST_WIDTH[c])]));

// The wordmark: each letter after the last, by its gap
const order = [['n', 0], ['o', GAPS.no], ['s', GAPS.os], ['h', GAPS.sh], ['i', GAPS.hi]];
let x = 0;
const placed = order.map(([c, gap], k) => {
  if (k) x += gap;
  const at = +x.toFixed(1);
  x += width[c];
  return [c, at];
});
const wordWidth = +x.toFixed(1);
const viewW = Math.round(wordWidth + 2 * PAD);
const viewH = 1446; // ascender 840 and the descender room under it, as first drawn
const wordmark = (fill) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-PAD} -1140 ${viewW} ${viewH}" width="${viewW}" height="${viewH}">` +
  `<g fill="${fill}" fill-rule="evenodd">` +
  placed.map(([c, at]) => `<path id="${c}" transform="translate(${at.toFixed(1)} 0)" d="${glyph[c]}"/>`).join('') +
  '</g></svg>\n';

// A tile: the letter centred both ways (its overshoots included), black on white with an outline, or white on black
function tile(c, dark) {
  const top = c === 'o' ? 612 : 606; // the o overshoots the baseline too
  const below = c === 'o' ? 6 : 0;
  const tx = ((TILE - width[c] * LETTER) / 2).toFixed(1);
  const ty = ((TILE - top * LETTER) / 2 + (top - below) * LETTER).toFixed(1);
  const [back, ink] = dark ? ['#000', '#fff'] : ['#fff', '#000'];
  const edge = dark ? '' :
    `<rect x="${INSET}" y="${INSET}" width="${(TILE - OUTLINE).toFixed(1)}" height="${(TILE - OUTLINE).toFixed(1)}" rx="${CORNER}" fill="none" stroke="#000" stroke-width="${OUTLINE}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${TILE} ${TILE}" width="${TILE}" height="${TILE}">` +
    `<rect width="${TILE}" height="${TILE}" rx="${CORNER}" fill="${back}"/>${edge}` +
    `<path transform="translate(${tx} ${ty}) scale(${LETTER.toFixed(3)})" d="${glyph[c]}" fill="${ink}" fill-rule="evenodd"/></svg>\n`;
}

const files = {
  'noshi_wordmark.svg': wordmark('#000'),
  'noshi_wordmark_white.svg': wordmark('#fff'),
  'icon_n_black.svg': tile('n', true),
  'icon_n_white.svg': tile('n', false),
  'icon_o_black.svg': tile('o', true),
  'icon_o_white.svg': tile('o', false),
};
for (const [name, text] of Object.entries(files)) writeFileSync(join(HERE, name), text);
console.log(`n, o, h ${n} wide (x-height 600), s ${width.s}; the wordmark ${wordWidth} wide`);
console.log('wrote', Object.keys(files).join(', '));

// The PNGs, drawn by Chrome: each SVG in a page of the PNG's size
if (!existsSync(CHROME)) {
  console.log('no Google Chrome: the PNGs are not redrawn');
  process.exit(0);
}
const wordH = Math.round((2400 * viewH) / viewW);
const pngs = [
  ['icon_n_black_1024.png', 'icon_n_black.svg', 1024, 1024, 'transparent'],
  ['icon_n_white_1024.png', 'icon_n_white.svg', 1024, 1024, 'transparent'],
  ['icon_o_black_1024.png', 'icon_o_black.svg', 1024, 1024, 'transparent'],
  ['icon_o_white_1024.png', 'icon_o_white.svg', 1024, 1024, 'transparent'],
  ['noshi_wordmark_2400_on_white.png', 'noshi_wordmark.svg', 2400, wordH, '#fff'],
  ['noshi_wordmark_2400_on_black.png', 'noshi_wordmark_white.svg', 2400, wordH, '#000'],
];
const tmp = mkdtempSync(join(tmpdir(), 'noshi-brand-'));
try {
  for (const [png, svg, w, h, back] of pngs) {
    const page = join(tmp, `${png}.html`);
    const art = files[svg].replace(/ width="[^"]*" height="[^"]*"/, ` width="${w}" height="${h}"`);
    writeFileSync(page, `<!doctype html><style>html,body{margin:0;background:${back}}svg{display:block}</style>${art}`);
    execFileSync(CHROME, ['--headless', '--disable-gpu', '--hide-scrollbars', '--default-background-color=00000000',
      `--window-size=${w},${h}`, `--screenshot=${join(HERE, png)}`, `file://${page}`], { stdio: 'ignore' });
  }
  console.log('drew', pngs.map((p) => p[0]).join(', '));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
