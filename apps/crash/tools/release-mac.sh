#!/bin/sh
# noshi's Mac release, for Apple silicon or Intel: the app (apps/crash) with the noshi command line inside it
# (Contents/MacOS/noshi), signed with a Developer ID and the hardened runtime, notarized and stapled. One signature
# covers the window and the command line, and the command line keeps one identifier, so the keychain item that
# `noshi unlock --remember` makes should stay its own across updates (to be checked once there is a Developer ID).
# Without a Developer ID it signs ad hoc and skips notarization: a dry run of the pipeline that only runs on this Mac.
# It makes, in the out folder (names by Rust target, as the release publishes them):
#   noshi-app-<target>.zip          the app, for install.sh
#   noshi-app-<target>.app.tar.gz   the same app, for Tauri's updater (.sig beside it when there is an update key)
#   noshi-<target>.tar.gz           the command line alone (the app's own signed copy, so notarizing the app covers it)
#   SHA256SUMS                      for these files
# It builds in the workspace's target/ (reused between runs) and refuses to start with less than 4 GB free.
# Usage: apps/crash/tools/release-mac.sh [--target aarch64-apple-darwin | x86_64-apple-darwin] [--out <dir>]
#   (target: this Mac's own by default; out: apps/crash/release)
# Env: NOSHI_SIGN_IDENTITY    the signing identity; default the keychain's "Developer ID Application" one, else ad hoc
#      NOSHI_NOTARY_PROFILE   a notarytool keychain profile (xcrun notarytool store-credentials); unset: not notarized
#      NOSHI_NOTARY_KEYCHAIN  the keychain that holds that profile, when it isn't the default one (CI's own keychain)
#      CRASH_MARKET_ORIGIN    the Market's https origin; unset builds without the Market tab
#      NOSHI_UPDATE_FEED, NOSHI_UPDATE_PUBKEY   the update feed (latest.json) and its key, built into the app and the
#                             command line; unset: neither ever checks for updates
#      TAURI_SIGNING_PRIVATE_KEY (and _PASSWORD)   the update key's secret half: signs the updater archive
set -eu

ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
UI=$ROOT/apps/crash/ui
APP=$ROOT/apps/crash/src-tauri
OUT=$ROOT/apps/crash/release
TRIPLE=$(uname -m | sed 's/^arm64$/aarch64/')-apple-darwin
CLI=@tauri-apps/cli@2.12.6   # through npx: ui/node_modules is the desktop interface's, linked, and stays untouched
while [ $# -gt 0 ]; do
  case $1 in
    --target) TRIPLE=$2; shift 2 ;;
    --out) OUT=$2; shift 2 ;;
    *) sed -n '2,24p' "$0"; exit 1 ;;
  esac
done

fail() {
  echo "release-mac.sh: $*" >&2
  exit 1
}
[ "$(uname -s)" = Darwin ] || fail 'for a Mac'
case $TRIPLE in
  aarch64-apple-darwin | x86_64-apple-darwin) ;;
  *) fail "no Mac target $TRIPLE (aarch64-apple-darwin or x86_64-apple-darwin)" ;;
esac
for tool in cargo rustup node npm xcrun codesign ditto shasum tar; do
  command -v $tool >/dev/null || fail "$tool is missing"
done
FREE_KB=$(df -k "$ROOT" | awk 'NR == 2 { print $4 }')
[ "$FREE_KB" -ge $((4 * 1024 * 1024)) ] || fail "$((FREE_KB / 1024)) MB free on this disk; a release build needs 4 GB"
rustup target list --installed | grep -qx "$TRIPLE" || rustup target add "$TRIPLE"

# The signing identity: asked for, or the Developer ID in the keychain, or ad hoc ("-")
IDENTITY=${NOSHI_SIGN_IDENTITY:-$(security find-identity -v -p codesigning |
  sed -n 's/.*"\(Developer ID Application: [^"]*\)".*/\1/p' | head -n 1)}
IDENTITY=${IDENTITY:--}
case $IDENTITY in
  "Developer ID Application:"*) ;;
  -) echo "== no Developer ID Application identity: signing ad hoc, a dry run for this Mac only" ;;
  *) echo "== signing with \"$IDENTITY\": not a Developer ID, so notarization will refuse it" ;;
esac

NAME=$(node -p "require(process.argv[1]).productName" "$APP/tauri.conf.json")
VERSION=$(node -p "require(process.argv[1]).version" "$APP/tauri.conf.json")
BUNDLE_ID=$(node -p "require(process.argv[1]).identifier" "$APP/tauri.conf.json")
TARGET=${CARGO_TARGET_DIR:-$ROOT/target}
# the command line's package and binary (ni until the rename to noshi lands; it ships as noshi either way)
# shellcheck disable=SC2046 # two words
set -- $(node "$ROOT/tools/cli-bin.mjs")
PKG=$1
BIN=$2
# fixed names, for install.sh and the feed; the version is inside
ZIP=noshi-app-$TRIPLE.zip
UPDATER=noshi-app-$TRIPLE.app.tar.gz
TARBALL=noshi-$TRIPLE.tar.gz
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
# the app is put together and signed here, beside Tauri's build; only the archives go to the out folder
STAGE=$TARGET/$TRIPLE/release/noshi-release
mkdir -p "$STAGE"

