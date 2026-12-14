# builder: the site builder

Our inscription service for guests, in the browser: claim a name, build a home page from a template, publish it on
Litecoin, and keep its history. It should feel like Carrd or Neocities: a top bar, five steps, big buttons. Since
2026-12-07 it wears noshi's refined platinum (black and white, pinstriped title bars, beveled buttons that press in,
monospace names, the floppy meter), under the 1997 top bar it kept: the starfield, the yellow wordmark and Builder
tag, circled step numbers, the current step in yellow, and the yellow banner. People's pages keep their own look
inside the preview. Build and Publish use the whole window, width and height. Inter is its one font file (`static/inter.woff2`, its licence beside it in `static/inter-OFL.txt`), allowed by
`font-src 'self'`. The words
are name, site, publish, version, history and restore; "inscription" only shows under Details.

Static files and one bundle. The work is done by [`ni-wallet`](../wallet) (plans and signs),
[`ni-protocol`](../protocol) (the rules) and [`ni-sites`](../sites) (the router page, the templates and the router's
link rules), all running in the page. The builder talks only to its own origin: on the [playground](../playground)
that is ord's JSON, the NI index, a mempool-style API to send with, and the faucet.

```
npm install
npm run build     # dist/: index.html, app.js, style.css, preview.html, parts.json, config.json
npm test          # the logic
```

Serve `dist/` with the playground: `node ../playground/bin/ni-playground.js --builder dist …`.

## The steps

| Step | What |
|---|---|
| 1. Name | One box, "Find your name". It looks up as you type (Search or Enter at once) and says the name it looks up ("alice" → alice.ltc). Available: claim it. Taken: its owner, a Visit link and up to four free names nearby (myalice.ltc, alice1.ltc, …). Under it, the newest names from the index. A claim is one inscription ("Claiming alice.ltc… about 2.5 minutes"), then "Yours, for good" once it is in a block. |
| 2. Build | Pick a template (`packages/sites/templates`, each shown as a live picture of its page, or a blank page, or your own folder). Edit files with a live preview; drag in files or a whole folder; a floppy meter counts toward 1.44 MB. Drafts stay in the browser (IndexedDB), saved as you type, with a "Saved" mark; ⌘S (Ctrl+S) saves at once. A toolbar stays in reach: Code, Split or Preview (how much of the page is the preview), the size, and Next: Publish. The preview switches between desktop and phone width and opens full screen (the button, or F outside the code; Escape closes it). |
| 3. Publish | The page as it goes live, big (the same preview, desktop or phone, full screen), beside one summary: new files, reused files, the site home (first time), network fee, postage, total in LTC. One button, progress, then the live links: the mirror's `/ni/<name>/` and the site's id. The first publish creates the site and points the name at it; later ones add a version with a note ("What changed?"). |
| 4. History | Versions newest first (note, block, files changed). View one on the mirror (`/ni/<name>@n/`), compare two (changed files and a line diff), restore one: a new version with the old version's files, which are already on-chain, so only the version itself is inscribed. |
| 5. Settings | Point the name at the site, its records (`ltc` address, `avatar`), the webrings the site lists (sent with the next version) and a new webring, and a transfer of the name or the site to an address (typed confirmation, a clear warning). |
| Single file | One file, on its own or as the child of something the wallet holds (collections). Linked from the footer. |
| Name index | `#names`, from the top bar and the footer: every name on the network, newest first with when it was claimed (`/ni/api/names`, a page at a time), a filter, Visit for a name known to have a site, else Look up (the Name step), and "Is <name> free?" for a name not in the list. With more names than are loaded, the filter also asks `/ni/api/search`. An index without `/ni/api/names` (the playground's ord from 2026-11-01) gets the .ltc names from `/ni/api/search`, by name, and the page says so. `/` jumps to the search box on either page. |

On the playground the banner has its own **Get play coins** button (it makes or unlocks the wallet first). A claim
waiting longer than about four blocks (at least 10 minutes) says what it waits for: the block, or the index to list
the name once it is in one, and to keep the page open.

A job (a claim, a publish, a restore) keeps running while you move between steps. A claim stopped after its first
step (a reload, a closed tab) finishes when the wallet is unlocked again: the signed reveal is kept, never a key.
If the reveal would come too late, nothing is sent and the claim's coins are swept back.

## The wallet

Built in, one per browser. Create (a phrase is generated, sealed with a passphrase), import a phrase, unlock, lock,
send, and show the phrase only after the passphrase is typed again. The phrase is sealed with scrypt (N=2¹⁶, r=8, p=1:
64 MB, a second or two on a phone) and AES-256-GCM, in the same document shape as the `noshi` CLI's `wallet.json`,
and kept in IndexedDB on the builder's origin. The receive and change addresses are kept in the clear, so a locked
wallet still shows its balance and names.

When a summary costs more than the wallet holds, a funding box shows a QR code (`litecoin:<address>?amount=<what's
missing>`) and waits; once the coins are in a block, the button wakes up. On the playground, "Get play coins" asks
the faucet. Guests can build before they have a wallet; the draft moves to the wallet when it is created.

## Safety

- Keys never leave the page: only signed transactions go out (`POST /api/tx`).
- No third-party scripts, styles, fonts, analytics or CDNs. The CSP (a meta tag) allows only the builder's own files:
  `script-src 'self'; style-src 'self'; connect-src 'self'; frame-src 'self'`, no inline anything. The playground
  adds `frame-ancestors 'self'`, and the app refuses to run framed.
- The preview never runs on the wallet's origin. `preview.html` is framed with `sandbox="allow-scripts"` (no
  `allow-same-origin`), so it runs in an opaque origin, and it refuses to do anything otherwise. It shows the draft
  page in a `srcdoc` frame. The draft is not put in a `srcdoc` of the builder itself because a `srcdoc` takes its
  parent's CSP: that would either block the draft's own scripts and styles or loosen the wallet page's policy. The
  shell's policy allows inline scripts and styles and `data:` URLs only; nothing loads from the network.
