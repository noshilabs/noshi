# Roadmap

How the project got here, phase by phase, and what is still open. Dates are when each part was done.

| # | Phase | Done when |
|---|---|---|
| 0 | Monorepo, plan, protocol draft, node setup | ✓ 2026-10-24 |
| 1 | Litecoin node on the first mirror | ✓ 2026-10-25 04:08 UTC: at the tip after a 4-hour initial sync |
| 2 | ord fork: rust-litecoin (rust-bitcoin 0.32.102) and a Litecoin patch queue on ord 0.29.1 (both ✓ 2026-10-24, all tests pass). Full index (sats, runes, addresses) ✓ 2026-10-30: matches ordinalslite.com on 480 inscriptions, 59 contents, 5 blocks and 29 runes. `--proxy` patch and `--homepage` next | full mainnet index; inscription numbers, content, parents/children and rune balances match ordinalslite.com on a random sample |
| 3 | Protocol v0 code, indexer, gateway `/ni/*`. Protocol code ✓ 2026-10-25 (ops, names, versions with `@n` and `@h<height>`, publish planning). Indexer, gateway and router page ✓ 2026-10-30 on regtest: names, sites and rings resolve, and a rebuild from scratch gives the same state hash. Deploying on the mirror and the mainnet activation height were still to be decided | names, sites and rings resolve, with the same results after a rebuild from scratch |
| 4 | Wallet, skill, `ni` CLI. Wallet inscriber and NI flows ✓ 2026-10-25. Keystore, payments, recovery, the `ni` CLI and SKILL.md ✓ 2026-10-30. On regtest, through `ni`: a new wallet is funded, publishes a site, registers and points a name, ships version 2, runs a webring, recovers stuck commits | an agent creates a wallet, publishes a site, registers and points a name, ships version 2 |
| 5 | Interface: portal inscription, explorer theme, extension port | portal served at `/` on our mirror; the extension browses Litecoin |
| 6 | Bitcoin: bitcoind (blocks on the HDD) + official ord. **Deferred 2026-10-25: Litecoin first.** Until then ord-ltc proxies Bitcoin inscription ids to ordinals.com | a Litecoin page loads React from a Bitcoin inscription (through ordinals.com for now) |

Phases 2 and 3 can run while phase 1 syncs: development uses ordinalslite.com and litecoinspace.org until our node is up.

## Done since (2026-11-10)

- **Inscribing is free.** No face charges a service fee. A tip is an optional gift, off by default, one output per
  operation, offered only where the network has a tip address (none yet). [APP.md](APP.md), "Inscribing is free".
- **The ord fork is opt in.** With `--index-ni` it indexes and serves The New Internet; without it, it is upstream
  ord on Litecoin, and it builds alone. Visit counts are gone. `packages/ord/ord/NI.md`.
- **Featured neighborhoods** are the children of a network's directory inscription. The playground's API says its
  own; mainnet and testnet are pinned in the release once the project has inscribed one.

## Later: services, off-chain

Money for the project comes from services built on top, which run as our own services and are not part of the
protocol: a rune launchpad, a marketplace for names, sites, inscriptions and runes, and sponsored places in the
directory (a separate, labelled feed). None of them is in this repository. A plan's `payments` list is the one shared piece that exists:
the tip is its first kind.

## Open

- **License**: MIT for this repository (2026-12-09). The ord fork keeps ord's CC0-1.0 license file.
- The protocol's [open questions](PROTOCOL.md#open-questions).
- **A tip address** for mainnet (and testnet, if wanted), and the tip amounts offered: 20,000, 50,000 and 100,000
  litoshis today. Until there is an address, no face offers a tip.
- **A directory inscription** on mainnet and testnet, then its id pinned in `crates/ni-core/src/browse.rs`.
- **Publish the ord fork and the rust-litecoin branch**, so the fork becomes a submodule here and its
  `vendor/rust-litecoin` a git dependency.
- **Deploy "Litecoin, live"** (`netview`, infra/README.md) and mount it in the playground at `/network/`.
