#!/bin/sh
# `ni mcp` with a third-party client: the MCP Inspector's command line (npx @modelcontextprotocol/inspector --cli)
# in a throwaway node container on the box, against the box's regtest chain, with ni's static Linux build
# (tools/release.sh). Each Inspector call is a session of its own: initialize, then tools/list or one tools/call.
# Usage: packages/wallet/tools/regtest.sh run tools/mcp-inspector.sh [account]
#   account: of the public test phrase, default 30 (ni-cli's regtest test funds it). The RPC login goes over ssh's
#   stdin into a file only the box's user can read, then into a cookie file in the container; it is removed
#   afterwards and never printed.
# Env: BOX (the build machine's ssh host; required).
set -eu

BOX=${BOX:?set BOX to the ssh host of the build machine, an alias in ~/.ssh/config}
ACCOUNT=${1:-30}
[ -n "${NI_REGTEST_RPC_USER:-}" ] || { echo 'run it through packages/wallet/tools/regtest.sh run' >&2; exit 1; }

printf 'NI_REGTEST_RPC_USER=%s\nNI_REGTEST_RPC_PASS=%s\n' "$NI_REGTEST_RPC_USER" "$NI_REGTEST_RPC_PASS" |
  ssh "$BOX" 'umask 077 && mkdir -p ni-build/inspector && cat > ni-build/inspector/rpc.env'
trap 'ssh "$BOX" "rm -rf ni-build/inspector"' EXIT

# what runs in the container
ssh "$BOX" 'cat > ni-build/inspector/run.sh' <<'EOF'
set -eu
umask 077
printf '%s:%s' "$NI_REGTEST_RPC_USER" "$NI_REGTEST_RPC_PASS" > /tmp/cookie
unset NI_REGTEST_RPC_USER NI_REGTEST_RPC_PASS
mkdir -p /tmp/home
cat > /tmp/home/config.json <<'JSON'
{ "network": "regtest", "networks": { "regtest": { "ord": "http://127.0.0.1:18082",
  "indexer": "http://127.0.0.1:18082", "rpc": "http://127.0.0.1:19443", "feeRate": 1 } } }
JSON
printf 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about' |
  NI_HOME=/tmp/home NI_PASSPHRASE='inspector passphrase, regtest' ni wallet import --account "$ACCOUNT" >/dev/null
ni --version
inspect() {
  npx -y @modelcontextprotocol/inspector@2.11.0 --cli -e NI_HOME=/tmp/home -e NI_RPC_COOKIE=/tmp/cookie \
    ni mcp --agent inspector "$@"
}
show() {
  node -e '
    let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
      const r = JSON.parse(s);
      if (r.tools) return console.log(`${r.tools.length} tools: ${r.tools.map((t) => t.name).join(", ")}`);
      const v = r.structuredContent;
      if (r.isError || !v) return console.log(`tool error: ${r.content?.[0]?.text}`);
      if (v.summary) return console.log(`${v.summary.join("\n")}\nplan ${v.id}, total ${v.fees.total} litoshis`);
      console.log(JSON.stringify(v));
    });'
}
echo '== tools/list'
inspect --method tools/list | show
echo '== status'
inspect --method tools/call --tool-name status | show
echo '== lookup_name'
inspect --method tools/call --tool-name lookup_name --tool-arg name=inspector.ltc | show
echo '== plan_name_claim'
inspect --method tools/call --tool-name plan_name_claim --tool-arg "name=inspector$(date +%s).ltc" > /tmp/plan.json
show < /tmp/plan.json
echo '== confirm, in a session of its own (the plan lived in the one before: plan again)'
id=$(node -e 'console.log(require("/tmp/plan.json").structuredContent?.id ?? "none")')
inspect --method tools/call --tool-name confirm --tool-arg "planId=$id" | show
EOF

ssh "$BOX" "docker run --rm --network host --env-file \$HOME/ni-build/inspector/rpc.env -e ACCOUNT=$ACCOUNT \
  -v \$HOME/ni-build/dist/ni-linux-x86_64:/usr/local/bin/ni:ro -v \$HOME/ni-build/inspector/run.sh:/run.sh:ro \
  node:22-bookworm-slim sh /run.sh"
