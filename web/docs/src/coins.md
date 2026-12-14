---
title: Coins and inscriptions
description: Your wallet's coins, one by one, and the inscriptions you hold. Most people never need this page; it is here for when you want to see exactly what you have.
---

## Coins

Litecoin keeps coins, not balances (see [Litecoin in plain words](litecoin#it-keeps-coins-not-balances)). The wallet's **Coins** tab lists each of yours.

![The Coins tab](img/coins.webp "Coins: each coin, its value, how long it has been in a block, your note, and whether it can be spent.")

| Column | What it says |
|---|---|
| **Coin** | Which coin it is |
| **Value** | How much LTC it holds |
| **In a block** | How long ago it went in |
| **Your note** | A note of your own: click **Add a note** |
| **Spending** | **Spendable**, **Frozen**, or **Protected** |

## Freeze a coin

**Freeze** sets a coin aside so that nothing spends it, until you **Unfreeze** it. Use it for coins you want to keep, like a payment you are holding for someone. Frozen coins show apart in your balance.

An agent can freeze a coin and add a note too. It can unfreeze only a coin it froze itself, and its plans never use a frozen coin.

## Protected coins

A coin that holds an inscription, like a name, a site or a file, says **Protected**. Its LTC is postage, and spending it would send the inscription with it, so noshi never uses it to pay for anything. The only time one moves is when you send or transfer that inscription on purpose.

## Inscriptions and tokens

- **Inscriptions** lists every inscription you hold: your names, your sites and their versions, and any files.
- **Tokens** lists the runes and LTC-20 tokens you hold. **Send, Mint or Deploy…** opens the [Tokens](tokens) page.

## In the terminal

```terminal
$ noshi coins list
$ noshi coins freeze <txid:vout>
$ noshi coins thaw <txid:vout>
$ noshi coins label <txid:vout> "Keep for fees"
```

A coin is named by its transaction and its place in it, as `noshi coins list` shows. `--coins` with one of them makes a spend use exactly that coin.
