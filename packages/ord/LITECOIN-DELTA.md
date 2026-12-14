# The Litecoin delta (measured 2026-10-24, ported the same day)

Port from the **net diff** `ordinals/ord@0.20.1...ynohtna92/ord-litecoin@0.20.1-litecoin` (79 files), not from the commit
list. ord-litecoin kept up with upstream by merging, and some Litecoin changes (runes, for one) were made while resolving
those merges.

## Dependencies

| Fork | Base | Delta | Outcome |
|---|---|---|---|
| ynohtna92/rust-litecoin | rust-bitcoin 0.30.1 | 7 files, listed below | ported to rust-bitcoin **0.32.102** (ord 0.29.1's lockfile; `Cargo.toml` says 0.32.5) |
| ynohtna92/rust-bitcoincore-rpc | 0.17.0 | 4 files: optional `vout` on MWEB transactions; `witness_mweb_hogaddr` and `witness_mweb_pegin` script types; ignores trailing bytes after a block | **not needed**: only the wallet used those types, and `rpcserialversion=1` removes the trailing MWEB block |

The 7 rust-litecoin files:

- `address.rs` (+88/−13): `ltc` prefixes, MWEB addresses;
- `blockdata/constants.rs`: genesis;
- `network/constants.rs` and the p2p message code: magic;
- `blockdata/transaction.rs` (+12): accept the MWEB flags 8/9. That patch never read the empty MWEB body, so it worked
  only by accident. The port decodes the HogEx properly;
- one line each in `crypto/key.rs` and `consensus/encode.rs` (a test vector, and a debug `println!`).
- Missing from it, added in the port: WIF prefix 176, regtest genesis nonce 0, and decoding of the legacy P2SH
  prefixes.

## ord, by area

| Area | Files | Take it? (outcome) |
|---|---|---|
| Supply schedule | `crates/ordinals/src/{sat,epoch}.rs`, `src/templates/{clock,sat}.rs` | yes: halvings every 840,000 blocks, 84M supply, degree math. Done. Degree parsing is now generic, without ord-litecoin's swap of epochs 1 and 2. Also new since 0.20.1: rarity supply, scrypt luck, 12-letter sat names |
| Runes | `crates/ordinals/src/rune.rs`, `src/runes.rs` | yes: Litecoin activation height and unlock schedule |
| Chain settings | `src/chain.rs`, `src/settings.rs`, `src/options.rs`, `src/subcommand/env.rs`, `ord.yaml` | yes, keeping upstream's flag names |
| MWEB filtering | `src/index.rs`, `src/index/*`, `src/object.rs`, `src/representation.rs`, `src/re.rs` | In the net diff, only the regexes and test vectors are left. The MWEB filters were in the wallet. Done: `rpcserialversion=1` and the HogEx decoder cover the indexer |
| Server and templates | `src/subcommand/server.rs`, `templates/page.html` | links and names only |
| Wallet | `src/wallet.rs`, `src/wallet/*`, `src/subcommand/wallet/*`, `tests/wallet/*` | **no**: the legacy-wallet rewrite; `packages/wallet` replaces it |
| `preview` subcommand | `src/subcommand/preview.rs` (kept after upstream removed it) | no |
| Deploy and install | `deploy/*`, `bin/install-litecoin-core-linux`, `install.sh`, README | no: `infra/` replaces them |
| Tests | `tests/{etch,epochs,subsidy,json_api,server,…}.rs` | port the chain-specific expectations |

## The 28 Litecoin commits (for intent; merges left out)

- **Core** (12):
  - `7fef637` initial fork
  - `2baa332` degree decrements by 672 every halving
  - `9668846` Litecoin cookie paths
  - `a56e27e` filter MWEB addresses instead of erroring
  - `2f93f1d` filter rework for an unsynced index
  - `80716e6` Litecoin genesis in tests
  - `0ee4f84` filter out MWEB transactions
  - `08579d1` MWEB check against `NetworkUnchecked`
  - `1b80885` `inscriptions.rs`
  - `43d00a0` preview fixes
  - `00b0f38` drop ord-bitcoincore-rpc
  - `70df772` redb upgrade (obsolete: upstream is on redb 3.1)
- **Wallet, dropped** (3): `377f918`, `9828674`, `29dd391`.
- **Docs, CI, lint and test fixes** (13): `e6b0d2d`, `c92b516`, `920a0db`, `967d0da`, `30573a4`, `2a5a877`, `ec572fa`,
  `a7e1747`, `c196179`, `03ea13c`, `0defc49`, `420ae73`, `c148142`.
