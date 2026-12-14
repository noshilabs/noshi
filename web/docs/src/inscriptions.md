---
title: Ordinals and inscriptions
description: Ordinals are how a file comes to live on Litecoin, and an inscription is a file that does. Every name, page and picture in noshi is one.
---

## Ordinals number every litoshi

Litecoin keeps coins, and every coin is made of litoshis, a hundred million to the LTC. **Ordinals** is a way of numbering each of those litoshis in the order they were made, and following each one as it moves from coin to coin. Once every litoshi can be told apart, one of them can carry something.

The numbering isn't a separate system that someone runs. It is worked out from Litecoin's own record, by a program called **ord**, and anyone who runs ord gets the same numbers. noshi reads Litecoin through ord.

## An inscription is a file written onto Litecoin

To **inscribe** is to write a file into a Litecoin transaction, onto one litoshi. The file is then an **inscription**: a picture, a page, a text, a 3D model, a game, anything with a type a browser knows.

- **It is there for good.** Once it is in a block, nobody can change it or take it down, you included.
- **Whoever holds it holds it.** The inscription sits on a litoshi in your wallet. Send that litoshi and you send the file; sell it and you sell the file.
- **Anyone can read it.** Every copy of Litecoin has it, so any ord server can show it.

Each inscription has an id: the id of the transaction that wrote it, an `i`, and its place in that transaction, like `475903b8…9866i1`. noshi shortens ids with `…` and shows the full one in Page Info.

![The Files panel, listing inscriptions by kind](img/files.webp "Files lists inscriptions on Litecoin by kind: pages, pictures, text, 3D models and more.")

## It takes two steps

An inscription is written in two transactions, one straight after the other. The first sets it up and the second writes the file. noshi shows them as **Step 1 of 2** and **Step 2 of 2**, and both are part of the one thing you approve.

## Postage: the coin it rides on

The litoshi an inscription sits on is part of a small coin of 0.0001 LTC, called its **postage**. The postage isn't spent: it stays in your wallet with the inscription and goes wherever it goes. Your wallet shows it apart from your spendable money, as *With your names and sites*.

Because a coin with an inscription on it is worth more than its LTC, noshi never spends one to pay for something else. You can also **freeze** any coin so that nothing spends it; see [Coins and inscriptions](coins).

## Names and sites are inscriptions too

Everything noshi does on Litecoin is an inscription, or a few:

- a **name** is an inscription of the name's text, like `maya.ltc` ([How names work](names));
- a **site** is a first inscription, its root, and a new inscription for each version that lists the site's files ([How sites work](sites));
- a **webring**, a **guestbook** entry and the files of a site are inscriptions as well.

So holding a site means holding its root inscription, in the same way that holding a name means holding the inscription of its text.