- In the preview, every relative URL that points into the draft becomes a `data:` URL (stylesheets are inlined),
  using the router's own rules (`treeTarget` in `packages/sites/router/router.js`), so links resolve as they will
  on-chain. Clicking a draft page opens it in the editor.
- Inscriptions' bytes come from the playground's `/api/content/<id>`, a download a browser won't render (`contentFetch`
  in `ni-playground/client`).

## Config

`config.json` (copied into `dist/` by the build; `--config <file>` picks another):

| Key | What |
|---|---|
| `network` | `mainnet`, `testnet` or `regtest` (the playground's `/api/playground` overrides it) |
| `playground` | `true` on the playground: network, block time and the faucet come from `/api/playground` |
| `mirror` | the NI gateway for Visit and View links (`<mirror>/ni/<name>/`) |
| `feeRate` | litoshis/vB; default: the API's half-hour estimate |
| `blockSeconds` | for "about N minutes"; default: the playground's block interval, else 150 |

## Files

| File | What |
|---|---|
| `src/app.js` | the steps and the wallet dialog |
| `src/chain.js` | everything asked of the chain, and the flows: claim, publish, restore, name, ring, file, payment, transfer. `plan()` prices a plan with a stand-in coin when the wallet is short. |
| `src/keystore.js`, `src/store.js` | the sealed phrase; IndexedDB |
| `src/draft.js`, `src/preview.js` | drafts (folder drops, renames, the floppy); the preview's self-contained page |
| `src/names.js`, `src/diff.js` | what the name box says; tree and line diffs |
| `src/qr.js` | a QR encoder (byte mode, level M, versions 1–10), checked module for module against the `qrcode` package |
| `src/ui.js`, `src/format.js`, `src/config.js` | DOM helpers, jobs and the summary; amounts; settings |
| `static/` | `index.html`, `style.css`, `preview.html` |
| `tools/build.mjs` | esbuild bundle (`@noble/hashes` deduplicated), static files, `parts.json` (router page and templates from ni-sites), `config.json` |

## A local look

`tools/dev.mjs` serves a build and passes every other GET to a live playground, so the page has one origin and real
data. It refuses POSTs (faucet, sending) unless started with `--allow-post`.

```
node tools/build.mjs --config <the playground's config.json> --out /tmp/builder-dist
node tools/dev.mjs --dist /tmp/builder-dist          # http://localhost:4330/
node tools/dev.mjs --dist /tmp/builder-dist --gifs /Volumes/ExternalSSD/HARD_K/IMAGES/raregifs/gif-archive/selects
```

## The GIF shelf

A drawer above the editor (the GIFs button in the toolbar) of GeoCities GIFs from the raregifs archive: 23,038 picked
from about 100,000 harvested from GifCities and the Wayback Machine, each with its original address and capture. It
searches by name and GeoCities neighbourhood (`alien`, `email`, `construction`, `Area51`) and filters by shape. A
click fetches the GIF, adds it to the draft as `img/<name>.gif` (a second copy gets `-2`), and puts an `<img>` with
its size into the page: at the caret when that is inside the body, else just before `</body>`; the src is relative to
the page. From there it is an ordinary file of the site, counted on the floppy and published with it.

The server side is `tools/gifshelf.mjs` (`/gifs/api` and `/gifs/f/<shape>/<sha256>.gif`), reading the archive's
`selects/manifest.csv` in `selects/collection.csv`'s order and files from `selects/` only; anything the archive
flagged for safety, IP or personal data stays off. The button shows only where `/gifs/api` answers, so a builder on
a server without the shelf looks as before. Every GIF's rights are "unknown" in the archive: a site that publishes
one writes it onto Litecoin for good, which the shelf says.

## Tests

```
npm test                                                         # logic, no network (12 tests)
NI_SHOTS=<dir> ../wallet/tools/regtest.sh run node --test test/builder.e2e.mjs
```

The end-to-end test runs on the box's regtest chain: it indexes the chain with the Node indexer (`NI_INDEXER_DB`
keeps the index between runs), builds the builder with that indexer as its mirror, starts the playground (a block
every 3 seconds) and drives headless Chromium. A new wallet; a claim with an empty wallet (the funding box, its QR
code, play coins from the faucet, then the button wakes up); the name; the home template; version 1 with
the name pointed at the site; an edit; version 2; the history with two versions and a diff; version 1 restored as
version 3 (only the version inscribed), and `/ni/<name>/` serving it. Screenshots of each step at 1280 and 390 pixels
wide. Result on 2026-10-30: 7/7. `NI_REGTEST_INDEXER=<url>` (with `NI_REGTEST_ORD` set to the same ord fork) skips
the Node indexer and uses the fork for names and as the mirror: 7/7 on 2026-10-31.
