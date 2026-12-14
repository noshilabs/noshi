#!/bin/sh
# Installs noshi, every download checked against the release's SHA256SUMS first: noshi, The New Internet's command
# line and MCP server (with `ni` as a second name for it), and the noshi app.
#   macOS (Apple silicon, Intel): the app to /Applications (~/Applications if that isn't writable), with noshi inside
#     it, signed and notarized as one; ~/.local/bin/noshi links into it, so the app's updates update the command too.
#   Linux (x86_64, aarch64): noshi, a static build, to ~/.local/bin; and when there is a desktop to show it, the app as
#     an AppImage in ~/.local/share/noshi, with a menu entry.
#   curl -fsSL <download>/install.sh | sh                  (<download>: where the release is published)
# Env: NOSHI_DOWNLOAD (where the downloads are), NOSHI_INSTALL_DIR (where noshi goes), NOSHI_APP (1: the app too,
#      0: the command line only; default: macOS when available, Linux on desktops), NOSHI_APP_DIR (macOS: where the app
#      goes), NOSHI_ALLOW_UNNOTARIZED=1 (macOS, for testing a local build only: an app Apple hasn't notarized).
#      Their older names, NI_DOWNLOAD and the rest, still work.
# NOSHI_DOWNLOAD may be http://127.0.0.1:<port> or http://localhost:<port> to test a local build; anything else must
# be https.
set -eu

# Where the downloads are: the one setting a release writes in (tools/release-assets.mjs, from the repository's
# NOSHI_DOWNLOAD_URL). Empty in the repository: this copy needs NOSHI_DOWNLOAD.
DOWNLOAD_DEFAULT=
DOWNLOAD=${NOSHI_DOWNLOAD:-${NI_DOWNLOAD:-$DOWNLOAD_DEFAULT}}
DIR=${NOSHI_INSTALL_DIR:-${NI_INSTALL_DIR:-$HOME/.local/bin}}
APP_DIR=${NOSHI_APP_DIR:-${NI_APP_DIR:-}}
UNNOTARIZED=${NOSHI_ALLOW_UNNOTARIZED:-${NI_ALLOW_UNNOTARIZED:-}}
CMD=noshi
ALIAS=ni

fail() {
  echo "install.sh: $*" >&2
  exit 1
}

[ -n "$DOWNLOAD" ] || fail "this copy has no download address: set NOSHI_DOWNLOAD, or use the install.sh published with a release"
DOWNLOAD=${DOWNLOAD%/}
case $(uname -s) in
  Linux) os=linux ;;
  Darwin) os=macos ;;
  *) fail "no build for $(uname -s) (on Windows: irm $DOWNLOAD/install.ps1 | iex)" ;;
esac
case $(uname -m) in
  x86_64 | amd64) arch=x86_64 ;;
  aarch64 | arm64) arch=aarch64 ;;
  *) fail "no build for $(uname -m) yet (build crates/ni-cli from source)" ;;
esac
if [ $os = macos ]; then
  # an Apple silicon Mac reports x86_64 when this shell runs under Rosetta; ask the hardware instead
  [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ] && arch=aarch64
  target=$arch-apple-darwin
  want_app=${NOSHI_APP:-1}
else
  target=$arch-unknown-linux-musl
  # the app needs a desktop; over ssh, or on a server, the command line is what's wanted
  if [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then want_app=${NOSHI_APP:-1}; else want_app=${NOSHI_APP:-0}; fi
fi

# https only, unless the downloads are on this machine (a local test)
case $DOWNLOAD in
  https://*) proto='=https' ;;
  http://127.0.0.1:* | http://localhost:*) proto='=http' ;;
  *) fail "NOSHI_DOWNLOAD must be https (or http://127.0.0.1:<port> for a local test): $DOWNLOAD" ;;
esac
if command -v curl >/dev/null 2>&1; then
  get() { curl -fsSL --proto "$proto" --tlsv1.2 -o "$2" "$1"; }
