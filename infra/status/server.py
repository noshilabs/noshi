"""Live sync status for the box's nodes.

Polls Litecoin Core (and Zebra, if ZCASH_RPC is set) every few seconds and serves the page plus /api/status. Read-only:
it calls getblockchaininfo, getnetworkinfo, getpeerinfo, uptime and getinfo, and serves only the numbers below. RPC
never leaves the container, and peer addresses are counted, never shown.

It also checks the services that hang off the node, each only if its address is set: our mirror (MIRROR_URL, its
/blockheight), the coin server (COINS_URL, /blocks/tip/height), the Market (MARKET_URL, /api/market), the Bitcoin
mirror (BTC_MIRROR_URL, /blockheight) and the disk the node is on. /api/health answers 200 when every check passes and
503 with the failing ones otherwise, for an outside watcher to call.
"""

import base64
import http.client
import json
import os
import statistics
import threading
import time
import traceback
import urllib.error
import urllib.request
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

LITECOIN_RPC = os.environ.get("LITECOIN_RPC", "http://litecoind:9332")
# A whitelisted RPC user ("user:password"), or else the node's cookie.
LITECOIN_AUTH = os.environ.get("LITECOIN_AUTH", "")
LITECOIN_COOKIE = os.environ.get("LITECOIN_COOKIE", "/coin/.cookie")
ZCASH_RPC = os.environ.get("ZCASH_RPC", "")
INTERVAL = int(os.environ.get("INTERVAL", "10"))
PORT = int(os.environ.get("PORT", "8080"))

# Litecoin's genesis time and target spacing, for a tip estimate before any peer reports one.
LITECOIN_GENESIS = 1317972665
LITECOIN_SPACING = 150

MIRROR_URL = os.environ.get("MIRROR_URL", "")
COINS_URL = os.environ.get("COINS_URL", "")
MARKET_URL = os.environ.get("MARKET_URL", "")
BTC_MIRROR_URL = os.environ.get("BTC_MIRROR_URL", "")
# Free space left on the node's disk before the check fails.
DISK_MIN_GB = int(os.environ.get("DISK_MIN_GB", "150"))
# Blocks an index may trail the node before its check fails (a block takes a moment to index).
INDEX_SLACK = int(os.environ.get("INDEX_SLACK", "3"))
# Seconds between rounds of service checks.
CHECK_EVERY = int(os.environ.get("CHECK_EVERY", "30"))

# Blocks behind the tip that still count as synced. Zebra's estimated height keeps rising between blocks.
SYNCED_SLACK = {"litecoin": 2, "zcash": 10}

CSP = (
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; "
    "base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
)

PAGE = open(os.path.join(os.path.dirname(__file__), "index.html"), "rb").read()

