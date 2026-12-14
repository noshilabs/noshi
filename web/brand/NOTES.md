# noshi brand: review notes

## 2026-12-05: first generation, checked for the extension

- Wordmark SVG (`noshi_wordmark.svg`, `_white`): five paths, about 1.8 KB, no font, so no licence question. Use it
  inline in the extension with `currentColor` (welcome screen, header, About), in plain white.
- It matches the construction sheet: stem 120, x-height 600, ascender 840, outer radius 170, inner 50, terminal 30,
  dot gap one stem. Clear gaps in the SVG: n|o 107.4, o|s 95.4, s|h 99.5, h|i 122.9, as the sheet states.
- Mismatch: the sheet says "spacing unit G0 = 132 (straight|straight, h|i)" but h|i is drawn at 123. Either move
  the i 9 units right or correct the note.
- The o (520 wide, 612 tall) alone reads close to a zero; in the word it reads as o.
- Brushed silver: for large web pictures only; its texture is mush at extension sizes.
- Icons, rendered at 16, 32 and 128 px: black n reads at 16; black o reads as a box or stop button; the white tiles
  lose their 12.3-unit outline under a pixel, so on a light toolbar the edge goes. Use black n for the toolbar.
- Needed before use: pixel-snapped 16 and 32 px icons (shrunk from 1024 the stroke lands at about 2.1 px, blurred;
  aim for 2 px stroke, 5 px counter), and a 128 px store icon with the art at 96 x 96 and 16 px transparent padding
  (Chrome Web Store guidance).
- "noshi" is also a Japanese word (gift-wrapping paper).
- Not yet wired into the extension (as of 2026-12-05).

## In the wallet (2026-12-05)

The wallet was asked for in black and white with square corners, so the mark went in as the "n" in a square
tile (the brand's tile has rx 230; the wallet's has none):
- Home tab: white square with the n cut out; About and the logo image: white with a black n; toolbar: black with a
  white n.
- Toolbar sizes drawn on whole pixels: 16 px (n from x 4 to 12, 2 px stroke, 4 px counter), 32 px (4 px stroke),
  48 px (6 px stroke); 128 px is a 96 px tile with 16 px padding. A straight 16 px render of the vector put the legs
  on half pixels and blurred them, as predicted above.
- Not used yet: the wordmark (the welcome screen still sets "noshi" as text).

## The square n (2026-12-07)

The n was asked for square, not leaning tall. In the tile the side margins were bigger than the top
(220.8 against 172.7).
- The counter went from 280 to 360 (3S). The n, o and h are now 600 wide by 600 tall (5S by 5S, plus the arch's
  overshoot of 6). The s follows the sheet's 94% rule: 564 instead of 488.
- Unchanged: stem 120, x-height 600, ascender 840, the radii (170, 50, 30), the i, and the gaps between letters
  (107.4, 95.4, 99.5, 122.9). The wordmark is 2909.2 wide instead of 2593.2.
- Tiles: the letter is still 1.12 times its size, now centred. Margins are 176 at the sides and 172.6 top and bottom
  (the arch overshoots by 6).
- `tools/make.mjs` draws every SVG and PNG here from these numbers (`node brand/tools/make.mjs`). Set to the old
  counter of 280, it reproduced the six old SVGs byte for byte; the old set is in `archive/2026-12-05-tall/`.
- Not redrawn, so still the tall n:
  - `noshi_construction_sheet.svg`/`.png`: its numbers are for counter 280;
  - `noshi_wordmark_brushed_silver_on_black.png`: a texture the generator can't make;
  - the wallet extension's pixel-drawn toolbar icons (redrawn 2026-12-10, below);
  - the landing page's videos (re-recorded 2026-12-10 with the square n).
- Updated to match: the landing page and the docs (inline n and wordmark; the tile's n is 60% of the tile, was 52%,
  so its height is unchanged), and the app's icon and in-app tile (`apps/crash/src-tauri/icons/make.py`, `Mark` in
  `home.tsx`).

## The wallet's icons, square (2026-12-10)

- `tools/extension_icons.py <extension build/_raw>` draws the wallet's toolbar icons (16, 32, 48), store icon (128:
  a 96 px tile with 16 px padding), logo (210), favicon (16 to 256) and its two drawn tiles (the Home tab's,
  white with the n cut out, and About's) from the square n's path. Scales of 1/60, 1/30 and 1/20 put the 120-unit
  stems at 2, 4 and 6 px, on whole pixels.
- Still the tall n, and used nowhere in a product: `noshi_construction_sheet.svg`/`.png` and the brushed-silver
  wordmark. The old app in `apps/desktop` ("The New Internet", org.thenewinternet.app) keeps its own blue N and
  night-sky mark; it isn't the app that ships (that is `apps/crash`, org.noshi.browser, already square).
