# The New Internet app (plan, 2026-10-31)

A real tool for names and sites on Litecoin: **anyone can pick it up**, **every detail is one click away**, and **agents
plug in** without being handed the keys. Decided on 2026-10-31: a Tauri 2 desktop app, the early web's look (Design,
below), the same screens on the web playground, and one Rust core under all of it.

## One core, three faces

| Part | What | Uses |
|---|---|---|
| `ni-protocol` (`packages/ord/ord/crates/ni-protocol`) | ops, names, ids, paths, pins and versions, a crate of our ord fork's workspace (out of `src/index/ni/op.rs`), so ord and every client parse ops with the same code; `vectors.json` from `packages/protocol/test` | ord, ni-core |
| `crates/ni-core` | the wallet: keys (BIP39/86), Litecoin addresses, keystore, coin selection, ord envelopes, every plan (inscribe, send, transfer, name, set, site, ring, restore), clients (ord, esplora, Litecoin Core RPC, `/ni/api`), the journal of multi-step operations, agent allowances | the faces below |
| `crates/ni-cli` | `noshi` (also `ni`): the command line (the same commands, `--json` and exit codes as `packages/skill`) and `noshi mcp`, an MCP server for Claude and other agents | people, scripts, agents |
| `apps/desktop` | Tauri 2: `src-tauri` (Rust commands over ni-core, keys in the OS keychain, local folders, the agent bridge) and `ui` (React, TypeScript, Vite) | people |
| web playground | the same `ui` in the browser, on `packages/playground` | guests |

The JavaScript packages stay as the reference implementation and test oracle until the Rust core matches them on the
same vectors and the same regtest flows.

## One way to spend: plan, review, confirm

Everything that spends is two steps, in every face:

1. **Plan**: builds the exact transactions without signing: inputs, outputs, inscriptions, fee rate, network fee,
   postage, a tip when the person added one, total, and how many blocks it will take.
2. **Confirm**: signs and sends, then follows it in the journal (Activity) until it is final.

The app shows a plan as a review sheet; `noshi` prints it and exits 2 until `--yes`; `noshi mcp` returns a plan id that
`confirm` executes. A plan expires when its coins or the chain change.

**Inscribing is free.** No face charges for it: a name, a page, a file, a guestbook entry, a webring or a rune mint
costs the network fee and the postage that stays with it. Money for the project comes later from services built on
top (a rune launchpad, a marketplace, sponsored places), which run off-chain and are not part of the protocol.

**A tip is a gift**, and never added by itself:
- it is off unless the person turns it on (Preferences > Fees: none, 20,000, 50,000 or 100,000 litoshis), and the
  review of every plan that inscribes or mints shows it on its own line, where it can be changed or removed for that
  one plan;
- it is one output for a whole operation, never per inscription, and a send never tips;
- `noshi` takes `--tip <litoshis>` and ignores the app's setting; agents never tip, whatever the setting says;
- it is offered only where the network has a tip address. No network has one yet, so no face offers it, and `--tip`
  says there is no tip address there.

Coins come in at the wallet's receive address; inscriptions (names, sites, guestbook entries) go to an inscription
address of their own, so a payment never spends one; each spend's change goes to a fresh change address, and counts
as spendable while it settles.

## Simple by default, granular on demand

The simple path has no jargon: Claim a name, New site, Publish, Restore. Every screen has the precise controls behind
**Details** (or always, with Settings → Advanced): fee rate (lit/vB), postage, coin control (pick, freeze and label
coins), content type, compression, metadata, parents, pointers, destination, batch inscribing, the raw transactions.
Defaults are safe: inscribed and rune coins are never spent by accident, and mainnet asks before every spend.

## Agents

- **`noshi`** is one binary (`ni` is a second name for it). Agents follow `SKILL.md` (the Agent Skills format, which
  Claude and other agents read), served on the playground with `llms.txt` and an OpenAPI description of the HTTP API.
- **`noshi mcp`** (stdio) works with Claude Desktop, Claude Code, Cursor and other MCP clients. Tools mirror the CLI:
  status, lookups, plans, `confirm`, activity, the playground faucet.
