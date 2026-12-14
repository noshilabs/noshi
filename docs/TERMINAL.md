# noshi in the terminal (`noshi` with nothing after it)

Asked for on 2026-12-06: a terminal app that opens the way Claude Code does, instead of only ord-style
commands. Decision: both. `noshi` alone (or `ni`, kept as another name for it since 2026-12-09), at a terminal, opens
the app; every command stays as it is, for scripts, agents (`noshi mcp`) and the tests. Piped, redirected or with
`--json`, it prints the help and exits 1, as before.

## Rules

- **One way to spend.** The app never builds or confirms a plan itself. A spend (and creating, importing or backing
  up a wallet, and approving an agent's request) hands the terminal back to the same command function `noshi` runs, so
  its checks, the plan, "Go ahead? [y/N]" (No by default) and the passphrase prompt are the ones every command has.
  Then a key returns to the app. Approval drawn inside the app comes later, by making those prompts pluggable, never
  as a second path.
- **Reading only on screen.** Every screen shows what an existing command returns (the same lines `noshi` prints).
  Loading happens off the draw loop; the screen says "Loading" meanwhile.
- **Which money.** The top line names the network; mainnet is marked "real money", the playground "play money".
- **The look.** noshi's: black and white, no boxes, the selected item reversed, small and quiet.
- **The terminal is always given back,** on q and Ctrl-C (both checked), and on a panic in the app itself
  (ratatui's hook; not provoked). A page's own thread panicking doesn't end the app: that page says it failed.

## Screens (first version)

| Screen | Shows (the command behind it) | Keys |
|---|---|---|
| Home | network and servers, address, balance, the newest activity (`status`, `wallet balance`, `activity`); with no wallet: how to make one | `c` create, `i` import (no wallet yet), `r` refresh |
| Names | a name looked up (`name show`); the network's names, newest first (`names`) | `l` list, `]` older names, `/` look up, `n` register (handed over) |
| Files | how many of each kind (`files types`), then a kind's files (`files --of`) | `/` a kind or type, `]` next page, `[` back to the kinds, `n` inscribe a file, `o` inscribe one with options: content type, br or gzip, parents, metadata (both handed over) |
| Sites | the sites this wallet holds, each with its newest version and the names pointing at it (`site list`); a site's versions (`site log`: a folder, a root id or a name); what `site init` wrote; a page as text (`open`) | `l` your sites, `/` show, `o` open a page as text (a name, name/path, a root or a file id), `i` a starter site in a folder, `p` publish a folder: a message, aliases (`ALIAS=PATH`), and for a new site its credits, creator, created, source and rights, each one Enter to leave out (`site publish`'s `--alias`, `--creator`, `--created`, `--source`, `--rights`; handed over), `v` restore a version of the site shown (handed over) |
| Guestbooks | a site's guestbook, newest first, and its owner's rules (`guestbook list`: a name or a root id) | `/` show, `]` older entries, `s` sign it (the one shown, or a site asked for), as one of the wallet's names or anonymously, `h` its rules, for its owner: `hide <sign or name>…`, `unhide …` or `signers anyone`, `names` or `nobody` (`guestbook hide`, `unhide`, `signers`) (all handed over) |
| Webrings | every webring and its sites (`ring list`), or the ones this wallet holds, with the sites asking to join each (`ring list --mine`) | `l` yours, then every ring again, `c` create (a title, then members, Enter for none yet), `u` update (the ring, its title, every member), `a` join and `d` leave (the ring, then the site: a folder, a root or a name, Enter for the one you hold; `ring join`, `ring leave`), `e` keep (rings you hold: the sites asking are added, `ring keep`) (all handed over) |
| Runes | what the wallet holds of each rune (`rune balance`), then its etchings, the newest six: each one's file, premine, mint (its cap, and the blocks it opens and closes) and how deep a waiting commit is (`rune pending`) | `m` mint (a rune, then how many times, a transaction each, at most 100, Enter for once: UniSat's repeat mint), `s` send (a rune, an amount, an address, then more recipients in the same transaction as `ADDRESS:AMOUNT`, Enter for none: ord's `wallet split`, an output each), `e` etch (its name, symbol, decimals, premine, an open mint, when it opens and closes: a block or `+N` after the etching, turbo y/N, a file, a parent), `x` give up an etching that is maturing (`activity abandon`) (all handed over) |
| LTC-20 | what the wallet holds of each token (`ltc20 balance`) | `d` deploy, `m` mint (a tick, an amount, then how many times, all in one reveal, at most 1,000, Enter for once), `t` transfer (several amounts: several transfers at once), `s` send a transfer (all handed over) |
| Activity | the journal (`activity`) | `a` move every unfinished operation along (`activity advance`: an etching's reveal goes out once its commit is deep enough), `x` give up an etching (handed over) |
| Approvals | agents' requests waiting (`approvals`) | `a` approve (handed over), `d` deny |
| Wallet | address, balance, coins (`wallet address`, `wallet balance`, `coins`) | `s` send, `b` backup (both handed over), `f` play coins (playground), `c` coin control: `freeze <coin>…`, `thaw <coin>…` or `label <coin> <text>` |
| Settings | the config (`config show`) | `s` set a key (`config set`; Enter alone clears it), `n` switch this session to another network, as `--network` would (setting the `network` key switches it too) |

Everywhere: `↑` `↓` (or `j` `k`) choose a screen, `Tab` moves between the list and the page, `PgUp` `PgDn` scroll,
`?` keys, `q` quit. Input lines take `Enter` to go, `Esc` to cancel.

## Later

A new site's description, type, title, publisher and date (`--description`, `--type` and the rest, kept in its root
for good; the app asks for the four credits above, not these), agents' allowances, a name's records and transfer, the
Market; approval drawn in the app; following a page's links from Sites (`noshi open <link>` does it); a site's
metadata file (`noshi site publish --metadata`); opening one of your sites from its list by a key (type its root
after `/`).

## Status (2026-12-06)

Built: `crates/ni-cli/src/app/` (state.rs: keys and pages with no terminal in them; view.rs: drawing; jobs.rs: the
command functions each screen calls; mod.rs: the loop, page loads on their own threads, the handover). Pages use a
quiet copy of the context (`Ctx::plain`: no color, never a prompt). Dependency: ratatui 0.30.2 (its own crossterm).

Checked:
- 10 tests of the app (keys, pages, dropped stale loads, r on Names, long rows wrapped and scrolled to the last
  one, server text escaped, the money line, what the foot offers) beside the CLI's tests; the CLI test asserts
  that `ni` alone without a terminal still prints the help and exits 1.
- Run in tmux, in scratch folders, never ~/.ni. Playground: no wallet, `c` created one (the passphrase prompts of
  `ni wallet create`); `i` imported the public BIP-39 test phrase; `f` play coins arrived after a block; `n`
  registered a name (the command's plan, "Go ahead? [y/N]", the passphrase, "Claimed …"); `s` sent 0.001 to the
  wallet's own address, once answered N ("Cancelled; nothing was sent"), once y ("Sent: …"); `b` showed the
  recovery phrase after the passphrase; `d` with a made-up id said why it isn't one; each handover starts with a
  "── noshi: … ──" line. Mainnet, empty folder: "real money" on the top line; Files, `/ image`, scrolled to the
  page's last row and its "More:" line, `]` the next page (older blocks); Ctrl-C and q quit cleanly.
- Not run: `a` (approving an agent's request needs a request from an agent).

Found:
- The playground's mirror (ni-play-ord, image ni/ord-ltc:ni-play, built 2026-11-01) is older than the fork's
  "a name is any text without spaces" and "every inscription with a body, by its type": it lists no files by type,
  and it doesn't index a plain-text name claim. The claim tui-check-1206.ltc was mined in block 104,937 and the
  playground still says "not registered". Mainnet's mirror (2026-12-04) has both. Rebuilding the playground's
  ord is a server change, not made yet.

Fixed on the way: the CLI tests' temporary folders could collide (two tests in the same microsecond on macOS),
which failed `wallet_site_name_and_coins` once; a counter now keeps them apart.

### Sites and inscribe (2026-12-06, later)

Built: the Sites screen and `n` on Files, as in the table. A folder or file typed in the app has a leading `~`
expanded (`~` or `~/…`; `~bob/` is left alone), since no shell reads what is typed there. Init's lines (what it
wrote, what to do next) are the page. Publish asks the folder, then the message, where Enter alone means none (every
other empty answer cancels). `v` is offered only once a site's versions have loaded, not while loading or after a
failed lookup. A version is typed as `2` or `v2`; anything else leaves a note and sends nothing. The foot's gap
between keys went from three spaces to two, so Files' four keys and the common ones fit 90 columns.

Checked:
- 15 tests of the app, 5 of them new (Sites' keys, init's page, publish with and without a message, an empty folder
  cancelling, restore only for a loaded site and only by a number, inscribe from Files, every screen's keys fitting
  the foot at 90 columns, the `~` expansion); the CLI's tests; clippy clean.
- Playground, in tmux, scratch folders only (the app run with HOME set to a scratch folder, so `~` was exercised
  without touching the real home): `i ~/site1` wrote the starter site; `/ maya.ltc` showed its two versions;
  `/ ~/site1` before publishing said it isn't a published folder, but the foot still offered `v` (fixed: `v` now waits
  for a loaded site; a failed lookup afterwards offered none); `p ~/site1` with a message
  answered N ("Cancelled; nothing was sent"); again with no message answered y (root 1ff97fe2…i0); an edit, then `p`
  with "second version" (index.html new, five files reused); `/ ~/site1` listed v1 (no message) and v2; `v 1`
  restored it (v3 "Restored version 1"); Files `n ~/note.txt` answered N, then y (5df7528f…i0); `ni activity` has
  all four, and the wallet holds all 12 inscriptions (the plan's `to` is one of its own addresses, not the
  receive address); q gave the terminal back (exit 0).
- Not run: mainnet (no wallet with coins in a scratch folder; the code path is the same, only the network differs).

Found:
- A new site's plan doesn't say that its root keeps a description and type for good (`--description`, `--type`),
  and the app sends neither, so a site first published from the app has neither, forever. Whether the app should ask
  for them (or the plan say so) is the owner's call.
- Testing note: tmux sending Esc and another key in one go reaches the app as one Alt-key sequence, so the Esc is
  lost; send Esc on its own. Typed keys then landed on the screen behind (two lookups and an open prompt, nothing
  sent: every spend still asks).

### Names listed and a page opened as text (2026-12-09, later)

Built: `l` and `]` on Names, `o` on Sites, as in the table, once `noshi names` and `noshi open` were in the CLI. The
page is `noshi open`'s text at the width beside the list of screens; a site's root opens its home page (index.html),
as the browser does. `r` lists the names again, or opens the page again; `v` stays for a site's versions only.

Checked: a test of the app (names listed and paged, `]` only while the mirror has older ones, r again, a page opened
and opened again with no restore offered); the foot test at 90 columns. Playground, in tmux: Names `l` listed the
network's 28 names (no `]`: one page holds them); Sites `o` on the first-websites sample's root
(b43aa9c4…i0) showed its home page with its links listed.

### Guestbooks, webrings, runes, LTC-20, settings and inscribe's options (2026-12-09)

Asked for by the launch audit (2026-12-09-app.md, the TUI column; tracker row 41). Built: four screens (Guestbooks,
Runes, LTC-20, Settings) and keys on Files, Webrings, Activity and Wallet, as in the table. Every spend, and every
etching, is handed to the command as before: its plan, "Go ahead? [y/N]", the passphrase. A question asked one at a
time says in its prompt when Enter alone is an answer (none, the default, anonymously); anywhere else Enter alone
cancels. Something that isn't an answer (a compression that isn't br or gzip, decimals past 18 or 38, a symbol of two
characters, an open mint without its count) leaves a note and sends nothing. Freezing, thawing and labelling a coin,
and setting a key, are no spend and ask no passphrase, so they run as pages do and leave a note. Switching network
is for the session, as `--network` is: config.json keeps its own, every page starts over on the same screen, and a
page still loading from the old network is dropped. Setting the `network` key moves the session with it. Files' first
key now reads "kind" (its prompt still says kind or type), so its five keys and the common ones fit 90 columns.

