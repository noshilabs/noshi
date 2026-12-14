# wallet: non-custodial Litecoin wallet and inscriber

`ni-wallet`: plain ES modules, no build step. `npm test` runs the unit tests (no network); `tools/regtest.sh test`
runs the end-to-end test on a Litecoin regtest chain with our ord fork.

- **Keys** (`src/keys.js`): BIP39 seed → BIP86 taproot addresses, `m/86'/2'/account'/chain/i` on mainnet (`ltc1p…`),
  coin type 1 on testnet (`tltc1p…`) and regtest (`rltc1p…`). Private keys stay in closures; a wallet hands out
  addresses, x-only keys and signers. Checked against the BIP86 vectors.
- **Networks** (`src/networks.js`): bech32 `ltc`, P2PKH 0x30, P2SH 0x32, WIF 0xb0 (btc-signer custom networks).
  `isAddress(address, network)` checks any standard address.
- **Inscribing** (`src/inscribe.js`): `planInscribe` → `signPlan`. ord's own layout: reveal inputs are the parents,
  then the commit output; reveal outputs are the parents back (same address, same value), then the new inscriptions'
  outputs. Batches: several inscriptions per output (one sat apart) or one output each; pointers are set for you.
  Ids and txids are known at plan time, so plans chain (a new root can be the next plan's parent before either is
  broadcast). Exact fees from the final transaction shape. The commit output has the NUMS internal key, a reveal leaf
  and a recovery leaf (the user's key), so a lost reveal key never loses funds. `signPlan` re-parses the signed
  reveal with our own ord-style parser and refuses anything that differs from the plan.
- **Free, with an optional tip**: the protocol charges nothing and neither does this wallet. `planInscribe({ …,
  tip: { address, amount } })` adds one commit output, after the change: a gift the person chose, the same whatever
  the plan inscribes, at least the address's dust limit. The plan shows it as `tip: { address, value, vout }` (null
  without one) and counts it in `total`.
- **Envelopes** (`src/envelope.js`): every ord tag (content type, encoding, metaprotocol, parents, delegate, pointer,
  chunked metadata, properties 17/19) in ord's order, through micro-ordinals; `parseRevealTx` follows ord's parser.
- **Galleries** (`src/properties.js`, `src/cbor.js`): tag-17 properties byte-identical to ord 0.29.1 (inline and
  packed forms, shorter one wins); brotli is left to the caller.
- **Network clients**: `src/ord.js` (status, outputs by address, output, inscription, children, galleries, content;
  `base` and `fetch` for ni-protocol's gateway reads), `src/rpc.js` (litecoind: fees, `gettxout`,
  `testmempoolaccept`, broadcast, regtest mining) and `src/esplora.js` (a mempool-style API: `POST /tx`,
  `/tx/<txid>/status`, `/blocks/tip/height`, fee estimates). Where a flow sends, `makeEsplora` stands in for
  `makeRpc`.
- **Dust** is Litecoin's, not Bitcoin's: Core's dust relay fee is 30 litoshis per byte, ten times Bitcoin's.
  `dustLimit(script)` follows Core's formula; measured on regtest: P2TR 3,300 (`TAPROOT_DUST`), P2WPKH 2,940, P2PKH
  5,460 (`DUST`, enough for any address). 330 and 546 are dust here. Outputs, change and returned parents are checked
  against their own script's limit; smaller change goes to the fee.
