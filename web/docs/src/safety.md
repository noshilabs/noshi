---
title: Keep it safe
description: Your recovery words are your wallet. This page says how to keep them, how noshi protects your keys, and the settings that make spending on mainnet harder to do by accident.
---

## Your recovery words

Your 12 recovery words rebuild your wallet on any computer: your coins, names and sites. There is no account and no company to reset them.

- **Write them down on paper**, in order, and keep the paper somewhere safe. Two copies in two places is better.
- **Never type them into a website**, a chat, an email or an agent. noshi will never ask for them, except when you restore a wallet in noshi itself.
- **Whoever has them has everything.** If someone else might have seen them, make a new wallet and move what you hold into it.
- **If you lose them and your computer, it is gone for good.**

## Back up your wallet

If you chose **Back Up Later**, the wallet shows **Keep this wallet** with **Back Up…**. Otherwise, open the wallet's **Security** tab.

![The Security tab](img/security.webp "Security: recovery words, password, locking, and the limit for mainnet.")

| Part | What it does |
|---|---|
| **Recovery words** | Says whether they are backed up. **Back Up Now…** or **Show the Words…** shows them blurred by default behind your password, auto-hides them after 60 seconds or when the window loses focus, and clears the clipboard 30 seconds after copying |
| **Encrypted vault** | Exports a password-protected `.noshi-vault.json` file (PBKDF2-SHA256 600,000 iterations + AES-256-GCM) that you can keep offline and re-import during wallet setup |
| **Password** | **Pick a Password…** or **Change Password…** |
| **Lock** | How soon the wallet locks by itself when nobody clicks, types or scrolls in the window: 5, 15 or 30 minutes, 1 hour or 4 hours. **Lock Now** locks it straight away |
| **Remember on this computer** | Keeps the password in your computer's keychain, so agents can spend within their allowances without asking you to unlock |
| **Real money** | Asks for your password for any mainnet spend over an amount you choose: every spend, 0.001, 0.01 or 0.1 LTC |
| **Connected sites** | Apps you allowed to see your wallet, with **Disconnect** |

**Preferences › Security** has the same lock time and **Lock Now**, and the amount over which a mainnet spend asks for your password. A locked wallet still shows your balance and names, and spends nothing until you unlock it.

## How noshi keeps your keys

- The keys stay on your computer, locked by its own keychain. Only transactions signed with them leave, and only after you approve.
- Every spend opens a review that shows everything it will do first. Nothing is sent from a page, a link or an agent without it.
- A transaction whose fee is over noshi's limits is refused, even if you approve it. See [Fees and postage](fees#limits-and-a-warning).
- Agents never see your recovery words or keys, can't change their own allowance, and can't unlock your wallet. See [Approvals and allowances](approvals).
