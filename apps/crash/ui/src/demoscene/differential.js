// DIFFERENTIAL, by the Slide Rule Film Unit: a computer film in the manner of the 1960s, for three hundred points
// and nothing else. Every point turns at its own rate, the second twice as fast as the first, the third three times;
// so they fan out into arms, and whenever the rates divide evenly the arms close into a figure. Four figures, one
// motion. Shot, as those films were, off the face of a tube onto black and white stock.

(function () {
  var N = 300, CARD = 4.5, FIGURE = 15, TURN = 6.2832;
  var NAMES = ['I  SPIRAL', 'II  COLUMN', 'III  RING', 'IV  FLOWER'];
  // how far each figure's motion runs in a second: the spiral reaches eight arms, the flower eight petals
  var RATES = [0.0096, 0.0022, 0.0029, 0.0058];
  var WHITE = [1, 1, 1], HOT = [1.7, 1.7, 1.7], GREY = [0.5, 0.5, 0.5], FAINT = [0.3, 0.3, 0.3];
  var t = 0, xs = new Float32Array(N), ys = new Float32Array(N), spot = [0, 0];

  /** Where point i stands in a figure when the motion has run to u. */
  function place(figure, i, u) {
    var f = i / N, a = TURN * i * u, r, b;
    if (figure === 0) { r = 0.1 + 0.78 * f; spot[0] = r * Math.cos(a); spot[1] = r * Math.sin(a); }
    else if (figure === 1) { spot[0] = (f - 0.5) * 2.7; spot[1] = 0.66 * Math.sin(a); }
    else if (figure === 2) { r = 0.58 + 0.27 * Math.cos(a); b = TURN * f; spot[0] = r * Math.cos(b); spot[1] = r * Math.sin(b); }
    else { r = 0.86 * Math.cos(a); b = TURN * f * 3; spot[0] = r * Math.cos(b); spot[1] = r * Math.sin(b); }
  }

  NoshiGPU.vector({
    title: 'Differential by the Slide Rule Film Unit', look: 'film', persist: 0.86, bloom: 0.8,
    frame: function (v, dt) {
      t = (t + Math.min(dt, 0.05)) % (CARD + FIGURE * 4);
      if (t < CARD) {
        // the title card, held and cut
        if (t > 0.4 && t < CARD - 0.4) {
          v.text('DIFFERENTIAL', 0, 0.02, 0.22, WHITE, 0.5, 0.0045);
          v.text('A FILM FOR 300 POINTS', 0, -0.2, 0.055, GREY, 0.5);
        }
        return;
      }
      var s = (t - CARD) % FIGURE, figure = Math.floor((t - CARD) / FIGURE);
      // the last two seconds fold this figure into the next one's rest
      var fold = Math.max(0, (s - (FIGURE - 2)) / 2);
      fold = fold * fold * (3 - 2 * fold);
      var u = RATES[figure] * s;
      for (var i = 0; i < N; i++) {
        place(figure, i, u);
        var x = spot[0], y = spot[1];
        if (fold > 0) {
          place((figure + 1) % 4, i, 0);
          x += (spot[0] - x) * fold;
          y += (spot[1] - y) * fold;
        }
        xs[i] = x;
        ys[i] = y;
        v.dot(x, y, HOT, 0.0052);
        // neighbours close enough are joined, so a figure that closes draws itself as a curve
        if (i && Math.abs(x - xs[i - 1]) + Math.abs(y - ys[i - 1]) < 0.09) v.line(xs[i - 1], ys[i - 1], x, y, FAINT, 0.002);
      }
      if (s < 3.2 && s > 0.3) v.text(NAMES[figure], -v.aspect + 0.09, -0.9, 0.04, GREY);
    },
  });
})();
