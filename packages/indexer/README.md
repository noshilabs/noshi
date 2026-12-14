# indexer: the NI protocol index

Reads ord, applies [PROTOCOL.md](../../docs/PROTOCOL.md), serves the answers under `/ni/*`. It can be rebuilt from ord
at any time: the index is a pure function of ord's chain from the start height (`stateHash()` proves it).

Node ≥ 22.13 (`node:sqlite`, `node:http`), no dependencies but `ni-protocol`.

Our ord fork now resolves names, sites and rings itself and serves the same API ([packages/ord](../ord/README.md)),
with the registration timing rule ([PROTOCOL.md](../../docs/PROTOCOL.md), `name`). This package doesn't apply that
rule: here the first registration of a name wins, so its names can differ from ord's. It stays the JavaScript reference
for sites, rings, guestbooks and what a browser asks (the feed, webrings, random, search, missing pages, visit counts,
site hosts), and the test oracle the fork is compared with.

## How it works

```
ord ── /r/blockhash/<h>, /inscriptions/block/<h>, POST /inscriptions, /content/<id>, /r/inscription/<id>
 │
 ▼ src/sync.js     block by block from --start: ids → metadata (batches of 100) → candidates' content → parseOp, and
 │                 each new version's index.html, read once
 ▼ src/db.js       SQLite: blocks (hash, ids) and valid ops (number, id, height, position, parents, kind, name, op,
 │                 time, a sign's site, the name it proves and whether its site's rules show it); and kept beside
 │                 them as blocks are stored: each site's HEAD, what each index.html says, the sites whose HEAD lists
 │                 each ring, and each guestbook's counts
 ▼ src/resolve.js  the rules, as queries; versions, pins and paths through ni-protocol
 ▼ src/browse.js   guestbooks, the feed, webrings, random, search, missing pages (pages read as text.js says)
 ▼ src/server.js   /ni/api/* JSON, /ni/<name or root>/<path> streamed from ord's /content, ring links, 404 pages
                   (pages.js), visit counts (hits.js), site hosts (hosts.js)
```

An index made by an older version (`SCHEMA_VERSION` in db.js; 3 since 2026-11-01) is emptied when it opens and built
again from the start: it is only ever derived from ord. What is kept beside the ops is worked out again from them after
a reorg.

- **Blocks**: each block is read whole and stored in one SQLite transaction. Its hash and its parent's hash are read
  before and after the block; if either changed, the block is read again.
- **Candidates**: content type `application/json` or `text/plain` (parameters allowed), not `unbound`, no delegate.
  Their content comes from `/content/<id>` with `Accept-Encoding: br, gzip` and is decoded here (br, gzip or none;
  anything else, bytes that don't decode, or a stream or gzip member that doesn't end where the body does, is not an
  op). Then `parseOp`. A parsed op is checked once more with
  `/r/inscription/<id>`: POST /inscriptions has no `delegate` field, so a delegate of the same content type only
  shows there.
- **Reorgs**: before storing block h, its parent hash (read with it) must equal the stored hash at h-1, and each pass
  first checks the stored tip against ord. On a mismatch it walks back to the highest block ord still has, deletes
  everything from the fork up, and continues.
- **Polling**: one pass reads ahead 8 blocks, 8 content requests at a time; idle and errors back off from 1 s to 30 s.
  `--once` exits at ord's tip (five errors in a row end it).

## Rules

Order is ord's: block height, then position in the block (ord's sequence number). That equals the inscription number
for every blessed inscription; cursed numbers are negative, so the number itself isn't used to sort.

| | |
|---|---|
| name | the first valid registration of the normalized name wins; later ones never count (no timing rule, see above) |
| records | the newest `set` child of the winning registration; sets under a losing registration, or with no such parent, are ignored |
| site | the root's `commit` children in ord's order, through `listVersions` / `selectVersion`; a file through `filePath` (`i<n>` refs resolved) |
| ring | a `ring` op that is not a child of another `ring` op; its newest `ring` child replaces title and members |
| owner | ord's current address of the inscription, fetched at query time, never stored |
| start | ops below the start height don't exist (`ACTIVATION` in ni-protocol: testnet and regtest 0, mainnet not fixed, so `--start` is required) |
| guestbook | every `sign` whose `site` is the root, minus what the root's newest `guestbook` child leaves out; a sign's name counts when it is a child of that name's winning registration (here: the first) |
| page | a HEAD's index.html: its title, description and keywords, by the rule in [PROTOCOL.md](../../docs/PROTOCOL.md), Search (text.js, as the fork's browse.rs) |

