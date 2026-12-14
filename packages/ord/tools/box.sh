#!/bin/sh
# Build and test on the box, through the monorepo's tools/box.sh: it syncs ord there in the monorepo's layout, then
# runs a command in a throwaway Rust container. The fork builds alone: ni-protocol and the rust-litecoin crates are
# inside it (crates/ni-protocol, vendor/rust-litecoin).
# Usage: tools/box.sh ord '<command>'    e.g. tools/box.sh ord 'cargo test --workspace'
# Env: BOX (ssh host of your server, required), CPUS (default 16).
set -eu

HERE=$(cd "$(dirname "$0")" && pwd)
DIR=$1
shift
exec "$HERE/../../../tools/box.sh" "packages/ord/$DIR" "$@"
