// noshi-hash.js: SHA-256 for the sites that show their sums, as a second library sites share by recursion: one
// inscription, named in the tree of every site that hashes. Nothing here is typed in: the constants are worked out
// as the standard defines them, from the square and cube roots of the first primes.
//
//   NoshiHash.hex(NoshiHash.twice(NoshiHash.bytes('0100…')), true)    a block's id from its header

(function () {
  'use strict';

  var K = [], START = [];
  for (var n = 2; K.length < 64; n++) {
    var prime = true;
    for (var d = 2; d * d <= n; d++) if (n % d === 0) { prime = false; break; }
    if (!prime) continue;
    if (START.length < 8) START.push((Math.sqrt(n) % 1) * 4294967296 | 0);
    K.push((Math.cbrt(n) % 1) * 4294967296 | 0);
  }
  function rotr(x, by) { return (x >>> by) | (x << (32 - by)); }

  /** SHA-256 of bytes (an array or a Uint8Array): 32 bytes. */
  function sha256(bytes) {
    var padded = new Uint8Array(((bytes.length + 72) >> 6) << 6), view = new DataView(padded.buffer);
    var h = START.slice(), w = new Int32Array(64), i;
    padded.set(bytes);
    padded[bytes.length] = 0x80;
    view.setUint32(padded.length - 4, bytes.length * 8);
    for (var at = 0; at < padded.length; at += 64) {
      for (i = 0; i < 16; i++) w[i] = view.getInt32(at + i * 4);
      for (i = 16; i < 64; i++) {
        var x = w[i - 15], y = w[i - 2];
        w[i] = (w[i - 16] + (rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3)) + w[i - 7] + (rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10))) | 0;
      }
      var a = h[0], b = h[1], c = h[2], e = h[3], f = h[4], g = h[5], j = h[6], k = h[7];
      for (i = 0; i < 64; i++) {
        var one = (k + (rotr(f, 6) ^ rotr(f, 11) ^ rotr(f, 25)) + ((f & g) ^ (~f & j)) + K[i] + w[i]) | 0;
        var two = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        k = j; j = g; g = f; f = (e + one) | 0; e = c; c = b; b = a; a = (one + two) | 0;
      }
      h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + e) | 0;
      h[4] = (h[4] + f) | 0; h[5] = (h[5] + g) | 0; h[6] = (h[6] + j) | 0; h[7] = (h[7] + k) | 0;
    }
    var out = new Uint8Array(32), to = new DataView(out.buffer);
    for (i = 0; i < 8; i++) to.setInt32(i * 4, h[i]);
    return out;
  }

  // CrashHash is its old name, kept so that a page made with it works as it did (noshi-gpu.js says why)
  window.NoshiHash = window.CrashHash = {
    sha256: sha256,
    /** SHA-256 of the SHA-256: what a chain calls a hash. */
    twice: function (bytes) { return sha256(sha256(bytes)); },
    /** Bytes as hex; `backwards` as a chain prints an id, last byte first. */
    hex: function (bytes, backwards) {
      var s = '';
      for (var i = 0; i < bytes.length; i++) {
        var pair = (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
        s = backwards ? pair + s : s + pair;
      }
      return s;
    },
    /** Hex as bytes. */
    bytes: function (hex) {
      var out = new Uint8Array(hex.length >> 1);
      for (var i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
      return out;
    },
    /** Text as bytes (ASCII). */
    text: function (s) {
      var out = new Uint8Array(s.length);
      for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 255;
      return out;
    },
  };
})();
