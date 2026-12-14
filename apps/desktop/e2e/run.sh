#!/bin/sh
# The desktop app end to end on the box (e2e.mjs): the real app, a debug build, in WebKitGTK under Xvfb, driven
# through tauri-driver, on the box's regtest chain. Runs in tools/box-app.sh's container, from apps/desktop/src-tauri:
#   packages/wallet/tools/regtest.sh run tools/box-app.sh --regtest --shots <dir> '../e2e/run.sh'
# ACCOUNT: the account of the public test phrase it imports (40 to 49 are this test's, 40 by default; 50 to 59 fresh
# ones, so the one coin it funds is the only one).
# A debug build answers its folder dialog with NI_E2E_FOLDER: WebDriver can't drive the system's dialog.
# Nothing here prints the RPC login (it reaches the app in its environment only) or the phrase.
set -eu

ACCOUNT=${ACCOUNT:-40}
case $ACCOUNT in 4[0-9] | 5[0-9]) ;; *) echo "ACCOUNT must be 40 to 59, this test's accounts" >&2; exit 1 ;; esac
cargo build --quiet
cargo build --quiet --example regtest
TARGET=${CARGO_TARGET_DIR:-target}/debug

WORK=$(mktemp -d /tmp/ni-e2e.XXXXXX)
mkdir -p "$WORK/home" "$WORK/site"
# the app's $NI_HOME and site folder; its servers are the regtest node and our ord fork (ord and NI index)
export NI_HOME="$WORK/home" NI_E2E_FOLDER="$WORK/site" ACCOUNT
export NI_ORD="$NI_REGTEST_ORD" NI_INDEXER="$NI_REGTEST_INDEXER" NI_RPC="$NI_REGTEST_RPC" NI_FEE_RATE=1
export NI_RPC_USER="$NI_REGTEST_RPC_USER" NI_RPC_PASS="$NI_REGTEST_RPC_PASS"
export APP="$TARGET/ni-desktop" REGTEST="$TARGET/examples/regtest" DRIVER_LOG="$WORK/driver.log"
export SHOTS=/src/app/shots

Xvfb :99 -screen 0 1440x900x24 -nolisten tcp >"$WORK/xvfb.log" 2>&1 &
XVFB=$!
export DISPLAY=:99
tauri-driver --port 4444 >"$DRIVER_LOG" 2>&1 &
DRIVER=$!
trap 'kill $DRIVER $XVFB 2>/dev/null || true' EXIT
i=0
until node -e "fetch('http://127.0.0.1:4444/status').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"; do
  i=$((i + 1))
  [ $i -lt 60 ] || { echo 'tauri-driver did not start'; tail -20 "$DRIVER_LOG"; exit 1; }
  sleep 0.5
done
STATUS=0
node ../e2e/e2e.mjs || STATUS=$?
if [ $STATUS -ne 0 ]; then
  echo '--- the driver and the app (last lines)'
  grep -v -i 'passphrase\|rpc_pass\|NI_RPC' "$DRIVER_LOG" | tail -40
fi
exit $STATUS
