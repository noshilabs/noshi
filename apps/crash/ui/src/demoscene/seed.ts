// crash-ui — eight neighborhoods for the demo network (the mock's `extend`, backend/mock.ts): the Demoscene (seven
// shader demos, three of the old school and four that are real methods with their sources named: a fluid, Lorenz's
// attractor in a million points, a black hole, the Cornell box path traced; two scenes on three.js, Newell's teapot
// shaded six ways and Menger's sponge in 160,000 cubes; and a benchmark that runs them all), the
// Museum (plates, a micrograph, a plotted history and a computer film, in black and white), Vectors
// (two vector games), Chainworks (a hash tree, the supply curve and a game, all about the chain itself), the Occult
// (a seal cast from every block, a black mirror and a game) and Plain Text (a block printed out, a demo and a game,
// in characters only). Most are one page on the shared graphics runtime: the page holds its program, or names its
// shader (scene.glsl, a file of its own), and makes one call into the runtime (noshi-gpu.js), one inscription that
// every such tree names, as sites share a library by recursion; on a real chain they'd load it from /content/<id>.
// The hashing library (noshi-hash.js) is shared the same way, and so are the Demoscene's shaders: the benchmark's
// tree names each demo's scene.glsl again, and has no shader of its own. Two of the Demoscene are three.js scenes:
// the library whole (three/three.min.js, r187, MIT) is one inscription their trees and the benchmark's all name,
// with the stage they're played on (three/noshi-three.js); each scene is a script of its own (scene.js). The ring's
// type is shared the same way: Geist Mono (type/geist-mono.woff2, the regular weight's Latin, SIL Open Font License),
// one inscription of 10 KB that every site of the Demoscene names, for the small lines at the top left and the
// benchmark's sheet. The Plain Text pages are whole pages of their own with no runtime. Each page sets its theme-color,
// so noshi's bar takes its color.
//
// The libraries were named Crash* and crash-*.js before the app was noshi. Each answers to its old name too, and a
// page that asks for crash-gpu.js by that name finds it in its tree, as ord keeps an old route working when it renames
// one: what is inscribed can't be changed.
//
// The seventh is Business: eight made-up companies' sites as their webmasters might have built them in 1996, each in
// its own colors (from the 216 safe ones) and each laid out by a different hand. Three are hybrids (Upright, rockets;
// Mirrorball, graphics chips; Perspicil, data software): the 1996 surface, laid out with today's CSS on the plan such
// a company's site has now. Two of those (Perspicil, Mirrorball) have a demo behind their first screen, drawn on the
// runtime as the Demoscene's are, and Upright has drawings of its rockets. Five are HTML 3.2 and nothing else
// (Featherstone, flash memory; Lanternhall, an AI laboratory; Cuthbert, an AI assistant; Amberwain, electric cars;
// Galena, memory chips): tables, the browser's own fonts, no script and no style sheet. Each site is a folder
// (business/<site>/), and its pictures are GeoCities-era graphics from Internet Archaeology (business/pictures.ts).
//
// The eighth is Litecoin: three sites about the chain itself, made from its own sources and nothing invented. The
// founding forum post read against the code and the blocks, a ledger of events by block height, and a card catalog
// of the papers a block chain is made of. Every figure was checked against Litecoin Core's source and a block
// explorer, and every quotation against its document, on 11 and 12 November 2026 (litecoin/<site>/).

import type { InscriptionId, SiteVersion, Timestamp } from '@ni/backend/types';
import { blob, type MockState } from '@ni/backend/fixtures';
import runtime from './noshi-gpu.js?raw';
import hashing from './noshi-hash.js?raw';
import arpa from './arpa.glsl?raw';
import bench from './bench.html?raw';
import { BUSINESS } from './business/pictures';
import { LITECOIN } from './litecoin/pictures';
import chrome from './chrome.glsl?raw';
import cornell from './cornell.glsl?raw';
import columns from './columns.html?raw';
import differential from './differential.js?raw';
import fluid from './fluid.glsl?raw';
import fractal from './fractal.glsl?raw';
import genesis from './genesis.html?raw';
import halving from './halving.js?raw';
import horizon from './horizon.glsl?raw';
import hashwell from './hashwell.js?raw';
import library from './library.html?raw';
import { LIBRARY } from './library.data';
import longest from './longest.js?raw';
import lorenz from './lorenz.glsl?raw';
import mempool from './mempool.html?raw';
import merkle from './merkle.js?raw';
import micrographia from './micrographia.glsl?raw';
import orphans from './orphans.js?raw';
import scry from './scry.glsl?raw';
import sponge from './three/sponge.js?raw';
import stage from './three/noshi-three.js?raw';
import teapot from './three/teapot.js?raw';
import threeLicense from './three/LICENSE?raw';
import threeLib from './three/three.min.js?raw';
import sigil from './sigil.js?raw';
import tunnel from './tunnel.glsl?raw';
import monoLicense from './type/LICENSE?raw';
import monoFont from './type/geist-mono.woff2?inline';
import ward from './ward.js?raw';
import wonders from './wonders.glsl?raw';

