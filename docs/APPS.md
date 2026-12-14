# Apps that ask the wallet

How an app shown inside noshi (a market is the first) pays from, sells from and delivers to the person's own wallet.
The apps themselves are not part of this repository: this is what any app may ask of the wallet, and how noshi
answers. The browser's working name was Crash, so some names in the code still say so (`apps/crash`). Each message's
field was `crashMarket` then; it is `noshiMarket` now, and noshi hears either and sends both.

## The rule

**The wallet never believes the page.** An app hands noshi transactions to sign (as PSBTs, read only as containers)
and says what they are for (the *intent*: buy these things for this much, or sell these for that much). noshi asks the
chain what every coin they spend really holds, works out for itself what would leave the wallet and what would come
in (`ni-core`, `effect.rs` and `cosign.rs`), shows that on its own sheet, and signs only when the person presses the
sheet's button. If what it worked out differs from what the app said, it does not sign, and says why.

Keys never leave the wallet. The page never holds a signature it could reuse: a sale's signatures count only with the
market's co-signature, and a purchase's only for that exact transaction.

## The channel

The app's page is in a sandboxed frame on its own origin (`apps/crash/ui/src/appframe.tsx`). Besides a few plain
things (the page is there; how many steps back it has; a shortcut it was handed), the two exchange wallet messages,
each checked to come from that frame and that exact origin:

| The page asks | noshi answers | Sheet |
|---|---|---|
| `connect` | the network, the address things are at, both accounts (`payment`, `ordinals`), balance, what it holds and every other address of its own that holds something (`thingsAt`) | Connect, once per app; disconnected in the wallet's Connected sites |
| `coins {amount}` | coins to pay with, two small ones to go in front, and where things and change go; or why not (`confirming`, `money`, `coins`, `held`) and what it has to spend | Get ready to buy, when it has too few coins |
| `seller` | the key for the address things are at, and where it is paid | none (reads only) |
| `sign {psbts, intent}` | the transactions back, signed, or a refusal | Buy, Sell, List, End the listing, or the refusal |
| `withdraw {terms, listing}` | the request that stops a sale, naming its terms' txid and the listing's id | none: it moves nothing |
| `inscribe-transfer {tick, amount, address, contentType, body}` | once it is sent, `{inscription, outpoint}`: the reveal's `i0` and `:0`; or `cancelled`, or why not | the wallet's own review sheet: plan, cost, Inscribe Transfer |
| `claim {name}` | opens noshi's own claim flow | noshi's claim |
| `go {name}` | goes to a name (a name only, never `about:` or a path) | none |

Two need no answer: `sent {txid}` and `failed {txid, why}`, with which the app says what became of a transaction it
was handed back.

Two more go by the names ordinals wallets use (sats-connect, as Xverse and others take them), answered in the same
shapes. The names and results match; a page written for those wallets still doesn't work unchanged (noshi's own
envelope, `intent` required, `signInputs` refused). Each is one of the above underneath, with every check it has
(mute, one at a time, Connect first):

| The page asks | noshi answers | As |
|---|---|---|
| `getAccounts {purposes?}` | `[{address, publicKey, purpose, addressType}]`: `payment` (receive(0)) and `ordinals` (receive(1)), both `p2tr` | `connect` |
| `signPsbt {psbt, intent}` | `{psbt, txid}` | `sign` of one transaction |

`signPsbt` still needs `intent`: the wallet signs nothing it hasn't been told the purpose of. It refuses `signInputs`
(the wallet works out which inputs are its own) and `broadcast: true` (the app sends what it is handed back). There
is no `signMessage`: the one thing noshi signs that isn't a transaction is a stop to a sale it put up.

Each message is `{ noshiMarket: 1, type, ask, … }` (or `crashMarket: 1`, the older name), answered once as
`{ noshiMarket: 1, crashMarket: 1, type: 'answer', ask, ok, value | error }`
(`apps/crash/ui/src/appasks.ts`). A malformed message with a number is answered `invalid`; without one, it is
ignored. The rules:

- one request at a time, and nothing while the person is on a sheet (`busy`);
- after three noes in a visit, `sign`, `connect`, `claim`, `coins` and `inscribe-transfer` are `muted`;
- nothing is answered before Connect is allowed, and `claim` and `go` only once the app connected (`denied`);
- leaving the page cancels what it asked.