elif command -v wget >/dev/null 2>&1; then
  get() { wget -q --https-only -O "$2" "$1"; }
  [ "$proto" = '=https' ] || get() { wget -q -O "$2" "$1"; }
else
  fail "needs curl or wget"
fi
if command -v sha256sum >/dev/null 2>&1; then
  sha() { sha256sum "$1" | cut -d ' ' -f 1; }
elif command -v shasum >/dev/null 2>&1; then
  sha() { shasum -a 256 "$1" | cut -d ' ' -f 1; }
else
  fail "needs sha256sum or shasum to check the download"
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
get "$DOWNLOAD/SHA256SUMS" "$tmp/SHA256SUMS" || fail "couldn't download $DOWNLOAD/SHA256SUMS"
# Some releases ship the macOS command line before the notarized desktop app is available.
if [ "$os" = macos ] && [ "$want_app" = 1 ] &&
  ! awk -v f="noshi-app-$target.zip" '$2 == f || $2 == "*" f { found=1 } END { exit !found }' "$tmp/SHA256SUMS"; then
  [ "${NOSHI_APP:-}" != 1 ] || fail "This release has no notarized macOS desktop app."
  want_app=0
  echo "The macOS desktop app is pending notarization. Installing the terminal version only."
fi

# Downloads a file of the release into $tmp, refusing it unless it matches its line in SHA256SUMS
fetch() {
  echo "Downloading $1 from $DOWNLOAD"
  get "$DOWNLOAD/$1" "$tmp/$1" || fail "couldn't download $DOWNLOAD/$1"
  want=$(awk -v f="$1" '$2 == f || $2 == "*" f { print $1 }' "$tmp/SHA256SUMS")
  [ -n "$want" ] || fail "SHA256SUMS has no line for $1"
  got=$(sha "$tmp/$1")
  [ "$got" = "$want" ] || fail "$1 doesn't match SHA256SUMS (got $got): not installed"
}
# Whether a program is The New Internet's command line (by what its version says)
ours() {
  "$1" --version 2>/dev/null | grep -Eq 'noshi|New Internet'
}
# `ni`, the command's second name, beside it: never over a program of that name that isn't ours
alias_cmd() {
  if [ -e "$DIR/$ALIAS" ] || [ -L "$DIR/$ALIAS" ]; then
    # ours: this link, an earlier install's link into the app, or an earlier install's own ni
    case $(readlink "$DIR/$ALIAS" 2>/dev/null || true) in
      "$CMD" | */noshi.app/Contents/MacOS/*) ;;
      *)
        if ! ours "$DIR/$ALIAS"; then
          echo "Note: $DIR/$ALIAS is another program, so noshi's second name, $ALIAS, wasn't made; use $CMD."
          return
        fi
        ;;
    esac
  fi
  ln -sf "$CMD" "$DIR/$ALIAS"
}

mkdir -p "$DIR"
if [ $os = macos ] && [ "$want_app" = 1 ]; then
  file=noshi-app-$target.zip
  fetch "$file"
  ditto -x -k "$tmp/$file" "$tmp/app" || fail "couldn't unpack $file"
  app=$(find "$tmp/app" -maxdepth 1 -name '*.app' | head -n 1)
  [ -n "$app" ] || fail "$file holds no app"
  name=$(basename "$app")
  # the app must carry a valid signature, and Gatekeeper must accept it, before it replaces anything
  codesign --verify --deep --strict "$app" 2>/dev/null || fail "$name's signature doesn't check out: not installed"
  if ! spctl --assess --type execute "$app" 2>/dev/null; then
    [ "$UNNOTARIZED" = 1 ] || fail "$name isn't notarized by Apple: not installed"
    echo "Note: $name isn't notarized (NOSHI_ALLOW_UNNOTARIZED=1); only for testing a local build."
  fi
  ours "$app/Contents/MacOS/$CMD" || fail "the download's $CMD isn't The New Internet's"

  apps=${APP_DIR:-/Applications}
  [ -n "$APP_DIR" ] || [ -w "$apps" ] || apps=$HOME/Applications
  mkdir -p "$apps"
  if pgrep -f "$apps/$name/Contents/MacOS/" >/dev/null 2>&1; then
    echo "Note: $name is open; quit and reopen it to use the new version."
  fi
  rm -rf "$apps/$name.old"
  [ ! -e "$apps/$name" ] || mv "$apps/$name" "$apps/$name.old"
  mv "$app" "$apps/$name"
  rm -rf "$apps/$name.old"
  ln -sf "$apps/$name/Contents/MacOS/$CMD" "$DIR/$CMD"
  alias_cmd
  echo "Installed $name to $apps, and $("$DIR/$CMD" --version) as $DIR/$CMD"
else
  # the command line alone: a signed copy of the app's on macOS, a static build on Linux
  file=noshi-$target.tar.gz
  fetch "$file"
  tar -xzf "$tmp/$file" -C "$tmp" || fail "couldn't unpack $file"
  [ -f "$tmp/noshi-$target/$CMD" ] || fail "$file holds no $CMD"
  chmod 755 "$tmp/noshi-$target/$CMD"
  if [ "$os" = macos ]; then
    codesign --verify --strict "$tmp/noshi-$target/$CMD" || fail "macOS signature check failed"
  fi
  ours "$tmp/noshi-$target/$CMD" || fail "the download isn't The New Internet's $CMD"
  # a link from an earlier app install goes; the new file takes its place whole
  rm -f "$DIR/$CMD.new"
  mv "$tmp/noshi-$target/$CMD" "$DIR/$CMD.new"
  mv -f "$DIR/$CMD.new" "$DIR/$CMD"
  alias_cmd
  echo "Installed $("$DIR/$CMD" --version) to $DIR/$CMD"
fi

# Linux's app: the AppImage, kept where its own updates can replace it, and a menu entry for it
if [ $os = linux ] && [ "$want_app" = 1 ]; then
  file=noshi-app-$arch-unknown-linux-gnu.AppImage
  fetch "$file"
  data=${XDG_DATA_HOME:-$HOME/.local/share}
  mkdir -p "$data/noshi" "$data/applications"
  chmod 755 "$tmp/$file"
  mv -f "$tmp/$file" "$data/noshi/noshi.AppImage"
  # its icon, from inside it (an AppImage unpacks without FUSE); none is no reason to stop
  icon=noshi
  if (cd "$tmp" && "$data/noshi/noshi.AppImage" --appimage-extract '*.png' >/dev/null 2>&1); then
    found=$(find "$tmp/squashfs-root" -name '*.png' -path '*128x128*' | head -n 1)
    if [ -n "$found" ]; then
      mkdir -p "$data/icons/hicolor/128x128/apps"
      cp "$found" "$data/icons/hicolor/128x128/apps/noshi.png"
    fi
  fi
  cat > "$data/applications/noshi.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=noshi
Comment=A browser for The New Internet
Exec="$data/noshi/noshi.AppImage" %U
Icon=$icon
Categories=Network;WebBrowser;
Terminal=false
EOF
  echo "Installed the noshi app to $data/noshi/noshi.AppImage, with a menu entry"
  # AppImages start through FUSE 2, which newer distributions leave out
  if command -v ldconfig >/dev/null 2>&1 && ! ldconfig -p 2>/dev/null | grep -q 'libfuse\.so\.2'; then
    echo "Note: the app needs FUSE 2 to start (Debian and Ubuntu: sudo apt install libfuse2, or libfuse2t64 on 24.04),"
    echo "      or install the .deb from the release instead."
  fi
fi

case ":$PATH:" in
  *":$DIR:"*)
    found=$(command -v $CMD || true)
    if [ "$found" != "$DIR/$CMD" ]; then
      echo "Note: $found comes first on your PATH; it isn't this $CMD. Use $DIR/$CMD."
    fi
    ;;
  *) echo "Add it to your PATH: export PATH=\"$DIR:\$PATH\"" ;;
esac

cat <<'EOF'

Run noshi to open the terminal interface or noshi --help to see commands.
The default network is Litecoin mainnet. Publishing and payments use real LTC.
EOF