/** The neighborhoods, newest first. */
const RINGS = ['Litecoin', 'Business', 'Occult', 'Plain Text', 'Chainworks', 'Vectors', 'Museum', 'Demoscene'] as const;
type Ring = (typeof RINGS)[number];

interface Demo {
  name: string;
  title: string;
  group: string;
  /** Its neighborhood, if it's in one. */
  ring?: Ring;
  /** A scene's shader, with what else the runtime is told (NoshiGPU.run's options)… */
  scene?: string;
  opts?: Record<string, unknown>;
  /** …or a three.js scene, a script that defines itself by the site's name (NoshiThree.define), with where its
   *  clock starts when it's measured… */
  three?: string;
  benchAt?: number;
  /** …or a whole program that draws lines (NoshiGPU.vector)… */
  program?: string;
  /** …or the whole page, as it stands. */
  html?: string;
  /** Its other files, by path: pictures and the like (base64). */
  files?: Record<string, string>;
  /** It hashes: the page loads noshi-hash.js too. */
  hash?: boolean;
  /** Its other pages, by path. */
  pages?: Record<string, string>;
  /** A whole page that draws on the runtime all the same: its tree names noshi-gpu.js too. */
  gpu?: boolean;
  /** What a scene is a test of, as the benchmark says it. */
  stress?: string;
  /** A page that runs every scene of a ring: its tree names their files, and it has a link to each. */
  runs?: Ring;
  message: string;
  /** Minutes ago: when it went up. */
  min: number;
}

const PARTY = 'Released at the party';
const MONO = '500 44px ui-monospace, Menlo, Consolas, monospace';

/** Every page of the rings whose sites are folders, by its place under this one: ./<ring>/<site>/<page>.html. */
const PAGES = import.meta.glob<string>(['./business/**/*.html', './litecoin/**/*.html'], { query: '?raw', import: 'default', eager: true });

/** A ring whose sites are folders: each one's pages (index.html is the front one) and its pictures. */
function folder(dir: string, ring: Ring, pictures: Record<string, Record<string, string>>) {
  return (site: string, title: string, min: number, message: string): Demo => {
    const under = `./${dir}/${site}/`;
    const all = Object.entries(PAGES).filter(([path]) => path.startsWith(under)).map(([path, text]) => [path.slice(under.length), text] as const);
    const { 'index.html': html, ...pages } = Object.fromEntries(all);
    const gpu = /src="(noshi|crash)-gpu\.js"/.test(html ?? '');
    return { name: `${site}.ltc`, title, group: `the ${ring} Ring`, ring, html, pages, gpu, files: pictures[`${site}.ltc`], min, message };
  };
}
const business = folder('business', 'Business', BUSINESS);
const litecoin = folder('litecoin', 'Litecoin', LITECOIN);

