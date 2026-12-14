#!/bin/sh
# CLI parity on the box: builds the Rust ni (tools/box.sh), copies the JavaScript ni and the packages it needs to
# ~/ni-build/js, and runs packages/skill/test/parity.mjs in a throwaway node container, where both run the same
# commands against the same fake servers.
# Usage: tools/parity.sh
# Env: BOX (the build machine's ssh host; required).
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
BOX=${BOX:?set BOX to the ssh host of the build machine, an alias in ~/.ssh/config}
cd "$ROOT"

tools/box.sh 'cargo build -q -p ni-cli'
ssh "$BOX" 'mkdir -p ni-build/js/packages'
for package in protocol sites skill wallet; do
  rsync -az --delete --exclude .DS_Store "packages/$package" "$BOX:ni-build/js/packages/"
done
ssh "$BOX" 'docker run --rm --user 1000:1000 -v $HOME/ni-build/js:/js \
  -v $HOME/ni-build/target-mono/debug/noshi:/usr/local/bin/ni-rust:ro -e NI_RUST=/usr/local/bin/ni-rust \
  -w /js/packages/skill node:22-bookworm-slim node test/parity.mjs'
