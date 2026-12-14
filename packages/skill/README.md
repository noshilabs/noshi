# skill: the agent kit, and the JavaScript `ni`

The kit that lets agents use The New Internet with `noshi`, the Rust command line
([crates/ni-cli](../../crates/ni-cli)), and its MCP server, as the playground serves it:

| File | What |
|---|---|
| [SKILL.md](SKILL.md) | the agent skill (Agent Skills format, `new-internet`): install, plan → confirm, networks, recipes, exit codes and errors, rules for agents. `noshi` installs it for Claude Code (`noshi agents connect claude-code --write`) from its copy, `crates/ni-cli/assets/SKILL.md` |
| [kit/llms.txt](kit/llms.txt) | the playground for language models (llmstxt.org) |
| [kit/openapi.json](kit/openapi.json) | the playground's HTTP API (OpenAPI 3.1): settings and faucet, the esplora subset, ord's JSON allowlist, `/ni/api/…`, the kit |
| [kit/install.sh](kit/install.sh) | installs `noshi` (with `ni` as a second name) and the app on macOS and Linux from a release, every download checked against its `SHA256SUMS` |
| [kit/install.ps1](kit/install.ps1) | the same on Windows (`irm … \| iex`), with Authenticode checked too |

```
node tools/kit.mjs [--out <dir>] [--download <dir>]   # the kit, with skill.zip and download/SHA256SUMS; copies SKILL.md
                                                      # to crates/ni-cli/assets
```

The playground serves it with `--docs <dir>` ([packages/playground](../playground)); `infra/playground/up.sh docs`
puts it there with the binaries `tools/release.sh` builds. Those are still the older `ni-linux-*` files, while
`install.sh` now expects a release's (`noshi-<target>.tar.gz` and `SHA256SUMS`) and a download address written in by
`tools/release-assets.mjs`: the playground's install line needs both before its next `up.sh docs`.

## The JavaScript `ni`

`bin/ni.js` is the reference the Rust command line (now `noshi`) was checked against: the same commands, flags,
`--json` shapes and exit codes. The work is done by [`ni-wallet`](../wallet) (transactions),
[`ni-protocol`](../protocol) (the rules) and [`ni-sites`](../sites) (the router page and templates); this package adds
the keystore, the config, the journal and the commands. Both share `$NI_HOME`: this one reads `noshi`'s keystores (a
BIP86 `account`, its `xpubs` left alone) and the `playground` network in `config.json`.

```
npm install                  # links the three local packages
node bin/ni.js --help
```

### Files

`$NI_HOME` (default `~/.ni`):

| File | What |
|---|---|
| `config.json` | the network, and per network the servers: `ord`, `rpc`, `indexer`, `esplora`, `feeRate` (and `noshi`'s own `faucet`, `netview`, `maxFee` and `market`). No secrets. |
| `wallet.json` | the keystore: the BIP39 phrase sealed with scrypt (N=2¹⁷, r=8, p=1) and AES-256-GCM, mode 600. The receive and change addresses are kept in the clear, and each chain's account public key (`xpubs`, as `noshi` keeps them), so `address` and `balance` need no passphrase. |
| `journal/<txid>.json` | every signed transaction, written before it is sent. `ni wallet recover` uses it to resend a reveal or to sweep a commit through its recovery leaf. The single-use reveal key is never written. A name's entry keeps its reveal window and goes `signed` → `committed` → `sent`. |
| `names.json` | names this wallet registered, so `ni name set` finds the registration without an indexer |
| `addresses.json` | per network, the next spend's change index and the older change addresses still holding coins: coins come in at receive(0), inscriptions go to receive(1), each spend's change to an address of its own (ni-wallet's `addresses.js`; `noshi` keeps the same file) |

In a site folder, `.ni.json` remembers the root, the last version and its files.

Secrets only come from the environment: `NI_PASSPHRASE` (otherwise a prompt), and `NI_RPC_USER` with `NI_RPC_PASS`,
or `NI_RPC_COOKIE`. `NI_HOME`, `NI_NETWORK`, `NI_ORD`, `NI_RPC`, `NI_INDEXER`, `NI_ESPLORA` and `NI_FEE_RATE` override
the config.

### Safety

- Spending commands print the plan (files, fees, postage, total in LTC) and need `--yes`. Without a terminal they stop
  with exit code 2 and the summary, which an agent shows the user before running again with `--yes`.
- Funding only comes from outputs ord lists as cardinal (no inscriptions, no runes) that the node says are unspent
  and mature (`ni-wallet`'s `utxos`).
- `ni site publish` refuses to build on a version that isn't in a block yet: its HEAD would be stale.
- `ni wallet backup` only prints the phrase when stdin and stdout are a terminal.
- `ni name register` sends the commit, waits until it is in a block, then sends the reveal (ni-wallet's
  `broadcastRegistration`): registrations rank by their commit, so the name stays hidden until the claim is locked
  in. A reveal that could no longer be mined within 6 blocks of its commit is not sent; `ni wallet recover` brings
  the commit's coins back.
- Inscribing is free: ni charges nothing. A tip (ni-wallet's `tip`, which ni never sets) would show as its own line in a plan.

## Tests

```
npm test                                                       # keystore, config, commands, the kit (17 tests)
../../tools/parity.sh                                          # noshi against this one (test/parity.mjs)
../wallet/tools/regtest.sh run node --test test/regtest.e2e.js  # the whole flow on the box's regtest chain
```

`test/parity.mjs` runs both (`noshi` and this `ni`) on the same commands with `--json` against one fake server (ord,
esplora, an indexer) and compares exit codes and JSON, ids from one-time keys replaced by labels. Result on 2026-10-31:
47 of 48 commands the same; the other is intended (`wallet recover` needs no node in `noshi`). `noshi` also adds `code`
to errors, `esplora` and `faucet` to `status`, `faucet` to `config` and `frozen` to `wallet balance`.

The end-to-end test does what an agent would do, through the JavaScript `ni`: a wallet funded from a faucet wallet,
a site (the router root and version 1), a name registered (the test mines the block `ni` waits for) and pointed at
the site, version 2, a webring created and updated, three lost reveals (resent, swept, and a name's left alone in its
window then swept once too late), and everything sent back. Result on 2026-10-30: 8/8.
