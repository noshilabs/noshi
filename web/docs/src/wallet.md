---
title: Create or restore a wallet
nav: Create or restore
description: A wallet holds your coins, names and sites. Browsing needs none. You need one to claim a name, publish or inscribe, and noshi sets it up in a few steps.
---

## Set up a wallet

Open **noshi › Wallet**. With no wallet yet, choose **Create Wallet…** to generate a new non-custodial Litecoin wallet, or **I Have Recovery Words…** to restore an existing BIP-39 wallet. The setup assistant walks through five steps:

{{steps}}
1. **Set up your wallet.** Choose **Make a new wallet**, or **I have recovery words** to bring back one you already have.

   ![Set up your wallet](img/setup-how.webp "The first step: a new wallet, or one you already have.")

2. **Write the 12 words down.** On paper, in order. They are the master key to your wallet, and this is the only time noshi shows them unasked. Tick **I wrote them down, in order**.

   ![Twelve recovery words](img/setup-words.webp "The recovery words. Never show your own to anyone.")

3. **Check your copy.** noshi asks for a few of the words, to make sure you have them right.
4. **Pick a password.** At least 8 characters, typed twice. It unlocks the wallet on this computer. Then **Create Wallet**.
5. **Your wallet is ready.** Click **Open** and fund your Taproot (`ltc1p…`) coin address from **Wallet › Receive**.
{{/steps}}

## Restore a wallet you have

Choose **I have recovery words** and type your 12 or 24 words, or choose **Import encrypted vault…** to restore from a `.noshi-vault.json` backup file with the password you encrypted it with. Recovery words can be from noshi (in the app, browser extension, or terminal), or from another wallet that uses standard BIP39 words. **Account** is 0 unless you used another one. Then pick a password and **Import Wallet**.

Your names, sites and coins come back with it, because they are on Litecoin, not on your computer.

## Encrypted vault backup

Alongside writing your 12 words on paper, noshi can export an encrypted **`.noshi-vault.json`** file from the backup sheet or **Security** tab. It encrypts your phrase locally with AES-256-GCM using a key derived from your backup password (600,000 rounds of PBKDF2-SHA256) so it can be stored safely offline and restored later.

## In a regular browser

When you open the web version of noshi, there is no embedded wallet in the page. Click **Connect wallet** in the top bar to connect the **noshi Chrome extension** (`window.noshi`): your keys stay sealed inside the extension and every claim, inscription, send, or market trade asks for your approval there.

## Your wallet at a glance

![The wallet panel](img/wallet.webp "The wallet: your balance, and its tabs.")

The top says what you can spend, and the money that is yours but not spendable right now:

| Line | What it is |
|---|---|
| **Spendable** | What you can spend now |
| **Coming in** | Payments to you, waiting for a block |
| **With your names and sites** | The postage your inscriptions sit on. It stays with them. |
| **Frozen** | Coins you set aside in Coins, so nothing spends them |

Below are its tabs: **Activity**, **Receive**, **Send**, **Coins**, **Inscriptions**, **Tokens** and **Security**.

## Locking

Your wallet's keys stay in your computer's keychain, and nothing that spends goes out without your password or your click. Under **Security** you choose how soon it locks by itself, and whether this computer remembers the password. See [Keep it safe](safety).
