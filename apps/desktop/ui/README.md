# ui: the app's interface

The design system and every screen of The New Internet app ([docs/APP.md](../../../docs/APP.md)), in React,
TypeScript and Vite. The same build is the Tauri app's window and the web playground. Until the Rust core lands it runs
on a mock backend in the browser, with the shapes the core returns. The look is the early web, refined: a browser of the
time around a white page, in two looks, Platinum (Mac OS 8) and Classic (the Windows era), at a large, calm scale.
The window is a browser first, as Netscape Communicator was: it opens on the start page, and Names, Sites, Wallet and
Agents are the other components, each with its own toolbar. Every screen is drawn for the look: boxes under title bars,
one default button per box or dialog, and the browser's window around them.

It asks for a name first (a finding of the usability study of 2026-10-31). With no wallet the window still opens
as the browser; Your corner asks "Get your own name", and Make It Mine makes a playground wallet quietly (no words shown,
no password yet), asks for play coins, and shows the claim's review. While the claim settles it offers Start Your
Homepage. The recovery words and a password come later, with a reminder; mainnet waits for both. The setup assistant
(`#/start`) is for recovery words someone already has, or a wallet off the playground.

```
npm install
npm run dev           # the app on the mock: ?mock=fresh (no wallet), ?mock=manual (blocks only on __niMock.mine()),
                      #   ?theme=platinum|classic|auto (remembered)
npm run build         # dist/: index.html (CSP meta tag), assets/, preview.html, theme.js
npm test              # vitest
npm run typecheck     # tsc --noEmit
npm run lint          # oxlint: correctness, suspicious, perf, React hooks, jsx-a11y
NI_PLAYWRIGHT=<playwright-core/index.mjs> npm run shots -- --out <dir>   # every screen and flow, see Tests
```

## The backend seam

Every screen talks to one `Backend` ([src/backend/types.ts](src/backend/types.ts)): typed async methods for the chain
status, the wallet (`setPassphrase` for a wallet made without one), names, sites and their files (`templateFiles` for
New Site's pictures), plans (`planNameClaim`, `planPublish`, `planRestore`, `planInscribe`, `planSend`, `planSign` and
`planGuestbookRules` for guestbooks…), `confirm`
(with the password, for a mainnet spend over Preferences' line), activity, agents and allowances (`redoRequest` for one
that went out of date), browsing (`resolve`, `fetch`, `feed`,
`webrings`, `random`, `searchNetwork`, `guestbook` a page at a time with its rules and hidden count, `shareLink`,
bookmarks and history), "Litecoin, live" (`network`: netview's JSON, field for field, and the wallet's own
transactions in it), and settings, plus `subscribe` for operation updates, new blocks, agent requests, the network view
while it is open, and on the desktop `page` (where a site's frame went, by the window's navigation hook: a hint,
src/lib/frames.ts). A site can start as a remix of a version of
anyone's site (`createSite` from `{ kind: 'remix', from }`): its files keep their inscriptions. The balance counts the wallet's own change on its way back as
spendable, and says how much of it is `settling`. The shapes are the core's: serde camelCase, amounts in integer litoshis, times
in RFC 3339, `Plan` and `Operation` exactly as docs/APP.md has them.

| Implementation | Where |
|---|---|
| `MockBackend` | [src/backend/mock.ts](src/backend/mock.ts) on [fixtures.ts](src/backend/fixtures.ts): a week-old wallet with names claiming, pending and final, two sites with versions, coins with inscriptions and runes, three agents and a request waiting. Plans are built like ni-core builds them (coins, commit and reveal, vsizes, fees, postage, a tip when the person adds one), so every number adds up; confirm walks an operation through its states a block at a time. Around the wallet (and without one), [web.ts](src/backend/web.ts): two dozen sites other people made, with versions, guestbooks and links to each other, in four neighborhood webrings (Area 51, Arcade, Athens, Heartland) and What's Cool (cool.ltc's picks), and names claimed with no site yet; bookmarks with a Personal Toolbar folder and a followed site. [netmock.ts](src/backend/netmock.ts) is its "Litecoin, live": the newest blocks with what happened on The New Internet in each, the mempool and fees, the node, the index, MWEB. The mock never links out: its ids exist only in the browser. |
| `createInvokeBackend` | [src/backend/invoke.ts](src/backend/invoke.ts): one command per method for Tauri (`planNameClaim` → `invoke('plan_name_claim', { req })`), events on `ni://event`. The desktop shell passes its `invoke` and `listen`; no Tauri package is needed here. |