- **Rules**: never spends a UTXO holding inscriptions or runes, except a parent, and then in this layout only.
  Postage 10,000 litoshis (ord's default), fee rate 1 to 1,000 litoshis/vB.

## NI flows (`src/ni.js`)

PROTOCOL.md "Publishing", on top of ni-protocol. Each flow plans and signs; nothing is sent until `broadcast`.

```js
const ctx = { wallet, ord: makeOrd(url), rpc: makeRpc(url, auth), network: 'mainnet', feeRate: 1 };
const site = await createSite(ctx, { html });
await broadcast(ctx, site.hex);
const v1 = await publishVersion(ctx, { rootId: site.rootId, files: { 'index.html': { body } }, message });
```

- `ctx`: `{ wallet, ord, rpc?, network, feeRate, address?, changeAddress?, postage?, addresses?, tip?,
  indexer? }`; inscriptions go to `address` (default `receive(0)`), change to `changeAddress` (default `change(0)`).
  `tip` goes to a flow's planInscribe (off unless set; give it to one flow of an operation, never to each).
- The addresses a wallet uses, as ni-core does (`addresses.js`): coins at receive(0), inscriptions at receive(1)
  (`INSCRIPTIONS`), each spend's change at a change address of its own. `walletAddresses(wallet, change)` gives them
  and every address worth looking at (`watched`, for `ctx.addresses`), from a network's entry of `addresses.json`
  (`{ change, live }`); `usedChange` and `seenChange` keep it, `changeIndex` finds an address's index. The `ni` CLI
  passes them to every flow. `walletFromXpub(xpub, { network })` derives the same addresses without the phrase.
- `utxos(ctx)` → spendable money: ord's cardinal outputs (no inscriptions, no runes) at `addresses` (default the two
  above), indexed and unspent. ord answers `?type=cardinal` only with `--index-runes`. With a node as `rpc`, outputs
  spent in the mempool and immature coinbases are dropped too (an esplora client can't tell).
- `createSite(ctx, { html, funding? })` → `{ rootId, location, plan, hex }`: an HTML root (it shows up in ord's
  `/collections`; JSON wouldn't), alone in its output.
- `publishVersion(ctx, { rootId, files, message?, rings?, known?, root?, head?, funding? })` → `{ commitId, ids, plan,
  hex, version }`. HEAD comes from ord (`fetchVersion`), HEAD's files are hashed from `/content`, `planVersion`
  decides what to inscribe. Reveal: input 0 the root, input 1 the commit output; output 0 the root back, output 1 one
  shared output with the commit (i0, child of the root) and the new files (i1, …). `ids` maps every path to its
  absolute id. Refuses a root the wallet can't sign for.
- `registerName(ctx, { name })` → `{ registrationId, name, location, plan, hex }`, alone in its output (so it
  can be sold). Send it with `broadcastRegistration`, not `broadcast` (below). `setName(ctx, { registrationId, site, records?, registration? })` → `{ setId, op, plan, hex }`, a child of
  the registration in publishVersion's layout; refuses a parent that isn't a `name` op.
- `createRing(ctx, { title, members })` → `{ ringId, op, location, plan, hex }`, alone in its output.
  `updateRing(ctx, { ringId, title, members, ring? })` → `{ updateId, op, plan, hex }`, a child of the ring in
  setName's layout; refuses a parent that isn't a `ring` op.
- `signGuestbook(ctx, { site, message, name?, registrationId?, registration? })` → `{ signId, op, plan, hex }`: a
  guestbook entry (the wallet's planSign), alone in its output, which the signer keeps. With `name` it is a child of
  that name's registration in setName's layout, which proves the name; it refuses a registration ord doesn't have,
  another name's, and, with `ctx.indexer` (`name(name)` → a mirror's `/ni/api/name` answer), one that isn't the
  winning one. Without, it is anonymous. ni-core's `plan_guestbook_sign` builds the same bytes (its parity fixtures).
- `gallery(ctx, { html, title?, items: [{ id, title }] })` → `{ galleryId, plan, hex }`: an HTML page with tag-17
  properties.
- `broadcast(ctx, hex)` → `{ commitTxid, revealTxid, accepted }`: `testmempoolaccept`, then `sendrawtransaction`, the
  commit first. `accepted` holds the node's verdicts (vsize, fees).
- **Names**: a registration is the name alone, in plain text, and a name's first inscription holds it.
  `broadcastRegistration(ctx, hex, { onCommit? })` sends the commit, then its reveal at once; →
  `{ commitTxid, revealTxid, accepted }`. `revealWhenReady(ctx, { commitTxid, revealHex })` sends the reveal of a
  registration stopped after its commit; if the commit is gone, its coins come back with `planRecovery`.
  `commitStatus(rpc, { txid, vout })` → `{ height, tip }` (height null in the mempool; null when the output is gone),
  from a node or an esplora API.
- **Chaining** (before a block is mined): pass `funding: [plan.commit.change]` and the parent's location (`root:
  site.location`, or an earlier publish's `plan.parentLocations[rootId]` with `head: { id: commitId, op }`).

## Payments, transfers and recovery (`src/send.js`)

- `planSend({ network, feeRate, funding, to, amount })` → a payment from cardinal UTXOs, largest first, with change
  back unless it would be dust; `amount: 'all'` sends everything minus the fee. `signSend(plan, wallet)` →
  `{ hex, txid }`. Any standard address can be paid; only taproot inputs are spent, so the fee is exact.
- `planTransfer({ network, feeRate, inscription, funding, to })` → moves an inscription's whole output (a name's
  registration or a site root, each alone in its output) to another address: that output is input 0 and goes to
  output 0 with the same value; the fee comes from funding, change back unless dust. Sign it with `signSend`.
- `planRecovery({ network, feeRate, commits, to })` sweeps commit outputs whose reveal never confirmed, through the
  recovery leaf (`plan.commit` as planInscribe returned it: `{ txid, vout, value, address, tree }`).
  `signRecovery(plan, wallet)` signs with the wallet's recovery key; another wallet can't. The `ni` CLI keeps every
  commit in its journal for this (`ni wallet recover`).

## Regtest

`tools/regtest.sh` documents and recreates the box setup: `ni-rt-litecoind` (Litecoin Core 0.21.5.8, mainnet relay
policy) and `ni-rt-ord` (our fork, `--index-addresses --index-runes`), under `~/ni-build/regtest` on the box.
Commands: `init`, `start`, `stop`, `status`, `reset`, `rotate`, `tunnel`, `untunnel`, `test`. `test` opens the tunnel
(RPC on 127.0.0.1:29443, ord on 127.0.0.1:28081), runs `test/regtest.e2e.js` with the credentials in env
(`NI_REGTEST_RPC`, `NI_REGTEST_ORD`, `NI_REGTEST_RPC_USER`, `NI_REGTEST_RPC_PASS`) and closes it. A run takes about
2.5 minutes, mines about 10 blocks, and funds its fresh wallet from the faucet below. `run <command…>` runs any other command with the same env, such as the
sites, indexer and `ni` end-to-end tests. A tunnel that was already open stays open, so several runs can share it.

Block subsidy is scarce: Litecoin's regtest halves it every 150 blocks. Tests that run often should fund a fixed
regtest-only wallet once and reuse it (the tests use account 0 of the "abandon … about" phrase as a faucet), not
mine 101 blocks per run.

Things the setup needs: MWEB pushed out with `vbparams` (otherwise mining stops at height 431: the first MWEB block
needs a peg-in, which a node without a wallet can't make); a graceful stop (a killed regtest litecoind comes back at
genesis); ord's rune index (for cardinal outputs).

Results (2026-10-25, fresh wallet, fee rate 1, every transaction through `testmempoolaccept`, the node's vsize equal
to the plan's):

| Step | Inscriptions | Commit vB | Reveal vB | Fees | Total with postage |
|---|---|---|---|---|---|
| a. createSite | 1 | 154 | 159 | 313 | 10,313 |
| b. publishVersion v1 (index, about, style) | 4 | 154 | 342 | 496 | 10,496 |
| c. publishVersion v2 (about changed) | 2 | 154 | 355 | 509 | 10,509 |
| d. createSite, then publishVersion, one block | 1 + 2 | 154 + 154 | 159 + 281 | 748 | 20,748 |
| e. gallery of both roots | 1 | 154 | 184 | 338 | 10,338 |
| f. registerName alice.ltc, then setName | 1 + 1 | 154 + 154 | 154 + 299 | 761 | 20,761 |

- ord shows each commit with parents `[root]`; the root's children are `[v1, v2]`; the root comes back at output 0
  offset 0; the four v1 inscriptions sit at offsets 0–3 of output 1. v2 inscribes only the commit and about.html and
  reuses v1's ids. `fetchVersion` gives v2 for HEAD, v1 for `@1` and for `@h<v1's height>`, and `filePath` serves
  every path's bytes. The chained site lands in one block with v1 as the root's child.
- The gallery's properties show in `/inscription/<id>`, `/gallery/<id>` lists both roots, `/galleries` lists the
  gallery, `/collections` lists both roots. `/r/children/<registration>` is `[set]`.
- Numbers 0–12 on a fresh chain (13–25 on a second run), none cursed. Roots, the gallery and the registration have
  no charms. Every commit, every batch member and the `set` (a child, or a second envelope in one input) is
  `vindicated`: past the jubilee, as on Litecoin mainnet.
- No funding input ever held an inscription (each checked in ord before broadcast).

Still to do: send and consolidate, recovery sweeps (the plan keeps the tree), an encrypted keystore.
