# noshi launch kit

Small, self-contained pieces for noshi to inscribe on Litecoin at launch: 30 files, 66,504 bytes
together (this README not counted). Inscriptions are permanent and paid by the byte, so each piece is one file that
stands alone. These pieces are original work: no existing game, demo, logo or artwork is copied, and the noshi badge
sets the name as plain text, not the wordmark. Two folders here are not: `archive/` (the first websites, below) and
`sites/` (the demo network's sites) hold other people's work, credited in each.

Every file:

- makes no requests at all: no CDN, font, image or network call. HTML pieces carry `<link rel="icon" href="data:,">`
  so the browser doesn't ask for `/favicon.ico` either;
- has `<meta charset="utf-8">` and a `<title>` (an SVG has its `<title>` element), and a one-line comment at the top
  saying what it is;
- fills the window, follows a resize and still reads as a 200x150 thumbnail;
- stops moving under `prefers-reduced-motion: reduce`: a shader draws one still frame (redrawn on resize), an SVG or
  page drops its CSS animations;
- falls back without errors where WebGL is missing or a shader won't compile: the canvas is removed and the page's
  CSS gradient, in the piece's own colours, shows instead.

## Files

### Shaders (WebGL1, one HTML file each)

| File | Content type | Bytes | What it is | Suits |
|---|---|--:|---|---|
| `aurora.html` | `text/html;charset=utf-8` | 2,691 | Northern lights: three waving curtains over dark hills and stars | Occult, Museum |
| `caustics.html` | `text/html;charset=utf-8` | 2,706 | Pool caustics: bent Voronoi light lines over rippling pool tiles | Demoscene; personal home pages in any ring |
| `crt.html` | `text/html;charset=utf-8` | 3,100 | A test card on a curved CRT: scanlines, aperture grille, hum bar, noise, "CH 03" | Museum, Demoscene |
| `fire.html` | `text/html;charset=utf-8` | 2,438 | A wall of fire from warped value noise on a black-body ramp | Occult, Demoscene |
| `julia.html` | `text/html;charset=utf-8` | 2,240 | Julia set of a point circling the origin, orbit-trap colouring in silver and blue | Demoscene, Chainworks |
| `kaleido.html` | `text/html;charset=utf-8` | 2,449 | Kaleidoscope: eight mirrored segments folded five times, stained-glass colours | Occult, Demoscene |
| `lattice.html` | `text/html;charset=utf-8` | 2,579 | Raymarched flight through an endless steel scaffold, blue fog, glowing joints | Chainworks, Demoscene |
| `mandelbrot.html` | `text/html;charset=utf-8` | 2,267 | Mandelbrot zoom into Seahorse Valley and back, smooth colouring | Demoscene, Museum |
| `mercury.html` | `text/html;charset=utf-8` | 2,749 | Six raymarched liquid-silver metaballs melting together | Litecoin, Demoscene |
| `moire.html` | `text/html;charset=utf-8` | 2,142 | Op-art moire: three drifting ring sets combined black and silver | Vectors, Museum |
| `plasma.html` | `text/html;charset=utf-8` | 2,274 | Old-school sine plasma stepped through a violet, pink and gold palette | Demoscene |
| `silver-coin.html` | `text/html;charset=utf-8` | 3,006 | Raymarched silver coin with a reeded edge and guilloche face, spinning (no symbol on it) | Litecoin, Corner Shop |
| `starfield.html` | `text/html;charset=utf-8` | 2,729 | Starfield: eight layers of stars streaking outward over a faint nebula | Demoscene, Vectors |
| `sunset-grid.html` | `text/html;charset=utf-8` | 2,859 | Striped sun behind noise mountains over a scrolling neon floor grid | Vectors, Demoscene |
| `tunnel.html` | `text/html;charset=utf-8` | 2,295 | Polar-lookup tunnel of silver and Litecoin-blue tiles, twisting | Litecoin, Demoscene |

### 1997 web graphics

| File | Content type | Bytes | What it is | Suits |
|---|---|--:|---|---|
| `button-best-viewed.svg` | `image/svg+xml` | 1,253 | 88x31 button: "best viewed in noshi" in plain sans-serif, passing gleam | every ring |
| `button-hand-coded.svg` | `image/svg+xml` | 907 | 88x31 button: "hand coded, 100% HTML" on ruled paper, blinking cursor | Plain Text; personal home pages in any ring |
| `button-on-chain.svg` | `image/svg+xml` | 1,134 | 88x31 button: "ON-CHAIN on Litecoin" with a chain link | Litecoin, Chainworks |
| `button-webring.svg` | `image/svg+xml` | 1,001 | 88x31 button: "WEBRING member", three dots going round | every ring |
| `divider-beads.svg` | `image/svg+xml` | 1,154 | Divider bar: gold beads on a blue thread, a glowing bead rides along (400x16) | personal home pages in any ring |
| `divider-chrome.svg` | `image/svg+xml` | 1,197 | Divider bar: riveted silver rod with a passing glint (400x14) | Litecoin, Corner Shop |
| `email.svg` | `image/svg+xml` | 1,147 | Spinning envelope with twinkles and "e-mail me!" (120x100) | personal home pages in any ring; Corner Shop |
| `guestbook.svg` | `image/svg+xml` | 1,027 | "Sign my Guestbook" raised grey button with a writing quill (132x34) | personal home pages in any ring |
| `hit-counter.svg` | `image/svg+xml` | 1,749 | Hit counter look-alike: seven drums roll up to 0008128; the number is set in the file (136x34) | personal home pages in any ring; Museum |
| `new.svg` | `image/svg+xml` | 1,050 | Blinking NEW! starburst, turning slowly (100x100) | personal home pages in any ring; Corner Shop |
| `rainbow-rule.svg` | `image/svg+xml` | 895 | Rainbow rule that scrolls; stretches to any width and height (400x6) | personal home pages in any ring |
| `under-construction.svg` | `image/svg+xml` | 1,748 | Under-construction barrier: crawling stripes, two blinking amber lamps (160x104) | personal home pages in any ring |
| `webring.html` | `text/html;charset=utf-8` | 1,773 | Webring bar: Prev / Random / Next / List; set it with ?ring=ID&from=SITE (links follow /ni/ring/...) | every ring |

### Starter home pages

| File | Content type | Bytes | What it is | Suits |
|---|---|--:|---|---|
| `home-silver.html` | `text/html;charset=utf-8` | 5,962 | Starter home page, silver: bevelled window, links pane on the left; inlines NEW!, e-mail icon, chrome divider and the noshi badge | personal home pages in any ring; Litecoin |
| `home-starry.html` | `text/html;charset=utf-8` | 5,983 | Starter home page, starry night: off-centre column, visitor rail; inlines the rainbow rule, under-construction sign and hit counter | personal home pages in any ring |

## Using and changing them

- **Shaders.** Each page is a canvas, the fragment shader in `<script type="x-shader/x-fragment" id="f">` (readable
  GLSL ES 1.00, given `uniform vec2 R`, the size in pixels, and `uniform float T`, seconds), and one shared harness
  of about 1 KB. In the harness, the number passed to `d()` for reduced motion is the still frame's time, the
  `Math.min(devicePixelRatio, …)` cap and the pixel budget after it keep raymarchers smooth on big screens (1.5
  and 1.5 million pixels for those, 2 and 4 million for the rest).
- **SVGs** animate with CSS, not SMIL or script, so they move as an `<img>` too and reduced motion can stop them.
  Class and id names carry a prefix per file (`uc`, `em`, `hc`, …) so several can sit inline in one page without
  clashing, as in the starter pages. Size them with `width`/`height`; the rainbow rule stretches (`preserveAspectRatio="none"`).
- **Hit counter.** It can't count (nothing here talks to a server). Set the number by giving each drum
  `--y`: the digit times -26px, and -260px for a 0.
- **Webring bar.** `webring.html?ring=ID&from=SITE` points its links at `/ni/ring/ID/prev?from=SITE` and so on,
  the routes the site templates use; without them it says RING. To put the bar inside a page, copy the `div`
  and write the links in.
- **Starter pages** inline their pieces, so each is one file. The text, links and `RING` are placeholders.

## How it was checked (2026-12-08)

A Node script served the folder and opened every file in headless Chrome (Playwright, the Metal GPU) five ways:
normal at 800x600 (then resized to 420x700 and back), with reduced motion, with WebGL switched off
(`--disable-webgl --disable-3d-apis`), embedded in another page (an SVG as `<img>`, HTML in an `<iframe>`), and at
200x150. It recorded page errors, console errors and warnings, XML parse errors, every request the page made and every
request the server received. Result: no errors and no requests other than the file itself, in every file and pass.
One exception, and not the file's: opened by itself in a fresh browser, an SVG gets Chrome's own `/favicon.ico`
request, which an SVG can't turn off. Embedded as an `<img>` it makes none.

Not checked: Safari, Firefox, phones and weak GPUs; the shaders are highp GLSL ES 1.00, and a GPU without highp in
fragment shaders gets the gradient.

## The demo network's sites

`sites/` holds every site of noshi's demo network as files, its newest version each: the Demoscene, the games
(Studios, Arcade, Vectors), Chainworks, the Occult, Plain Text, the Museum, Litecoin, the old web's neighborhoods
(Area 51, Athens, Heartland) and the demo's Business ring. It is written by `apps/crash/ui/tools/export-sites.ts`
from the demo's own sources, made again and never edited (it is not kept in git), with `sites/sites.json` listing
each site's files, rings and size, and the files several trees share (the graphics runtime, three.js, the type): on a
chain each of those is one inscription every tree names. `node tools/serve.mjs` shows them all, live, beside the
pieces above.

The Business sites are made-up companies (a rocket maker, a graphics-chip maker, an AI laboratory and five more) in
the manner of 1996: no real company's name, mark, product or photograph is on them. Business stays in the demo and
isn't inscribed: at launch its place is taken by Corner Shop, real small businesses' and makers' own home pages
(`rings/`, the launch webrings). `crash.ltc` is a sheet of the
old name's wordmarks.

## The first websites

`archive/` holds backups, byte for byte, of the web's first sites (1989 to 1994: CERN, SLAC, Nikhef, KEK), made into
one site under a master list by `tools/archive/build.py`. They are the work of the people and institutions named for
each, not noshi's, and not under noshi's license: [archive/README.md](archive/README.md) gives each one's credit,
source and rights.

## Making it again

From apps/crash/ui, `node_modules/.bin/vite-node --config vite.config.ts tools/export-sites.ts ../../../packages/launch-kit/sites`
writes `sites/`. The shaders' GLSL is in `tools/src`, and the starter pages' parts in `tools/pages`. `node tools/build.mjs` writes
the shader pages, `node tools/compose.mjs` the starter pages and `node tools/readme.mjs` this file.
`node tools/verify.mjs` opens every file in headless Chrome five ways and lists errors and requests; it needs
Playwright (`PLAYWRIGHT`, the path to playwright-core's index.mjs, where it isn't installed) and puts its screenshots
in `SHOTS` or the system's temporary folder.
