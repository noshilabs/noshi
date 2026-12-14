"""Compare our ord (Litecoin fork) with ordinalslite.com on a sample of inscriptions.

Usage: python3 compare.py OURS_URL [SAMPLE]. Checks genesis fields (id, number, height, type, length, fee, time,
parents, charms), content hashes on a subset, the id lists of a few blocks, and rune entries (supply, mints, burns).
Gentle on ordinalslite.com.
"""
import hashlib, json, random, sys, time, urllib.error, urllib.request

OURS = sys.argv[1].rstrip("/")
THEIRS = "https://ordinalslite.com"
SAMPLE = int(sys.argv[2]) if len(sys.argv) > 2 else 300
RUNES = 25  # runes compared at random (runes need --index-runes on our side; ordinalslite.com has them)
FIELDS = ["id", "height", "content_type", "content_length", "fee", "timestamp", "parents"]
random.seed(2425370)


def get(base, path, raw=False):
    request = urllib.request.Request(base + path, headers={"accept": "application/json", "user-agent": "ni-compare"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                body = response.read()
                return body if raw else json.loads(body)
        except urllib.error.HTTPError as error:
            if error.code in (404, 406):
                return error.code
            last = error
        except Exception as error:  # timeouts, resets
            last = error
        time.sleep(2 + attempt * 3)
    raise last


def theirs(path, raw=False):
    time.sleep(0.3)
    return get(THEIRS, path, raw)


status = get(OURS, "/status")
blessed, cursed = status["blessed_inscriptions"], status["cursed_inscriptions"]
print(f"ours: height {status['height']}, {blessed} blessed, {cursed} cursed")
if not blessed:
    sys.exit("no inscriptions indexed yet")

numbers = list(range(min(100, blessed))) + list(range(max(100, blessed - 50), blessed))
numbers += random.sample(range(100, max(101, blessed - 50)), min(SAMPLE, max(0, blessed - 150)))
numbers += [-n for n in range(1, min(cursed, 30) + 1)]
numbers = sorted(set(numbers), key=abs)

checked, mismatches, charm_diffs, missing, ids = 0, [], [], [], []
for number in numbers:
    a, b = get(OURS, f"/inscription/{number}"), theirs(f"/inscription/{number}")
    if not isinstance(a, dict) or not isinstance(b, dict):
        missing.append((number, a if not isinstance(a, dict) else "ok", b if not isinstance(b, dict) else "ok"))
        continue
    checked += 1
    ids.append(a["id"])
    diff = {f: (a.get(f), b.get(f)) for f in FIELDS if a.get(f) != b.get(f)}
    if diff:
        mismatches.append((number, diff))
    if sorted(a.get("charms", [])) != sorted(b.get("charms", [])):
        charm_diffs.append((number, a.get("charms"), b.get("charms")))

print(f"inscriptions checked: {checked}, field mismatches: {len(mismatches)}, charm differences: {len(charm_diffs)}, "
      f"missing: {len(missing)}")
for row in mismatches[:10] + charm_diffs[:5] + missing[:5]:
    print("  ", row)

hashed, content_diffs, encoded = 0, [], []
for inscription_id in random.sample(ids, min(60, len(ids))):
    a, b = get(OURS, f"/content/{inscription_id}", True), theirs(f"/content/{inscription_id}", True)
    # 406: a brotli body, which our ord (no --decompress) only serves to clients that accept br, and urllib doesn't.
    # ordinalslite.com decompresses instead. Compare those by hand, decoded (a browser, or Node's fetch).
    if a == 406 and not isinstance(b, int):
        encoded.append(inscription_id)
        continue
    if isinstance(a, int) or isinstance(b, int):
        if a != b:
            content_diffs.append((inscription_id, a if isinstance(a, int) else "ok", b if isinstance(b, int) else "ok"))
        continue
    hashed += 1
    if hashlib.sha256(a).digest() != hashlib.sha256(b).digest():
        content_diffs.append((inscription_id, len(a), len(b)))
print(f"content compared: {hashed}, differences: {len(content_diffs)}, brotli-encoded (not compared): {len(encoded)}")
for inscription_id in encoded[:5]:
    print("   encoded:", inscription_id)
for row in content_diffs[:5]:
    print("  ", row)

heights = sorted({get(OURS, f"/inscription/{n}")["height"] for n in random.sample(range(blessed), 5)})
block_diffs = 0
for height in heights:
    a, b = get(OURS, f"/inscriptions/block/{height}"), theirs(f"/inscriptions/block/{height}")
    same = isinstance(a, dict) and isinstance(b, dict) and a.get("ids") == b.get("ids")
    block_diffs += not same
    print(f"block {height}: {len(a.get('ids', [])) if isinstance(a, dict) else a} ids, "
          f"{'same' if same else 'DIFFERENT'}")
rune_diffs = []
runes = status.get("runes") or 0
rune_numbers = sorted(set(range(min(5, runes))) | set(random.sample(range(runes), min(RUNES, runes))))
for number in rune_numbers:
    a, b = get(OURS, f"/rune/{number}"), theirs(f"/rune/{number}")
    if isinstance(a, int) or isinstance(b, int):
        rune_diffs.append((number, a if isinstance(a, int) else "ok", b if isinstance(b, int) else "ok"))
        continue
    # supply, mints and burns all follow from the entry; both sides must be at the same height
    for key in ["id", "mintable", "parent"]:
        if a.get(key) != b.get(key):
            rune_diffs.append((number, key, a.get(key), b.get(key)))
    for key in ["block", "burned", "divisibility", "etching", "mints", "premine", "spaced_rune", "symbol", "terms",
                "turbo"]:
        if a["entry"].get(key) != b["entry"].get(key):
            rune_diffs.append((number, key, a["entry"].get(key), b["entry"].get(key)))
print(f"runes compared: {len(rune_numbers)} of {runes}, differences: {len(rune_diffs)}")
for row in rune_diffs[:5]:
    print("  ", row)
print("RESULT:", "PASS" if not (mismatches or missing or content_diffs or block_diffs or rune_diffs) else "DIFFERENCES")
