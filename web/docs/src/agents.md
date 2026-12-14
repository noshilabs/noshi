---
title: Connect an agent
description: Bring your own AI assistant, such as Claude Code, Claude Desktop, Cursor or Codex. It can look things up, plan, claim names, build and publish sites and inscribe for you, and it asks before it spends.
---

## How it works

noshi has no assistant of its own. Instead, the `noshi` command speaks **MCP**, the way AI assistants connect to tools, so the agent you already use can work with your wallet:

- **It reads and plans for free:** names, sites, files, activity, and what anything would cost.
- **It spends only with your say:** each spend waits for your approval, or stays within a daily allowance you set.
- **It never** sees your recovery words or keys, changes its own allowance, raises the fee limit, or unlocks your wallet.

## Connect one in the app

Choose **Agents › Connect an Agent…**. Setup takes five steps:

![The agent setup, on its first step](img/agent-setup.webp "Connect an Agent: pick yours, add noshi to it, and set what it may do.")

{{steps}}
1. **Pick your agent:** Claude Desktop, Claude Code or Cursor.
2. **Add noshi to it.** noshi shows the line or the settings to paste, for the agent you picked.
3. **Wait for it to connect.** It shows here once it does.
4. **Set its allowance.** A new agent asks before every spend until you change it. See [Approvals and allowances](approvals).
5. **Try a request.** For example: *Use noshi to plan a claim of a free name, and ask me before you spend anything.*
{{/steps}}

## Connect one from the terminal

`noshi agents connect` writes the settings for you. It knows `claude-code`, `claude-desktop`, `cursor` and `codex`:

```terminal
$ noshi agents connect claude-code
$ noshi agents connect claude-code --write
```

Without `--write` it shows what it would add; with it, it adds it.

It adds a server named `new-internet` that runs `noshi mcp`. A setting written by an older version, which runs `ni mcp`, still works, and running `agents connect` again replaces it.

> [!NOTE]
> Connecting with `--write` lets the agent spend up to 0.1 LTC a day by itself on the play networks, and asks before every spend on mainnet and testnet. Connecting from the app asks before every spend, everywhere. Either way, change it in **Agents › Allowances**.

## What to ask

Agents do well with whole jobs, like:

- *Find me a free name with my initials, and plan the claim.*
- *Build a one-page site about my cat in a folder called cat, and publish it to cat.ltc.*
- *Inscribe the three pictures in ./art as a collection.*

Whatever it plans, the spend comes to you as a request, with the whole plan. See [Approvals and allowances](approvals).
