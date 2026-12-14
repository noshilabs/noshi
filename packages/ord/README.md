# ord (Litecoin): our fork

Official [ord](https://github.com/ordinals/ord) 0.29.1 plus a short Litecoin patch queue: indexer, explorer, recursive API
and runes for Litecoin. The same binary runs every mirror.

| Folder | What it is | Becomes |
|---|---|---|
| `ord/` | ord 0.29.1, branch `noshi`: the Litecoin patch queue, then the NI index ([LITECOIN.md](ord/LITECOIN.md), [NI.md](ord/NI.md)); builds alone | `<org>/ord` |
| `rust-litecoin/` | rust-bitcoin 0.32.102, branch `litecoin`: 2 commits ([LITECOIN.md](rust-litecoin/LITECOIN.md)); its crates' sources are copied to `ord/vendor/rust-litecoin` until the branch is published | `<org>/rust-litecoin` |
| `tools/` | `box.sh` (build and test on the box), `ltcify.py` (Bitcoin to Litecoin address fixtures), `ordmodel.py` (sat and rune math, for checking test values), `compare.py` (an ord server against ordinalslite.com) | stays here |
| `Dockerfile` | the `ord-ltc` image for `infra/` | |

Both forks are git repositories of their own, with upstream as `origin`/`upstream` and the old Litecoin forks as
remotes, and neither is published yet. Once they are, they become submodules here, and the `[patch.crates-io]` paths
in `ord/Cargo.toml` become git URLs. Until then the links into `ord/` and `rust-litecoin/` on this page only work in a
checkout that has them.

## Status

1. **rust-litecoin**: done (2026-10-24).
   - Ported onto rust-bitcoin **0.32.102**, which is what ord 0.29.1's lockfile resolves. `Cargo.toml` says 0.32.5.
   - HogEx (MWEB) transactions decode, checked against mainnet block 3,201,010.
   - All tests pass.
2. **bitcoincore-rpc**: not needed. Outside its wallet, ord parses `getrawtransaction` and `gettxout` with its own types
   (`src/client_ext.rs`), and the stock 0.19.0 types accept Litecoin Core's replies: unknown softfork types become
   `Other`. The fork's changes only mattered to ord-litecoin's wallet.
3. **ord**: done (2026-10-24). 1,289 tests pass. The 10 ignored tests are SATSCARD's, a Bitcoin-only card. Clippy is
   clean except one upstream lint in `src/wallet.rs`. The changes are listed in [LITECOIN.md](ord/LITECOIN.md), and
   ord-litecoin's net diff, area by area, is in [LITECOIN-DELTA.md](LITECOIN-DELTA.md).
4. **NI in ord** (2026-10-30, uncommitted; the next patch in [LITECOIN.md](ord/LITECOIN.md)). ord resolves names,
   sites and rings itself and serves ni-indexer's API, so the `ni` CLI works with its indexer set to ord's URL.
   - One new table, each name's registration: its first valid inscription ([PROTOCOL.md](../../docs/PROTOCOL.md),
     `name`), kept by the updater. Records, versions, files and rings are read at query time from
     ord's children and the inscriptions' content. The code is in `src/index/ni/` and `src/subcommand/server/ni.rs`.
   - The protocol's rules (ops, names, ids, paths, pins) come from `crates/ni-protocol` (in the fork)
     by path since 2026-10-31, the same crate the wallet uses; `src/index/ni/op.rs` only hands it an `Inscription`'s
     body, content type, content encoding and delegate. ni-protocol runs the protocol's vectors itself.
   - NI is on whenever inscriptions are indexed, from the index's first block: names count from Litecoin's first
     inscription. An index built without NI, kept by an ord without NI since, or kept by another version of NI's
     tables (`version` in `NI_SETTINGS`; 1 since names became plain text, 2026-11-09) is refused with an error that
     says to build a new one. ord's schema version is unchanged.
   - Tests: 1,312 passed with the vectors in ord. Since the extraction (2026-10-31): 1,319 pass (801 + 346 + 172; the
     vectors moved to ni-protocol, one test of the bridge stayed), and clippy is clean.
   - Regtest: `ni-rt-ord-ni` (image `ni/ord-ltc:ni`, 127.0.0.1:18082, index in `~/ni-build/regtest/ord-ni`) against
     ni-indexer run on it: 224 answers identical (every site with pins and files, every ring, owners, errors). The 9
     names that differ are the rule at work: 6 with commit and reveal in one block, 2 revealed 7 blocks after their
     commit, and a copycat that revealed first but committed later. 4 rings list those names, so their sites differ.
   - **For the browser** (2026-10-31, `src/index/ni/browse.rs`, `src/subcommand/server/ni/`): guestbooks (the `sign`
     and `guestbook` ops), what's new, webrings with each site's neighbors and the ring links
     (`/ni/ring/<id>/next|prev|random|list`), random sites, search by name and title, 404 pages that say why, visit
     counts kept by the mirror (`/ni/api/hits`, `--no-hits`, `--trust-proxy`) and site hosts (`--sites-domain`, off by
     default). Four more tables, kept by the updater: every op by kind and height (`NI_OPS`), site roots (`NI_SITES`),
     rings (`NI_RINGS`) and signs by site (`NI_SITE_TO_SIGNS`); `/ni/api/status` counts sites, rings and signs. An NI
     index from before them reads its blocks again from the start at its next block, once, so it needs no rebuild.
     Checked on regtest against ni-indexer: a chain seeded by `tools/seed-playground.mjs` (24 sites, 4 rings, 41
     signs), every answer the browser asks compared (packages/indexer `test/browse.e2e.mjs`), 8 of 8.
   - **At scale** (2026-11-01): what an answer needs is kept as blocks are indexed, so no request reads every child,
     sign, op or title: What's New (`NI_FEED`, a height turned into a position by `HEIGHT_TO_LAST_SEQUENCE_NUMBER`), a
     registration's newest set (`NI_SETS`), a site's HEAD and the rings it lists (`NI_HEADS`, `NI_RING_SITES`), what
     each index.html says (`NI_PAGES`: title, description, keywords), a ring's newest list (`NI_RING_STATES`), and each
     guestbook's signs, counts and rules (`NI_SIGNS`, `NI_SHOWN`, `NI_GUESTBOOKS`, `NI_RULES`). A name whose winner
     changes takes its signs' proof along. An index kept by an ord from before them fills them when it opens.
   - **Also new**: rings by number, `/ni/api/rings` pages, a ring's sites and join requests (`asking`), the names in a
     site's answer, search by the words of a description and keywords; visit counts with 3 visitors per address (an
     IPv6 /64) per site a day, 100,000 new ones per site, a million hashes in memory at most, only sites, saved once a
     minute off the requests' way, and no POST from another origin; site hosts sandbox `/content/` and `/r/`.
   - **Opt in, and self-contained** (2026-11-10, after an audit of the fork): NI runs only with
     `--index-ni`; without it the fork is upstream ord on Litecoin (routes, pages, stylesheet, any index). Visit
     counts are gone (`hits.rs`, `--no-hits`, `--trust-proxy`), the `/r/sat/<n>/at/<i>` proxy is upstream's again,
     NI's look is `static/ni.css`, the site hosts' middleware is layered only with `--sites-domain`, and
     `ni-protocol` (`ord/crates/`) and the rust-litecoin crates (`ord/vendor/`) are inside the fork. Every upstream
     file NI touches is listed in [NI.md](ord/NI.md). What this entry replaces above: "NI is on whenever
     inscriptions are indexed", and the visit counts.
