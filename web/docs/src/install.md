---
title: Install noshi
nav: Install
description: Install the noshi browser and terminal command on macOS or Linux. The Mac app is signed by cloutcoin llc and notarized by Apple.
---

## One line

Run this command in Terminal on macOS or Linux.

```terminal
$ curl -fsSL https://get.noshi.cc/install.sh | sh
```

Open noshi from Applications on macOS or the applications menu on Linux. To browse in your terminal, type `noshi`. If your shell can’t find the command, run `~/.local/bin/noshi` or add `~/.local/bin` to your PATH.

- **Mac** (Apple silicon or Intel) installs the desktop app and links the terminal command to the signed copy inside it. If you already installed the terminal version, run the command again to add the app.
- **Linux** (x86_64 or ARM64) gets the terminal version. On a desktop, the script also installs the browser as an AppImage and adds a menu entry.
- **Windows** users can [open the web app](https://app.noshi.cc) while the signed installer is in preparation.

> [!NOTE]
> Browsing is free. noshi defaults to Litecoin mainnet. Publishing and payments spend real LTC.

## Download the Mac app directly

Choose the [Apple silicon ZIP](https://github.com/noshilabs/noshi/releases/download/v0.1.1/noshi-app-aarch64-apple-darwin.zip) or [Intel ZIP](https://github.com/noshilabs/noshi/releases/download/v0.1.1/noshi-app-x86_64-apple-darwin.zip). Open the ZIP and drag `noshi.app` to Applications. Use the installer above if you also want the terminal shortcut.

## Check the download

You can [read the installer](https://github.com/noshilabs/noshi/blob/v0.1.1/packages/skill/kit/install.sh) before running it. The release sets its download address to `https://get.noshi.cc`. The script checks each download against the release’s `SHA256SUMS` file before installing it.

If you use GitHub CLI, you can also verify where the script was built. Download the script, check the attestation, then run it if verification succeeds.

```terminal
$ curl -fsSL https://get.noshi.cc/install.sh -o install.sh
$ gh attestation verify install.sh --repo noshilabs/noshi --source-ref refs/tags/v0.1.1
$ sh install.sh
```

## What goes where

The terminal command goes in `~/.local/bin/noshi`. The installer adds `ni` as a second name unless another program already uses it.

On macOS, the installer puts `noshi.app` in `/Applications` or, if that folder isn’t writable, in `~/Applications`.

On Linux, the AppImage goes in `~/.local/share/noshi/noshi.AppImage`. It needs FUSE 2. If FUSE is unavailable, you can install the Debian package from [GitHub Releases](https://github.com/noshilabs/noshi/releases/latest) on Debian or Ubuntu.

Rerun the installer to update. This release has no automatic updates.

## Choices

To skip the desktop app on macOS or Linux, set `NOSHI_APP=0`. The standalone Mac terminal archive for this release has an ad hoc signature.

```terminal
$ curl -fsSL https://get.noshi.cc/install.sh | NOSHI_APP=0 sh
```

| Setting | What it changes |
|---|---|
| `NOSHI_APP=0` | Install only the terminal version |
| `NOSHI_APP=1` | Require the desktop app, even on a Linux machine without a graphical session |
| `NOSHI_APP_DIR` | Choose another Applications folder on macOS |
| `NOSHI_INSTALL_DIR` | Choose another directory for the command |

## The app and noshi share a wallet

The desktop app and the terminal use the same wallet in `~/.ni`. You only need to set it up once. See [Create or restore a wallet](wallet).

## First steps in the terminal

```terminal
$ noshi --version
$ noshi --help
$ noshi
```

See [noshi in the terminal](terminal) for the commands and [Connect an agent](agents) for the MCP setup.
