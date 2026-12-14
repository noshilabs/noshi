---
title: Inscribe a file
description: Put a text, a picture or any other file onto Litecoin for good, on its own or in a batch. The review shows every inscription and its exact cost first.
---

## Open Inscribe

Click **Inscribe** on the start page, choose **File › Inscribe…**, or **Create › Inscribe**.

![Inscribe, on the Text tab](img/inscribe.webp "Inscribe. On the right, What it makes keeps count of the inscriptions and the cost.")

## What you can inscribe

| Tab | For |
|---|---|
| **Text** | Plain text, JSON or Markdown, typed in |
| **Files** | Files from your computer: drop them in, or **Choose Files…** |
| **Names** | A batch of names, one per line, up to 100 |
| **Delegate** | An inscription that shows another inscription's content, by its id |

![Inscribe, on the Files tab](img/inscribe-files.webp "Files: each file becomes one inscription, all sent together.")

Each file becomes one inscription, and a batch goes out together, in one pair of transactions. Text is compressed when that makes it smaller.

## How big

Keep files to a few hundred kilobytes. A single inscription transaction has a size limit on Litecoin, and noshi says so if a batch would go over it. Bigger files also cost more: the network fee grows with the size.

## Inscribe it

{{steps}}
1. **Add what you want to inscribe.** **What it makes** counts the inscriptions, and shows where they go (this wallet), the network fee, the postage and the total.
2. **Review…** (<kbd>⌘↵</kbd>) shows it all in full.
3. **Inscribe**, if it looks right. It goes out in two steps, and the files are yours, for good, once they are in a block.
{{/steps}}

> [!WARNING]
> An inscription can't be changed or deleted, by you or anyone. Don't inscribe anything private, or anything that isn't yours to share.

## Details

Most people never open **Details**. It holds:

- **Parent**: inscribe the files as children of an inscription you hold, which makes them a collection;
- **Destination**: send the inscriptions to another address;
- **Metadata**: a title, creator, description and other fields kept with the inscription;
- **Outputs**: one coin each, or all in one;
- **Compression**, **Postage per output**, and the coins to pay with.

## On the web

The noshi Market includes an **Inscribe** studio (`/inscribe`) for inscribing directly from a regular browser:

- **Files**, **Text**, **Names** (`.ltc`), and **LTC-20** (deploy, mint, or transfer) with live fee tiers (Economy, Standard, Fast) and an exact litoshi cost breakdown before signing.
- Transactions are built and signed locally inside the **noshi Chrome extension** (`window.noshi.inscribe`) — the website never sees your keys and charges zero service fee beyond the Litecoin network fee and postage.

## In the terminal

```terminal
$ noshi inscribe photo.png
$ noshi inscribe a.txt b.txt c.txt
```

`noshi inscribe --help` lists every option. The full-screen terminal app inscribes a file from its Files screen with `n`.