Checked:
- 23 tests of the app, 8 of them new (a guestbook shown, paged and signed, anonymous by Enter; LTC-20's four messages
  with the deploy's defaults and a refused decimals; runes minted, sent and etched, with each wrong answer refused and
  the reveal moved along from Activity; webrings created and updated, an empty member list cancelling; inscribe's
  options one by one and all left out; settings set and cleared, the network switched with a stale load dropped;
  coin control), every screen's keys fitting the foot at 90 columns (Guestbooks with its `]` too); the CLI's tests.
- Playground, in tmux, a throwaway wallet in a scratch folder (HOME and NI_HOME there): the four new pages;
  Settings set feeRate 2 and cleared it, switched to mainnet ("real money" on the top line) and back, refused "moon";
  config.json kept playground. LTC-20: deploy of tuiq answered N ("Cancelled; nothing was sent"), then y
  (e5604d53…i0, in a block); mint of 1,000 answered N, then y (3f9a029f…i0, counted); a transfer of 250 (21a5949c…i0,
  "750 available, 250 in transfers"); its send to another throwaway answered N, then y. Guestbooks: maya.ltc's (names
  only) refused an anonymous sign before any plan; bob.ltc's shown, signed from the page answered N, then y
  (b589d0ee…i0). Runes: a mint of a rune that doesn't exist said so; an etching of NOSHI•TERMINAL•APP•TEST (⧉, 2
  decimals, 1,000 premined, 1,000 mints of 10) committed (3fa63601…, in block 115284); Activity's `a` left it
  committed at 115287 and sent its reveal at 115288 (12297cc5…, in a block); the Runes page then listed the premine's
  coin; a mint of 10 (5fecbefa…) and a send of 25.5 to another throwaway (ab2611a8…, 984.5 back) went through.
  Webrings: create planned and answered N; an update of a ring the wallet doesn't hold refused. Files `o`: note.md
  as text/markdown, br (83 B from 451 B), metadata {"title":…}, sent (5569260b…i0). Wallet `c`: a coin labelled,
  frozen, thawed, the label removed; a wrong word answered with what is meant.
