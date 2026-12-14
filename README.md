# noshi

noshi is a web browser for sites that live on Litecoin. Home pages, names, webrings and files are written into
Litecoin's blockchain as ordinal inscriptions, so there is no hosting company behind them: whoever holds a site's
inscriptions holds the site, and any server that reads the chain can show it. We call that network The New Internet.

With noshi you can look around (free, no wallet needed), claim a name like `alice.ltc`, publish a folder as a site and
keep every version of it, sign guestbooks and join webrings. It comes as a desktop app and as `noshi`, the same thing in
your terminal, which agents can also drive through MCP. Writing to Litecoin costs a network fee, and noshi shows it
before anything is sent.

> **Status: v0.1.0.** The protocol ([docs/PROTOCOL.md](docs/PROTOCOL.md)) is an open draft. It is experimental software
> with no warranty (see [LICENSE](LICENSE)). Mainnet transactions use real Litecoin and can't be undone: always review
> the exact transaction plan before confirming, and don't keep more in noshi's wallet than you could afford to lose.

**Sites are untrusted code.** Anyone can inscribe a page, and noshi runs its HTML and JavaScript. Each site opens in a
sandboxed frame on an origin of its own, so its storage is its own, and a frame has no way to the app's commands or
the wallet (`apps/desktop/src-tauri/src/sitehost.rs` explains how). An app that asks the wallet to sign gets the
wallet's own review sheet first ([docs/APPS.md](docs/APPS.md)). Report a way around either as
[SECURITY.md](SECURITY.md) says.

## How it fits together

```
  noshi app (Tauri)    noshi (CLI, terminal app, MCP)     noshi wallet (browser extension)
          └──────────────┬──────────────┘                               │
                     ni-core (Rust): keys, plans, signing                 │
                         │                                              │
                         ▼  https, to any mirror                        ▼
             a mirror: our ord fork with the NI index ──── Litecoin Core node
```

- **ni-core** holds the wallet and every "plan": it builds the exact transactions for an action (claim a name,
  publish a site, send coins), shows what it will cost, and signs only when you confirm.
- **A mirror** is ord (the standard ordinals indexer and explorer) on Litecoin, from our fork, which also indexes The
  New Internet: names, sites, versions, webrings and guestbooks. Anyone can run one with `infra/`; the same chain and
  the same rules give the same answers everywhere.
- **The protocol** is plain inscriptions with JSON bodies and parent/child links, so any ord gateway can serve the
  pages. The rules are in [docs/PROTOCOL.md](docs/PROTOCOL.md).

## What is in this repository

The browser's working name was Crash, so its folder is `apps/crash`, its crate `ni-crash`, and some code still uses
the old name.

