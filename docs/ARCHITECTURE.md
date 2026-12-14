# Architecture

```
  browsers · the extension · agents (skill, noshi CLI, MCP) · inscribed pages (recursion)
                        │  https://<any mirror>, through its reverse proxy (TLS)
               ┌────────┴────────┐
               │     ord-ltc     │  one origin, so recursion works:
               │  (our ord fork, │  /, explorer, /content, /r/*            ord's own
               │   --index-ni)   │  /ni/api, /r/ni/*, /name/*              names · sites · webrings · LTC-20
               └────────┬────────┘                                         (NI protocol), in ord's index
                        │
                    litecoind
```

## Decisions

### 1. ord: a thin fork of official ord, not a merge marathon (`packages/ord`)

The research pass suggested forking `ynohtna92/ord-litecoin` (based on ord 0.20.1) and merging upstream release by release
up to 0.29.1. We go the other way: **start from official ord 0.29.1 and replay the Litecoin changes on top.** Conflicts then
scale with *our* delta (28 commits) rather than upstream's 245 commits over nine releases, and every future ord release
is a rebase of a short patch queue.

The delta is small. It was ported on 2026-10-24; what changed is in [packages/ord](../packages/ord/README.md) and
[LITECOIN-DELTA](../packages/ord/LITECOIN-DELTA.md).

- **rust-litecoin**: rust-bitcoin **0.32.102** (what ord 0.29.1's lockfile resolves) with Litecoin's chain
  parameters, which are genesis, magic, address prefixes, WIF and halving interval. It also decodes HogEx (MWEB)
  transactions. It is swapped in with `[patch.crates-io]`, as ord-litecoin does, so ord's code keeps saying
  `bitcoin::`.
- **No bitcoincore-rpc fork.** ord's indexer gets by with the stock 0.19.0. Litecoin Core runs with
  `rpcserialversion=1`, so raw blocks carry no MWEB data.
- **ord itself**: Litecoin's supply schedule (halvings every 840,000 blocks), rune activation, chain settings (ports,
  cookie path, first inscription height), 12-letter sat names, scrypt luck, block spacing. The activation heights match
  ord-litecoin, so mirrors agree with ordinalslite.com.

**We drop ord-litecoin's wallet changes.** Litecoin Core has no descriptor wallets, so ord-litecoin rewrote ord's wallet
around legacy wallets. That rewrite is the part that conflicts with every upstream release. Our wallet is its own package;
ord stays an indexer and server, and upstream's wallet code stays untouched (unused on Litecoin).

**The interface is an inscription.** One small addition to the fork: `--homepage <inscription-id>` serves that inscription
at `/` (explorer pages keep their usual paths). The portal is then on-chain and upgradeable like any NI site, and every
mirror shows the same one. Explorer pages get the retro look through CSS, so template changes stay small.

Runes, `/r/block` and `/r/tx` (the in-inscription block lookups the bitmap community got into ord), galleries and
properties all come with 0.29.1.

### 2. The protocol index: inside the fork (`--index-ni`)

Names, sites, webrings and LTC-20 tokens are indexed **by the fork itself**, with `--index-ni`: in tables of its own,
block by block from the index's first, by the rules in [PROTOCOL.md](PROTOCOL.md). ord serves the answers at `/ni/api/*`
(and `/r/ni/*` for pages, `/name/*` for people) on the same origin as `/content`, so one process is the whole mirror:
no separate indexer and no gateway in front of it, only whatever reverse proxy gives it its public address. The flag
is off by default, as `--index-runes` is; NI's tables carry their own version, so ord's schema version is unchanged,
and an index can be rebuilt from the chain at any time. The fork stays thin: NI touches twelve upstream files, about
100 lines, and the rest is in files of its own ([NI.md](../packages/ord/ord/NI.md)). The protocol's rules are the
`ni-protocol` crate inside the fork.

The JavaScript indexer (`packages/indexer`) came first. It no longer serves a mirror and is kept only as an older
reference: it doesn't apply the registration timing rule, so its names can differ from ord's.