const DEMOS: Demo[] = [
  {
    name: 'bench.ltc', title: 'Benchmark', group: 'noshi', ring: 'Demoscene', html: bench, gpu: true, runs: 'Demoscene', min: 0.1,
    message: 'Nine scenes, 300 frames each',
  },
  {
    name: 'teapot.ltc', title: 'The Teapot', group: 'Witness Program', ring: 'Demoscene', three: teapot, benchAt: 30, min: 0.15,
    message: "Newell's teapot, shaded six ways", stress: 'three.js: a quarter of a million triangles, physically based, drawn again for the shadow',
    opts: { still: 33 },
  },
  {
    name: 'sponge.ltc', title: "Menger's Sponge", group: 'Extra Nonce', ring: 'Demoscene', three: sponge, min: 0.17,
    message: '160,000 cubes', stress: 'three.js: 160,000 cubes, 1,920,000 triangles a frame',
    opts: { still: 2, note: 'Karl Menger, 1926. Four rounds of it: 160,000 cubes, 30% of the cube left.' },
  },
  {
    name: 'cornell.ltc', title: 'The Cornell Box', group: 'Coinbase Maturity', ring: 'Demoscene', scene: cornell, min: 0.25,
    message: 'The measured room, path traced', stress: 'Path tracing: two paths a dot, five bounces each',
    opts: { bloom: 0, warm: 90, note: "Cornell's measured room, path traced: 2 paths a dot a frame, 5 bounces. Drag to look round." },
  },
  {
    name: 'horizon.ltc', title: 'Schwarzschild', group: 'Light Clients', ring: 'Demoscene', scene: horizon, min: 0.3,
    message: 'A black hole that does not spin', stress: 'Bent light: up to 300 steps a dot',
    opts: { bloom: 0.9, still: 40, note: 'A black hole that does not spin. Horizon at 1, light circles at 1.5, the disk starts at 3.' },
  },
  {
    name: 'lorenz.ltc', title: 'Deterministic Nonperiodic Flow', group: 'Dust Limit', ring: 'Demoscene', scene: lorenz, min: 0.35,
    message: 'Lorenz, 1963, in 1,048,576 points', stress: 'A million points moved, and drawn as lines, three times a frame',
    opts: { bloom: 0.6, warm: 150, note: 'Edward Lorenz, 1963: sigma 10, r 28, b 8/3. 1,048,576 points, a thousandth apart at the start.' },
  },
  {
    name: 'fluid.ltc', title: 'Stable Fluids', group: 'Scrypt Kiddies', ring: 'Demoscene', scene: fluid, min: 0.4,
    message: 'Stam, 1999. Drag to stir', stress: 'A fluid: 33 passes a frame into float buffers',
    opts: { bloom: 0.5, warm: 360, note: 'Jos Stam, 1999. A grid half the page, 30 rounds of pressure a frame. Drag to stir.' },
  },
  litecoin('founding', 'The Announcement', 1.02, 'The post, read against the chain'),
  litecoin('ledger', 'The Ledger', 1.04, 'Thirteen entries, by block height'),
  litecoin('papers', 'Twelve Documents', 1.06, 'A card catalog, 1976 to 2008'),
  business('upright', 'Upright', 1.1, 'Mars, eventually'),
  business('mirrorball', 'Mirrorball', 1.15, 'The rendering lab'),
  business('featherstone', 'Featherstone', 1.2, 'How much is one terabyte?'),
  business('lanternhall', 'Lanternhall', 1.25, 'Contents'),
  business('cuthbert', "Cuthbert's Home Page", 1.3, 'A letter'),
  business('perspicil', 'PERSPICIL', 1.35, 'Select one'),
  business('amberwain', 'AMBERWAIN', 1.4, 'The front door'),
  business('galena', 'Galena Semiconductor, Inc.', 1.45, 'Data sheet'),
  {
    name: 'library.ltc', title: 'The Reading Room', group: 'the Stacks', ring: 'Occult', html: library, files: LIBRARY, min: 1.5,
    message: 'Plates from The Magus (1801) and The Key of Solomon (1889)',
  },
  {
    name: 'sigil.ltc', title: 'Sigillum', group: 'the Saturn Lodge', ring: 'Occult', program: sigil, hash: true, min: 2,
    message: 'A seal for every block',
  },
  {
    name: 'scry.ltc', title: 'The Black Mirror', group: 'the Order of the Glass', ring: 'Occult', scene: scry, min: 3,
    message: 'Look, and wait',
    opts: { hud: false, still: 17 },
  },
  {
    name: 'ward.ltc', title: 'Ward', group: 'the Candle Guild', ring: 'Occult', program: ward, min: 4,
    message: 'First circle',
  },
  {
    name: 'genesis.ltc', title: 'Block Zero', group: 'Header Only', ring: 'Plain Text', html: genesis, hash: true, min: 5,
    message: 'Eighty bytes',
  },
  {
    name: 'columns.ltc', title: '80 Columns', group: 'Carriage Return', ring: 'Plain Text', html: columns, min: 6,
    message: 'Three effects, ten characters',
  },
  {
    name: 'mempool.ltc', title: 'Mempool', group: 'Fee Market', ring: 'Plain Text', html: mempool, min: 7,
    message: 'First cabinet',
  },
  {
    name: 'merkle.ltc', title: 'Merkle', group: 'Root and Branch', ring: 'Chainworks', program: merkle, hash: true, min: 8,
    message: 'Eight files, one root',
  },
  {
    name: 'halving.ltc', title: 'Halving', group: 'the Emission Office', ring: 'Chainworks', program: halving, min: 9,
    message: 'Plotted to block 3,210,077',
  },
  {
    name: 'longest.ltc', title: 'Longest Chain', group: 'Fork Choice', ring: 'Chainworks', program: longest, min: 10,
    message: 'First cabinet',
  },
  {
    name: 'orphans.ltc', title: 'Orphans', group: 'Reorg', ring: 'Vectors', program: orphans, min: 12,
    message: 'First cabinet',
  },
  {
    name: 'hashwell.ltc', title: 'Hashwell', group: 'Nonce Brothers', ring: 'Vectors', program: hashwell, min: 13,
    message: 'First cabinet',
  },
  {
    name: 'wonders.ltc', title: 'Seven Wonders', group: 'the Antipater Society', ring: 'Museum', scene: wonders, min: 15,
    message: 'Seven plates',
    opts: {
      hud: false,
      labels: [
        'I · The Great Pyramid of Giza · Egypt, c. 2560 BC',
        'II · The Hanging Gardens of Babylon · c. 600 BC',
        'III · The Statue of Zeus at Olympia · c. 435 BC',
        'IV · The Temple of Artemis at Ephesus · c. 550 BC',
        'V · The Mausoleum at Halicarnassus · c. 350 BC',
        'VI · The Colossus of Rhodes · c. 280 BC',
        'VII · The Lighthouse of Alexandria · c. 280 BC',
      ],
    },
  },
  {
    name: 'micrographia.ltc', title: 'Micrographia', group: 'the Hooke Circle', ring: 'Museum', scene: micrographia, min: 17,
    message: 'Fig. 1',
    opts: { labels: ['MICROGRAPHIA  FIG. 1', 'RHINOCEROS BEETLE   20 KV', '10 MM'], labelFont: MONO, labelAlign: 'left', still: 21, hud: false },
  },
  {
    name: 'arpa.ltc', title: 'A History of the Internet', group: 'Host Table', ring: 'Museum', scene: arpa, min: 19,
    message: 'Twelve dates',
    opts: {
      labelFont: MONO, labelAlign: 'left', still: 56, hud: false,
      labels: [
        '1969  ARPANET: FOUR COMPUTERS. THE FIRST MESSAGE WAS "LO"; THEN IT CRASHED.',
        '1971  MAIL BETWEEN MACHINES, AND THE @ SIGN TO SAY WHICH.',
        '1974  CERF AND KAHN: A PROTOCOL TO JOIN NETWORKS TO NETWORKS.',
        '1983  FLAG DAY: EVERY HOST MOVES TO TCP/IP. ONE INTERNET.',
        '1989  A PROPOSAL AT CERN: PAGES THAT LINK TO PAGES.',
        '1993  MOSAIC: A BROWSER WITH PICTURES, FOR ANYONE.',
        '1995  HOME PAGES, GUESTBOOKS, WEBRINGS. EVERYONE HAS A SITE.',
        '2004  THE PLATFORMS: EVERYONE MOVES INSIDE A FEW WALLS.',
        '2009  BITCOIN: A LEDGER NOBODY OWNS.',
        '2011  LITECOIN: THE SAME, A BLOCK EVERY 2.5 MINUTES.',
        '2023  INSCRIPTIONS: FILES GO INTO THE BLOCKS, FOR GOOD.',
        '2026  THE NEW INTERNET: SITES WITH NO SERVERS. THE RINGS COME BACK.',
        'A HISTORY OF THE INTERNET',
        'BITCOIN',
        'LITECOIN',
      ],
    },
  },
  {
    name: 'differential.ltc', title: 'Differential', group: 'the Slide Rule Film Unit', ring: 'Museum', program: differential, min: 21,
    message: 'One reel',
  },
  {
    name: 'chrome.ltc', title: 'Chrome & Copper', group: 'Block Party', ring: 'Demoscene', scene: chrome, min: 24, message: PARTY,
    stress: 'Ray marching: six metaballs, three bounces',
    opts: {
      palette: 'vga',
      scroller: 'BLOCK PARTY PRESENTS CHROME & COPPER ... SIX METABALLS, THREE BOUNCES, ZERO SERVERS ... ' +
        'INSCRIBED ON LITECOIN, PLAYED IN noshi ... GREETINGS TO SCRYPT KIDDIES, MEMPOOL MASSIVE, HALVING CREW AND ' +
        'EVERYONE STILL WRITING HTML BY HAND ... SIGN THE GUESTBOOK!',
    },
  },
  {
    name: 'tunnel.ltc', title: 'Hypertunnel', group: 'Mempool Massive', ring: 'Demoscene', scene: tunnel, min: 39, message: PARTY,
    stress: 'Ray marching: up to 140 steps a dot',
    opts: { palette: 'vga' },
  },
  {
    name: 'fractal.ltc', title: 'Fractal Party', group: 'Halving Crew', ring: 'Demoscene', scene: fractal, min: 47, message: PARTY,
    stress: 'A Mandelbulb: up to 220 steps a dot, ten rounds of the formula at each',
  },
];

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const SIZE_HERE = '<!--#include virtual="size.html" -->';
/** What Galena's first chip held, in characters: 65,536 bits. */
const FIRST_CHIP = 8192;

