Changelog
=========

0.1.0 - unreleased
------------------

The first release of noshi: a web browser and wallet for The New Internet, the sites, names and files written to
Litecoin.

### Added

**The browser**
- Browse The New Internet's sites by name (`maya.ltc`), by inscription id, or by an old version (`maya.ltc@1`).
- Names, webrings and guestbooks; files by what they are (pictures, pages, text, sound and the rest); Bitcoin's
  inscriptions as well as Litecoin's.
- The start page, bookmarks, history, page info, and a page's own source.

**Making things**
- Claim a name, publish a site, publish new versions of it and restore an old one.
- A site too big for one transaction goes out over several, as ord's batches do: one plan, one go-ahead, and an
  interrupted publish carries on without paying twice.
- Credits on a site (creator, created, source, rights) and aliases for its pages, read back from `/r/metadata`.
- Join and leave webrings without changing a file: `noshi ring join <ring> --site <site>` and `noshi ring leave`
  (and a webring's Join… and Leave… in the window, the terminal app's `a` and `d`, MCP `plan_ring_join` and
  `plan_ring_leave`) publish a version with the same files and the new ring list, so only its commit is inscribed, a
  few hundred bytes. The site's other rings stay. `noshi site publish` without `--ring` keeps the rings the newest
  version lists.
- Webrings for whoever keeps them: a ring can open with no members; `noshi ring create --from <file> --parent
  <directory>` opens many in one commit and reveal (one block, not one each); `noshi ring keep <ring>…` adds every
  site asking to join, many rings in one go, up to the 1,000 a ring lists (also `e` in the terminal app, MCP
  `plan_ring_keep`, and Add All… in the window).

**The wallet**
- A wallet in the app, kept in the system's keychain. It locks itself when nobody is at the window
  (Preferences › Security).
- Every spend is shown in full and confirmed before anything is sent.
- Fee limits:
  - your own limit, set in Preferences › Fees;
  - a hard limit like Litecoin Core's, of 0.1 LTC per transaction and 1,000 lit/vB, raised only with `--max-fee` or
    `config set maxFee`;
  - a warning when the fee rate is far above what the network asks.
- Coin control: freeze, thaw and label coins.
- A spend whose commit went out but whose reveal the node refused waits to be resumed (`noshi activity resume`), and
  resuming sends only the reveal, so the commit is never paid twice; `noshi wallet recover` brings the commit's coins
  back instead. A transaction the node took without answering counts as sent, a way home from a sale box too, and
  so does one sent as noshi was closed: the follower finds it on the chain and sends the rest.
- An amount, postage or tip over 84,000,000 LTC (all there can ever be) is refused by name.

**Tokens**
- Runes: send, mint and etch. One send can go to several addresses at once, as ord's `wallet split` does: one
  transaction, an output each, and the rest back to you (`noshi rune send <rune> <address>:<amount>…`, or Add
  Recipient on the Tokens page, which shows the total and how much of the runestone is left; about ten at most).
- An etch can be the child of one of your inscriptions, opt into turbo, and open its mint for a number of blocks
  after the etching (`+N`), from the Tokens page as from the command line.
- LTC-20: deploy, mint, and transfer in two steps (inscribe the transfer, then send it), counted as the established
  LTC-20 indexers count them.
- Several mints at once, as UniSat's repeat mint (`--repeat N`, or Repeat on the Tokens page, which shows the total
  and what it costs):
  - a rune up to 100 times, a transaction each, each paid from the change of the one before. Never more than are
    left of its cap; 24 go at once and the rest after a block, and those still waiting are never sent once its cap
    is reached or its mint is over, so their coins stay yours;
  - an LTC-20 mint up to 1,000 times in one commit and reveal, while every mint but the last still finds supply.

**The Market**
- Buy and sell names, inscriptions, rune lots and LTC-20 transfers:
  - from the Market in noshi;
  - from the Market's website, with the noshi wallet extension;
  - from the command line.
- Sales are co-signed. An item left in a sale box can be brought home.
- A parent an etching waits on can't be listed while the commit matures, an LTC-20 transfer as much as any thing.
- LTC-20 trades the way BRC-20 trades on Bitcoin's marketplaces: a listing signed over a transfer, a sweep of up to
  20 listings in one transaction, and a cancel for a small network fee.

**The command line and agents**
- `noshi`, with a full-screen terminal app of 12 screens. `ni` is the same command under its older name.
- `noshi names`, `noshi open`, `noshi rune etch`, `noshi rune balance`, `noshi ltc20 …`, and the Market commands:
  `noshi market sell`, `stop`, `buy`, `sweep`, `swap` and `home`.
- `noshi site list` and `noshi ring list --mine`: the sites and webrings your wallet holds. The terminal app lists
  them too (`l` on Sites and Webrings), and its rune etch asks for turbo.
- An MCP server for coding agents. `noshi agents connect` sets one up.
- Each agent gets an allowance per network: off, "Ask me", or "By itself" up to a daily budget. On mainnet and
  testnet a "By itself" allowance is sealed with your passphrase, so an agent can't raise its own.
- On mainnet and testnet, what agents spend each day is also counted in the system's keychain, sealed by your
  wallet, so an agent with a shell can't reset its budget by deleting or restoring `spent.json`. If that record is
  missing, changed or restored, agents ask you until you set an allowance again. On Linux the keychain forgets on
  restart, so set the allowance again after one, as with `noshi unlock --remember`.

**The noshi wallet extension** (Chrome; a Firefox build too)
- Litecoin and its inscriptions, runes and LTC-20 balances, built from UniSat's MIT-licensed wallet.
- Its own checked sheets for Market sales, stops, LTC-20 listings, cancels and purchases. Each is checked against
  the chain and the index before anything is signed.

**Install and updates**
- One command on macOS and Linux (`install.sh`) and Windows (`install.ps1`), or `npx noshi-app`. Each checks every
  download against the release's SHA256SUMS.
- The app updates itself from signed releases, asking first. `noshi` says when a new release is out and never
  installs anything itself (`NOSHI_NO_UPDATE_CHECK=1` turns that off).

**The index** (our fork of ord)
- Names, files by kind, sites, webrings and guestbooks.
- LTC-20 balances and transfers: `/ni/api/ltc20…`, including `/ni/api/ltc20-transfer/<txid:vout>` and
  `/ni/api/ltc20-transfers/<address>`.

### Upgrading from a pre-release build
- Allowances that let an agent spend by itself on mainnet or testnet must be set again, with the wallet unlocked, so
  they are sealed and their daily count starts in the keychain. Until then they count as "Ask me".
- The command is `noshi` now; `ni` keeps working. `~/.ni`, the `NI_*` settings and the MCP server's name
  `new-internet` are unchanged.
