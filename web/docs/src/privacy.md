---
title: Privacy policy
description: How the noshi wallet browser extension handles your keys, data, and network requests.
---

Last updated: 2026-12-11.

**noshi wallet** is a self-custody Litecoin browser extension. It has no user accounts, no analytics, and no telemetry.

## What stays on your device

All of the following stay inside your browser's local storage and never leave your computer:

- Your recovery phrase and private keys, encrypted at rest with AES-256-GCM and a key derived from your password (PBKDF2-SHA256, 600,000 rounds).
- Your unlock password. While unlocked, only the derived encryption key is held in memory and browser session storage; it is cleared when you lock the wallet, when auto-lock fires, or when you close the browser.
- Your address book, connected-site permissions, co-signed sale records, and wallet settings.

## What the extension sends over the network

To show your balance, verify transactions locally before signing, and broadcast transactions you approve, the extension contacts:

| Service | Purpose | What is sent |
|---|---|---|
| **noshi Litecoin mirror** | Read inscriptions, runes, LTC-20 balances/transfers, and UTXO metadata | The Litecoin addresses or outpoints being looked up |
| **noshi coin server** | Read unconfirmed balances, transaction history, fee estimates, and spent-coin checks; broadcast signed transactions | The Litecoin addresses, txids, or signed raw transactions you approve |
| **Public phishing lists** (MetaMask & UniSat on GitHub / jsDelivr) | Download static lists of known malicious domains so the extension can check sites locally | Standard HTTPS GET with no wallet address or identifying headers |

Standard network metadata (such as your IP address and user-agent string) is received by these servers as part of normal HTTPS requests.

If you click an explorer link in the wallet, your browser opens `litecoinspace.org` directly.

## Websites you visit

The extension injects the `window.noshi` provider into web pages so Litecoin apps can ask to connect. Websites cannot see your addresses or request signatures unless you explicitly approve the connection and each transaction on the wallet's review sheet. Every transaction is decoded and checked locally against the chain before signing.

## What we do not collect

- No personal information (no name, email address, or account registration).
- No analytics, crash reporters, ad networks, or tracking SDKs.
- No sale, transfer, or monetization of user data.

## Open source

The noshi wallet extension is open-source software (MIT license). You can inspect every network request and permission directly in the source code.

## Contact

Questions about privacy or security: `security@noshi.cc` (see `SECURITY.md` in the repository).
