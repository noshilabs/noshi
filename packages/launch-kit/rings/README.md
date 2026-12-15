# Noshi's launch webrings

## Mainnet directory

**Already inscribed.** Use the existing records for the desktop app. The historical homepage kit below is separate from the live directory.

The [directory](https://index.noshi.cc/inscription/f2189850d768b5f7bd81974652013980274fd739ac36bf493d5d62666cf3b150i0) confirmed in Litecoin block 3,230,187. Its ten [children](https://index.noshi.cc/r/children/f2189850d768b5f7bd81974652013980274fd739ac36bf493d5d62666cf3b150i0/inscriptions/0) confirmed in block 3,230,190. Each ring started with an empty member list and its own 10,000-litoshi output. The parent returned to the keeper wallet. Keep these outputs separate and reuse the existing IDs.

| Index | Webring | Inscription ID |
|---|---|---|
| 0 | [Area51](https://index.noshi.cc/inscription/ff7d5942839e538e496fb71091d61442ea4be6691405be8ff4a61dbd605b31e8i0) | `ff7d5942839e538e496fb71091d61442ea4be6691405be8ff4a61dbd605b31e8i0` |
| 1 | [Arcade](https://index.noshi.cc/inscription/ff7d5942839e538e496fb71091d61442ea4be6691405be8ff4a61dbd605b31e8i1) | `ff7d5942839e538e496fb71091d61442ea4be6691405be8ff4a61dbd605b31e8i1` |
| 2 | [Litecoin](https://index.noshi.cc/inscription/ff7d5942839e538e496fb71091d61442ea4be6691405be8ff4a61dbd605b31e8i2) | `ff7d5942839e538e496fb71091d61442ea4be6691405be8ff4a61dbd605b31e8i2` |
| 3 | [Museum](https://index.noshi.cc/inscription/ff7d5942839e538e496fb71091d61442ea4be6691405be8ff4a61dbd605b31e8i3) | `ff7d5942839e538e496fb71091d61442ea4be6691405be8ff4a61dbd605b31e8i3` |
| 4 | [Open Source](https://index.noshi.cc/inscription/ff7d5942839e538e496fb71091d61442ea4be6691405be8ff4a61dbd605b31e8i4) | `ff7d5942839e538e496fb71091d61442ea4be6691405be8ff4a61dbd605b31e8i4` |
| 5 | [Chainworks](https://index.noshi.cc/inscription/ff7d5942839e538e496fb71091d61442ea4be6691405be8ff4a61dbd605b31e8i5) | `ff7d5942839e538e496fb71091d61442ea4be6691405be8ff4a61dbd605b31e8i5` |
| 6 | [Occult](https://index.noshi.cc/inscription/ff7d5942839e538e496fb71091d61442ea4be6691405be8ff4a61dbd605b31e8i6) | `ff7d5942839e538e496fb71091d61442ea4be6691405be8ff4a61dbd605b31e8i6` |
| 7 | [Demoscene](https://index.noshi.cc/inscription/ff7d5942839e538e496fb71091d61442ea4be6691405be8ff4a61dbd605b31e8i7) | `ff7d5942839e538e496fb71091d61442ea4be6691405be8ff4a61dbd605b31e8i7` |
| 8 | [Athens](https://index.noshi.cc/inscription/ff7d5942839e538e496fb71091d61442ea4be6691405be8ff4a61dbd605b31e8i8) | `ff7d5942839e538e496fb71091d61442ea4be6691405be8ff4a61dbd605b31e8i8` |
| 9 | [SoHo](https://index.noshi.cc/inscription/ff7d5942839e538e496fb71091d61442ea4be6691405be8ff4a61dbd605b31e8i9) | `ff7d5942839e538e496fb71091d61442ea4be6691405be8ff4a61dbd605b31e8i9` |

The desktop source pins `f2189850d768b5f7bd81974652013980274fd739ac36bf493d5d62666cf3b150i0` in `crates/ni-core/src/browse.rs`. The title file lists the rings in batch order. The launch paid 1,398 litoshis in fees and retained 110,000 litoshis in postage.

Check the live directory with `noshi --network mainnet ring list`. A published version that lists a ring asks to join. Verify the site root in the ring’s pending list before adding it. In builds with selective keeper support, preview a change with `noshi ring keep <ring-id> --only <site-root> --dry-run`. Repeat `--only` for each additional root in that ring. Omitting it considers every pending site.

## Optional homepage designs from the original kit

The following 30-ring plan is retained for design reference. Its generated `manifest.json`, `neighborhoods.html` and home pages are separate from the app directory batch.

They are a tribute to GeoCities and today's ringmasters, with the credit from section 4 of the research note on the
directory page and a short form at the foot of every home. noshi is not affiliated with or endorsed by Yahoo,
GeoCities, Neocities or any webring service. No ring title or slug uses those names.

## What is here

| Path | What it is |
|---|---|
| `<slug>/ring.json` | The ring itself: the `ring` op that opens it, byte for byte (no newline at the end), as `application/json` with metaprotocol `ni` |
| `<slug>/index.html` | The ring's home page, its `{{ring}}` and `{{kit:…}}` tokens still in it: under 8 KB once filled, no outside requests |
| `<slug>/manifest.json` | Everything this ring inscribes, in order, with sizes, content types, the ops' bytes and the commands |
| `neighborhoods.html` | The directory: all 30 rings by kind, with the credit. The rings are its children |
| `manifest.json` | All of it: every file, the order, the totals for all 30 and for day one, and the fee formula |
| `tools/build.mjs` | Writes everything above from `tools/rings.mjs` (the list), `tools/parts.mjs` (what every home says) and `tools/pages/` (each home's design) |
| `tools/fill.mjs` | Fills the homes with real ids once they exist (step 3) |
| `tools/preview.mjs` | A stand-in ord gateway and mirror with made-up ids, for the gallery and the checks |
| `tools/check.mjs` | Opens every page in Chrome three ways and makes a contact sheet |

After editing the list or a design: `node tools/build.mjs`.

To look at them: from `launch-kit/`, `node tools/serve.mjs` and open http://localhost:4340. The Rings section comes
first. Each home is filled with made-up ids and served by a stand-in gateway, and its member list is answered by a
stand-in mirror.

To check them: `PLAYWRIGHT=<path to playwright-core/index.mjs> node tools/check.mjs`. Set `SHOTS=<folder>` and
`SHEET=<png>` to choose where the screenshots and the contact sheet go.

## How a ring works here (NI protocol v0)

- **The ring** is a `ring` op, `{"p":"ni","op":"ring","title":"Area51","members":[]}`. It opens with no members and
  is made as a child of the directory, so noshi features it (docs/APP.md, Featured neighborhoods).
- **The home** is an ordinary site: a root (noshi's router page, with the site's Dublin Core metadata) and a first
  version. The version's commit lists the ring (`rings`). Its page says what the ring is for, how to join, and the
  ring's echo of the old web, and it shows the ring's members. A site's commit can only name a ring that already
  exists, so the homes are made after the rings.
- **The first member list** is a `ring` op made as a child of the ring, naming the home. A site is in a ring when each
  lists the other, so the home becomes the ring's first member. The home lists the ring, so it is asking to join, and
  `noshi ring keep` adds it, as it adds every site asking later.
- **The member list on a home** fills itself. Where a mirror answers (`/ni/api/ring/<id>`) it shows the members'
  titles and the ring links (Random site, Every site). On a plain ord gateway it reads the ring's newest list through
  ord's recursion (`/r/children/<ring>`, `/content/<id>`), and the ring links stay hidden. The directory finds its
  rings the same way, through `/r/children/<its own id>`.
- **Pictures** from the launch kit (buttons, dividers, the NEW! burst) are shown by inscription id
  (`/content/<id>`), so each picture is inscribed once. `webring.html` is not embedded: a sandboxed frame can't send
  the reader to the next site, and on a home there is no `from`. Each home links the ring itself instead.

## Sizes

| | All 30 | Day one (20) |
|---|--:|--:|
| Inscriptions | 160 | 110 |
| Bytes inscribed | 1,082,879 | 728,273 |
| of which the homes' router roots | 879,180 | 586,120 |
| Virtual bytes, rings opened and kept in one reveal each | 300,563 vB | 202,404 vB |
| Virtual bytes, rings opened and kept one by one | 318,996 vB | 214,481 vB |
| Transactions (one reveal each / one by one) | 128 / 244 | 88 / 164 |
| Outputs that keep postage (one reveal each / one by one) | 93 / 122 | 63 / 82 |

Both columns count the 9 kit pictures (step 0) and the directory (step 1). "One reveal each" opens every ring in one
commit and reveal (step 2) and gives every ring its first member in another (step 5); the homes are a site each
either way. The byte counts assume ids of 66 characters (an index under 10). With the rings in one reveal, rings 11
to 30 get two-digit indexes (`i10`…), which adds a byte each time their id is written.

**Fee.** The fee rate is an input. Nothing here assumes one.

```
fee     = sum over every transaction of ceil(vsize × rate)   ≈ vbytes × rate          (litoshis)
postage = outputs × 10,000                                    (stays with the inscriptions, in your wallet)
cost    = fee + postage
```

For all 30 at R litoshis per vbyte, with the rings opened and kept in one reveal each: fee ≈ 300,563 × R litoshis,
and postage = 93 × 10,000 = 930,000 litoshis (0.0093 LTC). The vbytes come from ni-wallet's `planInscribe`, which lays out
transactions the way noshi does. On the playground, `noshi … --dry-run` gave the same figures to the vbyte for the
kit (2,955 vB), the directory (2,649 vB) and a home (7,544 + 1,812 vB). `noshi --dry-run` gives the real figure for
the coins the wallet picks.

## Inscribing them, step by step

Rehearse the whole order on the playground first (play money): put `--network playground` on every command and get
coins with `noshi --network playground faucet`. Then do it on mainnet. On both, run each step with `--dry-run` first,
read the plan, then run it again without `--dry-run`. noshi asks before it sends; `--yes` skips the question.
Choose the rate with `--fee-rate <lit/vB>`.

Commands run from this folder (`launch-kit/rings/`). Keep an `ids.json` as you go, in this shape:

```json
{ "kit": { "button-webring.svg": "<id>", "…": "…" },
  "directory": "<id>",
  "rings": { "area51": "<id>", "…": "…" },
  "homes": { "area51": "<root id>", "…": "…" } }
```

**0. The kit's pictures** (9 files, 10,339 bytes; skip any the kit has inscribed already and write its id instead).

```sh
noshi inscribe ../button-webring.svg ../button-best-viewed.svg ../button-on-chain.svg ../button-hand-coded.svg \
  ../divider-beads.svg ../divider-chrome.svg ../rainbow-rule.svg ../under-construction.svg ../new.svg --dry-run
```

They go in one output, one sat apart, as `<reveal txid>i0` to `i8` in the order given. Write each id into `ids.json`.

**1. The directory.**

```sh
noshi inscribe neighborhoods.html --dry-run
```

Its id is `<reveal txid>i0`. Keep it in this wallet: every ring is made as its child, and only its holder can make
them.

**2. The rings**, children of the directory, each with no members yet: the exact bytes in `<slug>/ring.json`.
`noshi ring create --from` reads the titles from the manifest (its `rings`, in order) and opens them all in one commit
and one reveal, one output each, ids `i0`…`i29` in the manifest's order. The directory is spent once and comes back
first, so it is one block, not thirty:

```sh
noshi ring create --from manifest.json --parent <directory> --dry-run
```

The dry run on the playground (2026-12-10, at 1 lit/vB, with a directory a throwaway wallet held):

```
Create 30 webrings in one go, an output each
  child of  <directory>
  i0       Area51
  i1       Athens
  …
  i29      Plain Text
  cost      0.00302605 LTC (network fee 0.00002605, postage 0.00300000 kept with your inscriptions)
  takes     1 block (about 2.5 minutes)
```

That is 2,605 vB, the figure `manifest.json` has for step 2 to the vbyte. On mainnet, once the release pins the
directory, the `child of` line adds "(the directory: featured on start pages)".

Or one ring at a time, a block apart (each spends the directory):

```sh
noshi ring create "Area51" --parent <directory> --dry-run
```

Check one with `noshi ring show <id>` (it needs an indexer). Write the ids into `ids.json` under `rings`.

**3. Fill the homes** (offline):

```sh
node tools/fill.mjs ids.json
```

This writes `out/<slug>/index.html`, one folder per home, holding the page alone. It refuses a malformed id, a token
left unfilled, or a page over 8 KB.

**4. The homes**, one site per ring, each listing its ring. For each ring (the description is the ring's line, from
`<slug>/manifest.json`):

```sh
noshi site publish out/area51 --ring <area51 ring> -m "Ring home" \
  --description "Science fiction, fantasy, space, and the unexplained as documents." --dry-run
```

The site's title comes from the page's `<title>` ("Area51 webring"). Write each new site's root id into `ids.json`
under `homes`, then run `node tools/fill.mjs ids.json` again. It also writes `out/members/<slug>.json`: the bytes
step 5 should inscribe, to compare.

**5. Each ring's first member: its home.** Each home lists its ring, so the mirror shows it asking to join. `noshi
ring keep` adds the sites asking to each ring's list, every ring in one commit and reveal (each update a child of its
own ring):

```sh
noshi ring keep $(node -e "console.log(Object.values(require('./ids.json').rings).join(' '))") --dry-run
```

The plan has a line per ring (`<ring>  Area51: adds <home root> (0 → 1 members)`); compare an update's bytes with
`out/members/<slug>.json`. `noshi ring update <ring> --title "Area51" --member <home root>` still sets a whole list by
hand.

**6. Pin the directory.** The app features the directory's children only once the release knows the directory's id.
That is one line, in `crates/ni-core/src/browse.rs`:

```rust
pub const MAINNET_DIRECTORY: &str = "";
```

Put the directory's id between the quotes, build, and release. Until then the app falls back to its built-in list,
`NEIGHBORHOODS` (the same file), which is these 30 titles spelled as here ("Area51"), and features the oldest ring of
each title it finds.

### Joining a ring

A site joins with a version that changes only its ring list, from its folder or by name:

```sh
noshi ring join <ring> --site mysite --dry-run
noshi ring leave <ring> --site mysite --dry-run
```

Only the version's commit is inscribed (a few hundred bytes: HEAD's files by their ids, the rings, the parent), and
the site's other rings stay. In the app, a ring's page has **Join…** and **Leave…**; in the terminal app, Webrings
`a` and `d`. `noshi site publish` without `--ring` keeps the rings the newest version lists.

### Keeping the rings

Every ring but What's Cool is open: its keeper adds every site that lists it. The keeper is whoever holds the rings,
running `noshi ring keep` on demand:

```sh
noshi ring keep <ring> <ring> … --dry-run    # the plan: who is asking, the lists after, the cost
noshi ring keep <ring> <ring> …              # then send it (it asks first; --yes skips the question)
```

It reads the sites asking to join from the mirror (`/ni/api/ring/<id>`: sites whose newest version lists the ring and
which the ring doesn't list), adds them after each ring's list, oldest first, by name where the mirror knows one and
else by root, and writes every ring's whole new list in one commit and reveal. A ring with no one asking is left out;
if none has anyone asking, nothing is sent and it exits 0. It also says which listed sites don't list the ring back.

What's Cool is closed: leave it out of the keep, and its holder picks the sites with `noshi ring update`.

A ring holds at most 1,000 members, and a site lists at most 16 rings. When an open ring fills, `ring keep` adds what
fits, says the ring is full and how many are waiting, and suggests a suburb ring ("Main Street Porch"), as the
research note says: open it under the directory with `noshi ring create "Main Street Porch" --parent <directory>`.

**From cron, later.** There is no keeper service and no daemon: the command runs and exits. To run it every hour on a
machine that holds the rings, with the passphrase in a file only that user can read:

```cron
0 * * * *  noshi ring keep <ring> <ring> … --yes --passphrase-stdin < ~/.ni/keeper-pass >> ~/.ni/keeper.log 2>&1
```

Add `--json` for a log a script can read: `sent` (and `txids` when it sent), and for each ring `adds`, `leftOut` and
`notBack`. While the wallet's last change to a ring isn't in a block yet, a keep sends nothing and exits 0 with
`"waiting": true`: the mirror would still show the old list, and the next run picks it up. With a block every 2.5
minutes, an hourly run almost never waits.

## Day one: the 20

If 30 is too many for day one, open these 20 (rings 1–7, 9, 10, 17, 20–23 and 25–30 in the research note), and the
rest as soon as anyone asks:

Area51, Athens, Heartland, Arcade, SiliconValley, SoHo, SunsetStrip, Fan Club, Tokyo, WestHollywood, Main Street,
Newcomers, Under Construction, What's Cool, Demoscene, Occult, Litecoin, Chainworks, Museum, Plain Text.

The directory still lists all 30. A ring that isn't open yet shows as its title alone, and becomes a link once it is
made under the directory. `manifest.json` has these slugs under `totals.day1.slugs`. For step 2:

```sh
node -e "const m = require('./manifest.json'); console.log(m.rings.filter(r => r.day1).map(r => r.title).join('\n'))" > day1.txt
noshi ring create --from day1.txt --parent <directory> --dry-run
```

The other 10 are Cinema, Colosseum, Great Outdoors, RainForest, CapeCanaveral, CollegePark, MotorCity, Kitchen,
Menagerie and Corner Shop.

## The 30

| # | Ring | Slug | Kind | Day one | Membership | Ring op (bytes) | Home, filled (bytes) |
|--:|---|---|---|---|---|--:|--:|
| 1 | Area51 | `area51` | neighborhood | yes | open | 52 | 6,001 |
| 2 | Athens | `athens` | neighborhood | yes | open | 52 | 5,980 |
| 3 | Heartland | `heartland` | neighborhood | yes | open | 55 | 5,451 |
| 4 | Arcade | `arcade` | plain | yes | open | 52 | 6,173 |
| 5 | SiliconValley | `siliconvalley` | neighborhood | yes | open | 59 | 6,078 |
| 6 | SoHo | `soho` | neighborhood | yes | open | 50 | 5,177 |
| 7 | SunsetStrip | `sunsetstrip` | neighborhood | yes | open | 57 | 5,665 |
| 8 | Cinema | `cinema` | plain |  | open | 52 | 5,906 |
| 9 | Fan Club | `fan-club` | plain | yes | open | 54 | 5,850 |
| 10 | Tokyo | `tokyo` | neighborhood | yes | open | 51 | 5,621 |
| 11 | Colosseum | `colosseum` | neighborhood |  | open | 55 | 5,517 |
| 12 | Great Outdoors | `great-outdoors` | plain |  | open | 60 | 5,291 |
| 13 | RainForest | `rainforest` | neighborhood |  | open | 56 | 5,970 |
| 14 | CapeCanaveral | `capecanaveral` | neighborhood |  | open | 59 | 5,329 |
| 15 | CollegePark | `collegepark` | neighborhood |  | open | 57 | 5,638 |
| 16 | MotorCity | `motorcity` | neighborhood |  | open | 55 | 6,247 |
| 17 | WestHollywood | `westhollywood` | neighborhood | yes | open | 59 | 5,216 |
| 18 | Kitchen | `kitchen` | plain |  | open | 53 | 5,634 |
| 19 | Menagerie | `menagerie` | plain |  | open | 55 | 5,674 |
| 20 | Main Street | `main-street` | plain | yes | open | 57 | 5,956 |
| 21 | Newcomers | `newcomers` | era | yes | open | 55 | 5,998 |
| 22 | Under Construction | `under-construction` | era | yes | open | 64 | 5,934 |
| 23 | What's Cool | `whats-cool` | era | yes | closed | 57 | 5,568 |
| 24 | Corner Shop | `corner-shop` | plain |  | open | 57 | 6,062 |
| 25 | Demoscene | `demoscene` | ours | yes | open | 55 | 5,971 |
| 26 | Occult | `occult` | ours | yes | open | 52 | 5,465 |
| 27 | Litecoin | `litecoin` | ours | yes | open | 54 | 6,305 |
| 28 | Chainworks | `chainworks` | ours | yes | open | 56 | 5,841 |
| 29 | Museum | `museum` | ours | yes | open | 52 | 5,453 |
| 30 | Plain Text | `plain-text` | era | yes | open | 56 | 4,148 |

Kinds: **neighborhood**, GeoCities' own place words, kept as they were; **plain**, GeoCities' themes under plain
words; **era**, habits of the early web; **ours**, rings with no 1990s neighborhood behind them.

## Not tried yet

- **30 rings in one reveal, sent.** On the playground (2026-12-10) a throwaway wallet sent 3 in one reveal under a
  directory it inscribed, each an output of its own and a child of the directory by ord's index, and the bytes of
  `area51/ring.json` exactly; the 30 went as far as the dry run above. On the playground rehearsal, check that all 30
  come out as the directory's children (`/r/children/<directory>`).
- **A smaller root.** Each home's root is noshi's 29,306-byte router: 81% of the bytes. A root made as a delegate of
  one router inscription (`noshi inscribe --delegate <router> --metadata …`, then `noshi site publish … --root <it>`)
  would save about 870 KB, but no mirror or client has been tried with a delegated root. It needs the owner's review
  of the protocol before use.
