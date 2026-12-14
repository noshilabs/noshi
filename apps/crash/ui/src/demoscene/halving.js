// HALVING, by the Emission Office: every litecoin there will ever be, plotted by a pen. Each block pays its miner
// new coins; every 840,000 blocks (about four years) the payment halves, so the total climbs towards 84,000,000 and
// never reaches it. The curve is the total, the staircase the payment, and the mark is where the chain stood in
// November 2026.

(function () {
  var ERA = 840000, ERAS = 10, CAP = 84e6, NOW = 3210077, DRAW = 9, CYCLE = 17;
  var YEARS = ['2011', '2015', '2019', '2023', '2027', '2031', '2035', '2039', '2043', '2047'];
  var PAYS = ['50', '25', '12.5', '6.25', '3.125'];
  var INK = [0.75, 0.9, 1], PALE = [0.2, 0.27, 0.34], FAINT = [0.1, 0.13, 0.17], RED = [1.2, 0.3, 0.2], GREY = [0.45, 0.5, 0.55];
  var t = 0;

  /** The coins there are once `height` blocks are mined. */
  function total(height) {
    var sum = 0, pay = 50;
    for (; height > ERA; height -= ERA, pay /= 2) sum += ERA * pay;
    return sum + height * pay;
  }
  function spaced(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ' '); }

  NoshiGPU.vector({
    title: 'Halving by the Emission Office', persist: 0.5,
    frame: function (v, dt) {
      t = (t + Math.min(dt, 0.05)) % CYCLE;
      var wide = Math.min(v.aspect - 0.3, 1.45), low = -0.62, high = 0.52;
      function x(height) { return -wide + 2 * wide * height / (ERA * ERAS); }
      function y(coins) { return low + (high - low) * coins / CAP; }
      var pen = Math.min(1, t / DRAW) * ERA * ERAS, i;

      // the frame, and the line it never reaches
      v.line(-wide, low, wide, low, PALE);
      v.line(-wide, low, -wide, high + 0.08, PALE);
      for (i = 0; i < 60; i += 2) v.line(-wide + 2 * wide * i / 60, high, -wide + 2 * wide * (i + 1) / 60, high, PALE, 0.002);
      v.text('84 000 000', wide, high + 0.03, 0.04, GREY, 1);
      v.text('LITECOIN: ALL THERE WILL EVER BE', -wide, 0.82, 0.05, INK);

      // each halving, as the pen passes it: its year, and what a block pays from then
      for (i = 0; i < ERAS; i++) {
        if (pen < i * ERA) break;
        var at = x(i * ERA), pay = 50 / Math.pow(2, i), step = low + (high - low) * 0.5 * pay / 50;
        v.line(at, low, at, low - 0.025, PALE);
        v.text(YEARS[i], at, low - 0.075, 0.028, GREY, 0.5, 0.002);
        if (i) v.line(at, low, at, high, FAINT, 0.0016);
        // the staircase
        v.line(at, step, Math.min(x(pen), x((i + 1) * ERA)), step, PALE, 0.0022);
        if (i) v.line(at, low + (high - low) * pay / 50, at, step, PALE, 0.0022);
        if (i < PAYS.length) v.text(PAYS[i], at + 0.02, step + 0.02, 0.026, GREY, 0, 0.002);
      }
      // the curve: solid as far as the chain has come, dotted from there on
      var steps = 240;
      for (i = 0; i < steps; i++) {
        var a = ERA * ERAS * i / steps, b = ERA * ERAS * (i + 1) / steps;
        if (a >= pen) break;
        b = Math.min(b, pen);
        if (a < NOW || i % 2) v.line(x(a), y(total(a)), x(b), y(total(b)), a < NOW ? INK : PALE, a < NOW ? 0.0036 : 0.0024);
      }
      if (pen < ERA * ERAS) v.dot(x(pen), y(total(pen)), [1.6, 1.6, 1.6], 0.006);

      if (pen > NOW) {
        var nx = x(NOW), ny = y(total(NOW));
        if (Math.floor(t * 3) % 2) v.dot(nx, ny, RED, 0.009);
        v.line(nx, ny - 0.03, nx, low, RED, 0.0016);
        v.text('BLOCK ' + spaced(NOW), nx + 0.04, ny - 0.1, 0.034, RED);
        v.text(spaced(total(NOW)) + ' MINED', nx + 0.04, ny - 0.16, 0.034, RED);
        v.text((total(NOW) / CAP * 100).toFixed(1) + ' IN EVERY 100', nx + 0.04, ny - 0.22, 0.034, RED);
      }
      v.text('A BLOCK PAYS', -wide + 0.02, low + (high - low) * 0.5 + 0.07, 0.026, GREY, 0, 0.002);
    },
  });
})();
