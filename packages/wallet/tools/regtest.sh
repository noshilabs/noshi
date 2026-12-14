#!/bin/sh
# A throwaway Litecoin regtest chain with our ord fork on the box, for the wallet's end-to-end test.
# Usage: tools/regtest.sh <command>
#   init      create ~/ni-build/regtest (litecoin.conf, rpc.env with a random password), start, mine 120 blocks
#   start     (re)create both containers on the existing data; stop removes them, the data stays
#   reset     wipe the chain and ord's index (not the password), start, mine 120 blocks
#   status    containers, chain height, ord's height
#   rotate    new RPC password (litecoin.conf, rpc.env), then start
#   tunnel    forward 127.0.0.1:29443 (RPC) and 127.0.0.1:28081 (ord) from this Mac; untunnel closes it
#   test      tunnel, run test/regtest.e2e.js with the credentials in env, untunnel
#   run       run <command…> with that env (NI_REGTEST_RPC, _ORD, _RPC_USER, _RPC_PASS); never prints them
# Env: BOX (ssh host of your server, required).
#
# The box (all of it under ~/ni-build/regtest; never touch the other containers there):
#   ni-rt-litecoind  Litecoin Core 0.21.5.8 (ni/litecoind), -regtest, txindex, no wallet, rpcserialversion=1, and
#                    acceptnonstdtxn=0 so mainnet's relay policy applies. RPC on the box at 127.0.0.1:19443.
#   ni-rt-ord        our ord fork (ni/ord-ltc), --chain regtest --index-addresses --index-runes, polling 1s, at
#                    127.0.0.1:18081. The wallet funds itself from /outputs/<address>?type=cardinal, which ord only
#                    answers with a rune index (no inscriptions and no runes). Changing index flags needs `reset`.
# Both on Docker network ni-rt. Blocks are mined to OP_TRUE, so nobody owns the coinbases; the e2e mines its own.
# Regtest facts: taproot is active from the start, coinbases mature after 100 blocks, and ord's regtest jubilee is
# height 110, so after `init` children and batches get ordinary numbers, as on Litecoin mainnet. MWEB is pushed
# out with vbparams (see litecoin.conf below); without that, mining fails at height 432 with bad-txns-vin-empty.
#
# The RPC password lives in rpc.env (mode 600) and reaches ord through --env-file, never a command line, so
# `ps` and `docker inspect`'s Cmd don't show it. Nothing here prints it.
set -eu

BOX=${BOX:?set BOX to the ssh host of your server}
HERE=$(cd "$(dirname "$0")/.." && pwd)
TUNNEL='29443:127.0.0.1:19443'

remote() {
  ssh "$BOX" sh -s "$@"
}

# Shared by the remote commands: paths, image names, and the RPC call through the node's own litecoin-cli
PRELUDE='
set -eu
D=$HOME/ni-build/regtest
NODE_IMAGE=ni/litecoind:0.21.5.8
ORD_IMAGE=ni/ord-ltc:latest
U=$(id -u):$(id -g)
cli() { docker exec ni-rt-litecoind /opt/coin/bin/litecoin-cli -conf=/etc/coin.conf -datadir=/data "$@"; }
# A graceful stop: litecoind flushes its block index only on shutdown, and a killed regtest node comes back at
# genesis (and overwrites its block file from there)
stop() {
  docker stop -t 120 ni-rt-ord ni-rt-litecoind >/dev/null 2>&1 || true
  docker rm ni-rt-ord ni-rt-litecoind >/dev/null 2>&1 || true
}
start() {
  docker network inspect ni-rt >/dev/null 2>&1 || docker network create ni-rt >/dev/null
  stop
  docker run -d --name ni-rt-litecoind --network ni-rt --restart unless-stopped --user "$U" \
    -p 127.0.0.1:19443:19443 -v "$D/litecoind:/data" -v "$D/litecoin.conf:/etc/coin.conf:ro" "$NODE_IMAGE" >/dev/null
  . "$D/rpc.env"
  umask 077
  printf "ORD_BITCOIN_RPC_USERNAME=%s\nORD_BITCOIN_RPC_PASSWORD=%s\n" "$RT_RPC_USER" "$RT_RPC_PASS" > "$D/ord.env"
  i=0; until cli getblockcount >/dev/null 2>&1; do i=$((i+1)); [ $i -lt 60 ] || exit 1; sleep 1; done
  docker run -d --name ni-rt-ord --network ni-rt --restart unless-stopped --user "$U" \
    -p 127.0.0.1:18081:8080 -v "$D/ord:/index" --env-file "$D/ord.env" "$ORD_IMAGE" \
    --chain regtest --data-dir /index --bitcoin-rpc-url http://ni-rt-litecoind:19443 --index-addresses --index-runes \
    server --http-port 8080 --polling-interval 1s >/dev/null
  echo started
}
# OP_TRUE (raw 51): spendable by anyone, owned by no test
mine120() {
  DESC=$(cli getdescriptorinfo "raw(51)" | sed -n "s/.*\"descriptor\": \"\(.*\)\".*/\1/p")
  cli generatetodescriptor 120 "$DESC" >/dev/null
  cli getblockcount
}
newpass() { head -c 24 /dev/urandom | base64 | tr -d "/+=" | cut -c1-32; }
'

