# ni-core: the wallet under the app, `ni` and the agents

One Rust core for every face of The New Internet ([docs/APP.md](../../docs/APP.md)): keys, Litecoin addresses, the
keystore, coin selection and coin control, ord envelopes, every plan, the clients, the journal of multi-step
operations, and agents' allowances. It is a port of the JavaScript reference ([`ni-wallet`](../../packages/wallet) and
the [`ni` CLI](../../packages/skill)), checked against it transaction for transaction, and it reads and writes the CLI's
files, so wallets carry over both ways. The protocol's rules come from `ni-protocol`, a crate of the ord fork (`packages/ord/ord/crates/ni-protocol`).

Async (tokio), rustls (no OpenSSL), typed errors whose messages a person can act on, no global state, timeouts on
every request (10 s to connect, 60 s in all). I/O is behind traits (`Http`, `Store`, `Clock`), so a WebAssembly build
can bring its own: `--no-default-features` drops reqwest and tokio.

## Spending: plan, review, confirm

```rust
let ni = Ni::open(None, Some(Network::Playground))?; // $NI_HOME, its config.json and the environment
ni.unlock(&passphrase)?;                                // or unlock_with(wallet) from the OS keychain
let plan = ni.plan_name_claim("alice.ltc", &Options::default()).await?;
// show plan.summary, or the whole plan as JSON, to the person (or let an allowance decide: confirm_as)
let claim = ni.confirm(&plan).await?;                    // the commit is out
let claim = ni.wait(&claim.id, OpState::Final, 30_000).await?; // the reveal after a block, then final
```

- **`Plan`** (`plan.rs`, camelCase JSON, litoshis as integers), one JSON for the app's review sheet and for agents:
  `id` (the first txid), `kind` (`name.claim`, `name.set`, `name.transfer`, `site.publish`, `site.restore`,
  `ring.create`, `ring.update`, `guestbook.sign`, `guestbook.rules`, `inscribe`, `send`, `transfer`, `recover`), `network`,
  `summary` (the lines the `ni` CLI prints), `feeRate`, `inscriptions` (each with its id, its bytes as inscribed and
  before compression (`rawBytes`), `encoding`, `metadataBytes`, its `pointer` when it isn't its output's first sat,
  and for an NI op its kind as `op` and the op itself as `body`), `reused`, `txs` (each with its `txid`, every input
  and output with its kind), `fees` (`network`, `postage`, `service`, `payment`, and `total`: what leaves the
  spendable balance, all of them), `blocks` until done, `expiresAt`, and `pickedByHand`
  when the coins were (coin control).
- **`plan_*`** builds the transactions without signing and keeps them for 30 minutes, with the reveal keys (never
  stored). **`confirm`** signs, journals, then sends; it refuses a plan that differs from the one made, has expired,
  or whose coins, parent inscriptions, site HEAD or name moved on since (`Error::Stale`: plan it again). Each signed
  transaction is checked against its plan first: txid, size, fee, and every envelope as ord parses it.
- **`Operation`**: `planned` → `signed` → `revealed` (everything sent) → `confirmed` → `final` (6 confirmations), or
  `failed` / `stuck`; `committed` is an older claim's, its commit sent and its reveal held back. **`advance`** moves
  one along from what the chain says (such a reveal goes out at once; a claim the `ni` CLI left half-done is taken
  over); `advance_all` and `wait` loop it.

