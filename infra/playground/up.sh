#!/bin/sh
# The public playground on the box: its own Litecoin regtest chain (not the tests' one), our ord fork as explorer and
# gateway, and packages/playground serving the builder. Play money only. Run from the Mac, in this order the first time:
#   infra/playground/up.sh setup   folders, the node's login, the node, a secret faucet phrase, 1,050 blocks to it
#   infra/playground/up.sh app     build the builder for EXPLORER_HOST and the network view's page, copy them and
#                                  their packages to the box
#   infra/playground/up.sh ord     image from the fork's release binary (tools/box.sh ord 'cargo build --release'),
#                                  then (re)create the explorer
#   infra/playground/up.sh docs    the agent kit (SKILL.md, llms.txt, openapi.json, install.sh) and ni's Linux
#                                  binaries (tools/release.sh first) into the playground's /docs
#   infra/playground/up.sh web     (re)create the playground, with "Litecoin, live" for its chain at /network/
#   infra/playground/up.sh seed <seed.json>   copy what tools/seed-playground.mjs wrote with --out to the box: the
#                                  playground's API then says the chain's directory (the inscription whose children
#                                  are its featured neighborhoods), which the app reads there. After every reseed.
# Env: BOX (ssh host of your server, required), PLAY_HOST, EXPLORER_HOST.
# The explorer serves whatever people inscribe on its own origin (EXPLORER_HOST), kept separate from PLAY_HOST.
set -eu

BOX=${BOX:?set BOX to the ssh host of your server}
PLAY_HOST=${PLAY_HOST:-play.noshi.cc}
EXPLORER_HOST=${EXPLORER_HOST:-play-explorer.noshi.cc}
REPO=$(cd "$(dirname "$0")/../.." && pwd)
DATA=/opt/ni-play-data

# Traefik labels for a container, as the box's shell should read them: name, host, port, requests per second, burst.
# Browsers are told to come back over HTTPS only (hsts), as the Market's are
labels() {
  echo "--label traefik.enable=true --label traefik.docker.network=coolify \
    --label traefik.http.middlewares.$1-redirect.redirectscheme.scheme=https \
    --label traefik.http.middlewares.$1-redirect.redirectscheme.permanent=true \
    --label traefik.http.middlewares.$1-hsts.headers.stsSeconds=31536000 \
    --label traefik.http.middlewares.$1-limit.ratelimit.average=$4 \
    --label traefik.http.middlewares.$1-limit.ratelimit.burst=$5 \
    --label traefik.http.routers.$1-http.entrypoints=http \
    --label 'traefik.http.routers.$1-http.rule=Host(\`$2\`)' \
    --label traefik.http.routers.$1-http.middlewares=$1-redirect \
    --label traefik.http.routers.$1-http.service=$1 \
    --label traefik.http.routers.$1-https.entrypoints=https \
    --label 'traefik.http.routers.$1-https.rule=Host(\`$2\`)' \
    --label traefik.http.routers.$1-https.middlewares=$1-limit,$1-hsts \
    --label traefik.http.routers.$1-https.service=$1 \
    --label traefik.http.routers.$1-https.tls=true \
    --label traefik.http.routers.$1-https.tls.certresolver=letsencrypt \
    --label traefik.http.services.$1.loadbalancer.server.port=$3"
}
# A stricter router for one path of a container's host: name, host, the route's name, its path prefix, requests per
# second, burst
path_labels() {
  echo "--label traefik.http.middlewares.$1-$3-limit.ratelimit.average=$5 \
    --label traefik.http.middlewares.$1-$3-limit.ratelimit.burst=$6 \
    --label traefik.http.routers.$1-$3.entrypoints=https \
    --label 'traefik.http.routers.$1-$3.rule=Host(\`$2\`) && PathPrefix(\`$4\`)' \
    --label traefik.http.routers.$1-$3.priority=100 \
    --label traefik.http.routers.$1-$3.middlewares=$1-$3-limit,$1-hsts \
    --label traefik.http.routers.$1-$3.service=$1 \
    --label traefik.http.routers.$1-$3.tls=true \
    --label traefik.http.routers.$1-$3.tls.certresolver=letsencrypt"
}
DAEMON='--network ni-play --restart unless-stopped --log-opt max-size=10m --log-opt max-file=3'
NODE="docker run --rm --user 1000:1000 --network ni-play --env-file $DATA/web.env -v $DATA/app:/app:ro \
  -w /app/packages/playground node:22-alpine node --input-type=module -e"