/** A page that says how long it is. The sentence is part of the page, so it's counted again until the count holds. */
function sized(html: string): string {
  const say = (n: number) =>
    `This page, pictures left out, is ${n.toLocaleString('en-US')} characters. ` +
    (n <= FIRST_CHIP ? `It would have fitted in one, with ${(FIRST_CHIP - n).toLocaleString('en-US')} to spare.` : `It would have needed ${Math.ceil(n / FIRST_CHIP)} of them.`);
  let n = 0;
  for (let i = 0; i < 4; i++) n = html.replace(SIZE_HERE, say(n)).length;
  return html.replace(SIZE_HERE, say(n));
}

const SCENES_HERE = '<!--#include virtual="scenes.html" -->';
/** A site's name without its ending: what a three.js scene defines itself as. */
const stem = (d: Demo) => d.name.replace(/\.\w+$/, '');
/** A scene's file in the tree of a page that runs it: scenes/<site>.glsl, or .js. */
const sceneAt = (d: Demo) => `scenes/${stem(d)}.${d.three !== undefined ? 'js' : 'glsl'}`;
/** The files every three.js scene's tree names: the library, its licence, and the stage. */
const THREE_FILES = { 'three.min.js': threeLib, 'three.LICENSE.txt': threeLicense, 'noshi-three.js': stage };
/** The Demoscene's type: Geist Mono, by the Geist Project Authors (SIL Open Font License 1.1, beside it), the regular
 *  weight's Latin. Each page of the ring declares it from a file in its tree, and the runtimes' lines are set in it. */
