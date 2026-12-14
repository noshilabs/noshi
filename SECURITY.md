# Security

noshi holds keys and signs transactions that move real money, so we take reports seriously and are grateful for them.

## Reporting a vulnerability

Please report it privately, not in a public issue, a pull request or a chat:

- by email to **security@noshi.cc**, or
- through [GitHub's private vulnerability reporting](https://github.com/noshilabs/noshi/security/advisories/new) on this repository's Security tab.

A security problem is anything that could lose someone's funds, names or sites, reveal their keys or their privacy,
or make noshi sign, send or show something other than what the person confirmed. Other bugs go in the public issue
tracker.

Say what is affected (the app, `ni`, the wallet extension, a mirror, the protocol), the version or commit, the steps
to reproduce it, and what an attacker could do with it. A proof of concept helps, but please don't send anyone's real
keys or funds, or test against wallets that aren't yours.

We aim to answer a report within a few days, tell you what we found, and agree with you when to make it
public. We will credit you when the fix is out, unless you'd rather not be named.

## What is in scope

- **The app** (`apps/crash`, `apps/desktop`) and **`ni`** (`crates/`): anything that could reveal keys or recovery
  words, sign or send something the person didn't confirm, show a review that differs from what is signed, let a site
  or an app inside noshi reach the wallet or another site, or let an agent spend beyond its allowance.
- **noshi wallet** (`extension/`): the same, for the browser extension. Its own `SECURITY.md` is UniSat's, from the
  code it started from; report noshi wallet's problems here.
- **The protocol and the index** (`docs/PROTOCOL.md`, the ord fork's NI index): a way to take or spoof a name, a site
  or a version that the rules say belongs to someone else, or to make two mirrors disagree.
- **The mirror** (`infra/`): a way to break or take over a mirror run as described there.

Out of scope: the public playground's play money (report it, but it is worth nothing), denial of service by sheer
traffic, and problems in Litecoin Core, ord or other upstream projects, which should go to them (tell us too if noshi
is affected).

## Research in good faith

Test against your own wallets, on regtest, testnet or the playground where you can. Don't touch other people's funds,
names or data, don't degrade the public mirrors or the playground for others, and give us a reasonable time to fix a
problem before it is published. If you keep to that, we will treat your research as done in good faith.

## Supported versions

Releases `v0.1.x` and the `main` branch receive security fixes.