Errors reject with `{ code, message, short? }` (`BackendError`): `insufficient-funds` with `short` opens the funding
box, `locked` the unlock field, `expired` plans again.

## Screens

| Route | Screen |
|---|---|
| `#/start` | the setup assistant, a window of its own: a new wallet or recovery words someone has, on the playground unless Other networks… says otherwise; the words shown once and checked (Back Up Later on the playground), a password, play coins by themselves, one Open |
| `#/` | the browser's start page (`about:home`): live counts, What's New! (Everything, Following, My rings), Your corner (your names and sites with View, Edit and Share, your guestbook, what agents ask; "Get your own name" before you have one), What's Cool! (a curator's webring as live pictures), the Neighborhoods, Surf! |
| `#/browse/<location>` | the browser: a site as everyone sees it, read-only (`bob.ltc`, `bob.ltc/about.html`, `bob.ltc@2/`, an id): on the desktop in its own origin (`Target.url`, `nisite://<host>/…`) in a frame sandboxed with scripts, its storage and forms but no popups or top navigation, following the core's `page` events as hints (lib/frames.ts: never a frame inside the page; a frameset's link into its other frame goes there, handed to the frameset's own page by the core, since the sandbox keeps each frame to itself); elsewhere in the sandboxed preview, its mirror's answers (`/r/ni/…`) from what the app knows (lib/siteapi.ts); with its webring bar; a free name's "Nobody lives here yet", a name just claimed or with no site; a webring's page (`ring:<number>`: members as pictures, Join…, Leave…, the sites asking to join for its keeper), an owner, search results; `view-source:<location>` (the files, read-only, and Remix…); `guestbook:<name>` (its entries newest first, ten at a time, signers linked to their sites, Sign the Guestbook…; to its owner Who Can Sign, Hide This Entry…, Hide Everything from <name>… and the entries hidden, each change a `guestbook` op reviewed like a spend); `?draft=<site>` (your draft, as only you see it); the browser's own pages `about:new`, `about:cool`, `about:rings`, `about:network` ("Litecoin, live"), `about:history`, `about:bookmarks`, `about:help` (Getting Started, sharing a site, finding sites, the keys). Page Info (⌘I) opens beside any of them |
| `#/names`, `#/names/<name>`, `#/names/claim` | table and inspector (claim steps, records, transfer, history); the claim flow, live: commit → block → reveal → pending → final |
| `#/sites`, `#/sites/<id>?tab=…`, `#/sites/new` | files against HEAD; a page edited as it looks, Composer's way (screens/Composer.tsx): Normal, HTML Source and Preview tabs at the bottom, Normal first; click text on the page and type, with a toolbar (paragraph style, Bold, Italic, Underline, Text Color, Link… to a name, a page or the old web, List, Center, Insert Image… from the site's files or a new one, Horizontal Line) and one Undo and Redo for both views; a style sheet or script in the code editor beside the sandboxed preview; publish (message, webrings, a name), history (diff of any two versions, restore); New Site in three boxes: its title (the template's page takes it), Pick a neighborhood (the site lists that webring and Newcomers, and the ring keeper adds it), and what it starts from (a template: a homepage, a fan club, cool links, a recipe box; a blank page as a live picture, or a folder); `?for=<name>` from a claim settling |
| `#/inscribe` | any files, one or a batch, in a box; Details: content types, outputs, postage, compression, metadata, parent, pointer, destination, coin control; the review lists each inscription's tags in full |
| `#/activity`, `#/activity/<id>` | the journal, virtualized, in plain words; steps, cost, timeline, the transactions in Details; send a stuck one again or recover its coins |
| `#/wallet?tab=…` | the balance in a box (spendable, the change still settling in words, coming in, with your names and sites, frozen); receive (the coin address and QR, and the inscription address apart), send (let the wallet pick, or pick the coins by hand), coins and inscriptions by name, not hash (freeze and unfreeze, notes), security (the recovery words, the password, the lock, the line over which mainnet asks for the password) |
| `#/agents?tab=…` | requests in boxes with the full plan (approve with ⌘↵); one out of date says so, shows what Approve would change against the site's newest version, and offers Redo; connected agents; allowances per agent and network (Ask me by default; the budget saves on Enter and says Saved); the audit log strictly by time, your own changes and decisions as You, each ask linked to its request, a plan made again with both plans' txids; Setup, a wizard: pick the agent, add ni, wait for it, set its allowance, a test request |
| `#/settings?tab=…` | Preferences, Netscape's way: categories at the left; Appearance; Browser (Home's page, whose webring What's Cool! shows, the personal toolbar, Clear History); Fees; Advanced (Details everywhere, the network, each network's servers, testable, and with Advanced on its domain for site hosts); mainnet waits for a backup |
| `#/design` | the design system: tokens and every component in its states (listed in View and Find with Advanced on) |
| `#/icons` | the icon set: one icon per action, at 16, 24 and 32 px and in place (toolbar, menu, button) (likewise) |