| Folder | What it is | Language |
|---|---|---|
| [`apps/crash`](apps/crash) | **noshi**, the app (Tauri 2): the browser, the start page, webrings, Files, the wallet and agents. Its interface reuses the desktop interface's screens (imported as `@ni/…`) | Rust + TypeScript |
| [`apps/desktop`](apps/desktop) | The first app, in a Netscape-era look. noshi shares its Rust side and its screens: names, sites edited like Composer, guestbooks, inscribing, wallet, agents | Rust + TypeScript |
| [`crates/ni-core`](crates/ni-core) | The wallet and every plan: keys, keystore, transactions, clients for mirrors, the journal, agent allowances | Rust |
| [`crates/ni-cli`](crates/ni-cli) | `noshi`: the command line, its full-screen terminal app (`noshi` with no command), and `noshi mcp` for agents (`ni` is a second name for it) | Rust |
| [`crates/ni-agent`](crates/ni-agent) | Agents: the tool catalog, approvals, the audit log, the OS keychain, the MCP server | Rust |
| [`extension`](https://github.com/noshilabs/wallet) | **noshi wallet**, our Chrome MV3 wallet extension for Litecoin, Ordinals, Runes, and LTC-20, forked from [`unisat-wallet/wallet`](https://github.com/unisat-wallet/wallet) (MIT) | TypeScript |
| [`packages/ord`](https://github.com/noshilabs/ord) | Notes and tools for our Litecoin `ord` fork ([`noshilabs/ord`](https://github.com/noshilabs/ord), forked from [`ordinals/ord`](https://github.com/ordinals/ord)), checked out at `packages/ord/ord` (see Build) | Rust |
| [`packages/protocol`](packages/protocol) | The protocol as JavaScript: names, sites, versions, webrings, guestbooks, with the test vectors every implementation must pass | JS |
| [`packages/wallet`](packages/wallet) | The wallet in JavaScript, for the builder: keys, signing, inscribing | JS |
| [`packages/builder`](packages/builder) | The page builder: claim a name, build a site from a template, publish, history | JS |
| [`packages/playground`](packages/playground) | The public test chain: the builder, a faucet, a miner, the agent kit | JS |
| [`packages/netview`](https://github.com/noshilabs/mempool) | **Litecoin Mempool** ([`noshilabs/mempool`](https://github.com/noshilabs/mempool), live at [mempool.noshi.cc](https://mempool.noshi.cc)): the Litecoin node, mempool, block inscriptions, MWEB, and `ord` index telemetry | JS |
| [`packages/skill`](packages/skill) | The agent kit (SKILL.md, llms.txt, openapi.json) and the installers: `install.sh` for Mac and Linux, `install.ps1` for Windows | JS + Markdown |
| [`packages/npm`](packages/npm) | `npx noshi-app`: runs the same installers (not published yet) | JS |
| [`packages/sites`](packages/sites) | The inscribed parts: the site router and starter templates | HTML + JS |
| [`packages/indexer`](packages/indexer) | The first NI indexer, in JavaScript, from before the ord fork indexed NI itself (its tests are out of date) | JS |
| [`packages/launch-kit`](packages/launch-kit) | Small pieces to inscribe at launch (shaders, 1997-style web graphics, starter pages) and an archive of the first websites | HTML + SVG |
| [`packages/extension`](packages/extension) | Notes on an early port of a retro browser extension (no code here) | Markdown |
| [`web`](web) | noshi's landing page (`web/landing`), the user docs (`web/docs`) and brand files (`web/brand`) | HTML + CSS + JS |
| [`infra`](infra) | One mirror: Litecoin node, ord, the gateway, with Docker Compose | Docker |
| [`docs`](docs) | The protocol, the architecture, the app, apps inside noshi, the terminal app | Markdown |
| [`tools`](tools) | Scripts for building on a remote Linux machine, releases and seeding the playground | Shell + JS |

## Install

One line installs noshi, after checking every download against the release's `SHA256SUMS`, and the app against Apple's
notarization or its Authenticode signature. You can read the script first by replacing `sh` with `less`.

```sh
curl -fsSL https://get.noshi.cc/install.sh | sh        # macOS and Linux
irm https://get.noshi.cc/install.ps1 | iex             # Windows, in PowerShell
```

`https://get.noshi.cc` redirects to [`github.com/noshilabs/noshi/releases/latest/download`](https://github.com/noshilabs/noshi/releases)
([`tools/release-assets.mjs`](tools/release-assets.mjs), from the repository variable `NOSHI_DOWNLOAD_URL`).
`npx noshi-app` runs the same installers ([`packages/npm`](packages/npm)).

- **macOS** (Apple silicon, Intel): the app in `/Applications`, with `noshi` inside it, linked as `~/.local/bin/noshi`.
- **Linux** (x86_64, aarch64): `noshi`, a static build, in `~/.local/bin`; with a desktop, the app as an AppImage in
  `~/.local/share/noshi`, with a menu entry.
- **Windows** (x86_64): `noshi.exe` in `%LOCALAPPDATA%\Programs\noshi\bin`, on your PATH, and the app through its own
  installer, for you alone.

**`ni` still works.** Each installer puts `ni` beside `noshi`, as a second name for the same program (never over
another program called `ni`). `~/.ni`, the `NI_*` environment variables and the MCP server name `new-internet` are
unchanged. `NOSHI_APP=0` installs the command line alone, and `NOSHI_INSTALL_DIR` puts it somewhere else.

Without installing anything, you can browse live Litecoin sites at [app.noshi.cc](https://app.noshi.cc), trade and
inscribe at [market.noshi.cc](https://market.noshi.cc), or install the Chrome extension at [wallet.noshi.cc](https://wallet.noshi.cc).
The user guide is at [docs.noshi.cc](https://docs.noshi.cc) ([`web/docs`](web/docs/src)).

## Build from source

### What you need

- **Rust 1.95**, through [rustup](https://rustup.rs): `rust-toolchain.toml` selects the version for you.
- **Node.js 22 or newer**, with npm, for the app's interface and the JavaScript packages.
- **Git.**
- **The ord fork**, checked out at `packages/ord/ord`. The Rust crates use its `ni-protocol` and `ordinals` crates by
  path, so nothing in Rust builds without it. Clone it on its `noshi` branch:

  ```sh
  git clone -b noshi https://github.com/noshilabs/ord.git packages/ord/ord
  ```
- For the app, the platform's Tauri 2 requirements:
  - **macOS**: Xcode's command line tools (`xcode-select --install`).
  - **Linux** (Debian or Ubuntu names): `libwebkit2gtk-4.1-dev`, `librsvg2-dev` and `libayatana-appindicator3-dev`,
    plus a C toolchain (`build-essential`). These are what the project's Linux build image installs
    ([`tools/box-app.sh`](tools/box-app.sh)); Tauri's own prerequisites page lists the rest for other
    distributions.

### `noshi`, the command line

```sh
cargo build --release -p ni-cli      # makes target/release/noshi
```

### The app

The app's interface (`apps/crash/ui`) borrows the desktop interface's `node_modules` through a link, which a fresh
clone doesn't have yet. Both interfaces are built first: the Rust build embeds `apps/crash/ui/dist`, and noshi's Rust
side is the desktop app's crate (`ni-desktop`), which embeds `apps/desktop/ui/dist`.

```sh
(cd apps/desktop/ui && npm ci && npm run build)
ln -s ../../desktop/ui/node_modules apps/crash/ui/node_modules
(cd apps/crash/ui && npm run build)
cargo build --release -p ni-crash    # makes target/release/ni-crash
```

To make an installable bundle, run Tauri's CLI from `apps/crash`: `npx @tauri-apps/cli@2.12.6 build`. Releases are made
by [`.github/workflows/release.yml`](.github/workflows/release.yml) on a `v*` tag, through the scripts in
[`apps/crash/tools`](apps/crash/tools) (`release-mac.sh`, `release-linux.sh`, `release-windows.ps1`): each signs where
its keys are set, and the release waits as a draft for a person to publish it.

An optional Market tab is built in when `CRASH_MARKET_ORIGIN` is set, to the Market's https address, in both the
interface's build and the Rust build.

### On each platform

- **macOS**: the steps above, as written. `release-mac.sh --target aarch64-apple-darwin` (or `x86_64-apple-darwin`)
  makes the app with `noshi` inside it, signed and notarized when a Developer ID and a notary profile are set.
- **Linux** (x86_64, aarch64): the steps above, as written. `release-linux.sh` (natively, or `--docker` on any machine
  with Docker) makes `noshi` as a static musl build and the app as a `.deb` and an AppImage. The desktop app's
  end-to-end tests run on Linux under WebKitGTK ([`tools/box-app.sh`](tools/box-app.sh)).
- **Windows**: the same commands, with a directory junction for the link, made from the repository's root in `cmd`:
  `mklink /J apps\crash\ui\node_modules apps\desktop\ui\node_modules`. `release-windows.ps1` makes `noshi.exe` and the
  app's installer, and CI builds and tests on Windows, but nobody has run noshi on a Windows machine yet, and sites
  don't yet show in the app's frames on Windows.

### Tests

```sh
cargo test -p ni-core -p ni-cli -p ni-agent
(cd apps/desktop/ui && npm test)
(cd apps/crash/ui && npx vitest run)
(cd packages/protocol && npm test)   # and the same in each package under packages/ (npm ci first where it has a lockfile)
```

Tests that need a Litecoin regtest chain are kept apart: ignored in Rust (`cargo test -- --ignored` runs them) and
named `*.e2e.*` in the JavaScript packages. Each package's README says how to run them against a chain.

### Running a mirror

[`infra/`](infra) runs the whole stack (a Litecoin Core node, our ord fork, the gateway) with Docker Compose;
[`infra/README.md`](infra/README.md) is the operator's guide. A full Litecoin node needs about 280 GB of disk; budget
about 300 GB more for the ord index.

## Documentation

- [docs/PROTOCOL.md](docs/PROTOCOL.md): the NI protocol (names, sites, versions, webrings, guestbooks). A draft.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how the pieces fit, and what a mirror runs.
- [docs/APP.md](docs/APP.md): the app's design: one core, plan and confirm, agents and allowances.
- [docs/APPS.md](docs/APPS.md): how an app shown inside noshi asks the wallet to pay, sell or sign.
- [docs/TERMINAL.md](docs/TERMINAL.md): `noshi` with nothing after it, the full-screen terminal app.
- [web/docs/src](web/docs/src): the user guide, in plain words.

## Principles

1. **On-chain first.** Pages, code, names and site history are inscriptions. Servers only index and serve them.
2. **Every gateway is a mirror.** `infra/` runs the whole stack; the same chain and the same rules give the same answers.
3. **No winners.** Any ending but the web's own, first come first served, held by whoever holds the inscription.
4. **Non-custodial.** Keys stay with the person or their agent; nothing here holds funds.
5. **Stay close to ord.** Our fork is a short patch queue on official ord, so new releases come in cheaply.

## Contributing, security and license

- How to help: [CONTRIBUTING.md](CONTRIBUTING.md).
- Found a vulnerability? Please report it privately, as [SECURITY.md](SECURITY.md) says, not in a public issue.
- noshi is under the [MIT license](LICENSE). Parts made by others keep their own licenses, listed in
  [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md): among them the wallet extension (UniSat's MIT code), three.js,
  fonts under the SIL Open Font License, and archived pages and pictures with their own rights.
