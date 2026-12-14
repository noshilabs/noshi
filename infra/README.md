# infra: run a mirror

A mirror is what noshi and `ni` read from: a Litecoin Core node, our ord fork indexing it, and a gateway that serves
inscriptions, ord's recursive API and The New Internet's names, sites and webrings from one origin. Anyone can run
one; the same chain and the same rules (docs/PROTOCOL.md) give the same answers everywhere. This folder is one Docker
Compose project for it. Bitcoin is an optional profile.

| Service | Profile | What |
|---|---|---|
| `litecoind` | (default) | Litecoin Core 0.21.5.8: the official binary, checksum-pinned; full node with `txindex`; RPC only inside the project's network |
| `status` | `status` | A small read-only page with the node's sync progress, and `/api/health` |
| `netview` | `netview` | "Litecoin, live" ([packages/netview](../packages/netview/README.md)): the node, its mempool, ord and the NI index as a public page and a JSON API |
| `ord-ltc` | `ni` | Our ord fork ([packages/ord](../packages/ord/README.md)), indexing sats, runes and addresses |
| `indexer` | `ni` | The JavaScript NI indexer ([packages/indexer](../packages/indexer/README.md)) |
| `gateway` | `ni` | Caddy: one origin for `/`, `/content`, `/r/*` (ord-ltc) and `/ni/*` (the NI index) |
| `bitcoind`, `ord-btc` | `btc` | Bitcoin Core 31.1 and official ord 0.29.1, so Litecoin pages can name Bitcoin inscriptions through ord's `--proxy` |

Both nodes are built from `node/Dockerfile`: the official release tarball, checked against the SHA-256 in the
release's signed SHA256SUMS, for amd64 or arm64. Inside the container, `coin-cli` is the node's CLI with the right
data folder.

