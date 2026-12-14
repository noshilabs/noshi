---
title: Approvals and allowances
description: When an agent wants to spend, noshi shows you its whole plan and waits. Allowances let an agent do small things by itself, within a daily budget you set, on the networks you choose.
---

## A request

When an agent plans something that spends, it comes to you as a request. **Agents** in the bar says how many are waiting, and so does the Action Center.

![A request from Claude Code to publish a site](img/agent-request.webp "A request: what the agent wants to do, in words, and what it costs.")

Each request shows what the agent asked for, in words, and the same review as your own spends: the cost, and under **Details** the coins and steps. Then:

- **Approve** (<kbd>⌘↵</kbd>) sends exactly that plan, nothing else;
- **Decline** turns it down, and the agent is told.

If a request waits too long and the price changes, it says **Out of date**, with **Ask … to Redo It**.

## Allowances

**Agents › Allowances** sets what each agent may do by itself.

![Allowances for Claude Desktop](img/allowances.webp "Allowances: per agent and per network, a mode, a daily budget, and what it may do by itself.")

For each agent and each network:

| Setting | What it does |
|---|---|
| **Ask me** | Every spend waits for you. Every agent starts here. |
| **By itself** | Spends within its allowance without asking |
| **Off** | No spending at all |
| **Daily budget** | The most it may spend by itself in a day, with what it has spent today |
| **May do by itself** | Which actions count: claim names, publish sites, inscribe files, send LTC, and more |

> [!WARNING]
> On mainnet, **By itself** spends real money. noshi says how much the agent could spend a day without asking before you turn it on.

For an agent to spend by itself, the wallet needs to be unlocked for it: turn on **Remember on this computer** in the wallet's Security tab, or run `noshi unlock --remember`.

On mainnet and testnet, noshi seals a **By itself** allowance with a key from your wallet when you set it, so set it while the wallet is unlocked. An allowance changed by anything else, such as a program editing noshi's files, no longer counts: the agent asks you before every spend until you set it again. So does one set while the wallet was locked.

## What agents did

**Agents › What Agents Did** is the audit log: everything every agent asked, planned and did, with the outcome: **Done**, **By itself**, **Approved**, **Declined**, **Refused** and others.

![The audit log](img/audit.webp "The audit log: every request, plan and spend, with the agent, the network, the amount and the outcome.")

## In the terminal

```terminal
$ noshi agents approvals
$ noshi approve <request>
$ noshi deny <request>
$ noshi agents log
$ noshi agents policy
$ noshi --network mainnet agents policy set --agent claude-code --mode ask
```

`agents policy` shows each allowance and what each agent spent today; `agents policy set` changes one. On mainnet and testnet it asks for your passphrase, and seals an allowance that lets the agent spend by itself.

The full-screen terminal app has an **Approvals** screen too, with `a` to approve and `d` to deny.
