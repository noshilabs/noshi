---
title: Activity
description: Everything you have paid, sent, claimed and published, with where each one is now. When something gets stuck, this is where you move it along.
---

## Open Activity

Choose **Go › Activity**, or the wallet's **Activity** tab. Each row is one thing you did: a claim, a publish, a payment, an inscription.

![Activity, with a claim selected](img/activity.webp "Activity, with a claim open on the right: its progress, its transactions and its timeline.")

**Show** narrows it down: **All**, **On their way**, **Need you** and **Final**. The box at the top finds a name or a site.

## Where each one is

| What it says | What it means |
|---|---|
| **On its way** | Sent, waiting to go into a block |
| **In a block** | Written down; it counts, and is settling |
| **Done**, or **Final** | Six blocks later, about 15 minutes |
| **Needs you** | Stuck: open it to move it along |
| **Stopped** | It didn't go through. Open it to see why |

Click a row to see it in full: its **Progress**, each **Transaction** (an inscription has two, *Step 1 of 2* and *Step 2 of 2*), the **Money** it moved, a **Timeline**, and its ids.

## When something is stuck

Litecoin can be slow when it is busy, and a transaction with a low fee can wait. If one does:

- **Send It Again** sends the same transactions again, in case they were lost on their way. Nothing new is spent.
- **Recover the Coins…** gives up on it and brings its coins back to your wallet. That is a new transaction, so it opens a review with its fee first.

## In the terminal

```terminal
$ noshi activity list
$ noshi activity show <id>
$ noshi activity advance
```

`advance` moves along anything waiting for its next step, like the second step of a claim, or a new rune's second step once the first is 5 blocks deep.