- Not run: a webring update of a ring of the wallet's own (the create was answered N, so it holds none).

Found:
- The playground's mirror was reindexed today (it counts LTC-20 now); while it caught up (about 40,000 blocks in 45
  seconds) the wallet showed 0 spendable, as its coins weren't indexed yet.
- An etching's plan names the earliest block for its reveal, counting the commit in the next block; this one's
  commit went a block later, so the reveal could go one block later than the plan said ("at the earliest" holds).
- A page loaded once stays as it was when its screen is shown again (r refreshes it; a handoff reloads the screen
  it came back to). The Runes page showed "None yet" after the etching until r.
- The inscribe plan shows no line for metadata (its bytes are in the plan's JSON, `metadataBytes`); the summary
  could say it.

### Joining, leaving and keeping webrings (2026-12-10)

Asked for by the rings audit (noshi-notes audit/2026-12-10-rings.md, "What the protocol and CLI make awkward").
Built: `a` join and `d` leave on Webrings, each asking the ring, then the site (Enter alone: the folder it runs in
when that is a published site, else the one site the wallet holds), handed to `noshi ring join` and `noshi ring
leave`: a version with the same files and the new ring list, only its commit inscribed, the site's other rings kept.
`e` keep asks for rings the wallet holds and hands them to `noshi ring keep`, which adds the sites asking to join, every
ring in one commit and reveal. `c` create takes Enter for no members (a ring may wait for its first site); an
update's empty list still cancels, so a ring is never emptied by accident. Sites `p` keeps the newest version's rings,
as `noshi site publish` without `--ring` now does.

Checked: a test of the app (join with a site, leave with Enter for the site, keep two rings, an empty keep cancelled,
a ring created with no members); the foot test at 90 columns. The commands themselves ran live on the playground
(noshi-notes audit/2026-12-10-ring-gaps.md).

