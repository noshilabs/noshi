---
title: Claim a name
description: From finding a free name to "it's yours", in a few minutes. You pay Litecoin's network fee once, and 0.0001 LTC of postage that stays with the name. There is no yearly fee.
---

> [!NOTE]
> If you are new, read [How names work](names) first: the first claim to go into Litecoin holds a name, and later claims of it never count.

## Find a free name

Type the name you want in Go anywhere (<kbd>⌘K</kbd>). If nobody has it, the box offers **Claim** it. Or open the name: a free name's page says *Nobody lives at zoe.ltc yet*, with what it would cost.

![The page of a free name, zoe.ltc](img/free-name.webp "A free name. Nothing is spent until you confirm it.")

You can also start from **Claim a name** on the start page, **File › Claim a Name…**, or **Create › Names**. Type the name in the **Name:** box; if you leave out the ending, noshi adds `.ltc`. It tells you straight away:

- *maya.ltc is available*;
- *maya.ltc is taken*, with other endings to try, each marked free or taken;
- or what is wrong, like *A name has no spaces*, or that `.com` belongs to the web's own names.

## Claim it

{{steps}}
1. **Click Claim.** noshi works out the cost and shows it: the **network fee** and the **postage**, and the **total**.

   ![Claim zoe.ltc, with its cost](img/claim.webp "The claim's review. Nothing is sent until you click Claim.")

2. **Check the details, if you like.** **Details** shows the speed, the coin it pays with, your change, and its two steps: the first *seals your claim so nobody can copy it*, the second *shows the name, one block later*.

   ![The claim's details](img/claim-details.webp "Details: the speed, the coins, the change, and both steps with their fees.")

3. **Confirm.** Click **Claim**. noshi signs and sends the first step, then the second on the next block, by itself.
4. **Wait for a block.** A checklist follows along: *Sign your claim*, *Send it*, *Wait for a block: then it is yours*. On Litecoin that takes a few minutes.

   ![zoe.ltc is yours](img/claim-walk.webp "Done. The name is yours, with nothing to renew.")
{{/steps}}

When it is done, **Make a Site for It** starts a site under the name, and **Open** goes to it.

No wallet yet? Click **Connect Wallet** on the web (with the noshi Chrome extension) or **Set Up Wallet…** on desktop. See [Create or restore a wallet](wallet).

## After you claim

Open **noshi › Names** to see your names.

![The Names panel, with alice.ltc selected](img/name-points.webp "Names: what each name points at, who holds it, and its history.")

- **Points at**, with **Change…**: the **Site** the name opens, which it follows to every new version, and a **Litecoin address**, a **Bitcoin address** and an **Avatar**. Each change is a small inscription with its own review.
- **Share…** gives the name to people: anyone with noshi can type it.
- **Who holds it**, with **Transfer…**.
- **History**: every change, with its block.

## Give a name away

**Transfer…** sends the name to another address. Type the address, and type the name again to confirm. It can't be undone. The name's site stays yours: transfer it separately if you mean to.

## In the terminal

```terminal
$ noshi name register maya.ltc
$ noshi activity advance
$ noshi name show maya.ltc
```

The second step goes out with `noshi activity advance` once the first is in a block.
