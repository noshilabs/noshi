#!/bin/sh
# Build and test the Rust crates on the box: sync the monorepo's Rust parts to ~/ni-build/mono in the same layout (so
# path dependencies resolve: the crates → our ord fork's crates/ordinals and crates/ni-protocol),
# then run a command in a throwaway Rust container. Lockfiles the command wrote come back.
# Usage: tools/box.sh [--regtest] [dir] '<command>'     dir is relative to the monorepo root (default: the root)
#   tools/box.sh 'cargo test -p ni-core -p ni-agent -p ni-cli'
#   tools/box.sh packages/ord/ord 'cargo test --workspace'
#   packages/wallet/tools/regtest.sh run tools/box.sh --regtest 'cargo test -p ni-core --test regtest -- --ignored'
# --regtest: the container uses the box's network, with its regtest chain in env (NI_REGTEST_RPC, NI_REGTEST_ORD and
# NI_REGTEST_INDEXER, our ord fork) and the RPC login that `regtest.sh run` put in this env. The login goes over
# ssh's stdin into a file only the box's user can read, and is removed afterwards; nothing here prints it.
# Env: BOX (the build machine's ssh host; required), CPUS (default 16), IMAGE (default ni-rust:1.95; tools/release.sh
# passes its own), DOCKER_OPTS (more `docker run` options, like ni-cli's regtest test's seccomp).
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
BOX=${BOX:?set BOX to the ssh host of the build machine, an alias in ~/.ssh/config}
MONO=ni-build/mono
REGTEST=
if [ "${1:-}" = --regtest ]; then
  REGTEST=1
  shift
fi
DIR=.
if [ $# -ge 2 ]; then
  DIR=$1
  shift
fi
[ $# -eq 1 ] || { sed -n '2,12p' "$0"; exit 1; }

# One target directory per workspace, kept between runs (ord's is shared with packages/ord/tools/box.sh)
case $DIR in
  packages/ord/ord) TARGET=target-ord ;;
  *) TARGET=target-mono ;;
esac

cd "$ROOT"
TOP='Cargo.toml rustfmt.toml'
[ -e Cargo.lock ] && TOP="$TOP Cargo.lock"
# one destination per part: the Mac's rsync (openrsync) ignores --delete together with --relative
ssh "$BOX" "mkdir -p $MONO/crates $MONO/packages/ord"
# shellcheck disable=SC2086
rsync -az $TOP "$BOX:$MONO/"
rsync -az --delete --exclude target --exclude node_modules crates/ "$BOX:$MONO/crates/"
rsync -az --delete --exclude target packages/ord/ord "$BOX:$MONO/packages/ord/"
# The root Cargo.toml has the desktop app as a member (apps/*/src-tauri): its manifest and sources come along, so the
# workspace loads and its lockfile stays whole. The app itself builds with tools/box-app.sh (it needs WebKitGTK), so
# here cargo runs with -p (ni-core, ni-agent, ni-cli, …), not --workspace.
for app in apps/*/src-tauri; do
  [ -d "$app" ] || continue
  ssh "$BOX" "mkdir -p $MONO/$(dirname "$app")"
  rsync -az --delete --exclude target --exclude gen "$app" "$BOX:$MONO/$(dirname "$app")/"
done

# rust:1.95 plus clippy and rustfmt, built once
ssh "$BOX" 'docker image inspect ni-rust:1.95 >/dev/null 2>&1 ||
  printf "FROM rust:1.95-bookworm\nRUN rustup component add clippy rustfmt\n" | docker build -q -t ni-rust:1.95 -'

ENV=
if [ -n "$REGTEST" ]; then
  [ -n "${NI_REGTEST_RPC_USER:-}" ] || {
    echo 'tools/box.sh --regtest: run it through packages/wallet/tools/regtest.sh run, which puts the login in env' >&2
    exit 1
  }
  printf 'NI_REGTEST_RPC_USER=%s\nNI_REGTEST_RPC_PASS=%s\n' "$NI_REGTEST_RPC_USER" "$NI_REGTEST_RPC_PASS" |
    ssh "$BOX" 'umask 077 && cat > ni-build/.rust-regtest.env'
  trap 'ssh "$BOX" "rm -f ni-build/.rust-regtest.env"' EXIT
  # the box's regtest chain (packages/wallet/tools/regtest.sh): the node, and ni-rt-ord-ni, our ord fork with NI
  ENV='--network host --env-file $HOME/ni-build/.rust-regtest.env -e NI_REGTEST_RPC=http://127.0.0.1:19443'
  ENV="$ENV -e NI_REGTEST_ORD=http://127.0.0.1:18082 -e NI_REGTEST_INDEXER=http://127.0.0.1:18082"
fi

STATUS=0
ssh "$BOX" "docker run --rm --cpus ${CPUS:-16} --memory 48g --user 1000:1000 $ENV ${DOCKER_OPTS:-} \
  -e CARGO_HOME=/src/.cargo -e CARGO_TARGET_DIR=/src/$TARGET -e CARGO_TERM_COLOR=never \
  -v \$HOME/ni-build:/src -w /src/mono/$DIR ${IMAGE:-ni-rust:1.95} sh -c '$1'" || STATUS=$?

# Lockfiles back: a new dependency (or ord's on ni-protocol) is recorded here, not only on the box
rsync -az "$BOX:$MONO/Cargo.lock" "$ROOT/Cargo.lock" 2>/dev/null || true
rsync -az "$BOX:$MONO/packages/ord/ord/Cargo.lock" "$ROOT/packages/ord/ord/Cargo.lock"
exit $STATUS