# 15 minutes of samples per node, taken while it downloads blocks, for speed and time left.
history = {"litecoin": deque(maxlen=900 // INTERVAL), "zcash": deque(maxlen=900 // INTERVAL)}
snapshot = {"updated": 0, "interval": INTERVAL, "nodes": [], "checks": [], "checked": 0}
lock = threading.Lock()

UNREACHABLE = (OSError, ValueError, http.client.HTTPException)


def rpc(url, method, auth=None):
    body = json.dumps({"jsonrpc": "1.0", "id": "status", "method": method, "params": []}).encode()
    request = urllib.request.Request(url, body, {"content-type": "application/json"})
    if auth:
        request.add_header("authorization", "Basic " + base64.b64encode(auth.encode()).decode())
    try:
        with urllib.request.urlopen(request, timeout=5) as response:
            reply = json.load(response)
    except urllib.error.HTTPError as error:
        # Core answers RPC errors with HTTP 500 and a JSON body, e.g. -28 while it loads.
        reply = json.load(error)
    if reply.get("error"):
        raise RuntimeError(reply["error"].get("code"))
    return reply["result"]


def rates(node, state, now, blocks, progress):
    """Blocks per minute and seconds left, from the last 15 minutes of block download."""
    samples = history[node]
    if state != "blocks":
        samples.clear()
        return None, None
    samples.append((now, blocks, progress))
    first, last = samples[0], samples[-1]
    span = last[0] - first[0]
    if span < 60:
        return None, None
    per_minute = (last[1] - first[1]) / span * 60
    progress_rate = (last[2] - first[2]) / span
    left = (1 - last[2]) / progress_rate if progress_rate > 0 else None
    return round(per_minute, 1), round(left) if left is not None else None


def litecoin(now):
    node = {"id": "litecoin", "name": "Litecoin", "up": False}
    try:
        auth = LITECOIN_AUTH
        if not auth:
            with open(LITECOIN_COOKIE) as cookie:
                auth = cookie.read().strip()
        info = rpc(LITECOIN_RPC, "getblockchaininfo", auth)
        network = rpc(LITECOIN_RPC, "getnetworkinfo", auth)
        peers = rpc(LITECOIN_RPC, "getpeerinfo", auth)
        uptime = rpc(LITECOIN_RPC, "uptime", auth)
    except RuntimeError as error:
        node["state"] = "starting" if str(error) == "-28" else "error"
        return node
    except UNREACHABLE:
        node["state"] = "unreachable"
        return node

    # The tip: our headers, or what the median peer reported when it connected.
    reported = [peer["startingheight"] for peer in peers if peer.get("startingheight", 0) > 0]
    tip = max(info["headers"], int(statistics.median(reported)) if reported else 0)
    if not tip:
        tip = (int(now) - LITECOIN_GENESIS) // LITECOIN_SPACING
    blocks, headers, progress = info["blocks"], info["headers"], info["verificationprogress"]
    if not info["initialblockdownload"] and blocks >= tip - SYNCED_SLACK["litecoin"]:
        state = "synced"
    elif headers < tip - 10:
        state = "headers"
    else:
        state = "blocks"
    per_minute, left = rates("litecoin", state, now, blocks, progress)
    node.update(
        up=True,
        state=state,
        blocks=blocks,
        headers=headers,
        tip=tip,
        progress=progress,
        blocks_per_minute=per_minute,
        seconds_left=left,
        chain_time=info.get("mediantime"),
        peers=network["connections"],
        size_on_disk=info["size_on_disk"],
        version=network["subversion"].strip("/").replace(":", " ").replace("LitecoinCore", "Litecoin Core"),
        uptime=uptime,
    )
    return node


def zcash(now):
    node = {"id": "zcash", "name": "Zcash", "up": False}
    try:
        info = rpc(ZCASH_RPC, "getblockchaininfo")
        general = rpc(ZCASH_RPC, "getinfo")
    except (RuntimeError,) + UNREACHABLE:
        node["state"] = "unreachable"
        return node

    blocks = info["blocks"]
    tip = max(info.get("estimatedheight", 0), info.get("headers", 0), blocks)
    synced = blocks >= tip - SYNCED_SLACK["zcash"]
    state = "synced" if synced else "blocks"
    progress = 1.0 if synced else min(1.0, blocks / tip)
    per_minute, left = rates("zcash", state, now, blocks, progress)
    node.update(
        up=True,
        state=state,
        blocks=blocks,
        headers=info.get("headers", blocks),
        tip=blocks if synced else tip,
        progress=progress,
        blocks_per_minute=per_minute,
        seconds_left=left,
        peers=general.get("connections"),
        size_on_disk=info.get("size_on_disk"),
        version=general.get("subversion", "").strip("/").replace(":", " "),
    )
    return node


def fetch(url):
    """The body of a GET, or raises: anything but a 200 in 5 seconds is a failure."""
    with urllib.request.urlopen(urllib.request.Request(url, headers={"accept": "*/*"}), timeout=5) as response:
        return response.read(65536)


def behind(name, url, path, node_height):
    """An index's height against the node's: fails if it is unreachable or more than INDEX_SLACK blocks behind."""
    check = {"id": name.lower().replace(" ", "-"), "name": name, "ok": False}
    try:
        height = int(fetch(url.rstrip("/") + path).strip())
    except (ValueError,) + UNREACHABLE:
        check["detail"] = "not answering"
        return check
    check["height"] = height
    if node_height is None:
        check.update(ok=True, detail=f"at block {height:,}")
    elif height < node_height - INDEX_SLACK:
        check["detail"] = f"{node_height - height:,} blocks behind the node"
    else:
        check.update(ok=True, detail=f"at block {height:,}")
    return check


def services(nodes):
    """One round of checks on what hangs off the node: each only if configured."""
    litecoin_node = next((node for node in nodes if node["id"] == "litecoin"), {})
    height = litecoin_node.get("blocks") if litecoin_node.get("state") == "synced" else None
    checks = [
        {
            "id": "litecoin-node",
            "name": "Litecoin node",
            "ok": litecoin_node.get("state") == "synced",
            "detail": "synced" if litecoin_node.get("state") == "synced" else litecoin_node.get("state", "unknown"),
        }
    ]
    if MIRROR_URL:
        checks.append(behind("Mirror", MIRROR_URL, "/blockheight", height))
    if COINS_URL:
        checks.append(behind("Coin server", COINS_URL, "/blocks/tip/height", height))
    if BTC_MIRROR_URL:
        # Bitcoin's own height isn't read here: only that the mirror answers
        checks.append(behind("Bitcoin mirror", BTC_MIRROR_URL, "/blockheight", None))
    if MARKET_URL:
        check = {"id": "market", "name": "Market", "ok": False}
        try:
            json.loads(fetch(MARKET_URL.rstrip("/") + "/api/market"))
            check.update(ok=True, detail="answering")
        except (ValueError,) + UNREACHABLE:
            check["detail"] = "not answering"
        checks.append(check)
    try:
        disk = os.statvfs(os.path.dirname(LITECOIN_COOKIE))
        free = disk.f_bavail * disk.f_frsize
        checks.append(
            {
                "id": "disk",
                "name": "Disk",
                "ok": free >= DISK_MIN_GB * 1e9,
                "detail": f"{free / 1e9:,.0f} GB free",
                "free": free,
            }
        )
    except OSError:
        checks.append({"id": "disk", "name": "Disk", "ok": False, "detail": "can't read"})
    return checks


def poll():
    last_checked = 0
    while True:
        now = time.time()
        try:
            nodes = [litecoin(now)]
            if ZCASH_RPC:
                nodes.append(zcash(now))
            with lock:
                snapshot.update(updated=int(now), nodes=nodes)
            if now - last_checked >= CHECK_EVERY:
                last_checked = now
                checks = services(nodes)
                with lock:
                    snapshot.update(checks=checks, checked=int(now))
        except Exception:
            # Keep the last snapshot (/healthz turns stale) and try again next round.
            traceback.print_exc()
        time.sleep(INTERVAL)


class Handler(BaseHTTPRequestHandler):
    server_version = "ni-status"
    sys_version = ""
    timeout = 10
    error_content_type = "text/plain; charset=utf-8"
    error_message_format = "%(code)d %(message)s\n"

    def do_GET(self):
        path = self.path.partition("?")[0]
        if path == "/":
            self.reply(200, "text/html; charset=utf-8", PAGE)
        elif path == "/api/status":
            with lock:
                body = json.dumps({**snapshot, "age": max(0, int(time.time()) - snapshot["updated"])}).encode()
            self.reply(200, "application/json", body)
        elif path == "/api/health":
            with lock:
                checks = snapshot["checks"]
                fresh = time.time() - snapshot["checked"] < 3 * max(CHECK_EVERY, INTERVAL)
            failing = [check for check in checks if not check["ok"]]
            ok = fresh and bool(checks) and not failing
            body = json.dumps({"ok": ok, "stale": not fresh, "failing": failing, "checks": checks}).encode()
            self.reply(200 if ok else 503, "application/json", body)
        elif path == "/healthz":
            fresh = time.time() - snapshot["updated"] < 3 * INTERVAL
            self.reply(200 if fresh else 503, "text/plain; charset=utf-8", b"ok\n" if fresh else b"stale\n")
        else:
            self.reply(404, "text/plain; charset=utf-8", b"not found\n")

    def do_HEAD(self):
        self.do_GET()

    def reply(self, status, content_type, body):
        self.send_response(status)
        self.send_header("content-type", content_type)
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def end_headers(self):
        # Every response, error pages included.
        self.send_header("cache-control", "no-store")
        self.send_header("x-content-type-options", "nosniff")
        self.send_header("referrer-policy", "no-referrer")
        self.send_header("x-frame-options", "DENY")
        self.send_header("strict-transport-security", "max-age=31536000")
        self.send_header("content-security-policy", CSP)
        super().end_headers()

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    threading.Thread(target=poll, daemon=True).start()
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
