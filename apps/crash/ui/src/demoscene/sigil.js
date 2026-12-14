// SIGILLUM, by the Saturn Lodge: a seal for every block. The old way to make a seal of a name was to turn it into
// numbers and trace them, in order, across a planet's magic square; Saturn's is the square of three, where every
// line adds to fifteen. Here the name is a hash (SHA-256 twice, each one the hash of the last), its digits brought
// down to one to nine. A ring opens the seal and a bar closes it.

(function () {
  var SQUARE = [4, 9, 2, 3, 5, 7, 8, 1, 6], EVERY = 9, TRACE = 4.5, TURN = 6.2832;
  var AMBER = [1.1, 0.5, 0.12], EMBER = [0.36, 0.13, 0.03], ASH = [0.2, 0.08, 0.02], BONE = [1.5, 1.35, 1.1];
  var t = EVERY, height = 3210077, sum = NoshiHash.twice(NoshiHash.text('sigillum')), digits = '', path = [], length = 0;

  /** The next block: its hash, and the points its digits visit on the square. */
  function next() {
    height++;
    sum = NoshiHash.twice(sum);
    digits = NoshiHash.hex(sum).toUpperCase();
    path = [];
    var i, was = 0;
    for (i = 0; i < digits.length && path.length < 22; i += 2) {
      var n = parseInt(digits[i], 16) % 9 + 1;
      if (n === was) continue;
      was = n;
      var cell = SQUARE.indexOf(n);
      path.push(0.21 * (cell % 3 - 1), 0.21 * (1 - Math.floor(cell / 3)));
    }
    length = 0;
    for (i = 2; i < path.length; i += 2) length += Math.hypot(path[i] - path[i - 2], path[i + 1] - path[i - 1]);
  }
  function ring(v, r, c, width) {
    for (var i = 0; i < 72; i++) {
      var a = TURN * i / 72, b = TURN * (i + 1) / 72;
      v.line(r * Math.cos(a), r * Math.sin(a), r * Math.cos(b), r * Math.sin(b), c, width);
    }
  }

  NoshiGPU.vector({
    title: 'Sigillum by the Saturn Lodge', persist: 0.6,
    frame: function (v, dt) {
      t += Math.min(dt, 0.05);
      if (t >= EVERY) { t = 0; next(); }
      var i, a, b;
      // the circle, the hash written round it, and the star of the seven planets turning inside
      ring(v, 0.9, AMBER);
      ring(v, 0.75, AMBER, 0.0022);
      ring(v, 0.47, EMBER, 0.0022);
      for (i = 0; i < 48; i++) {
        a = TURN * i / 48 + v.time * 0.05;
        v.text(digits[i], 0.825 * Math.cos(a) - 0.014, 0.825 * Math.sin(a) - 0.022, 0.044, t < 0.6 ? BONE : AMBER);
      }
      for (i = 0; i < 7; i++) {
        a = TURN * i / 7 - v.time * 0.08 + 1.5708;
        b = a + TURN * 3 / 7;
        v.line(0.75 * Math.cos(a), 0.75 * Math.sin(a), 0.75 * Math.cos(b), 0.75 * Math.sin(b), EMBER, 0.0022);
        v.poly([0, 0.03, 0.026, -0.015, -0.026, -0.015], 0.75 * Math.cos(a), 0.75 * Math.sin(a), a - 1.5708, 1, AMBER);
      }
      // Saturn's square
      for (i = 0; i < 9; i++) v.text(SQUARE[i], 0.21 * (i % 3 - 1) - 0.015, 0.21 * (1 - Math.floor(i / 3)) - 0.027, 0.054, ASH);
      v.poly([-0.33, -0.33, 0.33, -0.33, 0.33, 0.33, -0.33, 0.33], 0, 0, 0, 1, ASH, false, 0.002);

      // the seal: traced, held, and let go
      var reach = Math.min(1, t / TRACE) * length, gone = 0, lit = t > EVERY - 1.2 ? EMBER : BONE;
      for (i = 0; i < 12; i++) {
        a = TURN * i / 12; b = TURN * (i + 1) / 12;
        v.line(path[0] + 0.028 * Math.cos(a), path[1] + 0.028 * Math.sin(a), path[0] + 0.028 * Math.cos(b), path[1] + 0.028 * Math.sin(b), lit);
      }
      for (i = 2; i < path.length && gone < reach; i += 2) {
        var dx = path[i] - path[i - 2], dy = path[i + 1] - path[i - 1], len = Math.hypot(dx, dy), part = Math.min(1, (reach - gone) / len);
        v.line(path[i - 2], path[i - 1], path[i - 2] + dx * part, path[i - 1] + dy * part, lit, 0.004);
        gone += len;
        // the bar across its end
        if (i === path.length - 2 && part === 1) v.line(path[i] - dy / len * 0.04, path[i + 1] + dx / len * 0.04, path[i] + dy / len * 0.04, path[i + 1] - dx / len * 0.04, lit, 0.004);
      }
      v.text('BLOCK ' + height, -v.aspect + 0.08, -0.92, 0.036, AMBER);
    },
  });
})();