The window (src/app/shell.tsx, toolbars.tsx, locbar.tsx, menubar.tsx, session.ts): a title bar (drawn on the web; the
desktop app's is the system's) and a menu bar (File,
Edit, View, Go, Bookmarks, Window, Help, and the Wallet or Agents menu while that component is on screen), the toolbar
of the component on screen with the throbber (it moves while a page loads or something is on its way; a click goes to
the start page). The browser's: Back and Forward (this window's places, not the app's screens; hold either for the
list), Reload, Home, Guide, Surf!, the page's action (Edit This Page on yours, Claim This Name… on a free one, Sign
Guestbook… on someone else's site), Share, Info and Stop. Edit has Undo, Redo, Cut, Copy, Paste, Select All and Find,
acting where you work (app/editing.ts), Composer's one history included. Names: Claim, Point, Transfer. Sites: New Site, Publish, Preview, History, Share. Wallet: Add Coins,
Receive, Send, Coins, Lock. Agents: Approve, Decline, Allowances, Connect. Then the "Go to:" bar (the Bookmarks button;
where you are; completion from recent places, bookmarks and your names, then the index; it always goes somewhere and
never spends) with the balance, the personal toolbar (one bookmarks folder), the page, and a status bar (lock, what the
page or the wallet is doing, news of the sites you follow, a progress meter that opens Activity, the block, which opens
Litecoin, live, play or real money, and the component bar: Browser, Names, Sites, Wallet, Agents). Settings is Edit →
Preferences, Activity is in the Window menu and behind the meter, Inscribe is in File.

Every spend is a dialog ([src/app/review.tsx](src/app/review.tsx), and the claim, publish and agent-request dialogs on
the same pieces) built from a `Plan`: what it does in plain words, what it costs, then "Details >>" for the speed, the
coins, each step with its size and fee, and the raw transactions. The claim dialog walks the claim to final. ⌘↵
presses the default button; a plan whose numbers don't add up ([lib/plan.ts](src/lib/plan.ts), `planProblems`) can't
be confirmed. On mainnet the window has a red frame and title bar, the status bar says real money, and every review
says it in a red box with what the spend is worth in dollars (`ChainStatus.price`); its button says so ("Claim (spends
real LTC)"), a spend over Preferences' line (0.01 LTC by default) asks for the password again, and the wallet locks
itself after the idle time.

Keyboard: ⌘K or `/` for Find (`/` searches the list on screen first), ⌘↵ for the default button of a dialog or box, ⌘/
for the keyboard shortcuts (also Help, Keyboard Shortcuts), Esc to cancel, ←/→ across the menus and the toolbar, ↑/↓ and Enter in tables. The browser: ⌘[ and ⌘] Back and Forward, ⌘R
Reload (⇧ skips the cache), Esc Stop, ⇧⌘H Home, ⌘L Go to, ⌘D bookmark, ⌘I Page Info, ⌘U View Source, ⌘Y History;
⌘1 to ⌘5 switch components. At 390 px the toolbar keeps a few buttons with small labels (Share and Stop move into
Info), the components are a labeled bar at the bottom, the ring bar is one line, the columns stack and the inspector
and Page Info are full-screen sheets.

## Design system

