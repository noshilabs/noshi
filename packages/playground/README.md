# playground: the public test on our regtest chain

One small Node service (`node:http`, no framework, no dependencies but `ni-wallet` and `ni-netview`) that puts
everything a visitor needs on one origin: the builder app, ord's JSON, the NI index, a mempool-style API to send with,
a faucet of play coins, a miner and the chain's live view. Nothing here is real money: the tests use the box's
Litecoin regtest (`ni-rt-litecoind`, `ni-rt-ord`), and the public playground has a regtest chain of its own
([infra](../../infra/README.md), Playground).

```
npm install
NI_RPC_USER=… NI_RPC_PASS=… node bin/ni-playground.js --builder ../builder --ord <url> --rpc <url>
```

## Routes

| Route | What |
|---|---|
| `GET /api/playground` | `{ network, height, faucet: { address, amount, cooldown }, blockInterval, directory? }`. Inscribing is free: there is no fee to say. `directory` is the inscription whose children are this chain's featured neighborhoods, from `--seed` (what `tools/seed-playground.mjs --out` wrote), once the chain is seeded |
| `POST /api/faucet` `{ "address": "rltc1…" }` | play coins → `{ txid, address, amount }`; 400 not a regtest address, 415 not sent as `application/json` (so no other site's form can ask), 429 too soon (`Retry-After`), 503 dry |
| `POST /api/tx` · `GET /api/tx/<txid>/status` · `GET /api/blocks/tip/height` · `GET /api/v1/fees/recommended` | the esplora subset `ni-wallet`'s `makeEsplora` uses, from the node's RPC (it needs `txindex=1`, as the box's has) |
| `GET /api/content/<id>` | an inscription's bytes as a download: `application/octet-stream`, the real type in `X-Content-Type` |
| `GET /status`, `/blockheight`, `/outputs/<address>`, `/output/<outpoint>`, `/inscription/<id>`, `/tx/<txid>`, `/gallery/<id>`, `/galleries`, `/r/…` · `POST /inscriptions` | ord's JSON, from an allowlist (`/r/` without the content routes) |
| `GET /ni/api/…` | the NI index, from `--indexer` |
| `GET /network/`, `/api/network/node`, `…/mempool`, `…/blocks`, `…/block/<id>`, `…/index`, `…/events` | "Litecoin, live" for this chain (`--netview`, [packages/netview](../netview)): its node, mempool and index, live; its own strict CSP |
| `GET /SKILL.md`, `/skill.zip`, `/llms.txt`, `/openapi.json`, `/install.sh`, `/download/<file>` | the agent kit, from `--docs` ([packages/skill](../skill), `tools/kit.mjs`): Markdown, a zip, plain text, JSON, the install script as plain text, and `ni`'s binaries as attachments (`SHA256SUMS` as text); never HTML, `nosniff`, sandboxed, readable from any origin |
| anything else | a file of `--builder` (`index.html` for a folder): the builder, `packages/builder/dist` |

## No inscription runs here

The builder holds the visitor's wallet on this origin, so nothing inscribed may run on it. ord's `/content`,
`/preview` and HTML pages are never passed on, and `/ni/<name>/` (sites) isn't either: only `/ni/api/`. Whatever ord
or the indexer answers must be JSON or plain text, or the playground answers 502. Everything from the chain carries
`X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; sandbox`.

The wallet still needs inscriptions' bytes (a site's HEAD files, to reuse unchanged ones), so `/api/content/<id>`
serves them as an attachment that a browser won't render. `src/client.js` (no Node imports) puts them back for
ni-wallet and ni-protocol:

```js
import { contentFetch } from 'ni-playground/client'; // src/client.js
const ord = makeOrd(location.origin, { fetch: contentFetch() });                  // ord.content(id) works again
const head = await fetchVersion(root, {}, { base: location.origin, fetch: contentFetch() });
const ctx = { wallet, ord, rpc: makeEsplora(`${location.origin}/api`), network: 'regtest', feeRate: 1 };
```

Visitors open the sites themselves on an ord gateway or a mirror, never here. The builder's own files carry
`Content-Security-Policy: frame-ancestors 'self'` and `X-Frame-Options: SAMEORIGIN`: only the builder may frame
them (its preview), so no other site can wrap its buttons.

## Faucet and miner

- The faucet is account 15 of the public regtest test phrase (`NI_FAUCET_MNEMONIC` overrides it). The miner pays
  each block to its `receive(0)`; those coins are spendable after 100 blocks. Change goes to its `change(0)`, which
  is also where a top-up should go (spendable once mined).
- A drip is `--faucet-amount` (0.05 LTC), to regtest addresses only, once per address and once per visitor's IP
  every `--faucet-cooldown` seconds (3,600). An IPv6 visitor counts by its /64, since one home gets a whole block of
  addresses. Drips are sent one at a time; each picked coin is checked with the node, because ord sees spends a
  block late.
- The miner makes a block every `--block-interval` seconds (30; 0 turns it off). Litecoin's regtest subsidy halves
  every 150 blocks, so it runs out a few thousand blocks from now (the chain is near 900). From then on the faucet
  lives on what it has mined, roughly 280 LTC: keep the drips small.
  With `--miner-address`, blocks pay that address instead and the faucet lives on the coins already at its
  addresses. Once the subsidy is gone, each block would otherwise add an empty coin to the list the faucet reads
  before every drip.

## Flags and environment

| Flag | Env | Default |
|---|---|---|
| `--ord <url>` | `NI_ORD` | `http://127.0.0.1:28081` (the regtest tunnel) |
| `--indexer <url>` | `NI_INDEXER` | the ord URL (our fork serves `/ni/api/`) |
| `--rpc <url>` | `NI_RPC` | `http://127.0.0.1:29443` (the regtest tunnel) |
| `--rpc-cookie <file>` | `NI_RPC_COOKIE` | none: else `NI_RPC_USER` and `NI_RPC_PASS` |
| `--host`, `--port` | `NI_HOST`, `NI_PORT` | `127.0.0.1`, `8095` |
| `--builder <dir>` | | none (then only the API) |
| `--docs <dir>` | | none (then no agent kit) |
| `--block-interval`, `--faucet-amount`, `--faucet-cooldown` | | `30`, `0.05`, `3600` |
| `--trust-proxy` | | off: behind our own proxy, the visitor is the last `X-Forwarded-For` entry |
| `--seed <seed.json>` | | none: then `/api/playground` says no directory |
| `--miner-address <address>` | | the faucet's `receive(0)` |
| `--netview` | | off: then no `/network/` |
| `--explorer <url>` | | none: the network view links blocks, transactions and inscriptions there |

The node's login only comes from the environment or a cookie file, never the command line, and is never logged. The
service refuses to start unless the node says its chain is regtest.

## Tests

```
npm test                                                          # faucet, miner, routes, the kit, the network view's mount, with fakes (14 tests)
../wallet/tools/regtest.sh run node --test test/regtest.e2e.mjs   # the bin on the box's regtest chain
```

The regtest test starts the bin with the login in its env and a block every 3 seconds. It reads ord's JSON through
it (and not `/content`), gets a drip for account 14 (once: the second is 429), and registers a name through the
playground's esplora subset: the commit, a block from the playground's own miner, then the reveal. Account 0 tops up the faucet when it is low. Result on 2026-10-30: 5/5.