const MONO_FILES = { 'mono.woff2': Uint8Array.from(atob(monoFont.slice(monoFont.indexOf(',') + 1)), (c) => c.charCodeAt(0)), 'mono.LICENSE.txt': monoLicense };
const MONO_FACE = '@font-face { font-family: "Geist Mono"; src: url(mono.woff2) format("woff2"); }';
const MONO_TYPE = 'font:11px/1.55 "Geist Mono",ui-monospace,Menlo,Consolas,monospace;letter-spacing:.04em';
/** The scenes of a ring as a page that runs them has them, oldest first: a link to each shader, then three.js, its
 *  stage and each of its scenes as scripts. */
function linked(ring: Ring): string {
  const of = (which: (d: Demo) => boolean) => DEMOS.filter((d) => d.ring === ring && which(d)).reverse();
  const said = (d: Demo) => `title="${escapeHtml(d.title)}" data-test="${escapeHtml(d.stress ?? '')}"`;
  return [
    ...of((d) => d.scene !== undefined).map((d, i) => `<link rel="x-scene" id="scene${i}" href="${sceneAt(d)}" ${said(d)}>`),
    '<script src="three.min.js"></script>', '<script src="noshi-three.js"></script>',
    ...of((d) => d.three !== undefined).map((d) => `<script src="${sceneAt(d)}" data-scene="${stem(d)}" data-at="${d.benchAt ?? 0}" ${said(d)}></script>`),
  ].join('\n');
}

/** A site's page: a link to its shader, or its program; the runtime; one line to start. A whole page stands as it
 *  is, but for what it asks to have filled in, as a server-side include was: its own length, or the scenes it runs. */