case ${1:-} in
init)
  remote <<EOF
$PRELUDE
[ ! -e "\$D/litecoin.conf" ] || { echo "\$D already exists; use start"; exit 1; }
umask 077
mkdir -p "\$D/litecoind" "\$D/ord"
chmod 775 "\$D/litecoind" "\$D/ord"
P=\$(newpass)
printf "RT_RPC_USER=rt\nRT_RPC_PASS=%s\n" "\$P" > "\$D/rpc.env"
cat > "\$D/litecoin.conf" <<CONF
# Throwaway Litecoin regtest node for wallet and protocol tests (The New Internet). Not mainnet.
regtest=1
server=1
txindex=1
disablewallet=1
rpcserialversion=1
[regtest]
# Mainnet's relay rules, so the tests catch non-standard transactions (regtest accepts them by default).
acceptnonstdtxn=0
listen=0
rpcbind=0.0.0.0
rpcallowip=0.0.0.0/0
rpcport=19443
rpcuser=rt
rpcpassword=\$P
# No MWEB: regtest locks it in at height 432, and the first MWEB block needs a peg-in, which a node without a
# wallet can't make, so mining stops at 431. Starting it in 2100 keeps the chain growing.
vbparams=mweb:4102444800:9223372036854775807
CONF
start
mine120
EOF
  ;;
reset)
  remote <<EOF
$PRELUDE
stop
rm -rf "\$D/litecoind/regtest" "\$D/ord/regtest"
start
mine120
EOF
  ;;
start)
  remote <<EOF
$PRELUDE
start
EOF
  ;;
stop)
  remote <<EOF
$PRELUDE
stop
echo stopped
EOF
  ;;
status)
  remote <<'EOF'
docker ps -a --filter name=ni-rt- --format '{{.Names}}  {{.Status}}  {{.Image}}'
printf 'chain '; docker exec ni-rt-litecoind /opt/coin/bin/litecoin-cli -conf=/etc/coin.conf -datadir=/data getblockcount
printf 'ord   '; curl -sf http://127.0.0.1:18081/blockheight; echo
EOF
  ;;
rotate)
  remote <<EOF
$PRELUDE
P=\$(newpass)
umask 077
sed -i "s/^RT_RPC_PASS=.*/RT_RPC_PASS=\$P/" "\$D/rpc.env"
sed -i "s/^rpcpassword=.*/rpcpassword=\$P/" "\$D/litecoin.conf"
start
EOF
  ;;
tunnel)
  pgrep -f "$TUNNEL" >/dev/null || ssh -f -N -L "$TUNNEL" -L 28081:127.0.0.1:18081 "$BOX"
  echo 'RPC http://127.0.0.1:29443  ord http://127.0.0.1:28081'
  ;;
untunnel)
  pkill -f "$TUNNEL" || true
  ;;
test|run)
  # run: any command, with the same env as test. A tunnel that was already open stays open (others may use it).
  [ "$1" = run ] && [ $# -ge 2 ] || [ "$1" = test ] || { echo 'usage: regtest.sh run <command> [args…]' >&2; exit 1; }
  CMD=$1
  shift
  ENV=$(mktemp)
  if pgrep -f "$TUNNEL" >/dev/null; then
    trap 'rm -f "$ENV"' EXIT
  else
    trap 'rm -f "$ENV"; pkill -f "$TUNNEL" || true' EXIT
  fi
  chmod 600 "$ENV"
  ssh "$BOX" 'cat ~/ni-build/regtest/rpc.env' > "$ENV"
  "$0" tunnel >/dev/null
  # shellcheck disable=SC1090
  . "$ENV"
  export NI_REGTEST_RPC=http://127.0.0.1:29443 NI_REGTEST_ORD=http://127.0.0.1:28081 \
    NI_REGTEST_RPC_USER="$RT_RPC_USER" NI_REGTEST_RPC_PASS="$RT_RPC_PASS"
  if [ "$CMD" = test ]; then
    cd "$HERE"
    node --test test/regtest.e2e.js
  else
    "$@"
  fi
  ;;
*)
  sed -n '2,12p' "$0"
  exit 1
  ;;
esac