The ord fork can also index The New Internet itself with `--index-ni` (the fork's `NI.md`); a mirror run that way
serves `/ni/api/` from ord and needs no separate indexer.

## What it needs

- **Disk:** about 280 GB of SSD for Litecoin's blocks, chainstate and txindex, and about 400 GB more for ord's index
  with the sat index. The NI index is under 10 GB. With Bitcoin, about 80 GB of SSD for its chainstate, about 500 GB
  for its ord index, and about 780 GB for its raw blocks, which can be on an HDD.
- **Memory:** the node's cache is 8 GB during the first sync (`dbcache=8000`). ord's index cache defaults to a
  quarter of the machine's memory; set it with `--index-cache-size` if the container has a memory limit.
- **Network:** outbound connections to Litecoin peers on port 9333; the whole chain is downloaded once. No port has
  to be open: the node only connects out, unless you publish `9333:9333` to accept peers.
- **Docker** with Compose v2, on Linux.
- **The ord fork**, checked out at `packages/ord/ord` (README.md, Build), for the `ni` profile's image.

The first sync of Litecoin takes a few hours on a fast machine; ord's first index, from genesis with the sat index,
takes longer.

## Start the node

From this folder, on the machine that will run the mirror:

```sh
cp .env.example .env             # then edit it: paths, host names, profiles
sudo install -d -o 1000 -g 1000 /var/lib/litecoind
docker compose up -d --build litecoind
docker compose exec litecoind coin-cli getblockchaininfo   # watch "blocks" and "verificationprogress"
```

`.env` sets where the data lives (`LITECOIN_DATA`, `ORD_LTC_DATA`, `INDEXER_DATA` and Bitcoin's), the user id the
services run as (`NI_UID`, 1000 by default; every data folder must belong to it) and which profiles start
(`COMPOSE_PROFILES`).

- `node/litecoin.conf`: full node, no pruning, `txindex=1` and `rpcserialversion=1` (ord needs both; without the
  second, raw blocks carry MWEB data that ord can't decode), wallet disabled, RPC on the project's network only, with
  cookie authentication.
- `dbcache=8000` (8 GB) speeds up the first sync. Lower it to about 1000 afterwards.
- The node restarts unless stopped, rotates its logs, and gets 10 minutes to stop (`stop_grace_period`), because it
  writes its cache to disk on the way out. Stop it with `docker compose stop litecoind`; the data stays.
- To undo everything: `docker compose down`, `docker rmi ni/litecoind:0.21.5.8`, and delete the data folders.

## Index and serve

```sh
sudo install -d -o 1000 -g 1000 /opt/ni-data/ord-ltc /opt/ni-data/indexer
docker compose --profile ni up -d --build
curl -s http://127.0.0.1:8420/ni/api/status      # the gateway, on this machine only
```

The gateway is published on `127.0.0.1:${GATEWAY_PORT}` (8420) and nowhere else. To give it a public address, put it
behind your reverse proxy with HTTPS. The `status` and `netview` services carry Traefik labels for a Traefik on an
external Docker network named `coolify`; with another proxy, drop those labels, or create the network
(`docker network create coolify`) so Compose can start them.

**After the node restarts, restart every ord that reads its cookie.** The node writes a new `.cookie` at each start,
and ord keeps the one it read when it started, so its requests are refused (HTTP 401) and its index stops. Check that
each index's height moves again (`/blockheight`). Giving each service an RPC user of its own (`rpcauth` with
`rpcwhitelist`) ends this chore.

## The status page

`status/` serves a small page with the node's sync progress (step, percent, blocks, time left, peers, disk) and
`/api/health`, which answers 200 when the node is synced and each configured index is within 3 blocks of it, and 503
with what fails. It reads `getblockchaininfo`, `getnetworkinfo`, `getpeerinfo` (counted, never shown) and `uptime`.
Optional addresses in `.env` add checks: `STATUS_MIRROR_URL`, `STATUS_COINS_URL`, `STATUS_MARKET_URL`,
`STATUS_BTC_MIRROR_URL`, and `ZCASH_RPC` for a Zcash node's card (leave it empty for Litecoin only).

- `COMPOSE_PROFILES=status` in `.env` starts it with the node; `STATUS_HOST` is its public host name.
- Its container is read-only, runs as uid 1000 with no capabilities and `no-new-privileges`, publishes no ports, and
  has pid and memory limits. Its labels ask for HTTPS only (HTTP redirects, HSTS) and a CSP.
- To update it alone: `docker compose up -d --build --no-deps status`.

## Litecoin, live (netview)

`netview` is ready in `docker-compose.yml`. Like `status`, it reads the node's cookie from the data folder mounted
read-only, publishes no ports, and runs read-only as uid 1000 with no capabilities, 256 MB, 128 pids and one CPU. It
is plain Node: the code and its built page are mounted from `../packages`, so there is no image to build.

```sh
(cd ../packages/netview && npm install && npm run build)    # dist/: the page
# .env: NETVIEW_HOST, NETVIEW_INDEXER, and COMPOSE_PROFILES=status,netview
docker compose up -d --no-deps netview
```

- Its labels limit each visitor to 30 requests a second with bursts of 100, and `/api/block/` to 2 a second with
  bursts of 10, since one block's page can cost a `getblock`. netview caps live viewers itself (500, and 8 per
  visitor) and shares and caches answers for 2 seconds, so a visitor never causes a node call of their own.
- `NETVIEW_INDEXER` is the NI index it reads: ord-ltc's `/ni/api/` when ord runs with `--index-ni`, or
  `http://indexer:8090` with the `ni` profile. Without one, the page counts inscriptions and says the index isn't
  running.
- A user of its own on the node, allowed only its calls, is better than the cookie. In `node/litecoin.conf`:

  ```
  rpcauth=netview:<salt>$<hash>
  rpcwhitelist=netview:getblockchaininfo,getdeploymentinfo,getnetworkinfo,uptime,getblockhash,getblockheader,getblock,getblockstats,getmempoolinfo,getrawmempool,estimatesmartfee
  rpcwhitelistdefault=0
  ```

  with the password only in `.env` (`NETVIEW_RPC_PASS`); the service then sets `NI_RPC_USER: netview` and
  `NI_RPC_PASS: ${NETVIEW_RPC_PASS}` in place of `NI_RPC_COOKIE`, without the `/coin` volume.
  `rpcwhitelistdefault=0` keeps the cookie's full access for ord.

## Bitcoin (optional)

1. Point `BITCOIN_BLOCKS` at a disk with about 780 GB free (an HDD is fine), and create `BITCOIN_DATA` and
   `ORD_BTC_DATA`, owned by `NI_UID`.
2. `docker compose --profile btc up -d --build`.
3. Once ord-btc has indexed, set `ORD_LTC_PROXY=--proxy http://ord-btc:8080/` so Litecoin pages can name Bitcoin
   inscriptions. Until then it can point at another ord server, or stay empty. Upstream ord forwards every 404 to the
   proxy; our fork forwards only inscription ids, so Litecoin's own sat numbers are never answered with Bitcoin's
   ([packages/ord](../packages/ord/README.md)).

## A regtest chain for tests

The end-to-end tests run against a private Litecoin regtest chain with our ord fork as the mirror, so no real coins
are involved. `packages/wallet/tools/regtest.sh` sets one up on a machine you reach over SSH (`BOX`) and opens a
tunnel to it: Litecoin Core with `-regtest`, `txindex`, `rpcserialversion=1` and `acceptnonstdtxn=0` (so mainnet's
relay rules apply), and ord with `--chain regtest --index-addresses`. Taproot is active from block 0; ord's regtest
jubilee is block 110.

## The playground

`playground/up.sh` runs the public playground (play money on its own regtest chain): Litecoin Core with its login
as `rpcauth`, our fork as explorer and NI gateway with `--index-ni`, and `packages/playground` serving the builder,
a faucet and a block every 30 seconds. Its explorer serves whatever people inscribe, so give it a host name on a
different site from your other services: its pages then can't set cookies for them or count as the same site. Memory
and CPU are capped per container, and the faucet's recovery phrase lives only in its own env file on the server.

## Disk, by `.env` setting

| `.env` | Holds | Size (estimate) |
|---|---|---|
| `LITECOIN_DATA` (`/var/lib/litecoind`) | Litecoin blocks, chainstate, txindex | ~280 GB |
| `ORD_LTC_DATA` (`/opt/ni-data/ord-ltc`) | ord index (with the sat index) | budget 400 GB |
| `INDEXER_DATA` (`/opt/ni-data/indexer`) | NI index (SQLite) | < 10 GB |
| `BITCOIN_DATA` (`/var/lib/bitcoind`) | Bitcoin chainstate, txindex | ~80 GB |
| `BITCOIN_BLOCKS` | Bitcoin raw blocks (an HDD is fine) | ~780 GB |
| `ORD_BTC_DATA` (`/opt/ni-data/ord-btc`) | ord index (Bitcoin) | budget 500 GB |