function page(d: Demo): string {
  if (d.html !== undefined) return sized(d.runs ? d.html.replace(SCENES_HERE, linked(d.runs)) : d.html);
  const mono = d.ring === 'Demoscene';
  const opts = JSON.stringify({ title: `${d.title} by ${d.group}`, ...(mono ? { type: MONO_TYPE } : {}), ...d.opts });
  const hash = d.hash ? '\n<script src="noshi-hash.js"></script>' : '';
  const body = d.three !== undefined
    ? `<script src="three.min.js"></script>
<script src="noshi-three.js"></script>
<script src="scene.js"></script>
<script>NoshiThree.run(Object.assign(${opts}, { scene: ${JSON.stringify(stem(d))} }));</script>`
    : d.program !== undefined
    ? `<script src="noshi-gpu.js"></script>${hash}
<script>
${d.program}</script>`
    : `<script src="noshi-gpu.js"></script>
<script>NoshiGPU.read('scene', function (scene) { NoshiGPU.run(Object.assign(${opts}, { scene: scene })); });</script>`;
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta name="theme-color" content="#000000">
<title>${escapeHtml(d.title)}</title>${d.scene !== undefined ? '\n<link rel="x-scene" id="scene" href="scene.glsl">' : ''}${mono ? `\n<style>${MONO_FACE}</style>` : ''}
</head>
<body>
${body}
</body>
</html>
`;
}

/** The files of the sites that take the place of the first neighborhoods' pages: text as it is, the rest as data URLs. */
const KEPT_TEXT = import.meta.glob<string>(['./arcade/**/*.{html,css,js,txt}', './heritage/**/*.html'], { query: '?raw', import: 'default', eager: true });
const KEPT_DATA = import.meta.glob<string>(['./arcade/**/*.{woff,png,gif,jpg,z3}', './heritage/**/*.{jpg,png}'], { query: '?inline', import: 'default', eager: true });

/** A site of the first neighborhoods (the mock's own, backend/web.ts) made over: the name, its ring and its guestbook
 *  stay; its pages become the files of a folder here, as one version. */
interface Renewal {
  name: string;
  title: string;
  /** The folder, under this one. */
  dir: string;
  message: string;
  /** Minutes ago. */
  min: number;
  /** Files it has in common with other sites (arcade/shared/): each is one inscription, named by every tree that uses it. */
  shared?: string[];
}

/** What the four stories share: the interpreter, and the page they're typed into. */
const TERMINAL = ['jszm.js', 'terminal.js', 'terminal.css'];

const RENEWALS: Renewal[] = [
  { name: 'pixel.ltc', title: '2048', dir: 'arcade/2048', message: '2048, as its author published it', min: 0.9 },
  { name: 'dave.ltc', title: 'Zork I', dir: 'arcade/zork1', shared: TERMINAL, message: 'The story file, release 119', min: 0.8 },
  { name: 'joystick.ltc', title: 'Zork II', dir: 'arcade/zork2', shared: TERMINAL, message: 'The story file, release 63', min: 0.7 },
  { name: 'chiptune.lit', title: 'Zork III', dir: 'arcade/zork3', shared: TERMINAL, message: 'The story file, release 25', min: 0.6 },
  { name: 'mazes.ltc', title: 'Adventure', dir: 'arcade/adventure', shared: TERMINAL, message: 'Colossal Cave, 350 points', min: 0.5 },
  // Area 51: the sky, and the unexplained as documents
  { name: 'alice.ltc', title: 'Area51', dir: 'heritage/area51', message: 'The neighborhood, in its own words', min: 2.1 },
  { name: 'carol.ltc', title: "Urania's Mirror", dir: 'heritage/urania', message: 'Six cards of 1825', min: 2.2 },
  { name: 'roswell.ltc', title: 'The Roswell Report', dir: 'heritage/roswell', message: "The Air Force's own report", min: 2.3 },
  { name: 'starbase.ltc', title: 'A Method of Reaching Extreme Altitudes', dir: 'heritage/goddard', message: 'Goddard, 1919', min: 2.4 },
  { name: 'comet.lit', title: 'The World of Comets', dir: 'heritage/comets', message: 'Guillemin, 1877', min: 2.5 },
  { name: 'pluto.ltc', title: 'Pluto', dir: 'heritage/pluto', message: 'The vote of 2006, the pictures of 2015', min: 2.6 },
  { name: 'helo.ltc', title: 'Direct Lift Aircraft', dir: 'heritage/sikorsky', message: "Sikorsky's patent", min: 2.7 },
  // Athens: reading and writing
  { name: 'teach.ltc', title: 'The New-England Primer', dir: 'heritage/primer', message: 'The alphabet in rhymes', min: 3.1 },
  { name: 'hello.lit', title: 'The First Web Page', dir: 'heritage/firstpage', message: 'What it said', min: 3.2 },
  { name: 'poems.ltc', title: 'Poems by Emily Dickinson', dir: 'heritage/dickinson', message: 'Three poems, as first printed', min: 3.3 },
  { name: 'hallo.ltc', title: 'Hamburg, um 1895', dir: 'heritage/hamburg', message: 'Five photochroms and a map', min: 3.4 },
  { name: 'quotes.ltc', title: 'Poor Richard', dir: 'heritage/franklin', message: 'The almanack and the speech', min: 3.5 },
  { name: 'books.ltc', title: 'eBook #1', dir: 'heritage/gutenberg', message: 'What Michael Hart typed', min: 3.6 },
  // Heartland: the river, the kitchen, the garden
  { name: 'bob.ltc', title: 'The Compleat Angler', dir: 'heritage/angler', message: 'The edition of 1897', min: 4.1 },
  { name: 'recipes.ltc', title: 'The Boston Cooking-School Cook Book', dir: 'heritage/farmer', message: 'Brownies, 1896', min: 4.2 },
  { name: 'garden.ltc', title: 'Seed Catalogs', dir: 'heritage/seeds', message: 'Five covers and a map', min: 4.3 },
  { name: 'cats.ltc', title: 'Our Cats and All About Them', dir: 'heritage/cats', message: 'Harrison Weir, 1889', min: 4.4 },
  { name: 'quilts.lit', title: 'Quilts: Their Story and How to Make Them', dir: 'heritage/quilts', message: 'Three plates', min: 4.5 },
  { name: 'cool.ltc', title: "What's Cool", dir: 'heritage/lore', message: 'RFC 1, the smiley, the rules', min: 4.6 },
];

function renew(s: MockState, r: Renewal, height: number, when: Timestamp, shared: Map<string, InscriptionId>): void {
  const site = s.web.find((w) => w.name === r.name);
  if (!site) return;
  const under = `./${r.dir}/`;
  const commitTx = s.ids.txid();
  const tree: Record<string, InscriptionId> = {};
  let n = 1;
  const put = (path: string, body: string | Uint8Array) => {
    const id: InscriptionId = `${commitTx}i${n++}`;
    s.contents.set(id, blob(path, body));
    tree[path] = id;
  };
  const text = Object.entries(KEPT_TEXT).filter(([path]) => path.startsWith(under)).map(([path, body]) => [path.slice(under.length), body] as const);
  // the front page first, as a site's tree lists it
  for (const [path, body] of text.sort(([a], [b]) => (a === 'index.html' ? -1 : b === 'index.html' ? 1 : a < b ? -1 : 1))) put(path, body);
  for (const [path, url] of Object.entries(KEPT_DATA)) {
    if (path.startsWith(under)) put(path.slice(under.length), Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (c) => c.charCodeAt(0)));
  }
  for (const path of r.shared ?? []) {
    let id = shared.get(path);
    if (!id) {
      id = `${s.ids.txid()}i0`;
      s.contents.set(id, blob(path, KEPT_TEXT[`./arcade/shared/${path}`]!));
      shared.set(path, id);
    }
    tree[path] = id;
  }
  site.title = r.title;
  site.versions = [{
    number: 1, commitId: `${commitTx}i0`, height, message: r.message, rings: site.versions.at(-1)?.rings ?? [], tree, parent: null, at: when,
    changes: { added: Object.keys(tree).length, changed: 0, removed: 0 },
  }];
  for (const mark of s.bookmarks) if (mark.location === r.name) mark.title = r.title;
}

/**
 * The day the demo network's sites were made. They are part of the app, not of a chain, so they have no block to
 * take a time from: each launch used to make them "a minute ago" all over again. They keep their day now (the time
 * of day is not known, and is never shown once the day has passed), and their order within it (`min`).
 */
const MADE = Date.parse('2026-11-12T12:00:00');

/** Each library's name before the app was noshi. */
const OLD_NAMES: Record<string, string> = { 'noshi-gpu.js': 'crash-gpu.js', 'noshi-hash.js': 'crash-hash.js', 'noshi-three.js': 'crash-three.js' };

/** A page that still asks for a library by its old name finds it there too: the same inscription, under both. */
function oldNames(d: Demo, tree: Record<string, InscriptionId>): void {
  const texts = [d.html ?? '', ...Object.values(d.pages ?? {})];
  for (const [name, old] of Object.entries(OLD_NAMES)) {
    const id = tree[name];
    if (id && texts.some((t) => t.includes(`src="${old}"`))) tree[old] = id;
  }
}

/** Seeds the neighborhoods into `s`: the rings, the two shared libraries, and each site as a name with one version.
 *  Says what it shared, by path, for the people who come after (people.ts) to name the same inscriptions. */
export function seedDemoscene(s: MockState): Record<string, InscriptionId> {
  const now = Math.min(Date.now(), MADE);
  const iso = (min: number): Timestamp => new Date(now - min * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const at = (min: number) => Math.max(1, s.height - Math.round((min * 60) / s.blockSeconds));
  const lib: InscriptionId = `${s.ids.txid()}i0`;
  s.contents.set(lib, blob('noshi-gpu.js', runtime));
  const hasher: InscriptionId = `${s.ids.txid()}i0`;
  s.contents.set(hasher, blob('noshi-hash.js', hashing));
  const rings = new Map<Ring, InscriptionId>();
  for (const title of RINGS) rings.set(title, `${s.ids.txid()}i0`);
  // every scene is an inscription of its own, so that a page that runs it can name it too
  const scenes = new Map<string, InscriptionId>();
  for (const d of DEMOS) {
    const text = d.scene ?? d.three;
    if (text === undefined) continue;
    const id: InscriptionId = `${s.ids.txid()}i0`;
    s.contents.set(id, blob(d.three !== undefined ? 'scene.js' : 'scene.glsl', text));
    scenes.set(d.name, id);
  }
  // three.js, its licence and the stage: one inscription each, named by every tree that plays a three.js scene
  const three: Record<string, InscriptionId> = {};
  for (const [path, text] of Object.entries(THREE_FILES)) {
    three[path] = `${s.ids.txid()}i0`;
    s.contents.set(three[path], blob(path, text));
  }
  // and the Demoscene's type, with its licence: one inscription each, named by every tree of the ring
  const type: Record<string, InscriptionId> = {};
  for (const [path, body] of Object.entries(MONO_FILES)) {
    type[path] = `${s.ids.txid()}i0`;
    s.contents.set(type[path], blob(path, body));
  }

  for (const d of DEMOS) {
    const owner = s.ids.address(s.network);
    const root: InscriptionId = `${s.ids.txid()}i0`;
    const commitTx = s.ids.txid();
    const index: InscriptionId = `${commitTx}i1`;
    s.contents.set(index, blob('index.html', page(d)));
    const tree: Record<string, InscriptionId> = { 'index.html': index };
    if ((d.html === undefined && d.three === undefined) || d.gpu) tree['noshi-gpu.js'] = lib;
    if (d.three !== undefined) Object.assign(tree, three, { 'scene.js': scenes.get(d.name)! });
    if (d.hash) tree['noshi-hash.js'] = hasher;
    if (d.scene !== undefined) tree['scene.glsl'] = scenes.get(d.name)!;
    for (const o of DEMOS) if (d.runs && o.ring === d.runs && scenes.has(o.name)) tree[sceneAt(o)] = scenes.get(o.name)!;
    if (d.runs && DEMOS.some((o) => o.ring === d.runs && o.three !== undefined)) Object.assign(tree, three);
    if (d.ring === 'Demoscene') Object.assign(tree, type);
    const pictures = Object.entries(d.files ?? {});
    pictures.forEach(([path, base64], i) => {
      const id: InscriptionId = `${commitTx}i${i + 2}`;
      s.contents.set(id, blob(path, Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))));
      tree[path] = id;
    });
    Object.entries(d.pages ?? {}).forEach(([path, text], i) => {
      const id: InscriptionId = `${commitTx}i${i + 2 + pictures.length}`;
      s.contents.set(id, blob(path, text));
      tree[path] = id;
    });
    oldNames(d, tree);
    const version: SiteVersion = {
      number: 1, commitId: `${commitTx}i0`, height: at(d.min), message: d.message, rings: d.ring ? [rings.get(d.ring)!] : [], tree,
      parent: null, at: iso(d.min), changes: { added: Object.keys(tree).length, changed: 0, removed: 0 },
    };
    s.others.set(d.name, { owner, site: root, registrationId: `${s.ids.txid()}i0`, height: at(d.min + 30) });
    s.web.push({ name: d.name, title: d.title, root, owner, versions: [version], createdAt: iso(d.min) });
  }
  const shared = new Map<string, InscriptionId>();
  for (const r of RENEWALS) renew(s, r, at(r.min), iso(r.min), shared);
  for (const [title, id] of rings) {
    s.rings.push({
      id, title, members: DEMOS.filter((d) => d.ring === title).map((d) => d.name), mine: false, height: at(90),
      owner: s.ids.address(s.network), neighborhood: true, number: s.rings.reduce((n, r) => Math.max(n, r.number), 0) + 1,
    });
  }
  return { 'noshi-gpu.js': lib, 'noshi-hash.js': hasher, ...three };
}
