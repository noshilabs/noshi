// ni-wallet — the small CBOR subset inscriptions need (RFC 8949): unsigned and negative integers, byte strings,
// text strings, arrays, maps, booleans and null, all with definite lengths.
//
// It exists for ord's gallery properties (tag 17), which minicbor encodes as maps with integer keys, and for
// metadata (tag 5). Integers always take their shortest head, as minicbor writes them, so our bytes match ord's.
// Maps decode to Map (keys can be integers); plain objects encode as maps with text keys, in insertion order.

const MAJOR = { uint: 0, nint: 1, bytes: 2, text: 3, array: 4, map: 5, simple: 7 };
const U64_MAX = (1n << 64n) - 1n;
const utf8 = new TextEncoder();
const fromUtf8 = new TextDecoder('utf-8', { fatal: true });

function head(out, major, n) {
  const v = BigInt(n);
  if (v < 0n || v > U64_MAX) throw new RangeError(`CBOR: ${n} is out of range`);
  const m = major << 5;
  if (v < 24n) out.push(Uint8Array.of(m | Number(v)));
  else if (v < 0x100n) out.push(Uint8Array.of(m | 24, Number(v)));
  else if (v < 0x10000n) out.push(Uint8Array.of(m | 25, Number(v >> 8n), Number(v & 0xffn)));
  else {
    const wide = v >= 0x100000000n;
    const len = wide ? 8 : 4;
    const b = new Uint8Array(1 + len);
    b[0] = m | (wide ? 27 : 26);
    for (let i = 0; i < len; i++) b[len - i] = Number((v >> BigInt(8 * i)) & 0xffn);
    out.push(b);
  }
}

function write(out, value) {
  if (value === null) return out.push(Uint8Array.of(0xf6));
  if (value === true) return out.push(Uint8Array.of(0xf5));
  if (value === false) return out.push(Uint8Array.of(0xf4));
  if (typeof value === 'number' || typeof value === 'bigint') {
    if (typeof value === 'number' && !Number.isSafeInteger(value)) {
      throw new TypeError(`CBOR: only integers are supported, got ${value}`);
    }
    const v = BigInt(value);
    return v >= 0n ? head(out, MAJOR.uint, v) : head(out, MAJOR.nint, -1n - v);
  }
  if (typeof value === 'string') {
    const b = utf8.encode(value);
    head(out, MAJOR.text, b.length);
    return out.push(b);
  }
  if (value instanceof Uint8Array) {
    head(out, MAJOR.bytes, value.length);
    return out.push(value);
  }
  if (Array.isArray(value)) {
    head(out, MAJOR.array, value.length);
    for (const v of value) write(out, v);
    return;
  }
  if (value instanceof Map) {
    head(out, MAJOR.map, value.size);
    for (const [k, v] of value) {
      write(out, k);
      write(out, v);
    }
    return;
  }
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const entries = Object.entries(value);
    head(out, MAJOR.map, entries.length);
    for (const [k, v] of entries) {
      write(out, k);
      write(out, v);
    }
    return;
  }
  throw new TypeError(`CBOR: cannot encode ${value === undefined ? 'undefined' : typeof value}`);
}

/**
 * Encodes a value as CBOR.
 * @param {null|boolean|number|bigint|string|Uint8Array|Array|Map|object} value
 * @returns {Uint8Array}
 */
export function encode(value) {
  const parts = [];
  write(parts, value);
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

function reader(bytes) {
  let pos = 0;
  const need = (n) => {
    if (pos + n > bytes.length) throw new Error('CBOR: unexpected end of input');
  };
  const argument = (ai) => {
    if (ai < 24) return BigInt(ai);
    if (ai === 31) throw new Error('CBOR: indefinite lengths are not supported');
    if (ai > 27) throw new Error(`CBOR: reserved value ${ai}`);
    const len = 1 << (ai - 24);
    need(len);
    let v = 0n;
    for (let i = 0; i < len; i++) v = (v << 8n) | BigInt(bytes[pos++]);
    return v;
  };
  const length = (v) => {
    if (v > BigInt(bytes.length - pos)) throw new Error('CBOR: length runs past the end of input');
    return Number(v);
  };
  const int = (v) => (v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v);
  const item = (depth) => {
    if (depth > 64) throw new Error('CBOR: nested too deeply');
    need(1);
    const ib = bytes[pos++];
    const major = ib >> 5;
    const ai = ib & 31;
    if (major === MAJOR.simple) {
      if (ai === 20) return false;
      if (ai === 21) return true;
      if (ai === 22) return null;
      throw new Error(`CBOR: unsupported simple value or float (0x${ib.toString(16)})`);
    }
    if (major === 6) throw new Error('CBOR: tags are not supported');
    const v = argument(ai);
    switch (major) {
      case MAJOR.uint: return int(v);
      case MAJOR.nint: return int(-1n - v);
      case MAJOR.bytes: {
        const n = length(v);
        return bytes.slice(pos, (pos += n));
      }
      case MAJOR.text: {
        const n = length(v);
        return fromUtf8.decode(bytes.subarray(pos, (pos += n)));
      }
      case MAJOR.array: {
        const n = length(v); // every item takes at least one byte
        const out = [];
        for (let i = 0; i < n; i++) out.push(item(depth + 1));
        return out;
      }
      default: {
        const n = length(v);
        const out = new Map();
        for (let i = 0; i < n; i++) {
          const k = item(depth + 1);
          if (out.has(k)) throw new Error(`CBOR: duplicate map key ${String(k)}`);
          out.set(k, item(depth + 1));
        }
        return out;
      }
    }
  };
  return {
    item,
    get done() {
      return pos === bytes.length;
    },
  };
}

/**
 * Decodes one CBOR item; throws on trailing bytes, indefinite lengths, tags and floats.
 * Integers outside the safe range come back as bigint; maps come back as Map.
 * @param {Uint8Array} bytes
 * @returns {*}
 */
export function decode(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new TypeError('CBOR: expected a Uint8Array');
  const r = reader(bytes);
  const value = r.item(0);
  if (!r.done) throw new Error('CBOR: trailing bytes after the first item');
  return value;
}
