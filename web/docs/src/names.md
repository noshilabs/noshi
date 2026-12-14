---
title: How names work
description: A name is an address of your own, like maya.ltc. The first person to inscribe a name holds it, for as long as they keep it, with no renewal fee.
---

## A name is an inscription of its own text

To claim `maya.ltc`, your wallet inscribes a tiny text file whose whole content is `maya.ltc`. That's all a name is. Whoever holds that inscription holds the name.

## The first one counts

If two people inscribe the same name, the one that went into Litecoin first holds it, until they sell it or move it to someone else. Later ones don't count, however much they paid. There are no reserved names, no auctions and no one to ask.

> [!WARNING]
> A claim goes out in two steps. The first doesn't show the name; the second, sent once the first is in a block, does. From then until it is in a block, a few minutes at most, someone watching Litecoin could see the name and try to claim it first with a higher fee. Litecoin's other names, like `.lits`, have the same risk.

## What a name can be

A name is a label, a dot and an ending: `maya.ltc`, `münchen.ltc`, `😀.ltc`.

- **The label** can be any text without a space or a dot: letters of any language, digits, emoji, punctuation. A few symbols that mean something in an address aren't allowed: `/ \ @ ? # : % " < >` and the backtick.
- **The ending** can be anything except the web's own. `.ltc`, `.litecoin` and `.anything` work; `.com`, `.org` and `.app` don't, so a name never stands for a real website.
- Capitals are made small, so `Maya.LTC` is `maya.ltc`.
- A name can be up to 255 bytes long.

Names that look alike in different alphabets are different names. noshi shows a name as it is written.

## What a name does

A name points at something: usually one of your sites, so that typing `maya.ltc` opens it. It follows the site, so each version you publish shows up under the name straight away. A name can also point at a single inscription, or hold a Litecoin address for people to pay.

Changing what a name points at is another small inscription, made by the name's holder.

## Keeping and passing on a name

- **There is no renewal fee.** You pay Litecoin's network fee once, when you claim it.
- **To give a name away, send it.** Sending the inscription sends the name, and what it points at stays until the new holder changes it.
- **If you lose your wallet, you lose the name**, unless you have your recovery words. See [Keep it safe](safety).

> [!TIP]
> Ready? [Claim a name](claim-a-name) walks through it in noshi.
