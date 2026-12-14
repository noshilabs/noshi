"""Reference model of ord's sat, degree and rune math, with Litecoin's constants.

Written from ord's Rust sources (crates/ordinals) to check test expectations independently.
"""
import hashlib

H = 840_000  # SUBSIDY_HALVING_INTERVAL
D = 2016  # DIFFCHANGE_INTERVAL
CYCLE = 3  # CYCLE_EPOCHS
COIN = 100_000_000


def epoch_subsidy(e):
    return (50 * COIN) >> e if e < 64 else 0


def height_subsidy(h):
    return epoch_subsidy(h // H)


STARTS = []
_s = 0
for _e in range(34):
    STARTS.append(_s)
    _s += epoch_subsidy(_e) * H
SUPPLY = STARTS[33]
LAST = SUPPLY - 1


def epoch(n):
    for e in range(33, -1, -1):
        if STARTS[e] <= n:
            return e


def height(n):
    e = epoch(n)
    return e * H + (n - STARTS[e]) // epoch_subsidy(e)


def third(n):
    e = epoch(n)
    return (n - STARTS[e]) % epoch_subsidy(e)


def starting_sat(h):
    e = h // H
    return STARTS[e] + (h % H) * epoch_subsidy(e)


def degree(n):
    h = height(n)
    return f"{h // (CYCLE * H)}°{h % H}′{h % D}″{third(n)}‴"


def name(n):
    x = SUPPLY - n
    out = ""
    while x > 0:
        out += "abcdefghijklmnopqrstuvwxyz"[(x - 1) % 26]
        x = (x - 1) // 26
    return out[::-1]


def parse_name(s):
    x = 0
    for c in s:
        x = x * 26 + (ord(c) - ord("a") + 1)
    if x > SUPPLY:
        raise ValueError("name range")
    return SUPPLY - x


def rarity(n):
    h = height(n)
    hour, minute, second, t = h // (CYCLE * H), h % H, h % D, third(n)
    if hour == 0 and minute == 0 and second == 0 and t == 0:
        return "mythic"
    if minute == 0 and second == 0 and t == 0:
        return "legendary"
    if minute == 0 and t == 0:
        return "epic"
    if second == 0 and t == 0:
        return "rare"
    if t == 0:
        return "uncommon"
    return "common"


def parse_degree(s):
    cycle, rest = s.split("°")
    minute, rest = rest.split("′")
    second, rest = rest.split("″")
    t = int(rest.rstrip("‴") or 0)
    cycle, minute, second = int(cycle), int(minute), int(second)
    if minute >= H or second >= D:
        raise ValueError("offset")
    rel = second + H * CYCLE - minute
    inc = H % D
    found = [e for e in range(CYCLE) if e * inc % D == rel % D]
    if not found:
        raise ValueError("epoch period mismatch")
    h = (cycle * CYCLE + found[0]) * H + minute
    if t >= height_subsidy(h):
        raise ValueError("block offset")
    return starting_sat(h) + t


def rust_f64(x):
    """Rust's Display for f64 (shortest round-trip, no exponent)."""
    r = repr(x)
    if "e" in r:
        from decimal import Decimal

        r = format(Decimal(r), "f")
    if r.endswith(".0"):
        r = r[:-2]
    return r


def percentile(n):
    return rust_f64(n / LAST * 100.0) + "%"


def from_percentile(p):
    p = float(p.rstrip("%"))
    m = round(p / 100.0 * LAST)
    return m


# runes
STEPS = []
_v = 0
for i in range(28):
    STEPS.append(sum(26**k for k in range(1, i + 1)) if i else 0)
UNLOCKED = 12
UNLOCK_INTERVAL = H // 12


def rune_str(n):
    n += 1
    out = ""
    while n > 0:
        out += chr(ord("A") + (n - 1) % 26)
        n = (n - 1) // 26
    return out[::-1]


def rune_parse(s):
    x = 0
    for i, c in enumerate(s):
        if i > 0:
            x += 1
        x = x * 26 + (ord(c) - ord("A"))
    return x


def first_rune_height(network):
    return {"bitcoin": 2_675_600, "testnet": H * 3}.get(network, 0)


def minimum_at_height(network, h):
    offset = h + 1
    start = first_rune_height(network)
    end = start + H
    if offset < start:
        return STEPS[UNLOCKED]
    if offset >= end:
        return 0
    progress = offset - start
    length = UNLOCKED - progress // UNLOCK_INTERVAL
    e = STEPS[length - 1]
    s = STEPS[length]
    remainder = progress % UNLOCK_INTERVAL
    return s - ((s - e) * remainder // UNLOCK_INTERVAL)


def unlock_height(network, rune):
    if rune >= STEPS[UNLOCKED]:
        return 0
    i = next(i for i, step in enumerate(STEPS) if rune < step)
    start = STEPS[i]
    end = STEPS[i - 1] if i > 0 else 0
    interval = start - end
    progress = start - rune
    return first_rune_height(network) + (UNLOCKED - i) * UNLOCK_INTERVAL + (progress * UNLOCK_INTERVAL - 1) // interval


def scrypt_pow_hash(header80):
    return hashlib.scrypt(header80, salt=header80, n=1024, r=1, p=1, dklen=32)