- **Allowances** decide what an agent may confirm by itself: per agent, per network, a daily budget and the actions
  allowed. By default an agent asks before every spend, on every network, until the user gives it an allowance (`noshi
  agents connect` gives play money a daily budget). A guestbook entry speaks for the user, and giving away a name or
  any other inscription costs only the fee, which no budget weighs: each takes an allowance that lists it
  (`guestbook.sign`, `name.transfer`, `transfer`). On mainnet only an allowance for the agent by name counts.
- **With the app open**, `noshi mcp` hands plans to the app: the user sees the agent's request in Agents and approves
  it, or an allowance approves it. Every agent action is in the audit log. Keys never leave the app or the keystore.

## Networks

`mainnet`, `testnet`, `regtest`, `playground` (regtest behind the public playground: esplora and the faucet under
its `/api`, "Litecoin, live" (netview) at `/api/network`, ord and `/ni/api` on its explorer's host) and custom
endpoints. The default hosts are in `crates/ni-core/src/network.rs` (`PLAYGROUND_API`, `PLAYGROUND_EXPLORER`,
`MAINNET_MIRROR` and the rest); they are temporary until the project's domain is set.

### Featured neighborhoods

The start page and New Site feature the webrings that are **children of the network's directory**: one inscription the
project holds, whose id the release pins per network (`directory`, `crates/ni-core/src/browse.rs`). Only the
directory's holder can make a child, so a ring is never featured for its title, and the list changes by inscribing a
child, without a release. A featured ring can be given to a keeper of its own: it stays the directory's child.
Anyone can check the list (`/r/children/<directory>`). This is the app's choice, not the protocol's: a ring is any
`ring` inscription, and another browser may feature others. A network with no directory yet (all of them, until one
is inscribed) features the oldest ring of each neighborhood's title. The project makes one with
`noshi inscribe <file>`, then `noshi ring create <title> --parent <directory>` for each;
`tools/seed-playground.mjs` does this for the 44 titles. Paid placement, if there ever is any, is a separate labeled
list, never this one.

## Design: the early web, refined

Decided on 2026-10-31: Netscape-era desktop software, in the spirit of the early internet and GeoCities,
done carefully. A dense "Instrument" look was tried first and rejected: "like an admin panel instead of being fun and
intuitive".

- **The browser comes first**: the app opens on a start page of other
  people's sites (What's New, What's Cool, the neighborhoods' webrings, Surf!), and Go to takes a name, a version
  (`bob.ltc@2/`), a webring (`ring:428`), an inscription or words. A site shows in a frame in its own origin
  (`nisite://bob-ltc/`, apart from the app and every other site), with a webring bar under it and Page Info beside it
  (whose it is, every version, where it came from). Names, Sites, Wallet and Agents are the browser's components, each
  with its own toolbar.
- **Editing like Composer**: Edit This Page opens the page as it looks, with Normal, HTML Source and Preview tabs. In
  Normal you click the text and type; the toolbar has paragraph styles, bold, italic, underline, text color, links,
  lists, centering, pictures and a horizontal line. Only the block you changed is written back into the source, so
  every other byte stays as it was; Undo and Redo cover both tabs.
- **Guestbooks**: Sign the Guestbook… (the toolbar, the guestbook page, Page Info) writes a `sign` op: up to 280
  characters, as one of your names or Anonymous, with its cost in plain words. A site's holder decides who can sign
  (anyone, only names, nobody) and hides entries or everything from a name; both are plans like any spend.

- **Chrome**: a title bar; a menu bar (File, Edit, View, Go, Wallet, Agents, Help); a toolbar of big labeled buttons
  with colorful icons (Home, Names, Sites, Publish, Wallet, Agents, Find, New); a throbber that moves while something is
  in flight; a "Go to:" bar (type a name to visit or claim it); the balance; a status bar (lock, progress meter, block,
  network).
- **Two themes**, switchable in View and Settings: `platinum` (Mac OS 8: pinstripes, rounded buttons, Geneva) and
  `classic` (Windows era: navy title bars, square bevels, Tahoma); platinum on macOS by default. System fonts only.