Tokens are in one file, [src/ui/tokens.css](src/ui/tokens.css): Classic by default (navy gradient title bars, square
bevels, Tahoma), Platinum under `data-look="platinum"` (pinstriped title bars, rounded buttons with a ring on the default
one, Geneva). System fonts only, with fallbacks; nothing is bundled. A large, calm scale: 14 px text, 32 px buttons and
toolbar icons, 40 px rows. No dark mode. `public/theme.js` sets the look before the first paint: `?theme=`, else the
saved choice (View → Appearance, Preferences), else Platinum on a Mac and Classic elsewhere (src/app/theme.ts).

Icons ([src/ui/icons](src/ui/icons)), the only icons the app draws: one per action and section in `actions.tsx` (claim,
point, transfer, publish, restore, new site, a template, a folder, edit, history, webring, inscribe, send, receive,
recover, freeze, the recovery words, approve, decline, revoke, copy, delete, open elsewhere, help, the keys, and the
sections), drawn
twice as plain SVG files (`svg/<name>-16.svg` and `-32.svg`, so 1 px outlines stay crisp) for the playground and the
explorer to reuse; a plan's kind always shows its action's icon. `glyphs.tsx` has the state marks and the throbber.

Components ([src/ui](src/ui)): buttons with shortcuts, fields and inputs with units, the amount field (LTC or
litoshis), the fee control, segmented controls, switches and checkboxes, badges for every state, tabs, the data table
(TanStack Table and Virtual), dialogs and sheets on the native `<dialog>`, toasts, empty states, skeletons, ids
shortened in the middle with copy, the QR code, step progress, the diff viewer, the code editor (CodeMirror 6, loaded on
demand), the sandboxed preview, callouts, meters, menus and tooltips (Radix), a list box of choices (`OptionList`), tab
strips that scroll with a fade at the edge on a phone.

## The strict CSP

[csp.mjs](csp.mjs) is the policy, in one place: `default-src 'none'; script-src 'self'; style-src 'self'`, fonts and
images from the app only, `frame-src 'self'`. The build writes it into index.html; tauri.conf.json takes the same
directives. Nothing inline runs:

- Styles set from script go through the CSSOM (React's style prop), which the policy doesn't govern.
- No library that injects `<style>` elements: dialogs are native `<dialog>`, not Radix Dialog (its scroll lock injects
  one), and selects are native.
- CodeMirror runs in a shadow root, where its styles go in constructed stylesheets. Its one style attribute
  (`tab-size: 2`) is allowed by hash with `'unsafe-hashes'`.
- The site preview is `preview.html` in an iframe sandboxed without `allow-same-origin` (packages/builder's design). It
  gets the draft's files and makes the page self-contained itself ([src/preview/shell.ts](src/preview/shell.ts),
  bundled inline into preview.html by vite.config.ts), so draft HTML is never parsed in the app's document: a
  DOMParser document takes its creator's policy, and a strict policy reports every inline style in it. Composer edits
  the page there too ([src/preview/edit.ts](src/preview/edit.ts)): only a block's new markup comes back, checked
  (lib/htmlsource.ts) and spliced into the source at that block's place.
- `frame-src` names the desktop's preview origin and each site's own (`nisite:`, with `ni:` links), and the old web
  (`http:`, `https:`) where the desktop's navigation hook sees frames (macOS and Linux), so it can ask; Windows's
  policy (src-tauri/tauri.windows.conf.json) leaves the old web out. `frame-ancestors 'none'` goes in the headers
  only (tauri.conf.json and the screenshot server): a meta tag can't carry it. Policies add up, so the meta tag is the
  widest and each header narrows it.

## Files

| File | What |
|---|---|
| `src/backend/` | the seam (`types.ts`), the Tauri adapter (`invoke.ts`), the mock and its fixtures |
| `src/lib/` | pure logic: amounts and times (`format.ts`), ids (`ids.ts`), plans (`plan.ts`), allowances (`allowance.ts`), names and steps (`names.ts`), paths, diff, QR, the preview renderer, a page's HTML as its source (`htmlsource.ts`: blocks, splices, fragments checked), guestbooks (`guestbook.ts`), the desktop frame's page hints (`frames.ts`), a page's mirror answers for the preview (`siteapi.ts`); ports of packages/builder, packages/protocol and packages/sites |
| `src/ui/` | the design system: tokens, base, components and their styles |
| `src/app/` | the shell, routes (hash), data hooks and live updates, the review sheet, ⌘K, theme |
| `src/screens/` | one file per screen; `screens.css` arranges them |
| `src/preview/` | the preview shell, inlined into preview.html, and the editing runtime it writes into a page (`edit.ts`) |
| `tools/shots.mjs` | screenshots of every screen and flow, under the CSP |
| `tools/walk.mjs` | the newest flows walked and checked, in WebKit |

## Tests

- `npm test`: amounts and units (and dollars beside real money), id shortening, plan totals and checks, allowance wording
  and decisions, claim steps, the recovery-word check, coins and inscriptions by name, what an out-of-date publish would
  change,
  the invoke mapping, the mock's plans (each kind checked with `planProblems`) and a claim from commit to final, the
  settling balance, Go to's locations and `view-source:`, the browser's rules (the places Back and Forward walk, Go to's
  completion, bookmarks and a Cool Links page, the news in words), and the mock's network (resolve with every
  version, webrings and their links, What's Cool, Surf, search, the feed, bookmarks and history, a remix that reuses
  its files, Litecoin live and its events), the name-first setup (a quiet wallet, its backup and password, mainnet
  waiting for both), each network's world apart, the password over the line on mainnet, requests marked out of date
  and redone, the audit log's order and its yours, coin control and the inscribe review's tags, guestbooks (paging,
  the rules, a sign as a name or anonymous, one refused, the owner's hide), fresh change addresses and names at the
  inscription address, webrings by number, a page's source edited by its blocks (every other byte kept, fragments
  checked), the desktop frame's page hints (an iframe counter and a frameset never move the bar), and the policy as
  the desktop app sends it. The ports are checked against the reference packages on the same inputs: the QR encoder and diff against
  packages/builder, names and paths against packages/protocol, the URL rules against packages/sites' router.
