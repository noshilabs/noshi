# noshi-app

`npx noshi-app` installs noshi, the browser for The New Internet. It runs the same installer as

    curl -fsSL <download>/install.sh | sh        # macOS and Linux
    irm <download>/install.ps1 | iex             # Windows

where `<download>` is where the release is published (one setting, written into the installers when a release is
made: `NOSHI_DOWNLOAD_URL` in `.github/workflows/release.yml`).

- **macOS (Apple silicon, Intel):** the noshi app in /Applications, with the `noshi` command line inside it, linked as
  `~/.local/bin/noshi` (and `ni`).
- **Linux (x86_64, aarch64):** `noshi` (and `ni`) in `~/.local/bin`; with a desktop, the app as an AppImage with a
  menu entry.
- **Windows (x86_64):** `noshi.exe` (and `ni.exe`) in `%LOCALAPPDATA%\Programs\noshi\bin`, on your PATH, and the app
  through its installer, for you alone.

Every download is checked against the published SHA256SUMS, and its signature (Apple's notarization, Authenticode),
before anything is installed. The package carries only the scripts (`install.sh` and `install.ps1` are copied from
`packages/skill/kit` when it is packed; a release writes its download address into both). Installed with
`npm install -g noshi-app`, its `noshi` and `ni` commands run the installed command line, installing it first (without
the app) when it isn't there.

It is marked private until the name and the release are decided: `npm pack` works, `npm publish` refuses.