echo "== noshi, the command line ($TRIPLE)${NOSHI_UPDATE_FEED:+, update feed $NOSHI_UPDATE_FEED}"
(cd "$ROOT" && CARGO_PROFILE_RELEASE_STRIP=true cargo build --release --locked -p "$PKG" --target "$TRIPLE")

echo "== the interface${CRASH_MARKET_ORIGIN:+ (Market: $CRASH_MARKET_ORIGIN)}"
(cd "$UI" && npm run build)

echo "== $NAME.app $VERSION"
# CRASH_MARKET_ORIGIN reaches both the interface's build above and the Rust build here: without it in both, no Market
# tab. NOSHI_UPDATE_FEED and NOSHI_UPDATE_PUBKEY reach the Rust build (src/update.rs). Tauri builds the bundle unsigned;
# the command line goes in afterwards and everything is signed below, inside out. (Tauri's own sidecar setting would
# reach ni-desktop's build script too, which then looks for the binary in apps/desktop.)
(cd "$APP/.." && npx --yes "$CLI" build --target "$TRIPLE" --bundles app --no-sign -- --locked)
BUILT=$TARGET/$TRIPLE/release/bundle/macos/$NAME.app
[ -d "$BUILT" ] || fail "Tauri made no $BUILT"
rm -rf "${STAGE:?}/$NAME.app" "${OUT:?}/$ZIP" "${OUT:?}/$UPDATER" "${OUT:?}/$UPDATER.sig" "${OUT:?}/$TARBALL"
ditto "$BUILT" "$STAGE/$NAME.app"
cp "$TARGET/$TRIPLE/release/$BIN" "$STAGE/$NAME.app/Contents/MacOS/noshi"

echo "== signing"
# a secure timestamp for a Developer ID (notarization needs it); an ad hoc signature can't have one
STAMP=--timestamp
[ "$IDENTITY" != - ] || STAMP=--timestamp=none
# the command line keeps one identifier across builds (and names), so the keychain item it makes stays its own
codesign --force --options runtime $STAMP --sign "$IDENTITY" --identifier "$BUNDLE_ID.ni" \
  "$STAGE/$NAME.app/Contents/MacOS/noshi"
codesign --force --options runtime $STAMP --sign "$IDENTITY" "$STAGE/$NAME.app"
codesign --verify --deep --strict "$STAGE/$NAME.app"
codesign -dv "$STAGE/$NAME.app/Contents/MacOS/noshi" 2>&1 | grep -E '^(Identifier|Authority|Signature|TeamIdentifier)=' |
  sed 's/^/  noshi  /'
codesign -dv "$STAGE/$NAME.app" 2>&1 | grep -E '^(Identifier|Authority|Signature|TeamIdentifier)=' | sed 's/^/  app    /'

if [ -n "${NOSHI_NOTARY_PROFILE:-}" ]; then
  echo "== notarizing (this waits for Apple)"
  ditto -c -k --keepParent "$STAGE/$NAME.app" "$OUT/$ZIP"
  # shellcheck disable=SC2046 # the keychain's two words, or none
  xcrun notarytool submit "$OUT/$ZIP" --keychain-profile "$NOSHI_NOTARY_PROFILE" \
    $([ -z "${NOSHI_NOTARY_KEYCHAIN:-}" ] || echo "--keychain $NOSHI_NOTARY_KEYCHAIN") --wait
  xcrun stapler staple "$STAGE/$NAME.app"
  spctl --assess --type execute -vv "$STAGE/$NAME.app"
  rm "$OUT/$ZIP"
else
  echo "== not notarized (no NOSHI_NOTARY_PROFILE): other Macs will refuse an app downloaded in a browser"
fi

# The zip install.sh downloads, stapled if notarized
ditto -c -k --keepParent "$STAGE/$NAME.app" "$OUT/$ZIP"
# The archive Tauri's updater unpacks over the installed app: $NAME.app at its top, nothing of macOS's own metadata
(cd "$STAGE" && COPYFILE_DISABLE=1 tar --no-mac-metadata -czf "$OUT/$UPDATER" "$NAME.app")
if [ -n "${TAURI_SIGNING_PRIVATE_KEY:-}" ]; then
  # the signature names the version, which the updater checks against the feed (requireSignedVersion)
  (cd "$OUT" && npx --yes "$CLI" signer sign --app-version "$VERSION" "$UPDATER" >/dev/null)
  echo "== $UPDATER signed with the update key"
else
  echo "== no TAURI_SIGNING_PRIVATE_KEY: $UPDATER isn't signed, so no updater will take it"
fi
# The command line alone: the app's own signed copy (notarizing the app covers its bytes), with the license
rm -rf "${STAGE:?}/noshi-$TRIPLE"
mkdir -p "$STAGE/noshi-$TRIPLE"
cp "$STAGE/$NAME.app/Contents/MacOS/noshi" "$ROOT/LICENSE" "$ROOT/THIRD-PARTY-NOTICES.md" "$STAGE/noshi-$TRIPLE/"
(cd "$STAGE" && COPYFILE_DISABLE=1 tar --no-mac-metadata -czf "$OUT/$TARBALL" "noshi-$TRIPLE")

(cd "$OUT" && shasum -a 256 "$ZIP" "$UPDATER" "$TARBALL" > SHA256SUMS && cat SHA256SUMS)
echo "== done: $OUT (the app itself: $STAGE/$NAME.app)"