- `npm run shots`: builds nothing; serves `dist/` with the CSP as a header and drives Chromium (playwright-core, path in
  `NI_PLAYWRIGHT`) through the name-first setup (an empty window, Make It Mine, the claim, the backup), the setup
  assistant, every screen, a claim to final, a page edited as it looks (Normal, HTML Source, Preview, Link…) and a
  publish, guestbooks (a page of entries, More, Sign the Guestbook…, the owner's rules and Hide This Entry…), a restore
  and an agent approval, the browser (the start page, new and seeded, the Guide, Go to's completion, links between sites, Page Info
  and a version from its strip, Back's list, a pinned version, free and claimed names, search, What's Cool, the
  webrings, a ring's page and Join, View Source and Remix, Litecoin live and a block, history, bookmarks and a Cool Links
  page, a draft, Share, Surf, a first publish, Help), the menus, Find, Add coins, Preferences, an agent's request out of
  date and redone, the audit log, the agents' setup wizard, mainnet's guards and the icon set, at 1440×900 and 390×844,
  in both looks (`--dist` for a build elsewhere). Any CSP violation, page error, console error or page wider than the
  window fails the run. `--engine webkit` runs the same in WebKit, which the desktop app uses.
- `tools/walk.mjs` (same options): a walk checked step by step, in WebKit by default: a heading and a paragraph edited
  in Normal (only their bytes change), a link added and undone, the Edit menu, `<p>Hi</p>` typed in the HTML source
  (one `</p>`), a guestbook signed and an entry hidden.

## Not done yet

- Windows: its policy leaves the old web out of frame-src until the navigation hook sees frames there, and a site's
  frame there is `http://nisite.<host>/`, which no host source can name, so site frames wait for that hook on Windows.
- Composer edits the blocks a browser reads the same way they are written; a block it reads differently says so, and
  is changed in HTML Source. It doesn't make tables or change fonts.
- What's New! shows each kind's icon, not a site's favicon or its name's avatar. Home's page and the What's Cool curator
  (Preferences, Browser) are kept on this computer, in the window's storage, not in the core's.
- The Tauri shell and the real backend (next, from ni-core): keys in the keychain, folders watched, the agent bridge.
- Endpoint tests are answered by the mock, which has no explorer or mirror links; the real backend's go to the
  configured endpoints.
- Lock after idle time: the window locks the wallet itself on mainnet; elsewhere it is the core's (the mock never does).
- The agents' setup waits for an agent the mock can't run: `__niMock.connectAgent(client)` and `__niMock.agentAsks(id)`
  stand in for it from the console and the screenshot script.