A name's `site` that has no commits (a pinned inscription) serves itself at `/ni/<name>/`, with no pin and no path.

## API

All `GET` (and `HEAD`). Names are matched after `normalizeName`. API errors are JSON `{ "error": "…" }` (400, 404,
502 when ord fails).

| | |
|---|---|
| `/ni/api/status` | `{ chain, start, height, ord_height, ops, names, sites, rings, signs }` |
| `/ni/api/name/<name>` | `{ name, registration { id, number, height, owner }, set { id, number, height, site, records } \| null }`; also `/r/ni/name/…` |
| `/ni/api/site/<root>[?v=n\|?h=height]` | `{ root, owner, names, versions [{ id, number, height, message }], version { id, number, height, message, parent, rings, tree } }`; `names` point at the site, `number` is the version number, `tree` holds absolute ids; also `/r/ni/site/…` |
| `/ni/api/ring/<id or number>` | `{ id, number, height, title, updated, owner, update, members [{ site, name, title }], asking [{ site, name, title, since }], sites [{ member, site, listed }] }`: `members` are the sites in the ring (both list each other), `asking` the sites whose HEAD lists it that it doesn't list (join requests, 1,000 at most, from `since`, the version from which on they list it), `sites` every member of its newest list and whether its HEAD lists the ring back |
| `/ni/api/owner/<address>` | `{ address, names [{ name, id }], sites, rings, indexed }` from ord's `/address/<address>` (needs `--index-addresses`) |
| `/ni/api/guestbook/<name or root>[?limit=&before=<sign id>]` | `{ site, name, rules { id, signers, hide }, entries [{ id, height, time, name, message }], count, hidden, more }`, newest first, 100 a page (1,000 at most); also `/r/ni/guestbook/…` ([PROTOCOL.md](../../docs/PROTOCOL.md), Resolution) |
| `/ni/api/new[?limit=&before=<item id or height>]` | `{ items, more }`, newest first: `{ kind: site\|version, id, height, time, site, version, message, names, title }` and `{ kind: ring, id, height, time, ring, update, title, members }` |
| `/ni/api/rings[?limit=&before=<ring>]` | `{ rings [{ id, number, height, title, members, updated }], more }`, newest first, 100 a page (1,000 at most); `before` a ring's id or number |
| `/ni/api/site/<root>/rings` | `{ site, rings [{ id, number, title, members, member, prev, next }] }`: each ring HEAD lists, its sites (members that list it back), and this site's neighbors in it |
| `/ni/api/random[?not=<names or roots>]` | `{ site, name, names, version, height }`: a site with a version and a name |
| `/ni/api/search?q=<words>[&limit=20]` | `{ q, names [{ name, site }], sites [{ site, names, title, description, version, match }], rings [{ id, number, title, members }] }`: names by prefix then substring; sites by HEAD title, then description, then keywords words, `match` saying which ([PROTOCOL.md](../../docs/PROTOCOL.md), Search); ring titles |
| `/ni/api/hits/<name or root>` | `{ site, name, views, visitors, today { views, visitors }, since }`, this mirror's visit counts ([PROTOCOL.md](../../docs/PROTOCOL.md), Visit counts); `POST` counts one (the app, when its user opts in; a 403 with another page's `Origin`); also `/r/ni/hits/…` |
| `/ni/<name or root>[@n\|@h<height>]/<path>` | the file, streamed from ord's `/content/<id>`; `''` and `…/` are `index.html` |
| `/ni/ring/<id or number>/next\|prev\|random?from=<name or root>`, `/list` | a 302 to a member's site (the first or last without `from`; random never `from`), or the ring's sites as a page; members are those that list the ring back |
| `/ni/random[?not=…]` | a 302 to a random site with a version and a name |

- `/ni/<x>` without a trailing slash is a 301 to `/ni/<x>/`; anything not found is a 404 page that says why, with
  `<meta name="ni-status" content="free|claimed|no-site|no-version|no-file|not-a-name|unknown">`. This index has no
  reveal window, so a registered name is never `claimed` here.
- `/ni/api/status` counts `ops`, `names`, `sites`, `rings` and `signs`.
- **Site hosts** (`--sites-domain`, off by default): a request for `<label>.<domain>` is that name's site
  ([PROTOCOL.md](../../docs/PROTOCOL.md), Site hosts), and `/ni/<name>/` redirects there. Its `/content/` and `/r/` are
  sandboxed (`Content-Security-Policy: sandbox …`).
