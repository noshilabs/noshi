---
title: Litecoin in plain words
nav: Litecoin in plain words
description: Everything in noshi is kept on Litecoin. You don't need to understand it to browse, but these five ideas make the rest of noshi make sense.
---

## A public record that many computers keep

Litecoin is a record of who holds what, kept by thousands of computers around the world. Each keeps the same copy, and they check each other's work, so no single company runs it and nobody can change what is already written. It has been running since 2011.

Its money is also called Litecoin, written **LTC**. One LTC splits into a hundred million **litoshis**, so a litoshi is 0.00000001 LTC. noshi shows amounts in LTC, with the smallest digits in grey.

## New entries go in blocks

Litecoin doesn't write each payment down the moment it is sent. It gathers them up and writes them down together in a **block**, about every 2½ minutes. Each block is chained to the one before it, which is where the word *blockchain* comes from.

So something you send goes through three stages, and noshi tells you which one it is at:

| What noshi says | What it means |
|---|---|
| On its way | Sent, and waiting to go into a block. It isn't yours or theirs yet. |
| In a block | Written down. It counts. |
| Done, or Final | Six blocks later, about 15 minutes. It is there for good. |

## It keeps coins, not balances

A bank keeps one number for you: your balance. Litecoin doesn't. It keeps separate **coins**, like the notes in a wallet, and each one is spent whole.

If you have a coin of 0.5 LTC and want to pay 0.2, the whole 0.5 coin is spent: 0.2 goes to the person you pay, and the rest comes back to you as a new coin, your **change**. noshi does this for you, and shows each coin it will use before you approve.

The technical name for these coins is **UTXOs**, short for *unspent transaction outputs*. You will see the word in other Litecoin apps; noshi calls them coins. [Coins and inscriptions](coins) shows yours.

## Miners take a small fee

The computers that write blocks are called miners. For putting your transaction in a block they take a **network fee**, which grows with the size of what you send, not with its value. Sending 1 LTC costs about the same as sending 100. Writing a file onto Litecoin costs more than a payment, because a file is bigger. [Fees and postage](fees) has the numbers.

noshi itself charges nothing. The fee goes to Litecoin's miners.

## Keys, not accounts

There is no account to sign up for. What makes coins yours is a secret **key** that only your wallet knows. noshi keeps it on your computer, locked by your computer's own keychain, and it never leaves: only transactions it has signed do, after you approve them.

Your key can be rebuilt anywhere from twelve **recovery words**. Whoever has those words has your coins and names, so write them down and keep them somewhere safe. [Keep it safe](safety) says how.

> [!TIP]
> Next: [Ordinals and inscriptions](inscriptions), which is how a file, a name or a whole site comes to live on Litecoin.
