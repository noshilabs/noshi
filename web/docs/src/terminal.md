---
title: noshi in the terminal
description: Everything noshi does, from your terminal: look things up, claim names, publish sites, inscribe, send, mint tokens and trade. It uses the same wallet as the app, and shows every spend's plan before it sends.
---

## Two ways to use it

- **Commands**, like `noshi name show maya.ltc`, for scripts, agents and quick lookups.
- **The terminal app:** type `noshi` on its own for noshi in full screen, with its screens and keys.

See [Install noshi](install) for getting it. `noshi --help`, and `--help` after any command, lists every option.

## Look things up

These cost nothing and need no wallet. The first ran on the playground, the second on mainnet:

```terminal
$ noshi name show maya.ltc
maya.ltc
  registration  bcbaf2bb0d13ddca…ebc9756i0 (owner rltc1pzyypzlpuj4…ays5y3lvx)
  site          5e1c1759dc076e37…d030fd3ai0
  records       {}
$ noshi files types
image     562227
  image/png                      240030
  image/svg+xml                  221135
  image/webp                     48948
  image/jpeg                     42636
code      20118
  text/html                      20108
video     1863
  video/mp4                      1708
audio     29
  audio/mpeg                     29
```

`noshi names` lists the network's names, newest first, with the last line saying how to see the page before:

```terminal
$ noshi names --limit 3
audit44600.ltc               #302      block 115134   d4ad7301e35d…da019c44i0
whiskers.ltc                 #277      block 109646   dd16a9cd7b14…49dd57fi0
ufohunter.ltc                #276      block 109645   5cc38cb6f81d…73a19f5i0
More: noshi names --before 5cc38cb6f81d…73a19f5i0
```

`noshi open` shows a site's page as text: what it is and who holds it, then its headings, paragraphs and lists, with its links numbered and listed at the end. `noshi open` and one of those links follows it. It takes a name (`maya.ltc`), a page (`maya.ltc/about.html`), a version (`maya.ltc@1`), a site's root or a file's id, or an inscription's number in quotes, like `'#309'`. `--raw` prints the file as it is inscribed.

```terminal
$ noshi open maya.ltc
Maya's Corner
  at        maya.ltc
  version   2 of 2, block 5380: Added a picture of Biscuit
  held by   rltc1pzyypzlpuj4c5g3pqftqtwdhlv0n0s0j4dsu795gz6h824whu2ays5y3lvx
  …

# ~*~ Maya's Corner ~*~

Hi! This is my first homepage!
…
Links
  [1] maya.ltc/about.html
  …
$ noshi open maya.ltc/about.html
```

`noshi status` shows the network, its servers and your address; `noshi network` shows Litecoin now, with its newest blocks. `noshi ring list` lists the webrings.

## Make things

| Command | Does |
|---|---|
| `noshi wallet create` / `import` | Make or restore a wallet |
| `noshi name register maya.ltc` | Claim a name |
| `noshi site init mysite` | A starter site in a folder |
| `noshi site publish mysite` | Publish a folder, as a new site or its next version |
| `noshi site log` / `restore` | A site's versions, and making an old one the newest |
| `noshi inscribe file.png` | Inscribe files |
| `noshi guestbook sign` | Sign a guestbook |
| `noshi ring create` / `update` | Start a webring, or change its title and members |
| `noshi rune etch` / `mint` / `send` | Make a new rune, mint one, or send some |
| `noshi ltc20 deploy` / `mint` / `transfer` / `send` | LTC-20 tokens |
| `noshi market buy` / `sell` / `stop` | Buy and sell on the Market |
| `noshi wallet send` | Pay someone |
| `noshi coins freeze` / `thaw` / `label` | Keep a coin out of spends, or note what it is for |
| `noshi wallet backup` | Show your recovery words again |

## Every spend shows its plan

A command that spends shows what it will do and what it costs, then asks:

```terminal
$ noshi site publish mysite -m "second version"
Publish mysite as the next version of 1ff97fe2f26e…ff8bbfb1i0
  new       index.html
  reused    about.html, css/style.css, favicon.ico, guestbook.html,
            img/bg.gif (already on-chain)
  inscribe  2 inscriptions (4.0 KB), the commit included
  cost      0.00011424 LTC (network fee 0.00001424, postage 0.00010000
            kept with your inscriptions)
  takes     1 block (about 2.5 minutes)
Go ahead? [y/N] y
Wallet passphrase:
```

Answer `y` to send, anything else to stop. `--dry-run` only shows the plan; `--yes` sends without asking, for scripts. A command that wasn't sent exits with code 2.

## Fee limits