| Plan | What it does |
|---|---|
| `plan_name_claim(name)` | the name alone, inscribed as plain text in its own output, commit and reveal sent together; refused when the mirror says it is taken (a name's first inscription holds it) |
| `plan_name_set(NameSet)` | a `set` child of the registration (found in names.json or through the indexer): site and records |
| `plan_name_transfer(name or id, to)` | an inscription's whole output to another address, the fee from coins |
| `plan_site_publish(Publish)`, `plan_site_publish_dir(dir, Publish)` | a new site's root (ni-sites' router, `site::ROUTER_HTML`, unless the caller gives another) and version 1 together, or the next version; unchanged files are reused by hash (HEAD's, or `known`). With `point_name`, the name's `set` follows in the same plan, paid by the version's change (ni-builder's "Point <name> at this site"): one coin pays for all of it |
| `plan_site_restore(root, n)` | version n again, as a new version: only the commit is inscribed |
| `plan_ring_create`, `plan_ring_update` | a `ring` op; an update is the ring's child |
| `plan_guestbook_sign(Sign)` | a `sign` op for the site a name points at (or a root id), which the signer keeps: as a name this wallet holds, a child of its winning registration (`set`'s layout), which proves it; anonymous otherwise. Refused where it wouldn't count: not a site with a version, a closed or names-only guestbook, a hidden name (the owner's rules, when the mirror lists guestbooks) |
| `plan_guestbook_rules(Rules)` | the owner's rules for a site's guestbook: a `guestbook` child of the site's root, which this wallet must hold: who may sign (anyone, names, nobody) and the whole list of signs and names to hide; what isn't given is kept as the mirror has it |
| `plan_inscribe(Inscribe)` | any files: content type, br or gzip (when smaller), CBOR or JSON metadata, metaprotocol, delegate, parents, one shared output or one each |
| `plan_send(to, amount or all)` | a payment from spendable coins |
| `plan_recover()` | sweeps commits whose reveal never confirmed (the CLI's journal entries too), through their recovery leaf |

Every plan takes `Options`: fee rate, postage, the coins to spend, and where new inscriptions go.

**Coins without our mirror** (`chain.rs`, `listed`): where ord has an address index it lists an address's outputs
itself. Where it has none (ordinalslite.com), any esplora lists what is unspent at the address
(`/address/<a>/utxo`) and ord's `/output/<outpoint>` says what each one holds. An output ord hasn't read yet is left
out, and a gateway that can't tell inscriptions or runes is refused: an output is never taken for money unless ord
says it holds nothing (`tests/coins.rs`).

**Inscribing is free** (`config.rs`, `inscribe.rs`): the protocol charges nothing and neither does this wallet. A
plan that inscribes or mints costs its network fees and the postage that stays with what it makes.

**The tip** is a gift the person adds themselves, the first kind of a plan's `payments`:
- **What it is:** `Options.tip` litoshis, as one output for the whole operation, after the first commit's change (a
  mint's: after its change, before the runestone), to the network's tip address. Never per inscription: a batch of
  50 files, or a new site with its version and a name's `set`, tips once. At least the address's dust limit.
- **Off unless asked for:** without `Options.tip` there is none. The `ni` CLI takes `--tip`; agents' tools have no
  such argument, so an agent never tips; the app passes the person's setting, or what they chose on the review.
- **No address is made up:** `config::tip_address` is None on every network until the project has one, and then a
  tip is refused ("There is no tip address on …"). Tests set a regtest address (`Ni::set_tip_address`).
- **Always its own line:** `fees.tip` in litoshis, never inside `fees.network`; `fees.tipUsd` when the coins are real
  money and a public price source answered (asked as `ni-build`, at most every ten minutes; no figure rather than a
  guessed one); an output of kind `tip`; and a `Payment { kind, address, amount, tx, vout }` in `plan.payments`.
- **Checked at confirm** (`check_payments`): what the transactions pay besides the network, postage, change and a
  send's recipient is read from the transactions themselves and must be exactly the plan's payments: at most one
  tip, to the tip address in force. A plan handed back with a payment hidden or changed isn't the plan that was
  made. Later kinds of payment (a launch price, a marketplace's fee) add a variant, not a new path.
- **What was stored before still reads:** a plan or journal that says `fees.service` or an output of kind
  `service-fee` loads as a tip; `serviceFee` in config.json is ignored and dropped at the next write.
- **Parity** (`tests/parity.rs`): `tests/parity/generate.mjs` runs ni-wallet's planners on fixed inputs with seeded
  randomness and saves what they built; ni-core must produce byte-identical unsigned transactions and the same txids,
  ids, fees, sizes, locations, pointers and commit trees, then sign each plan. 22 cases: one inscription (regtest,
  and mainnet at 2.5 lit/vB with a tip), a tip at a P2WPKH dust limit, a batch with two parents,
  pointers, chunked metadata, a br body, a delegate and a segwit v0 output, a site's root and version 1, version 2
  (reuse from HEAD and `known`), a restore, a name claim with and without a tip, a set (records in JavaScript's
  order), a ring and its update, three payments, a transfer, a sweep, two not-enough-money errors, and a new site's
  root, version 1 and a name's set from one coin (`flows::publish`, each commit paid by the change of the one
  before), and two guestbook signs (anonymous, and as a name: a child of its registration); and the same addresses
  and account public keys (`xpub`) for 9 network and account pairs.
- **Guestbooks** (`tests/guestbook.rs`, a fake ord, indexer and esplora): a sign planned anonymously and as a name,
  to the inscription address with its change to a fresh one, and every refusal: no site, no version, a message that
  isn't plain text, someone else's registration, another name's, one that lost, and the owner's rules (names only, a
  hidden name, closed); a mirror without guestbooks says so. Two signs in a row from one name, the second before the
  first is in a block: it spends the first's change and the registration where the first put it back, and the
  balance drops by what the sign cost (settling). The owner's rules: planned as a child of the site's root, what isn't
  given kept from the mirror, refused for someone else's site.
- **Browsing** (`tests/browse.rs`, a fake ord and mirror that can be taken out of reach): every kind of place
  resolved (a site and its versions, a file, pins by number, block and commit, names free, pending and without a
  site, a webring by its id and its number with its links and join requests, an inscription by number, an owner); files fetched once and kept, on disk too; the
  last answers and kept files while the mirror is out of reach; each site served from its own origin, with
  recursion, the mirror's API, links to other sites and nothing outside; the lists; bookmarks and history per network.
- **Engine** (`tests/engine.rs`, a fake ord and esplora): plan, a plan that differs or whose coin was spent refused,
  confirm and its journal entry in the CLI's format, agents' budgets, a CLI entry in Activity, a claim the CLI left
  between commit and reveal taken over by `advance`, `Ni` shareable across threads, and a new site with a name
  pointed at it from one coin: one plan, six transactions, one operation.
- **Regtest** (`tests/regtest.rs`, ignored by default): on a regtest chain with our ord fork as ord and indexer
  (`packages/wallet/tools/regtest.sh` sets one up). Result on 2026-10-31, when a claim still waited a block between commit and reveal: a name claimed
  (checked on `/ni/api/name`); a site's root and version 1 in one plan; the name pointed at it by an agent under
  its allowance; version 2 with one file inscribed and two reused (`/ni/api/site` and `/ni/<name>/about.html` serve
  it); a stale plan refused; a name whose reveal window closed swept back. A second test claims a name on the public
  playground with play coins from its faucet, only with `NI_TEST_PLAYGROUND=1`: passed the same day.
