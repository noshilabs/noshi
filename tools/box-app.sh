#!/bin/sh
# Build, test and drive the desktop app on the box (apps/desktop, docs/APP.md): sync the Rust crates, the app's Rust
# shell (apps/desktop/src-tauri), the interface as built on the Mac (apps/desktop/ui/dist: `npm run build` first) and
# the end-to-end tests (apps/desktop/e2e, and the browser's in apps/desktop/tools) to ~/ni-build/app/mono in the
# monorepo's layout, then run a command in a throwaway container with WebKitGTK, Xvfb, WebKitWebDriver, tauri-driver
# and node. The lockfile comes back.
# Usage: tools/box-app.sh [--regtest] [--shots <dir>] '<command>'     the command runs in apps/desktop/src-tauri
#   tools/box-app.sh 'cargo clippy --all-targets -- -D warnings && cargo test'
#   packages/wallet/tools/regtest.sh run tools/box-app.sh --regtest --shots <dir> '../e2e/run.sh'
#   packages/wallet/tools/regtest.sh run tools/box-app.sh --regtest --shots <dir> '../tools/browser-e2e.sh'
# --regtest: the box's regtest chain, as tools/box.sh --regtest has it (the login goes over ssh's stdin into a file
# only the box's user can read, removed afterwards; nothing here prints it). --shots: the screenshots the command
# writes to /src/app/shots come back to <dir>.
# Env: BOX (the build machine's ssh host; required), CPUS (default 16).
#
# A sibling of tools/box.sh, apart from it on purpose: its own copy of the monorepo (the root Cargo.toml takes the app
# as the member apps/*/src-tauri, which tools/box.sh's copy never has, so its image needs no WebKitGTK), its own
# target directory, the same cargo home.
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
BOX=${BOX:?set BOX to the ssh host of the build machine, an alias in ~/.ssh/config}
APP=ni-build/app
MONO=$APP/mono
IMAGE=ni-tauri:1.95
REGTEST=
SHOTS=
while [ $# -gt 1 ]; do
  case $1 in
    --regtest) REGTEST=1; shift ;;
    --shots) SHOTS=$2; shift 2 ;;
    *) break ;;
  esac
