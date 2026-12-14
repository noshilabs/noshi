---
title: Litecoin Mainnet & mirrors
nav: Networks
description: noshi runs directly on Litecoin mainnet, reading from verifiable ord mirrors and coin servers — either the default noshi.cc mirrors or your own self-hosted node.
---

## Mainnet & custom mirrors

| Network | What it is |
|---|---|
| **Litecoin Mainnet** | The live Litecoin blockchain (`index.noshi.cc`, `coins.noshi.cc`, and `btc.noshi.cc` for Bitcoin inscription files). All names, sites, Runes, and LTC-20 tokens live here permanently. |
| **Custom** | Your own self-hosted Litecoin Core node, `ord` mirror, and `electrs` server, configured in **Preferences › Advanced › Servers**. |

Every mirror running the same `ord` fork against Litecoin Core computes the exact same names, sites, versions, Runes, and LTC-20 balances.

## Configuring your own servers

Open **Preferences › Advanced › Servers** to inspect or point noshi at your own mirror and coin server, each with a one-click **Test** button.

![Preferences › Advanced, with server settings](img/preferences-network.webp "Preferences › Advanced.")

> [!NOTE]
> Any public mirror or coin server sees the public Litecoin addresses your wallet queries. Running your own mirror (`infra/`) keeps even address lookups completely private.

## Litecoin, live

Open **Go › Litecoin, Live** (or type `about:network` in the location bar) to watch Litecoin as it runs:

- **Blocks**: the projected next block built from the live mempool alongside recent mined blocks, each showing transaction count, fees, MWEB activity, and inscriptions / New Internet ops.
- **Mempool & fees**: live unconfirmed transaction count, fee-rate histogram, and 1 / 3 / 6-block fee estimates.
- **Node & index**: Litecoin Core sync status, MWEB pool status, and both `ord` and the New Internet index heights and lag.

The same live view also runs standalone (`ni-netview`) so anyone can inspect the mempool and block inscriptions from any browser.

## In the terminal

`noshi` starts on **Litecoin mainnet** by default (`index.noshi.cc` and `coins.noshi.cc`). You can point it at your own mirror with `noshi config set ord <url>` or `NI_ORD`.
