# netview: Litecoin, live

The New Internet runs on Litecoin, and this shows it: a mirror's own Litecoin node, its mempool, ord and the NI index,
as a public page with live updates and a small JSON API. It is our Zcash node dashboard (`~/GitHub/mempool`) carried
over: sync and reindex state, blocks with their transactions, network stats, live updates; Zcash's shielded pools
become Litecoin's MWEB. And per block, what happened on The New Internet: names claimed, sites published or updated,
webrings.

One small Node service (`node:http`, no framework, no dependencies but `ni-protocol`). It runs on its own
(`bin/ni-netview.js`), or the playground mounts it for its own chain at `/network/` and `/api/network/*`.

```
npm install && npm run build          # dist/: the page, with the app's tokens and icons
NI_RPC_COOKIE=~/.litecoin/.cookie node bin/ni-netview.js --rpc http://127.0.0.1:9332 --ord http://127.0.0.1:8080
```

## The page: "Litecoin, live"

The app's look (the early web, refined; Classic or Platinum by platform, `?theme=` to pick), at any width down to a
phone's:

- **Blocks**: the next block, made from the mempool, then the last 8 as cubes (height, time, transactions, fee span,
  how full), with an icon when something happened on The New Internet. Click one to open it.
- **Waiting to be mined**: how much, how full the next block is, the fees now (next block, 3 blocks, 6 blocks, the
  lowest accepted) in lit/vB and as the cost of a typical payment, and the waiting transactions by fee.
- **On The New Internet**: the last 8 blocks, each in plain words ("alice.ltc was claimed", "A site was updated to
  version 2: …", "A new webring, …").
- **A block**: its numbers, MWEB's peg-ins and peg-outs, its ops, and its transactions 25 a page (behind a toggle on a
  phone).
- **Litecoin node**, **Index** (ord and the NI index, how far each trails the node) and **Private coins (MWEB)**: the
  value held in MWEB, private transactions and the net flow of the last 8 blocks.

Live over server-sent events; when the stream is refused (too many viewers) the page reads the JSON every 15 seconds.
The CSP allows only the page's own files (`default-src 'none'; script-src 'self'; style-src 'self'; …`): no inline
script or style, no other origin. Text from the chain (names, messages, webring titles) only goes in as text, inside
`<bdi>`, so right-to-left text in it can't reorder the sentence around it.

`tools/build.mjs` copies `static/` into `dist/` with the app's design tokens (`apps/desktop/ui/src/ui/tokens.css`)
and icons (`apps/desktop/ui/src/ui/icons/svg`), as they are. It fails if the page uses a token or an icon the app
doesn't have, or anything inline.

## API

All `GET` (and `HEAD`), JSON, readable from any origin (except the event stream). Amounts are in litoshis, fee rates in
lit/vB. Errors are `{ "error": "…" }`: 400 for a malformed request, 404 for no such block, 502 when the node doesn't
answer (in its words, never a URL or a login), 503 when busy.

| Route | What |
|---|---|
| `/api/node` | `{ state: synced\|syncing\|reindexing\|starting, chain, network, version, height, headers, sync, reindexing, peers, peersIn, peersOut, uptime, sizeOnDisk, mweb: { active, since, status }, tip, updated }`; peers are a count: no address is ever read |
| `/api/mempool` | `{ txs, vsize, usage, maxUsage, totalFee, minFee, blocks, histogram: [{ from, to, txs, vsize }], next: { txs, vsize, weight, fees, feeRange, medianFee }, estimates: { 1, 3, 6 }, updated }`; past 30,000 transactions only the totals are read, and `totalFee`, `histogram` and `next` are null |
| `/api/blocks?count=N` | the newest N blocks (8; at most 30), newest first: `{ tip, blocks: [{ height, hash, prev, time, mediantime, txs, size, weight, fees: { min, max, median, percentiles, avg, total }, subsidy, mweb: { kernels, inputs, outputs, pool, change }, ni }] }` |
| `/api/block/<height\|hash>?page=N` | one block as above, plus `confirmations` (-1 for a block off the main chain, as Litecoin Core says), MWEB's `pegins` and `pegouts`, and `transactions: { page, pages, perPage: 25, total, items: [{ txid, kind, size, vsize, weight, ins, outs, value, ops? }] }`; `kind` is `coinbase`, `hogex` (MWEB's pool), `pegin` or null |
| `/api/index` | `{ ord: { up, chain, height, lag, inscriptions, runes, sats, addresses }, ni: { up, chain, start, height, lag, names, sites, rings, signs, ops }, updated }`; a count the index doesn't keep is null (our ord fork and ni-indexer keep them all since 2026-10-31) |
| `/api/events` | server-sent events `node`, `mempool`, `blocks` (count 8), `index`, each sent when it changes, the current ones on connect; a comment every 15 s |

A block's `ni`:

```json
{ "inscriptions": 2, "active": true, "pending": false, "more": 0, "final": false,
  "ops": [{ "kind": "name", "id": "…i0", "name": "alice.ltc", "counts": true },
          { "kind": "set", "id": "…i0", "name": "alice.ltc", "site": "…i0", "counts": true },
          { "kind": "commit", "id": "…i0", "root": "…i0", "version": 2, "message": "add guestbook", "files": 4, "counts": true },
          { "kind": "ring", "id": "…i0", "ring": "…i0", "update": false, "title": "Area 51", "members": 3, "counts": true }] }
```

