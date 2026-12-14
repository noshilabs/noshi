#!/bin/sh
# noshi's Linux release, for this machine's architecture (x86_64 or aarch64): the noshi command line as a static musl
# build (cargo-zigbuild, as tools/release.sh makes it; the keychain is the kernel keyring, so nothing needs glibc), and
# the app (apps/crash) as a .deb and an AppImage, built against this machine's glibc and WebKitGTK, so an older
# distribution makes builds that run on more of them (CI builds on Ubuntu 22.04). It makes, in the out folder:
#   noshi-<arch>-unknown-linux-musl.tar.gz       the command line, with its license
#   noshi-app-<arch>-unknown-linux-gnu.deb       (.sig beside it: the updater's signature, when there is an update key)
#   noshi-app-<arch>-unknown-linux-gnu.AppImage  (and its .sig)
#   SHA256SUMS                                   for these files
# zig and cargo-zigbuild come pinned (checked by SHA-256, or by Cargo's lock) into the target folder when they aren't
# installed. Tauri's AppImage step downloads its linuxdeploy tools from GitHub.
# Usage: apps/crash/tools/release-linux.sh [--out <dir>] [--no-ui]
#          on Linux with Tauri's prerequisites (README.md, Build); --no-ui: apps/crash/ui/dist is already built
#        apps/crash/tools/release-linux.sh --docker [--out <dir>]
#          anywhere with Docker: builds the interface here, then the rest in a Debian 12 container of this machine's
#          architecture (its target folder is target/docker-linux, its Cargo and npm caches Docker volumes)
# Env: as release-mac.sh: CRASH_MARKET_ORIGIN, NOSHI_UPDATE_FEED and NOSHI_UPDATE_PUBKEY (built into the app and the
#      command line), TAURI_SIGNING_PRIVATE_KEY (and _PASSWORD; with NOSHI_UPDATE_PUBKEY, Tauri signs the bundles for
#      its updater).
set -eu

ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
UI=$ROOT/apps/crash/ui
APP=$ROOT/apps/crash/src-tauri
OUT=$ROOT/apps/crash/release
CLI=@tauri-apps/cli@2.12.6
# zig for the musl build, by the host's architecture, and cargo-zigbuild: tools/release.sh's versions
ZIG=0.14.1
ZIG_SHA256_x86_64=24aeeec8af16c381934a6cd7d95c807a8cb2cf7df9fa40d359aa884195c4716c
ZIG_SHA256_aarch64=f7a654acc967864f7a050ddacfaa778c7504a0eca8d2b678839c21eea47c992b
ZIGBUILD=0.23.4
IMAGE=noshi-linux-release:1.95
DOCKER=
BUILD_UI=1
while [ $# -gt 0 ]; do
  case $1 in
    --out) OUT=$2; shift 2 ;;
    --no-ui) BUILD_UI=; shift ;;
    --docker) DOCKER=1; shift ;;
    *) sed -n '2,22p' "$0"; exit 1 ;;
  esac
done

fail() {
  echo "release-linux.sh: $*" >&2
  exit 1
}
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
FREE_KB=$(df -k "$ROOT" | awk 'NR == 2 { print $4 }')
[ "$FREE_KB" -ge $((8 * 1024 * 1024)) ] || fail "$((FREE_KB / 1024)) MB free on this disk; a Linux release build needs 8 GB"

if [ -n "$DOCKER" ]; then
  command -v docker >/dev/null || fail 'docker is missing'
  # the interface is the same on every system; it is built here, with this machine's node_modules
  echo "== the interface${CRASH_MARKET_ORIGIN:+ (Market: $CRASH_MARKET_ORIGIN)}"
  (cd "$UI" && npm run build)
  # rust:1.95 with Tauri's Linux prerequisites (README.md, Build) and node 22, built once
  docker image inspect $IMAGE >/dev/null 2>&1 || docker build -q -t $IMAGE - <<'EOF'
