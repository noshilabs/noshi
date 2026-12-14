#!/usr/bin/env python3
"""Re-encode Bitcoin address and WIF literals in source files as their Litecoin equivalents.

Same payload, Litecoin prefix: bc/tb/bcrt -> ltc/tltc/rltc for bech32(m); base58 versions
0 -> 48, 5 -> 50, 196 -> 58 (111 stays); WIF 128 -> 176. Only strings with a valid checksum
are touched, so hex, sat names and other look-alikes are left alone.

Usage: ltcify.py [--dry-run] FILE...
"""
import hashlib
import re
import sys

CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"
BECH32M = 0x2BC830A3


def polymod(values):
    gen = [0x3B6A57B2, 0x26508E6D, 0x1EA119FA, 0x3D4233DD, 0x2A1462B3]
    chk = 1
    for v in values:
        b = chk >> 25
        chk = (chk & 0x1FFFFFF) << 5 ^ v
        for i in range(5):
            chk ^= gen[i] if ((b >> i) & 1) else 0
    return chk


def hrp_expand(hrp):
    return [ord(x) >> 5 for x in hrp] + [0] + [ord(x) & 31 for x in hrp]


def bech32_decode(s):
    lower = s.lower()
    if s != lower and s != s.upper():
        return None
    pos = lower.rfind("1")
    hrp, data = lower[:pos], lower[pos + 1 :]
    if any(c not in CHARSET for c in data) or len(data) < 6:
        return None
    values = [CHARSET.find(c) for c in data]
    const = polymod(hrp_expand(hrp) + values)
    if const not in (1, BECH32M):
        return None
    return hrp, values[:-6], const


def bech32_encode(hrp, values, const):
    poly = polymod(hrp_expand(hrp) + values + [0] * 6) ^ const
    checksum = [(poly >> 5 * (5 - i)) & 31 for i in range(6)]
    return hrp + "1" + "".join(CHARSET[v] for v in values + checksum)


B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"


def b58decode_check(s):
    n = 0
    for c in s:
        if c not in B58:
            return None
        n = n * 58 + B58.index(c)
    raw = n.to_bytes((n.bit_length() + 7) // 8, "big")
    raw = b"\0" * (len(s) - len(s.lstrip("1"))) + raw
    if len(raw) < 5:
        return None
    payload, check = raw[:-4], raw[-4:]
    if hashlib.sha256(hashlib.sha256(payload).digest()).digest()[:4] != check:
        return None
    return payload


def b58encode_check(payload):
    raw = payload + hashlib.sha256(hashlib.sha256(payload).digest()).digest()[:4]
    n = int.from_bytes(raw, "big")
    out = ""
    while n:
        n, r = divmod(n, 58)
        out = B58[r] + out
    return "1" * (len(raw) - len(raw.lstrip(b"\0"))) + out


HRPS = {"bc": "ltc", "tb": "tltc", "bcrt": "rltc"}
ADDRESS_VERSIONS = {0: 48, 5: 50, 196: 58}
WIF_VERSIONS = {128: 176}

BECH32_RE = re.compile(r"\b(?:bc|tb|bcrt|BC|TB|BCRT)1[02-9ac-hj-np-zAC-HJ-NP-Z]{6,90}\b")
BASE58_RE = re.compile(r"\b[1-9A-HJ-NP-Za-km-z]{25,52}\b")


def convert_bech32(match):
    s = match.group(0)
    decoded = bech32_decode(s)
    if decoded is None:
        return s
    hrp, values, const = decoded
    out = bech32_encode(HRPS[hrp], values, const)
    return out.upper() if s.isupper() else out


def convert_base58(match):
    s = match.group(0)
    payload = b58decode_check(s)
    if payload is None:
        return s
    version = payload[0]
    if len(payload) == 21 and version in ADDRESS_VERSIONS:
        return b58encode_check(bytes([ADDRESS_VERSIONS[version]]) + payload[1:])
    if len(payload) in (33, 34) and version in WIF_VERSIONS:
        return b58encode_check(bytes([WIF_VERSIONS[version]]) + payload[1:])
    return s


def main():
    args = sys.argv[1:]
    dry = "--dry-run" in args
    files = [a for a in args if a != "--dry-run"]
    total = 0
    for path in files:
        text = open(path, encoding="utf-8").read()
        new = BECH32_RE.sub(convert_bech32, text)
        new = BASE58_RE.sub(convert_base58, new)
        if new != text:
            changed = sum(1 for a, b in zip(text.split(), new.split()) if a != b)
            total += changed
            print(f"{path}: {changed}")
            if not dry:
                open(path, "w", encoding="utf-8").write(new)
    print(f"total: {total}")


if __name__ == "__main__":
    main()