`noshi` refuses a transaction that would pay more than 0.1 LTC in fees, or more than 1,000 litoshis a vbyte. These are Litecoin Core's own limits, and they stop a typo from costing a fortune. Nothing is sent, and the message says why.

To pay more than 0.1 LTC on purpose, give one command `--max-fee` and the most it may pay in LTC, or set it for the network with `noshi config set maxFee 0.5`. Agents can't change it.

When a plan's fee rate is 10 times what the network asks or more, the plan says so:

```terminal
$ noshi wallet send <address> 0.001 --fee-rate 50
Send 0.00100000 LTC to rltc1phytgl066…zv0shq82f47p
  cost      0.00107700 LTC (0.00100000 to the recipient, network fee 0.00007700)
  takes     1 block (about 2.5 minutes)
  warning   50 lit/vB is 50 times the network's estimate now (1 lit/vB): the fee is far more than a block asks
Go ahead? [y/N]
```

## Runes and LTC-20

`noshi rune etch` makes a new rune, as ord does it: a first transaction now, and a second that etches the rune once the first is 5 blocks deep, about 15 minutes in all. `noshi activity advance` sends the second once it can go, and `noshi activity resume` with the etching's id waits for it. A rune's name is capital letters, with `•` or `.` where you want spacers; short names unlock over time, and the plan says how long one must be now.

```terminal
$ noshi rune etch NOSHI•LITECOIN•RUNE --symbol ⧉ --divisibility 2 --premine 1000 --amount 10 --cap 100000
$ noshi activity advance
$ noshi rune mint NOSHI•LITECOIN•RUNE
$ noshi rune send NOSHI•LITECOIN•RUNE 12.5 <address>
```

LTC-20 tokens go to someone in two steps. `transfer` inscribes a transfer at your inscription address, setting the amount aside. Once it is in a block, `send` gives that inscription to the recipient, and with it the amount. `balance` shows what you hold and the transfers waiting, with their ids. The first deploy of a tick is the only one.

```terminal
$ noshi ltc20 deploy lite --max 21000000 --lim 1000
$ noshi ltc20 mint lite 1000
$ noshi ltc20 transfer lite 250
$ noshi ltc20 balance
$ noshi ltc20 send <inscription id> <address>
```

See [Tokens](tokens) for the same in the app.

## The Market

The Market commands need a Market set for the network first, with `noshi config set market` and its address. Then:

```terminal
$ noshi market things
$ noshi market thing alice.ltc
$ noshi market ready 0.5
$ noshi market buy alice.ltc 0.5
$ noshi market sell alice.ltc 0.5
$ noshi market stop alice.ltc
```

`buy` takes the price you agree to, and is refused if the Market asks another. Before your first purchase, `ready` sets aside the two small coins a purchase needs. A sale moves nothing until it sells.

## The network

`noshi` starts on **Litecoin mainnet** by default. You can point it at custom endpoints via `noshi config set` or `NI_ORD` / `NI_ESPLORA`. See [Litecoin Mainnet & mirrors](networks).

`--json` makes any command print one JSON object, for scripts and agents.

## The terminal app

Type `noshi` with no command to open the full-screen terminal interface on Litecoin mainnet.

| Screen | Keys |
|---|---|
| **Home** | With no wallet, `c` create one and `i` import one |
| **Names** | `l` list the network's names, `]` older ones, `/` look up a name, `n` claim one |
| **Files** | `/` pick a kind, `]` the next page, `[` back to the kinds, `n` inscribe a file, `o` inscribe one with options |
| **Sites** | `/` show a site's versions, `o` open a page as text, `i` a new starter site, `p` publish a folder, `v` restore a version |
| **Guestbooks** | `/` show a site's guestbook, `]` older entries, `s` sign it |
| **Webrings** | `c` create one, `u` update one |
| **Runes** | `m` mint, `s` send, `e` etch |
| **LTC-20** | `d` deploy, `m` mint, `t` transfer, `s` send |
| **Activity** | `a` move everything unfinished along |
| **Approvals** | `a` approve, `d` deny |
| **Wallet** | `s` send, `b` back up, `c` freeze, thaw or label a coin |
| **Settings** | `s` set a key, `n` switch network for this session |

Everywhere: <kbd>↑</kbd> <kbd>↓</kbd> (or `j` `k`) choose a screen, <kbd>tab</kbd> moves between the list of screens and the page, `r` refreshes, `?` lists the keys, and `q` quits. Anything that spends hands the terminal to the normal command, with its plan, "Go ahead? [y/N]" and your passphrase, then **Press Enter to go back to noshi**.