Refusals use noshi's own codes (`declined`, `cancelled`, …), not sats-connect's.

## The sheets

The words, as approved on 2026-11-17. The amounts are an example. Each sheet also shows, under "Market asks", where
the request comes from and on which chain: the site's own address and the wallet's network ("127.0.0.1:4810 ·
Litecoin Regtest"), as standard wallets do. "Market" is the name of the app that asked.

Buy:
> **Buy moon.ltc** · asked by Market
> **Total 0.50000912 LTC**
> You get **moon.ltc**
> noshi checked this itself: moon.ltc comes to this wallet, and nothing else leaves it.
> [Cancel] [Pay 0.50000912 LTC]
> Underneath: 0.49 to the seller, 0.01 to the Market, 0.00000912 to the network; about 2½ minutes.

Sell:
> **Sell moon.ltc for 0.5 LTC** · asked by Market
> You get, when it sells **0.49 LTC** · The Market keeps 0.01 LTC · You pay now nothing
> moon.ltc stays in your wallet until someone buys it. Change the price or stop selling at any time, free.
> [Cancel] [Put It Up for Sale]

Refused:
> **noshi won't sign this.** It would take 0.5 LTC from this wallet and bring nothing back. [Close]

List (an LTC-20 transfer, as UniSat and Magic Eden list BRC-20; the transfer is inscribed first, below):
> **List 120 nosh** · asked by Market
> You get, when it sells **0.49 LTC** · For each nosh about 0.00408333 LTC · You pay now nothing
> noshi checked this itself: when someone buys 120 nosh, the buyer pays you 0.49 LTC, after Market's fee. Nothing
> moves until someone buys it: the transfer stays in your wallet until then.
> Taking it off the market later sends the transfer back to you, which costs a small network fee. Until then your
> signature stays good, and Market keeps it private.
> [Cancel] [List 120 nosh]
> After: **Listing 120 nosh** · Signed: Market lists it · You get 0.49 LTC when it sells. Nothing has moved.

The listing is signed SIGHASH_SINGLE|ANYONECANPAY over the transfer's coin and the seller's payout alone, so the sheet
shows what the wallet can check: the payout. The buyer's price and the market's fee are the market's, not in what is
signed, and the sheet never repeats the page's word for them.

End the listing:
> **End the listing of 120 nosh** · asked by Market
> The network takes **0.00000222 LTC** · Comes back to you 120 nosh · The fee comes out of the transfer's own coin
> noshi checked this itself: it sends the transfer back to your own address, and that ends the listing. It costs a
> small network fee, 0.00000222 LTC, out of the transfer's own coin. Nothing else leaves your wallet.
> Once it is in a block, the 120 nosh are yours to use again.
> [Keep Listing] [End Listing]
> After: **Ending the listing of 120 nosh** (Market is sending it), then **The listing of 120 nosh ended**.

Inscribe a transfer (the wallet's own review sheet, as Tokens shows it):
> **Inscribe a transfer of 120 nosh, for listing on the Market**
> From: the nosh available at (your inscription address): 120 of it is set aside in this inscription
> Next: once it is in a block, the Market can list it at your price, which asks you again; it stays yours until
> someone buys it
> Cost: the network fee and the postage. [Cancel] [Inscribe Transfer]

In a sale box (the wallet's Coins, Inscriptions and Tokens, wherever it lists what it holds):
> **In a sale box** After a purchase that didn't go through, this waits in its sale box: your key's with the Market's.
> It is still yours, and still for sale at the same price. Take it home to end the sale, for a small network fee out
> of its own coin. avatar.svg [Take It Home]

Take It Home opens the review sheet: **Take avatar.svg home from its sale box**, its box and where it goes, signed by
the wallet's key alone, the fee "out of the coin it moves, not your balance".

Connect (once per app):
> **Let Market see this wallet?** It will see your two addresses, your balance and your names. It can't spend
> anything: every payment, sale and offer asks you first. [Not Now] [Allow]

Get ready to buy:
> **Get ready to buy** · asked by Market
> noshi puts two small coins aside in this wallet. A purchase puts them in front, so what you buy lands in your wallet
> whole. You pay only the network fee, about 0.0000021 LTC. The coins stay yours. [Cancel] [Make Them]

On mainnet the Buy, Sell, List, End the listing and Get ready sheets say "Real money: this can't be undone." with what that means for each
(`approve.tsx`, `RealMoney`), and the password-above-a-limit rule of the wallet's own reviews applies
(`apps/desktop/ui/src/app/review.tsx`).

## How the wallet side is built

1. **The judge** (ni-core `app.rs`): what a bundle of transactions does to this wallet against what the app said, and
   whether the wallet signs. It uses ni-core's `effect`, `buying`, `consigning`, `returning`, `consign`, `sign_own`
   and `withdrawal`.
2. **The chain's facts.** For each coin spent: its value and script, the inscriptions on it and where in it they sit,
   the runes in it, and that it is unspent and in a block (`Chain::fact` and `facts` in `chain.rs`, `app::spends`,
   `app::Gathered`). Names and inscriptions come from the mirror (`/output/<outpoint>`, `/inscription/<id>`); runes
   from an ord index built with `--index-runes` (`Endpoints::runes`). A coin whose runes can't be checked is refused,
   never assumed empty.
3. **The desktop's commands** (`apps/desktop/src-tauri`, over ni-core's `asks.rs`): `app_allow` for Connect,
   `app_connect`, `app_coins`, `app_ready`, `app_seller`, `app_look`, `app_sign`, `app_cancel`, `app_withdraw`,
   `app_release`, `app_inscribe_transfer`, and `plan_market_home` for Take It Home (the wallet's own, not an app's).
   - `app_inscribe_transfer` reads the body the index's way and plans it as Tokens plans a transfer, at the address
     the app named, which must be the wallet's and hold the balance; anything else is refused, with why. Its words are
     the wallet's own (`tokens.rs`, `listing_transfer`).
   - A coin in a sale box (`Coin.boxed`, and `boxed` among an app's holdings) counts with the things, never as money:
     not spendable, not in Tokens' balances, in the postage line.
   - Sign takes the look's id, never transactions: the look is taken out (one press signs once), the chain is asked
     again, and it signs only if the wallet makes exactly the same of it as the sheet showed.
   - A purchase on mainnet over `Settings.confirmAbove` needs the password, from the re-judged amount.
   - A signed purchase's coins are kept out of the wallet's spends for 30 minutes (`apps.json`, `held`), unless the
     app says it didn't go out and the chain agrees (`app_release`: only if its coins are all unspent). While held
     they are a balance of their own, shown as "Held for a purchase".
   - A sale put up is remembered by its terms' txid and the address it was put up under, and only such a sale, by the
     app that put it up, can be withdrawn.
   - The wallet caps what the network may take from an app's transactions: 20,000 litoshis from a purchase and 1,000
     from a move into or out of a sale box (`MOST_FEE` and `MOST_MOVE_FEE`), with the fee itself on the sheet.
   - The allowed origins are kept in `app/settings.json` (`apps`); every other command refuses an app that isn't
     allowed. None of this is an agent's tool.
4. **noshi's side of the channel**: `appasks.ts` reads the messages and enforces the rules above, `appwallet.tsx`
   answers them with the desktop's commands, and `approve.tsx` draws the sheets. What waits for the person, and each
   purchase on its way, are also in the Action Center (`useAppActions`, merged in `actions.tsx`). A purchase is
   followed apart from the sheet, no longer than its 30-minute hold unless `sent`, then three hours.
5. **Getting ready to buy.** A purchase puts two small coins of the buyer's in front (the common ordinals way: the
   thing bought then lands whole in the buyer's wallet), and they come back merged into one. A real wallet seldom has
   them, so when an app asks for coins and the wallet has enough money in fewer than three coins, noshi offers to make
   them: a payment to itself with two outputs of the least the network relays to receive(0), 3,300 litoshis each on
   Litecoin, and the change (ni-core `app_ready`), confirmed like any send. The app is answered `confirming` until the
   coins are in a block.
6. **Tests**: `crates/ni-core/tests/asks.rs`, `apps/desktop/src-tauri/tests/desktop.rs` (an app is answered only once
   Connect is allowed, and forgotten after a restart too), `apps/crash/ui/src/appasks.test.ts` and `approve.test.tsx`.
   The LTC-20 sheets and the transfer to inscribe are in `approve.test.tsx` and `appasks.test.ts`, the transfer in
   the wallet's words and its refusals in `desktop.rs` (`market_transfer_inscribed_in_the_wallets_words`), and the mock's
   behaviour for them and for a sale box in `apps/desktop/ui/src/backend/mock.test.ts` (`?mock=boxed` starts the demo
   with one). Not yet tested here: a sale signed through `app_sign` and its withdraw, and the password asked for a
   mainnet purchase.

## Browser extension (`window.noshi`)

Outside the desktop app, web apps (such as the Market's `/inscribe` studio and the live web version of noshi) talk to the noshi Chrome extension over `window.noshi`. Alongside account connection, balance/UTXO queries, sends, BIP-322 signing, and PSBT signing, the extension exposes:

- `window.noshi.inscribe({ kind, contentType, bodyBase64, label?, feeRate?, postage? })` — builds and broadcasts a Taproot commit/reveal inscription (`file`, `text`, `name`, or `ltc20`) locally inside the extension background worker after showing the user an explicit approval sheet with payload details, size, fee rate, postage, and total cost. Returns `{ inscription, commitTxid, revealTxid }`.
- `window.noshi.mintRune({ runeId, runeName?, feeRate?, postage? })` — builds and broadcasts a Runestone `Tag.Mint` (`20`) transaction locally after user approval. Returns `{ txid }`.
- `window.noshi.etchRune({ rune, symbol?, divisibility?, premine?, turbo?, terms?, contentType?, bodyBase64?, feeRate?, postage? })` — builds and signs both the Taproot Tag-13 commitment transaction and the 5-block BIP-68 CSV mature Runestone etching reveal locally after user approval, verifies the Runestone via `decipher()` round-trip, broadcasts the commit immediately, and stores the signed reveal locally. Returns `{ rune, commitTxid, revealTxid, inscription, needConfirmations }`.
- `window.noshi.getPendingRuneEtches()` — lists pending and recently revealed Rune etchings for the active account with live commit confirmation counts (never exposing raw signed hex).
- `window.noshi.broadcastRuneEtchReveal(commitTxid)` — broadcasts the previously signed reveal transaction once its commit reaches 5 confirmations. Returns `{ txid, inscription }`.

Private keys never leave the extension, and every request requires the origin to be connected and the user to approve the exact summary sheet.

## Open

- `signInputs`: refused today. Taking it as a hint the wallet checks (each listed input is one the wallet would sign
  anyway, and none is missing) needs the judge to say which inputs it signs. Xverse's own example sends it, so until
  then a page written for those wallets has to leave it out.
- Error codes: mapping noshi's codes to sats-connect's (`RpcErrorCode.USER_REJECTION` and the rest), and its envelope
  to `{status, error}`, is the next step if pages written for other wallets are to work here.
- `signMessage`: not offered. A general one would sign whatever words an app picks; whether anything of the kind
  (BIP-322, proving an address is yours) is wanted is undecided.
- Whether a sale on mainnet asks for the password too: today only a purchase over `Settings.confirmAbove` does (a sale
  spends nothing at once).
- Payees by name: the sheet shows who a purchase pays by address. It could name a market's own address once that is
  fixed in the build beside its origin, never on the page's word.
- After a purchase the two coins in front come back as one, so a wallet of one coin is asked to get ready again before
  its next purchase. Other markets give the buyer two new small coins inside the purchase itself; that changes how a
  purchase is laid out and what the judge accepts. Making more than two small coins at once would stretch it without
  that change.
- Mempool protection: a sale can't be sniped, since it needs the market's co-signature at the moment of sale (the sale
  box, `cosign.rs`), and unlike some markets' listings the seller can take the thing back alone at any time with the
  box's key. A parent that pays nothing, carried by its child (package relay), would be a protocol change.
- History shows getting ready as a Send to the wallet's own address; a label of its own there would be a small change.
- Who sends a purchase: the market's server, after it adds its co-signature. The wallet hands back signatures; it never
  broadcasts an app's transactions itself.
