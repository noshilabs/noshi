#!/bin/sh
# The release builds on the Mac, made once (docs/APP.md, Building): the app as a .app and a .dmg with the npm
# @tauri-apps/cli (no `cargo install`), and with --ni the `ni` command line (crates/ni-cli) too. Everything builds in one
# CARGO_TARGET_DIR, deleted afterwards; the products are copied out first. It refuses to start with less than 4 GB
# free. The app is for this Mac's architecture and unsigned (Gatekeeper asks on other Macs).
# Usage: apps/desktop/tools/build-mac.sh [--ni] [--out <dir>]     (out: apps/desktop/release by default)
set -eu

ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
UI=$ROOT/apps/desktop/ui
APP=$ROOT/apps/desktop/src-tauri
OUT=$ROOT/apps/desktop/release
CLI=@tauri-apps/cli@2.12.4
NI=
while [ $# -gt 0 ]; do
  case $1 in
    --ni) NI=1; shift ;;
    --out) OUT=$2; shift 2 ;;
    *) sed -n '2,7p' "$0"; exit 1 ;;
  esac
done

[ "$(uname -s)" = Darwin ] || { echo 'build-mac.sh: for a Mac; the box builds with tools/box-app.sh' >&2; exit 1; }
for tool in cargo node npm; do
  command -v $tool >/dev/null || { echo "build-mac.sh: $tool is missing" >&2; exit 1; }
done
FREE_KB=$(df -k "$ROOT" | awk 'NR == 2 { print $4 }')
NEED_KB=$((4 * 1024 * 1024))
[ "$FREE_KB" -ge "$NEED_KB" ] || {
  echo "build-mac.sh: $((FREE_KB / 1024)) MB free on this disk; a release build needs 4 GB" >&2
  exit 1
}
[ -z "$NI" ] || [ -e "$ROOT/crates/ni-cli/Cargo.toml" ] || { echo 'build-mac.sh: no crates/ni-cli to build ni from' >&2; exit 1; }

# The app's name is in tauri.conf.json only
NAME=$(node -p "require(process.argv[1]).productName" "$APP/tauri.conf.json")
TARGET=$(mktemp -d "${TMPDIR:-/tmp}/ni-release.XXXXXX")
export CARGO_TARGET_DIR="$TARGET"
trap 'rm -rf "$TARGET"' EXIT
mkdir -p "$OUT"

echo "== the interface"
(cd "$UI" && { [ -d node_modules ] || npm ci; } && npm run build)

echo "== $NAME.app and its .dmg (in $TARGET, deleted afterwards)"
(cd "$APP" && npx --yes "$CLI" build --bundles app,dmg)
rm -rf "$OUT/$NAME.app"
cp -R "$TARGET/release/bundle/macos/$NAME.app" "$OUT/"
cp "$TARGET"/release/bundle/dmg/*.dmg "$OUT/"

if [ -n "$NI" ]; then
  echo "== ni"
  (cd "$ROOT" && cargo build --release -p ni-cli)
  cp "$TARGET/release/ni" "$OUT/ni"
fi

echo "== done: $OUT"
ls -la "$OUT"
