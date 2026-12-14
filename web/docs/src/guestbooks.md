---
title: Guestbooks
description: Every site has a guestbook that visitors sign, as early-web home pages did. An entry is written on Litecoin, for everyone to read, for good.
---

## Read one

Choose **Page › Read the Guestbook** on a site, or open `guestbook:` and its name, like `guestbook:alice.ltc`. Entries are newest first, each with who wrote it and its block.

![The guestbook of alice.ltc](img/guestbook.webp "A guestbook. The site's owner sees the controls for who can sign, and Hide on each entry.")

## Sign one

{{steps}}
1. On the site, choose **Page › Sign the Guestbook…**, or **Sign the Guestbook…** on the guestbook.
2. **Your message:** plain words, up to 280 characters. It shows exactly as you write it.
3. **Sign as:** one of your names, which links your entry to it, or **Anonymous**.
4. Check the cost, and click **Sign**.
{{/steps}}

![Signing alice.ltc's guestbook](img/guestbook-sign.webp "Signing a guestbook: the message, who it is from, and the cost.")

An entry is an inscription, so it costs a network fee and keeps a little postage, and signing needs a wallet.

> [!NOTE]
> Your entry is there for good. The site's owner can hide it from their guestbook, but nobody can erase it from Litecoin.

## Your own guestbook

On your own site's guestbook you have the owner's controls:

- **Who can sign:** **Anyone**, **Only Names** (signers must sign as a name), or **Nobody**, which closes it.
- **Hide This Entry…** hides one entry, and **Hide Everything from…** hides every entry signed as one name.
- **Show Again…** brings a hidden entry back.

Each change is a small inscription with its own review. Hidden entries stay on Litecoin, but noshi and every other mirror leave them out. A rule applies to old entries as well as new ones, so one change can clear a flood of spam.

## In the terminal

```terminal
$ noshi guestbook list alice.ltc
$ noshi guestbook sign alice.ltc "Love the stars!"
```

The owner's rules are `noshi guestbook hide`, `unhide` and `signers`.