- **Large and easy**: about 14 px text, 32 px buttons with an icon and a label, 32 px toolbar icons, roomy lists, few
  controls per screen; the main actions as big icon buttons.
- **One icon per action**, the same everywhere it appears (toolbar, menus, buttons, dialogs, Activity, agent requests)
  and in every face (app, playground, explorer): claim, point and transfer a name, publish, restore, new site, edit,
  history, webrings, inscribe, send, receive, recover, approve, agents, wallet, activity, find, settings, lock.
- **Pages**: white, boxes under title bars, classic blue links, one default button per box or dialog. People's own
  sites keep their retro style inside a frame. No Comic Sans, yellow buttons or tiled backgrounds in the chrome.
- **Words**: verbs on buttons, amounts in LTC, and the jargon (commit, reveal, vB, txids) only behind "Details >>".
- **Keyboard**: ⌘K or `/` to find, ⌘↵ for the default button, Esc to cancel.

## Screens

1. **Start**: the browser's start page, with or without a wallet; on the playground Claim a name sets one up as it
   goes (backed up and given a password later), or create or import one; pick the network (the playground first,
   with "Get play coins").
2. **Browser**: Go to, the site's own frame, the webring bar, Page Info, Back and Forward, bookmarks, history, What's
   New, the webrings, search, guestbooks, Share.
3. **Names**: a table, the claim flow (search, available, review, then commit → block → reveal → final), a name's
   records (`set`), transfer and history.
4. **Sites**: a table; a site's files (path, size, new or changed, inscription), the page edited as it looks
   (Composer, above) or as HTML, Publish (message, rings, review), History (versions, diff, restore, open a version on
   the explorer). New site from a template (home page, fan club, cool links, recipe box), a local folder (desktop:
   watched for changes), a remix of anyone's version, or blank.
5. **Inscribe**: any files, with every option above, one or a batch.
6. **Activity**: the journal: every operation, its transactions and state; resume or recover the stuck ones.
7. **Wallet**: receive (address and QR), send, coins, inscriptions held, backup, lock.
8. **Agents**: connected agents, requests waiting for approval, allowances, the audit log, and setup for Claude
   Desktop, Claude Code and Cursor.
9. **Settings**: network and endpoints, fees, Advanced, appearance.
10. **Network** ("Litecoin, live", next UI pass): the node, the mempool and fees, the newest blocks with what happened
    on The New Internet in each, the indexes, and the wallet's own transactions among them. `network()` returns the
    view (crates/ni-core/README.md, The network view); for two minutes after each call the app sends it again as a
    `network` event on each new block or change, so the screen calls it once a minute while it is open.

## Status (2026-11-01)

- Built and tested: ni-core, `ni` and `ni mcp` with the agent kit, the desktop app on ni-core (Tauri 2), and the
  interface in two looks with the mock that the web demo runs on.
- The app is a browser first: sites in their own origins, webrings, Page Info, Composer-style editing, guestbooks
  (signing and the holder's rules) and "Litecoin, live". On a regtest chain the app
  claims a name, publishes and restores a site, browses the seeded sites, follows a webring's Next and signs a
  guestbook through its own dialog (apps/desktop/e2e and apps/desktop/tools/browser-e2e.mjs).
- Not yet: Windows site frames (they wait for a navigation hook that sees frames), the web playground on these
  screens, the Mac build, and mainnet (a public mirror).

## Phases

1. `ni-protocol` and `ni-core` in Rust; at the same time the design system and every screen on a mock backend.
2. `ni` and `ni mcp` with the agent docs; at the same time the Tauri app on ni-core, with the agent bridge.
3. The playground on the new screens (the core in WebAssembly, or ni-wallet until then), the explorer restyled to
   match, and a review.

## Building

Rust crates can build and test on a remote Linux machine (`tools/box.sh`, throwaway `ni-rust` containers), and so
can the app: Linux WebKitGTK under Xvfb, driven by `tauri-driver` (`tools/box-app.sh`). Release builds of the app and
`noshi` are made by `.github/workflows/release.yml` on macOS, Linux and Windows runners. Regtest logins come from
`packages/wallet/tools/regtest.sh run` and are never printed.