case ${1:-} in
setup)
  ssh "$BOX" "set -eu
    test ! -e $DATA/web.env || { echo 'already set up'; exit 1; }
    sudo mkdir -p $DATA && sudo chown newuser:newuser $DATA && chmod 750 $DATA
    mkdir -p $DATA/litecoind $DATA/ord $DATA/app
    umask 077
    PASS=\$(head -c 32 /dev/urandom | base64 | tr -dc A-Za-z0-9 | head -c 40)
    SALT=\$(head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n')
    HASH=\$(printf %s \"\$PASS\" | openssl dgst -sha256 -hmac \"\$SALT\" | sed 's/^.*= //')
    sed \"s/^rpcauth=.*/rpcauth=play:\$SALT\\\$\$HASH/\" > $DATA/litecoin.conf && chmod 644 $DATA/litecoin.conf
    printf 'ORD_BITCOIN_RPC_USERNAME=play\nORD_BITCOIN_RPC_PASSWORD=%s\n' \"\$PASS\" > $DATA/ord.env
    printf 'NI_RPC_USER=play\nNI_RPC_PASS=%s\n' \"\$PASS\" > $DATA/web.env
    docker network create ni-play >/dev/null
    docker run -d --name ni-play-litecoind $DAEMON --memory 2g --cpus 2 --pids-limit 512 \
      -v $DATA/litecoind:/data -v $DATA/litecoin.conf:/etc/coin.conf:ro ni/litecoind:0.21.5.8 >/dev/null" \
    < "$REPO/infra/playground/litecoin.conf"
  "$0" app
  # A phrase nobody else knows (the tests' phrase is public); only the box has it, in web.env
  ssh "$BOX" "set -eu
    umask 077
    M=\$($NODE \"import { generateMnemonic } from 'ni-wallet'; process.stdout.write(generateMnemonic());\")
    [ \"\$(printf %s \"\$M\" | wc -w)\" -eq 12 ]
    printf 'NI_FAUCET_MNEMONIC=%s\n' \"\$M\" >> $DATA/web.env
    sleep 5
    $NODE \"
      import { walletFromMnemonic, makeRpc } from 'ni-wallet';
      const at = (account) => walletFromMnemonic(process.env.NI_FAUCET_MNEMONIC, { network: 'regtest', account })
        .receive(0).address;
      const rpc = makeRpc('http://ni-play-litecoind:19443', { user: process.env.NI_RPC_USER, password: process.env.NI_RPC_PASS });
      // Litecoin's regtest subsidy halves every 150 blocks: the first 1,050 are nearly all of it (14,800 LTC)
      for (let i = 0; i < 21; i++) await rpc.generateToAddress(50, at(15));
      console.log(JSON.stringify({ faucet: at(15), fee: at(16), miner: at(17) }));
    \" > $DATA/addresses.json
    chmod 644 $DATA/addresses.json
    cat $DATA/addresses.json"
  ;;
app)
  cfg=$(mktemp)
  printf '{ "network": "regtest", "playground": true, "mirror": "https://%s" }\n' "$EXPLORER_HOST" > "$cfg"
  (cd "$REPO/packages/builder" && node tools/build.mjs --config "$cfg" --out "$cfg.dist")
  (cd "$REPO/packages/netview" && node tools/build.mjs >/dev/null)
  rsync -az --delete --exclude test --exclude .DS_Store --exclude '*.md' \
    "$REPO/packages/protocol" "$REPO/packages/wallet" "$REPO/packages/netview" "$REPO/packages/playground" \
    "$BOX:$DATA/app/packages/"
  rsync -az --delete "$cfg.dist/" "$BOX:$DATA/app/builder/"
  rm -rf "$cfg" "$cfg.dist"
  echo "copied; restart the playground to load new code: ssh $BOX docker restart ni-play-web"
  ;;
docs)
  kit=$(mktemp -d)
  (cd "$REPO/packages/skill" && node tools/kit.mjs --out "$kit/docs" --download-url "https://$PLAY_HOST/download")
  rsync -az --delete --exclude download "$kit/docs/" "$BOX:$DATA/app/docs/"
  rm -rf "$kit"
  ssh "$BOX" "set -eu
    mkdir -p $DATA/app/docs/download
    rm -f $DATA/app/docs/download/ni-linux-x86_64 $DATA/app/docs/download/ni-linux-aarch64
    cp ~/ni-build/dist/noshi-x86_64-unknown-linux-musl.tar.gz ~/ni-build/dist/noshi-aarch64-unknown-linux-musl.tar.gz \
      ~/ni-build/dist/SHA256SUMS $DATA/app/docs/download/
    cd $DATA/app/docs/download && sha256sum -c SHA256SUMS"
  echo "copied; the playground serves it once (re)created with --docs: infra/playground/up.sh web"
  ;;
ord)
  ssh "$BOX" "set -eu
    mkdir -p ~/ni-build/image-ni-play
    cp ~/ni-build/image-ni/Dockerfile ~/ni-build/target-ord/release/ord ~/ni-build/image-ni-play/
    docker build -q -t ni/ord-ltc:ni-play ~/ni-build/image-ni-play
    docker rm -f ni-play-ord 2>/dev/null || true
    docker run -d --name ni-play-ord $DAEMON --memory 4g --cpus 4 --pids-limit 1024 \
      --env-file $DATA/ord.env -v $DATA/ord:/index $(labels ni-play-ord "$EXPLORER_HOST" 8080 50 200) \
      ni/ord-ltc:ni-play --chain regtest --data-dir /index --bitcoin-rpc-url http://ni-play-litecoind:19443 \
      --index-addresses --index-runes --index-ni --index-cache-size 536870912 server --http-port 8080 \
      --polling-interval 1s
    sleep 3 && docker network connect coolify ni-play-ord"
  ;;
web)
  ssh "$BOX" "set -eu
    MINER=\$(sed -n 's/.*\"miner\":\"\([a-z0-9]*\)\".*/\1/p' $DATA/addresses.json)
    docker rm -f ni-play-web 2>/dev/null || true
    docker run -d --name ni-play-web $DAEMON --memory 1g --cpus 2 --pids-limit 256 \
      --user 1000:1000 --read-only --tmpfs /tmp --env-file $DATA/web.env \
      -v $DATA/app:/app:ro -w /app/packages/playground $(labels ni-play-web "$PLAY_HOST" 8095 30 100) \
      $(path_labels ni-play-web "$PLAY_HOST" block /api/network/block/ 2 10) \
      node:22-alpine node bin/ni-playground.js --host 0.0.0.0 --port 8095 --builder /app/builder --docs /app/docs \
      --ord http://ni-play-ord:8080 --indexer http://ni-play-ord:8080 --rpc http://ni-play-litecoind:19443 \
      --trust-proxy --miner-address \"\$MINER\" --netview --explorer https://$EXPLORER_HOST \
      --seed /app/seed.json
    sleep 3 && docker network connect coolify ni-play-web"
  ;;
seed)
  [ -f "${2:-}" ] || { echo "usage: up.sh seed <seed.json>   (tools/seed-playground.mjs --out)"; exit 2; }
  # nothing secret is in it: names, roots, versions, rings, signs and the directory's id
  rsync -az "$2" "$BOX:$DATA/app/seed.json"
  echo "copied; /api/playground says its directory at the next request"
  ;;
*)
  sed -n 2,10p "$0"
  exit 2
  ;;
esac
