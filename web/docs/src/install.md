---
title: Install noshi
nav: Install
description: noshi comes in two parts that share one wallet: the app, a window you browse in, and the noshi command, the same thing in your terminal. One line installs both on a Mac, on Linux or on Windows.
---

## One line

On a Mac or on Linux, in a terminal:

```terminal
$ curl -fsSL https://get.noshi.cc/install.sh | sh
```

On Windows, in PowerShell:

```terminal
$ irm https://get.noshi.cc/install.ps1 | iex
```

With Node.js 18 or newer, on any of the three:

```terminal
$ npx noshi-app
```

> [!NOTE]
> You can also browse live Litecoin sites right away at [app.noshi.cc](https://app.noshi.cc), get the Chrome extension at [wallet.noshi.cc](https://wallet.noshi.cc), or build from source at [github.com/noshilabs/noshi](https://github.com/noshilabs/noshi).

Every download is checked against the release's published checksums before anything is installed. On a Mac the app must also be signed and notarized by Apple, and on Windows signed with Authenticode. If a check fails, nothing is installed.

## What goes where

- **Mac** (Apple silicon or Intel): the app in Applications, or in `~/Applications` if you can't write to Applications. The `noshi` command is inside it, linked as `~/.local/bin/noshi`.
- **Linux** (x86_64 or aarch64): `noshi` in `~/.local/bin`. When there is a desktop, the app too, as `~/.local/share/noshi/noshi.AppImage`, with a menu entry.
- **Windows** (x86_64; Arm runs it under Windows 11's emulation): `noshi.exe` in `%LOCALAPPDATA%\Programs\noshi\bin`, added to your PATH, and the app, installed for you alone, in the Start menu.

The app checks for an update once a day and asks before it installs one. The `noshi` command tells you when a newer one is out, with the line that updates it; it never updates itself. On a Mac the command is inside the app, so it updates with it. `NOSHI_NO_UPDATE_CHECK=1` turns the checks off.

**`ni` still works.** The installers put `ni` beside `noshi`, as a second name for the same program, so scripts and agents set up with `ni` keep working. They never put it over another program called `ni`.

On Linux the app needs FUSE 2 to start. The installer says so when it's missing: on Debian and Ubuntu, `sudo apt install libfuse2` (`libfuse2t64` on Ubuntu 24.04).

## Choices

Give these to the installer, like `curl -fsSL https://get.noshi.cc/install.sh | NOSHI_APP=0 sh`. In PowerShell, set them first, like `$env:NOSHI_APP = '0'`.

| Setting | Does |
|---|---|
| `NOSHI_APP=0` | The command only, without the app |
| `NOSHI_APP=1` | On Linux, the app too, even when no desktop is found |
| `NOSHI_INSTALL_DIR` | Where `noshi` goes, instead of `~/.local/bin` or the Windows folder above |

The script is short; you can read it before running it:

```terminal
$ curl -fsSL https://get.noshi.cc/install.sh | less
```

## The app and noshi share a wallet

Both keep their wallet in the same folder, `~/.ni`, so a name you claim in the app is in the `noshi` command's wallet too, and the other way round. You only need to set up a wallet once. See [Create or restore a wallet](wallet).

## First steps in the terminal

```terminal
$ noshi wallet create
$ noshi wallet address
$ noshi name register alice.ltc
```

Type `noshi` on its own for the full-screen terminal app. See [noshi in the terminal](terminal) for the rest, and [Connect an agent](agents) to let your AI assistant use it.
