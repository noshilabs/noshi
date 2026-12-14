---
title: Runes and LTC-20 tokens
nav: Tokens
description: Runes and LTC-20 are tokens kept on Litecoin, beside inscriptions. The Tokens page shows the ones your wallet holds, and sends, mints and deploys them, each with a review first.
---

## Open Tokens

Choose **noshi › Tokens**, or type *tokens* in Go Anywhere. The wallet's **Tokens** tab lists what you hold, and its **Send, Mint or Deploy…** opens the same page. In Files, under **Tokens**, a token's **Mint** opens it with that token filled in.

It has two tabs, **Runes** and **LTC-20**. Every send, mint and deploy opens the review first, as every spend does: nothing is signed until you confirm it there. On mainnet the page also says that tokens sent can't be taken back.

## Runes

![The Runes tab](img/tokens.webp "Runes: what the wallet holds, a mint, and a send.")

- **Your runes** lists each rune the wallet holds, with **Send**. Coins that carry runes are kept out of every payment, so a send of LTC never spends them.
- **Send runes** sends one rune at a time. Pick it, type the amount (**Max** fills in all of it) and the address. The amount is checked against what you hold and the rune's decimals as you type. The rest of that rune, and any other runes on the same coins, come back to your inscription address.
- **Mint a rune** looks a rune up by its name or its id. It shows how much one mint gives, its decimals, and how many mints there have been of how many. When its mint is over, full or not open yet, **Review…** stays off, and a note says why.

- **Etch a rune** creates a new Litecoin Rune with your chosen name, symbol, divisibility, premine, and optional open-mint terms. You can etch directly on the web at **Inscribe › Runes › Etch** (signed locally in the noshi wallet extension, with 5-block commit maturity tracking and 1-click reveal broadcast) or in the terminal with `noshi rune etch`. See [noshi in the terminal](terminal#runes-and-ltc-20).

## LTC-20

![The LTC-20 tab](img/tokens-ltc20.webp "LTC-20: what your inscription address holds, a mint, and a transfer in its two steps.")

An LTC-20 message counts for the address it is inscribed at, so all of yours are inscribed at your **inscription address**, shown at the top with a copy button. The table under it shows each token you hold: how much is **Available**, and how much is set aside **In transfers**.

**Transfer** sends tokens in two steps, as every LTC-20 wallet does:

{{steps}}
1. **Inscribe the transfer.** Pick the token and the amount. Only what is available can go in. The transfer sets that amount aside at your inscription address.
2. **Send it.** Once the transfer is in a block and counted, it says **Ready to send**. Pick it, type the address, and send it. Whoever gets the inscription gets the amount.
{{/steps}}

A transfer that isn't in a block yet, or that the network's mirror can't check or didn't count, says so, and can't be sent from here.

- **Mint LTC-20** mints some of a token. The amount starts at the token's limit for one mint. A mint counts once it is in a block, while the supply lasts.
- **Deploy LTC-20** starts a new token: its tick (4 letters or digits), the most there can ever be, the most one mint takes, and its decimals. The first deploy of a tick is the only one, and its rules can't be changed after it. The review shows the exact text that will be inscribed.

If the network's mirror doesn't count LTC-20 yet, the tab says so, and nothing is planned.

## What it costs

An LTC-20 deploy, mint or transfer is an inscription, and a rune mint is a small transaction that carries the mint. Each costs the network fee, and postage that stays with what you get. Sending runes or a transfer costs the network fee, and the postage goes with them. See [Fees and postage](fees).