`active`: the NI index reads this block (it runs, and the block is at or above its start). `pending`: ord or the index
hasn't reached it yet. `final`: nothing in it can change (6 blocks deep for names). `more`: text inscriptions left
unread past 200.

### What happened on The New Internet

Neither index lists a block's ops, so netview finds them the way ni-indexer does: the block's inscriptions from ord,
the JSON and plain-text ones (bound, no delegate) read and parsed with ni-protocol's `parseOp`. An inscription with a
delegate is left out even when its content parses (ord serves the delegate's body for it; `/r/inscription` says
which). The NI index then has the last word on each: a name counts if it is the name's winning registration, a version
if the site lists it, a `set` if its parent is the winning registration, a ring if the index knows it. Blocks below the
index's start, or with no NI index (mainnet today), only count their inscriptions. The caches keep only what this
uses: a commit's file count, not its tree; a site's version ids, not its files.

## The node, and how little it is asked

netview makes these RPC calls and no others (`RPC_CALLS`, `ni-netview --help`): `getblockchaininfo`,
`getnetworkinfo`, `uptime`, `getblockhash`, `getblockheader`, `getblock`, `getblockstats`, `getmempoolinfo`,
`getrawmempool`, `estimatesmartfee`. A node can give it a user that may make only these:

```
rpcauth=netview:<salt>$<hash>
rpcwhitelist=netview:getblockchaininfo,getdeploymentinfo,getnetworkinfo,uptime,getblockhash,getblockheader,getblock,getblockstats,getmempoolinfo,getrawmempool,estimatesmartfee
rpcwhitelistdefault=0
```

- Every answer is shared (`src/cache.js`): callers at the same moment wait for one call, and it is reused for 2
  seconds (`getrawmempool` for longer when it is slow, up to 30 s). Blocks are kept by hash. At most 4 calls reach the
  node at once and 64 wait; past that a request gets a 503 rather than a place in line. One `getblock` with
  transactions at a time (4 waiting), and one block asked for by height or hash that isn't cached (8 waiting), in a
  queue of their own, so old blocks asked for one after another never hold up the live view. Past 30,000 waiting
  transactions the mempool's totals are read, never each entry. In the box's compose, Node's heap stops at 160 MB
  (`--max-old-space-size`), under the container's 256 MB.
- The event stream runs one loop while anyone listens and writes the same bytes to everyone: no RPC per listener, and
  none at all when nobody watches. Listeners are capped (`--max-viewers`, 500; 8 per visitor), and so is what waits to
  be sent to them: one holding more than 1 MiB is dropped, and past 32 MiB for all together the ones holding the most go
  first. They reconnect, and get the current state.
- Litecoin Core 0.21 doesn't report a reindex over RPC. During one, it reads blocks from its own disk and asks peers
  for nothing: first its headers climb while its blocks stay at the start, then its blocks climb toward headers that
  stay put. A sync from peers moves both, the headers to the network's tip within minutes and then with every block.
  So netview calls a node in initial download reindexing when, while it watched, one of the two held still for half an
  hour as the other moved; or when its headers are level with its blocks on a chain more than a day old (after its
  first two minutes, with peers). `noshi network` (ni-core's netview.rs, which reads a node without netview) still has
  only the second rule.

## Flags and environment

| Flag | Env | Default |
|---|---|---|
| `--rpc <url>` | `NI_RPC` | `http://127.0.0.1:9332` |
| `--rpc-cookie <file>` | `NI_RPC_COOKIE` | none: else `NI_RPC_USER` and `NI_RPC_PASS` |
| `--ord <url>` | `NI_ORD` | none (then no index box) |
| `--indexer <url>` | `NI_INDEXER` | the ord URL (our fork serves `/ni/api/`) |
| `--explorer <url>` | `NI_EXPLORER` | none: blocks, transactions, inscriptions and names link there when set |
| `--host`, `--port` | `NI_HOST`, `NI_PORT` | `127.0.0.1`, `8096` |
| `--trust-proxy` | | off: behind our own proxy, the visitor is the last `X-Forwarded-For` entry |
| `--max-viewers <n>` | | `500` |

The node's login comes only from the environment or a cookie file, never the command line, and is never logged. A
cookie is read again when the node answers 401: the node writes a new one each time it starts.

## In the playground

`ni-playground --netview [--explorer <url>]` mounts the same routes for the playground's chain: the page at
`/network/`, the API at `/api/network/*` (`mount({ page: '/network', api: '/api/network', rpc, ord, indexer })`).

## Tests

```
npm test                                                          # API, events, page, mount, RPC, bin, with fakes (20 tests)
../wallet/tools/regtest.sh run node --test test/regtest.e2e.mjs   # the bin on the box's regtest chain
```

The regtest test spends from accounts 60 and 61 of the public test phrase: a site with its first version and a
webring in one block, then a name's reveal with its pointer in the next. It reads both back through `/api/blocks`,
`/api/block`, the event stream, the page (screenshots, `NI_SHOTS`) and the playground's mount. With
`NI_REGTEST_INDEXER` (and `NI_REGTEST_ORD`) at our ord fork (`ni-rt-ord-ni`) it uses the fork's index; otherwise
ni-indexer from block 0. Result on 2026-10-31 with the fork: 7/7.

Mainnet smoke test on 2026-10-31: a throwaway container on `ni_default` with the node's data read-only, no ports,
reached through an SSH tunnel. Block 3,205,075 had a peg-in of 3.577 LTC, and MWEB held 520,193 LTC. The NI index isn't
running on mainnet yet. 22 MB of memory.
