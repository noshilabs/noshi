#!/bin/sh
# The desktop browser end to end on the box (browser-e2e.mjs): the real app, a debug build, in WebKitGTK under Xvfb,
# driven through tauri-driver, on the box's regtest chain with the sites tools/seed-playground.mjs made there (names
# under .seed1031) and our ord fork's newest build as the mirror, on a fresh index of its own that listens on this
# container's loopback only. Runs in tools/box-app.sh's container, from apps/desktop/src-tauri:
#   UI_DIST=<build> packages/wallet/tools/regtest.sh run tools/box-app.sh --regtest --shots <dir> '../tools/browser-e2e.sh'
# ACCOUNT: the account of the public test phrase it imports (80 to 84 are this test's, 80 by default).
# Sites' own origins in frames: the build's frame-src names nisite:, ni:, http: and https: (TAURI_CONFIG, below;
# src-tauri/src/sitehost.rs says why), as tauri.conf.json will once the interface's csp.mjs does; UI_DIST must be a
# build whose meta tag names them too. Until then this is the only build that frames sites. Nothing here prints the RPC
# login or the phrase.
set -eu

ACCOUNT=${ACCOUNT:-80}
case $ACCOUNT in 8[0-4]) ;; *) echo "ACCOUNT must be 80 to 84, this test's accounts" >&2; exit 1 ;; esac
ORD_BIN=${ORD_BIN:-/src/target-ord/release/ord}
SEED=${SEED:-/src/seed-test/seed.json}
PORT=${PORT:-18097}
MIRROR=http://127.0.0.1:$PORT
[ -x "$ORD_BIN" ] || { echo "No ord fork build at $ORD_BIN" >&2; exit 1; }
[ -e "$SEED" ] || { echo "No seeded chain's manifest at $SEED (tools/seed-playground.mjs --out)" >&2; exit 1; }

WORK=$(mktemp -d /tmp/ni-browser-e2e.XXXXXX)
mkdir -p "$WORK/home" "$WORK/site" "$WORK/ord"

# the mirror: our fork on the box's regtest node, its login in its environment only
ORD_BITCOIN_RPC_USERNAME="$NI_REGTEST_RPC_USER" ORD_BITCOIN_RPC_PASSWORD="$NI_REGTEST_RPC_PASS" \
  "$ORD_BIN" --chain regtest --data-dir "$WORK/ord" --bitcoin-rpc-url "$NI_REGTEST_RPC" --index-addresses \
  --index-runes server --address 127.0.0.1 --http-port "$PORT" --polling-interval 1s >"$WORK/ord.log" 2>&1 &
ORD=$!

# the app as it frames sites: the policy of tauri.conf.json with sites' origins, links to names and the old web
# (which the navigation hook refuses and asks about) in frame-src; tauri.conf.json names them now, an older one gets
# them here
TAURI_CONFIG=$(node -e '
const csp = require("./tauri.conf.json").app.security.csp;
if (/frame-src[^;]* nisite:/.test(csp)) process.exit(0);
const framed = csp.replace("frame-src \x27self\x27", "frame-src \x27self\x27 nisite: ni: http: https:");
if (framed === csp) throw new Error("no frame-src in tauri.conf.json");
process.stdout.write(JSON.stringify({ app: { security: { csp: framed } } }));')
[ -n "$TAURI_CONFIG" ] && export TAURI_CONFIG || unset TAURI_CONFIG
cargo build --quiet
cargo build --quiet --example regtest
TARGET=${CARGO_TARGET_DIR:-target}/debug

# the app's $NI_HOME and site folder; its servers are the node and the mirror above (ord and NI index both)
export NI_HOME="$WORK/home" NI_E2E_FOLDER="$WORK/site" NI_NETWORK=regtest ACCOUNT SEED MIRROR
export NI_ORD="$MIRROR" NI_INDEXER="$MIRROR" NI_RPC="$NI_REGTEST_RPC" NI_FEE_RATE=1
export NI_RPC_USER="$NI_REGTEST_RPC_USER" NI_RPC_PASS="$NI_REGTEST_RPC_PASS"
# the regtest helper waits for this mirror after it mines
export NI_REGTEST_ORD="$MIRROR" NI_REGTEST_INDEXER="$MIRROR"
# a site's link to the old web: answered without the native question (debug builds only), and written to stderr
export NI_E2E_OLD_WEB=cancel
export APP="$TARGET/ni-desktop" REGTEST="$TARGET/examples/regtest" DRIVER_LOG="$WORK/driver.log"
export SHOTS=/src/app/shots

Xvfb :99 -screen 0 1440x900x24 -nolisten tcp >"$WORK/xvfb.log" 2>&1 &
XVFB=$!
export DISPLAY=:99
tauri-driver --port 4444 >"$DRIVER_LOG" 2>&1 &
DRIVER=$!
trap 'kill $DRIVER $XVFB $ORD 2>/dev/null || true' EXIT
i=0
until node -e "fetch('http://127.0.0.1:4444/status').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"; do
  i=$((i + 1))
  [ $i -lt 60 ] || { echo 'tauri-driver did not start'; tail -20 "$DRIVER_LOG"; exit 1; }
  sleep 0.5
done
STATUS=0
node ../tools/browser-e2e.mjs || STATUS=$?
if [ $STATUS -ne 0 ]; then
  echo '--- the driver and the app (last lines; Tauri names its invoke key when it refuses a guessed one)'
  grep -v -i 'passphrase\|rpc_pass\|NI_RPC' "$DRIVER_LOG" | sed 's/expected .* but received/expected (a key) but received/' |
    tail -40
  echo '--- the mirror (last lines)'
  grep -v -i 'password\|rpc_pass' "$WORK/ord.log" | tail -15
fi
exit $STATUS