- **Visit counts** are kept in `--hits` (default: the index's file + `.hits.json`; `--no-hits` keeps none), a JSON file
  of counts only, written once a minute off the requests' way and on exit. Only sites count (a root with a version, or
  an inscription a name points at), with the limits in [PROTOCOL.md](../../docs/PROTOCOL.md), Visit counts. Behind our
  own proxy, `--trust-proxy` takes the visitor's address from the last `X-Forwarded-For` entry.
- Status, Content-Type, Content-Encoding, Content-Length and Cache-Control come from ord, and Accept-Encoding goes to
  it. Two changes:
  - **CSP**: ord sends two Content-Security-Policy headers, and the second allows only `/content/` and `/r/`, so a page
    served under `/ni/` couldn't load its own `style.css`. Each `<source>/content/` gets a `<source>/ni/` beside it.
  - **Cache-Control**: ord says `immutable` for 2 weeks, true of `/content/<id>` but not of `/ni/alice.ltc/`, which
    changes with every version or `set`. Only a root id with a version pin (`/ni/<root>@2/…`, or `@h` at or below
    the indexed tip) keeps ord's header; the rest get `no-cache` with `ETag: W/"<file id>"`, and a matching
    `If-None-Match` is a 304 without asking ord.

## Running it

```sh
npm install   # links ni-protocol (file:../protocol); nothing from the registry
node bin/ni-indexer.js --ord http://127.0.0.1:8080 --db ./index.db --chain regtest
node bin/ni-indexer.js --ord http://127.0.0.1:8080 --db ./index.db --chain mainnet --start 3204000 --once
```

`--ord <url> --db <file> [--chain mainnet|testnet|regtest] [--start <h>] [--port 8090] [--host 127.0.0.1] [--once]
[--rebuild] [--sites-domain <domain>] [--hits <file> | --no-hits] [--trust-proxy]`. `--once` indexes to the tip,
prints counts as JSON and exits (no server). An index remembers its chain and start; a different one needs `--rebuild`,
which deletes the file first (and leaves the visit counts).

On the mirror, `infra/docker-compose.yml` runs it as `indexer` (`node:22.17.0-alpine`, code mounted read-only, data in
`/opt/ni-data/indexer`, `--start ${NI_START_HEIGHT}`), and the Caddyfile sends `/ni/*` to it.

## Tests

```sh
npm test                                                              # 39 unit tests, fake ord over HTTP
../wallet/tools/regtest.sh run node test/regtest.e2e.mjs              # regtest: publish, index from 0, serve, rebuild
NI_REGTEST_FORK=<url> NI_SEED_MANIFEST=<file> node --test test/browse.e2e.mjs   # the browser's answers, fork vs here
```

`test/browse.test.js` runs the same chain and expects the same answers as the fork's `browse()` tests
(`packages/ord/ord/src/index/ni/tests.rs`). `test/browse.e2e.mjs` takes a regtest chain seeded by
`tools/seed-playground.mjs` (its `--out` file), indexes it from block 0 through our ord fork, and compares the fork's
answers with this index's: status counts, every seeded guestbook (one with rules of its owner's), the feed item for
item and page by page, rings by id and by number with their sites and join requests, ring links, random, search by
names, titles and words, missing pages and visit counts.

The e2e publishes a site (v1, v2), a name `t<random>.ltc` set to it, and a ring with an update, then indexes the whole
regtest chain from block 0, checks the API and files (`/ni/<name>/about.html` is v2, `@1` is v1), and rebuilds a
second index to the same height with the same `stateHash`.

## Mainnet smoke (2026-10-30, read-only, through an SSH tunnel)

| range | blocks | time | blocks/s | inscriptions | candidates fetched | ops | errors |
|---|---|---|---|---|---|---|---|
| last 300 (3,204,241 → 3,204,542) | 302 | 23.1 s | 13.1 | 0 | 0 | 0 | 0 |
| 3,203,300 → tip | 1,245 | 88.3 s | 14.1 | 1 | 0 | 0 | 0 |
| 2,748,900 → 2,749,199 | 300 | 25.6 s | 11.7 | 341 | 340 | 0 | 0 |

Litecoin inscribes little now (the last 1,000 inscriptions span about 200,000 blocks), so the third row is a busier
window, mostly text/plain LTC-20. Speed is bound by round trips through the tunnel; on the box it should be faster.

## Later

- Index snapshots inscribed on-chain (bitmap's OCI pattern), so pages can look up names on any gateway.