FROM node:22-bookworm-slim AS node
FROM rust:1.95-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends libwebkit2gtk-4.1-dev librsvg2-dev \
  libayatana-appindicator3-dev libxdo-dev libssl-dev patchelf xdg-utils file xz-utils \
  && rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
  && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx
EOF
  case $OUT in
    "$ROOT"/*) INSIDE=/src/${OUT#"$ROOT"/} ;;
    *) fail "--out must be inside the repository with --docker: $OUT" ;;
  esac
  # linuxdeploy is an AppImage itself, and a container has no FUSE: it unpacks and runs instead
  exec docker run --rm -v "$ROOT:/src" -v noshi-cargo:/usr/local/cargo/registry -v noshi-npm:/root/.npm \
    -e CARGO_TARGET_DIR=/src/target/docker-linux -e APPIMAGE_EXTRACT_AND_RUN=1 -e CARGO_TERM_COLOR=never \
    -e CRASH_MARKET_ORIGIN -e NOSHI_UPDATE_FEED -e NOSHI_UPDATE_PUBKEY -e TAURI_SIGNING_PRIVATE_KEY \
    -e TAURI_SIGNING_PRIVATE_KEY_PASSWORD -w /src $IMAGE apps/crash/tools/release-linux.sh --no-ui --out "$INSIDE"
fi

[ "$(uname -s)" = Linux ] || fail 'for Linux (or --docker)'
ARCH=$(uname -m)
case $ARCH in
  x86_64) ZIG_SHA256=$ZIG_SHA256_x86_64 DEB_ARCH=amd64 IMAGE_ARCH=amd64 ;;
  aarch64 | arm64) ARCH=aarch64 ZIG_SHA256=$ZIG_SHA256_aarch64 DEB_ARCH=arm64 IMAGE_ARCH=aarch64 ;;
  *) fail "no Linux release for $ARCH" ;;
esac
for tool in cargo rustup node npm curl sha256sum tar; do
  command -v $tool >/dev/null || fail "$tool is missing"
done
MUSL=$ARCH-unknown-linux-musl
GNU=$ARCH-unknown-linux-gnu
NAME=$(node -p "require(process.argv[1]).productName" "$APP/tauri.conf.json")
VERSION=$(node -p "require(process.argv[1]).version" "$APP/tauri.conf.json")
TARGET=${CARGO_TARGET_DIR:-$ROOT/target}
# the command line's package and binary (ni until the rename to noshi lands; it ships as noshi either way)
# shellcheck disable=SC2046 # two words
set -- $(node "$ROOT/tools/cli-bin.mjs")
PKG=$1
BIN=$2
TARBALL=noshi-$MUSL.tar.gz
DEB=noshi-app-$GNU.deb
APPIMAGE=noshi-app-$GNU.AppImage

# zig and cargo-zigbuild, when this machine has none
TOOLS=$TARGET/release-tools
if ! command -v zig >/dev/null; then
  if [ ! -x "$TOOLS/zig-$ARCH-linux-$ZIG/zig" ]; then
    echo "== zig $ZIG"
    mkdir -p "$TOOLS"
    curl -fsSL --proto '=https' "https://ziglang.org/download/$ZIG/zig-$ARCH-linux-$ZIG.tar.xz" -o "$TOOLS/zig.tar.xz"
    echo "$ZIG_SHA256  $TOOLS/zig.tar.xz" | sha256sum -c - >/dev/null || fail "zig's download doesn't match its SHA-256"
    tar -xJf "$TOOLS/zig.tar.xz" -C "$TOOLS" && rm "$TOOLS/zig.tar.xz"
  fi
  PATH=$TOOLS/zig-$ARCH-linux-$ZIG:$PATH
fi
if ! command -v cargo-zigbuild >/dev/null; then
  [ -x "$TOOLS/bin/cargo-zigbuild" ] || cargo install -q --locked --version $ZIGBUILD cargo-zigbuild --root "$TOOLS"
  PATH=$TOOLS/bin:$PATH
fi
export PATH
rustup target list --installed | grep -qx "$MUSL" || rustup target add "$MUSL"

echo "== noshi, the command line ($MUSL)${NOSHI_UPDATE_FEED:+, update feed $NOSHI_UPDATE_FEED}"
# stripped, thin LTO; zig's cache in the target folder (a container's user may have no home)
(cd "$ROOT" && ZIG_GLOBAL_CACHE_DIR=$TARGET/zig-cache CARGO_PROFILE_RELEASE_STRIP=true \
  CARGO_PROFILE_RELEASE_LTO=thin CARGO_PROFILE_RELEASE_CODEGEN_UNITS=4 \
  cargo zigbuild --release --locked -p "$PKG" --target "$MUSL")

if [ -n "$BUILD_UI" ]; then
  echo "== the interface${CRASH_MARKET_ORIGIN:+ (Market: $CRASH_MARKET_ORIGIN)}"
  (cd "$UI" && npm run build)
fi
[ -e "$UI/dist/index.html" ] || fail "build the interface first (README.md, Build): $UI/dist has no index.html"

echo "== $NAME $VERSION: .deb and AppImage ($GNU)"
# With the update key, Tauri makes and signs the updater's artifacts, checked against the public key it is given here.
# The setting reaches ni-desktop's build script too, which only reads it.
set -- --bundles deb,appimage
if [ -n "${TAURI_SIGNING_PRIVATE_KEY:-}" ] && [ -n "${NOSHI_UPDATE_PUBKEY:-}" ]; then
  set -- "$@" --config "{\"bundle\":{\"createUpdaterArtifacts\":true},\"plugins\":{\"updater\":{\"pubkey\":\"$NOSHI_UPDATE_PUBKEY\"}}}"
else
  echo "== no update key (TAURI_SIGNING_PRIVATE_KEY and NOSHI_UPDATE_PUBKEY): the bundles go unsigned for the updater"
fi
(cd "$APP/.." && npx --yes "$CLI" build --target "$GNU" "$@" -- --locked)
BUNDLE=$TARGET/$GNU/release/bundle

rm -f "${OUT:?}/$TARBALL" "${OUT:?}/$DEB" "${OUT:?}/$DEB.sig" "${OUT:?}/$APPIMAGE" "${OUT:?}/$APPIMAGE.sig"
cp "$BUNDLE/deb/${NAME}_${VERSION}_$DEB_ARCH.deb" "$OUT/$DEB"
cp "$BUNDLE/appimage/${NAME}_${VERSION}_$IMAGE_ARCH.AppImage" "$OUT/$APPIMAGE"
chmod 755 "$OUT/$APPIMAGE"
for made in deb/${NAME}_${VERSION}_$DEB_ARCH.deb:$DEB appimage/${NAME}_${VERSION}_$IMAGE_ARCH.AppImage:$APPIMAGE; do
  [ ! -e "$BUNDLE/${made%%:*}.sig" ] || cp "$BUNDLE/${made%%:*}.sig" "$OUT/${made#*:}.sig"
done

# The command line, with the license
STAGE=$OUT/noshi-$MUSL
rm -rf "$STAGE"
mkdir -p "$STAGE"
cp "$TARGET/$MUSL/release/$BIN" "$STAGE/noshi"
cp "$ROOT/LICENSE" "$ROOT/THIRD-PARTY-NOTICES.md" "$STAGE/"
(cd "$OUT" && tar -czf "$TARBALL" "noshi-$MUSL" && rm -rf "noshi-$MUSL")
# a static build runs here whatever the distribution: a last check that it is the one just made
tar -xzOf "$OUT/$TARBALL" "noshi-$MUSL/noshi" > "$OUT/.noshi-check" && chmod 755 "$OUT/.noshi-check"
"$OUT/.noshi-check" --version
rm -f "$OUT/.noshi-check"

(cd "$OUT" && sha256sum "$TARBALL" "$DEB" "$APPIMAGE" > SHA256SUMS && cat SHA256SUMS)
echo "== done: $OUT"