done
[ $# -eq 1 ] || { sed -n '2,14p' "$0"; exit 1; }
# The interface as built (UI_DIST: another build of it, such as a copy made while the source is mid-change); every
# file its index.html names must be there, so a half-made build never replaces a whole one on the box
DIST=$(cd "${UI_DIST:-$ROOT/apps/desktop/ui/dist}" 2>/dev/null && pwd || true)
[ -n "$DIST" ] && [ -e "$DIST/index.html" ] && [ -e "$DIST/preview.html" ] || {
  echo 'tools/box-app.sh: build the interface first (cd apps/desktop/ui && npm run build)' >&2
  exit 1
}
for asset in $(grep -o 'assets/[^"]*' "$DIST/index.html"); do
  [ -e "$DIST/$asset" ] || { echo "tools/box-app.sh: $DIST/$asset is missing: build the interface again" >&2; exit 1; }
done

cd "$ROOT"
TOP='Cargo.toml rustfmt.toml'
[ -e Cargo.lock ] && TOP="$TOP Cargo.lock"
# one destination per part: the Mac's rsync (openrsync) ignores --delete together with --relative
ssh "$BOX" "mkdir -p $MONO/crates $MONO/apps/desktop/ui/dist $MONO/packages/protocol/test $APP/shots"
# shellcheck disable=SC2086
rsync -az $TOP "$BOX:$MONO/"
rsync -az --delete --exclude target --exclude node_modules crates/ "$BOX:$MONO/crates/"
rsync -az packages/protocol/test/vectors.json "$BOX:$MONO/packages/protocol/test/"
# the crates' path dependencies in our ord fork (ni-protocol, ordinals) and what they reach of it
ssh "$BOX" "mkdir -p $MONO/packages/ord"
rsync -az --delete --exclude target packages/ord/ord "$BOX:$MONO/packages/ord/"
rsync -az --delete --exclude target --exclude gen --exclude permissions apps/desktop/src-tauri apps/desktop/e2e \
  apps/desktop/tools "$BOX:$MONO/apps/desktop/"
rsync -az --delete "$DIST/" "$BOX:$MONO/apps/desktop/ui/dist/"
rsync -az apps/desktop/ui/csp.mjs "$BOX:$MONO/apps/desktop/ui/"
# the command layer's test reads the interface's Backend methods (ui/src/backend/invoke.ts)
ssh "$BOX" "mkdir -p $MONO/apps/desktop/ui/src"
rsync -az --delete apps/desktop/ui/src/backend "$BOX:$MONO/apps/desktop/ui/src/"

# ni-rust:1.95 (tools/box.sh's) plus WebKitGTK, Xvfb, WebKitWebDriver, node 22 and tauri-driver, built once. Images
# that no container uses vanish from the box now and then, so both are rebuilt when missing.
ssh "$BOX" 'docker image inspect ni-rust:1.95 >/dev/null 2>&1 ||
  printf "FROM rust:1.95-bookworm\nRUN rustup component add clippy rustfmt\n" | docker build -q -t ni-rust:1.95 -'
ssh "$BOX" "docker image inspect $IMAGE >/dev/null 2>&1 || docker build -q -t $IMAGE - <<'EOF'
FROM node:22-bookworm-slim AS node
FROM ni-rust:1.95
RUN apt-get update && apt-get install -y --no-install-recommends libwebkit2gtk-4.1-dev librsvg2-dev \
  libayatana-appindicator3-dev xvfb xauth webkit2gtk-driver dbus-x11 fonts-dejavu-core librsvg2-bin \
  && rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \\
  && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx
RUN cargo install tauri-driver --version 2.1.0 --locked && rm -rf /usr/local/cargo/registry
EOF"

ENV=
if [ -n "$REGTEST" ]; then
  [ -n "${NI_REGTEST_RPC_USER:-}" ] || {
    echo 'tools/box-app.sh --regtest: run it through packages/wallet/tools/regtest.sh run, which puts the login in env' >&2
    exit 1
  }
  printf 'NI_REGTEST_RPC_USER=%s\nNI_REGTEST_RPC_PASS=%s\n' "$NI_REGTEST_RPC_USER" "$NI_REGTEST_RPC_PASS" |
    ssh "$BOX" 'umask 077 && cat > ni-build/.app-regtest.env'
  trap 'ssh "$BOX" "rm -f ni-build/.app-regtest.env"' EXIT
  # the box's regtest chain (packages/wallet/tools/regtest.sh): the node, and ni-rt-ord-ni, our ord fork with NI
  ENV='--network host --env-file $HOME/ni-build/.app-regtest.env -e NI_REGTEST_RPC=http://127.0.0.1:19443'
  ENV="$ENV -e NI_REGTEST_ORD=http://127.0.0.1:18082 -e NI_REGTEST_INDEXER=http://127.0.0.1:18082"
fi
[ -z "$SHOTS" ] || ssh "$BOX" "rm -rf $APP/shots && mkdir -p $APP/shots"

STATUS=0
ssh "$BOX" "docker run --rm --cpus ${CPUS:-16} --memory 48g --user 1000:1000 $ENV \
  -e CARGO_HOME=/src/.cargo -e CARGO_TARGET_DIR=/src/app/target -e CARGO_TERM_COLOR=never -e HOME=/tmp \
  -v \$HOME/ni-build:/src -w /src/app/mono/apps/desktop/src-tauri $IMAGE sh -c '$1'" || STATUS=$?

rsync -az "$BOX:$MONO/Cargo.lock" "$ROOT/Cargo.lock" 2>/dev/null || true
if [ -n "$SHOTS" ]; then
  mkdir -p "$SHOTS"
  rsync -az "$BOX:$APP/shots/" "$SHOTS/" || true
fi
exit $STATUS