Pages must also work on plain ord gateways (ordinalslite.com) that don't build the NI index. So every site root is also a
router page that finds its newest version itself through `/r/children` (the prototype's `ni-router.html` mechanism).
Later, index snapshots can be inscribed (bitmap's OCI pattern) so pages can look up names on any gateway; anyone can check
a snapshot by building an NI index.

### 3. Cross-chain recursion: none on the project's mirror

ord 0.29.1 has `--proxy <url>`: when an inscription isn't on the local chain, `/content/<id>` and the other recursive
endpoints are fetched from `<url>`, so a Litecoin page could use a Bitcoin inscription by its id (ids come from
transaction ids, so they can't collide between chains). The fork keeps the option, narrowed: it forwards only
inscription-id paths, where upstream forwards every 404 and would answer Litecoin sat-number lookups with Bitcoin's
sats. **The project's mirror runs without it since 2026-12-09**, as ordinals.com's serves only its own chain: a page
that leans on another chain breaks on every mirror without the same proxy. A Litecoin page uses Litecoin inscriptions.

### 4. Wallets: non-custodial, locally verified (`crates/ni-core`, `extension/`)

Every client checks the chain itself before signing — no server is ever trusted to say what a transaction does:

- **App, CLI, terminal app, and MCP (`crates/ni-core`):** Rust on `bitcoin` (Litecoin parameters: bech32 `ltc`, P2PKH 0x30, P2SH 0x32, WIF 0xb0, BIP-86 taproot `m/86'/2'/N'/0/0` multi-account), with local coin selection, inscription/rune/LTC-20 protection, journaled resumable multi-step plans, fee caps, and OS-keychain-sealed agent spend limits.
- **Browser extension (`extension/`):** MIT-licensed fork of UniSat's wallet ported to Litecoin, with local PSBT decoding, spent-coin checks against the coin server, PBKDF2-SHA256 (600k rounds) + AES-256-GCM vault with a non-extractable session key, and matching `m/86'/2'/N'/0/0` derivation. It is not a fork of Litescribe, whose license restricts commercial use.
- **Page builder (`packages/wallet`):** lightweight JS wallet for the browser-based playground builder.

### 5. Shared protocol rules (`ni-protocol` and `packages/protocol`)

The protocol rules (op parsing, name validation, registration ordering, and site/version resolution) live in the ord fork's `ni-protocol` crate (used by `ord-ltc`, `ni-core`, `ni-cli`, and the desktop app) and in `packages/protocol` (used by the router page and JS tools), pinned against shared test vectors so every layer agrees.

### 6. CLI, terminal app, and MCP (`crates/ni-cli`, `crates/ni-agent`, `packages/skill`)

`noshi` (`ni` alias) ships as a single binary offering the command line, a full-screen terminal UI, and `noshi mcp` (stdio MCP server for coding agents). Every spend follows a plan-then-confirm workflow with explicit fee caps, per-agent sealed allowances, and user approval sheets for anything outside an allowance. `packages/skill` carries the matching `SKILL.md` and `llms.txt` kit.

## What a mirror needs

Measured for the first mirror on 2026-10-24 (a 32-core machine with 125 GB of RAM, Ubuntu 24.04, NVMe disks and a
spare HDD):

| What | Where | Size (estimate) |
|---|---|---|
| litecoind, full node + txindex | NVMe `/var/lib/litecoind` | ~280 GB (chain is 236 GB) |
| ord-ltc index (inscriptions, runes, addresses, NI) | NVMe `/opt/ni-data/ord-ltc` | unknown; budget 300 GB |
| bitcoind raw blocks (optional) | HDD, via `-blocksdir` | 778 GB |
| bitcoind chainstate + txindex (optional) | NVMe `/var/lib/bitcoind` | ~80 GB |
| ord-btc index (optional) | NVMe `/opt/ni-data/ord-btc` | budget 500 GB |

The paths are `infra/.env.example`'s defaults. Everything fits on fast disk except Bitcoin's raw blocks, which can go
on a slower one. Litecoin uses ports 9332/9333 and Bitcoin 8332/8333; ord-ltc listens on its own port behind whatever
reverse proxy serves the public address.

## Mirrors

`infra/` is the whole mirror: `docker compose up`. Anyone can run it, and the chain plus the open rules give the same
answers everywhere. The project's own mirror is the first, not a special one.