5. **Our additions** (2026-10-31, uncommitted, with NI):
   - **`--proxy` is limited to inscription ids.** `/r/sat/<n>/at/<i>` and its content are never proxied: sats are per
     chain, and from Litecoin to ordinals.com a proxied sat lookup returned a Bitcoin sat.
   - **`--homepage <inscription-id>`** serves that inscription's content at `/`, as the gateway serves a site's files.
     The explorer stays reachable from `/blocks` and the nav.
   - **Explorer pages for NI**: the search box sends `label.tld` to `/name/<name>` (status, registration, owner, where
     it points, records, history; JSON with `Accept: application/json`). Inscription pages get a short NI box (name
     registration, points to, version n of a site with the files changed, site root, webring). The home page has a name
     search and the newest names; address pages list the names they hold.
   - **Theme**: the blue desk and beveled windows of `infra/status`, in `static/index.css`. ord's layout is unchanged.
   - The code is in `src/templates/ni.rs`, `templates/name.html`, `templates/ni-*.html` and the resolver in
     `src/index/ni/`. Upstream files change only where they call it.
6. **Acceptance**: a full mainnet index on the box, then a random sample compared with ordinalslite.com (inscription
   numbers, content, parents/children, rune balances).
   - **Early check passed** (2026-10-25): an inscriptions-only index of the first 8 days, to block 2,429,999, has the
     same count as ordinalslite.com (54,776; the next one, #54,776, is in block 2,430,000).
   - It matched on every check: 450 sampled inscriptions (id, block, type, size, fee, time, parents, charms), the
     content of 60 of them, and the inscription lists of 5 blocks.
   - **Full index: passed** (2026-10-30). Built with sats, runes and addresses; reached the tip in under five days.
     Both servers were at block 3,204,541, with 26,845,521 blessed and 3,036 cursed inscriptions on ours. Everything
     matched:
     - 480 inscriptions, including the first 100, the newest 50 and 30 cursed ones;
     - 59 contents;
     - the inscription lists of 5 blocks;
     - 29 of the 684 runes (id, etching, block, terms, premine, mints, burned, mintable, parent).

     One content, `3953a0df…c9071i70`, is brotli-encoded. Our ord (no `--decompress`) serves it only to clients that
     accept `br`, and urllib doesn't. ordinalslite.com decompresses it on the server. Decoded, both are the same 2,526
     bytes.
   - The check is `tools/compare.py <ord url> [sample]`.

Litecoin Core must run with `rpcserialversion=1` (`infra/node/litecoin.conf` sets it). The default adds MWEB data to raw
blocks, and ord can't decode that.

## Building and testing

Builds can run on a remote Linux machine. `tools/box.sh` goes through the monorepo's
[`tools/box.sh`](../../tools/box.sh), which mirrors the monorepo's layout in `~/ni-build/mono`:

```sh
tools/box.sh ord 'cargo test --workspace'
tools/box.sh ord 'cargo clippy --all --all-targets -- --deny warnings -A clippy::collapsible_match'
```

The fork builds alone (`crates/ni-protocol` and `vendor/rust-litecoin` are inside it): `docker build -t ni/ord-ltc .`,
or `docker compose --profile ni build ord-ltc` in `infra/`.

## Running (what `infra/docker-compose.yml` does)

```sh
ord --chain mainnet --data-dir /index \
    --bitcoin-rpc-url http://litecoind:9332 --cookie-file /coin/.cookie \
    --index-runes --index-addresses --index-sats \
    server --http-port 8080 [--proxy http://ord-btc:8080/]
```

The sat index (`--index-sats`) is on from the first run. It tracks every litoshi, which gives rarity, sat numbers on
inscriptions and the `/r/sat` recursive endpoints, the same as ordinalslite.com. It can't be added to an existing index
without rebuilding from zero. The cost: ord indexes from genesis rather than from the first inscription height, so the
first index takes longer and uses more disk.

## Upstreams

- [ordinals/ord](https://github.com/ordinals/ord) and [rust-bitcoin](https://github.com/rust-bitcoin/rust-bitcoin): the
  bases (CC0-1.0)
- [ynohtna92/ord-litecoin](https://github.com/ynohtna92/ord-litecoin) and
  [rust-litecoin](https://github.com/ynohtna92/rust-litecoin): source of the Litecoin changes (CC0-1.0). The activation
  heights are kept identical, so inscription numbers and rune IDs match ordinalslite.com.
- [IndigoNakamoto/ord-litecoin-upstream](https://github.com/IndigoNakamoto/ord-litecoin-upstream)
  (`fix/litecoin-mweb-fallback`): strips MWEB data from transactions that fail to decode. Not needed with
  `rpcserialversion=1` and the HogEx decoder.
