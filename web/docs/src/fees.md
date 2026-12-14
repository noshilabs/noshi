---
title: Fees and postage
description: Browsing is free. Writing to Litecoin costs a network fee, paid to Litecoin's miners, and each inscription keeps a little postage that stays yours. noshi shows both before anything is sent.
---

## What costs nothing

Looking round costs nothing and needs no wallet: opening sites, going round webrings, searching, reading old versions, browsing files. So does planning: noshi works out what anything would cost without sending a thing.

## The network fee

Anything that writes to Litecoin pays a **network fee** to the miners who put it in a block. It depends on the size of what you send, not on its value, and on how busy Litecoin is.

- **A payment** is small: a few hundred litoshis at Litecoin's usual rate.
- **An inscription** is bigger, because the file is part of it. The fee grows with the file.
- **A site version** writes only the files that changed, plus a short list of all its files.

As a guide, at Litecoin's usual rate of 1 litoshi per byte, publishing a 20 KB site costs about 5,000 litoshis (0.00005 LTC) in fees.

noshi charges nothing of its own. The whole fee goes to Litecoin's miners.

When you inscribe, the review may also offer a **tip**: an optional gift to The New Internet. It is never added unless you choose an amount, and Preferences › Fees sets whether one is offered.

## Postage

Every inscription sits on a small coin of **0.0001 LTC**, its postage. Postage isn't spent: it stays in your wallet with the inscription, and goes with it if you send or sell it. A whole site version shares one postage, however many files it has.

Your wallet shows postage apart from the money you can spend, as **With your names and sites**.

## Before you approve

Every spend in noshi opens a review first. It lists:

- what you are doing, in words;
- every coin it will use, and every coin it will make, change included;
- the network fee, and the postage;
- the change that comes back to you.

Nothing is sent until you approve it, and you can cancel at that point at no cost. See [Approvals and allowances](approvals) for what changes when an agent asks.

## Limits, and a warning

A typo in a fee rate could cost a fortune, so noshi has limits:

- **It refuses** a transaction that would pay more than 0.1 LTC in fees, or more than 1,000 litoshis a vbyte. These are Litecoin Core's own limits.
- **Preferences › Fees › Guard** sets a lower one for the app: the highest fee rate it plans at, 100 litoshis a vbyte unless you change it.
- **It warns** when the speed you chose is far above what the network asks: more than 4 times the rate that makes the next block, and at least 10 litoshis a vbyte more. **Use Fast Speed** switches to that rate.

![A review warning that the fee rate is far above what the network asks](img/fee-warning.webp "The review, when the fee rate is far above what the network asks.")

When a spend is over a limit, the review says **The fee is over the limit, so nothing was planned**, with **Use Normal Speed**.

To pay more than 0.1 LTC on purpose, use the terminal: `--max-fee` raises it for one spend, and `noshi config set maxFee` for a network. The app reads that setting when it starts. Agents can't raise it. See [noshi in the terminal](terminal#fee-limits).
