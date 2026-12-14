// WARD, by the Candle Guild: a candle in a chalk circle, and things coming in out of the dark from every side. An
// arc of the circle is warded: turn it to meet them. What meets the ward is sent back; what crosses the bare chalk
// puts out one of three flames. The ward narrows as the night goes on. Until a key is pressed it plays itself.
//
//   left, right: turn the ward      space: throw it to the far side      (A and D work too)

(function () {
  var R = 0.34, TURN = 6.2832;
  var CHALK = [0.3, 0.3, 0.34], WARD = [1.4, 1.2, 0.7], FLAME = [1.3, 0.6, 0.15], BONE = [0.9, 0.9, 1], VIOLET = [0.7, 0.35, 1.2];
  var RED = [1, 0.25, 0.2], DIM = [0.35, 0.3, 0.2], WHITE = [1, 1, 1];
  var SHAPES = [[0, 1, 0.87, -0.5, -0.87, -0.5], [0, 1, 0.6, 0, 0, -1, -0.6, 0], [-0.7, -0.7, 0.7, 0.7, 0, 0, -0.7, 0.7, 0.7, -0.7, 0, 0]];
  var t = 0, demo = true, ward, things, bits, score, best = 0, flames, over, due;

  function begin(self) { demo = self; ward = 1.5708; things = []; bits = []; score = 0; flames = 3; over = 0; due = 1; }
  function half() { return Math.max(0.24, 0.55 - score * 0.008); }
  /** The shorter way round from one angle to another. */
  function round(a) { return a - TURN * Math.round(a / TURN); }
  function burst(x, y, c, count) {
    for (var i = 0; i < count; i++) {
      var a = Math.random() * TURN, s = 0.2 + Math.random() * 0.5;
      bits.push({ x: x, y: y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0.4 + Math.random() * 0.5, c: c });
    }
  }

  function frame(v, dt) {
    dt = Math.min(dt, 0.05);
    t += dt;
    if (!things) begin(true);
    if (demo && v.tap()) begin(false);
    var i, o, far = Math.hypot(v.aspect, 1) + 0.1;

    // the hand on the ward: the player's, or its own, turning to whatever arrives first
    var turn = 0;
    if (demo) {
      var first = null;
      for (i = 0; i < things.length; i++) if (!first || things[i].r / things[i].speed < first.r / first.speed) first = things[i];
      if (first) {
        var off = round(first.a + first.spin * (first.r - R) / first.speed - ward);
        if (Math.abs(off) > 2.6) ward += Math.PI;
        else turn = off > 0.05 ? 1 : off < -0.05 ? -1 : 0;
      }
    } else if (!over) {
      turn = (v.down('ArrowLeft') || v.down('KeyA') ? 1 : 0) - (v.down('ArrowRight') || v.down('KeyD') ? 1 : 0);
      if (v.tap('Space')) ward += Math.PI;
    }
    ward += turn * 3.4 * dt;

    if (!over) {
      due -= dt;
      if (due <= 0) {
        due = Math.max(0.45, 1.5 - score * 0.02) * (0.6 + Math.random() * 0.8);
        var kind = score > 8 && Math.random() < 0.35 ? 2 : Math.random() < 0.5 ? 1 : 0;
        things.push({ a: Math.random() * TURN, r: far, speed: 0.26 + Math.random() * 0.12 + score * 0.004, spin: kind === 2 ? (Math.random() < 0.5 ? 0.9 : -0.9) : 0, kind: kind });
      }
    }
    for (i = things.length - 1; i >= 0; i--) {
      o = things[i];
      var was = o.r;
      o.r -= o.speed * dt;
      o.a += o.spin * dt;
      if (was > R && o.r <= R) {
        if (Math.abs(round(o.a - ward)) < half() + 0.04) {
          burst(R * Math.cos(o.a), R * Math.sin(o.a), WARD, 10);
          things.splice(i, 1);
          score++;
          if (!demo) best = Math.max(best, score);
          continue;
        }
      }
      if (o.r <= 0.05) {
        burst(0, 0, FLAME, 16);
        things.splice(i, 1);
        if (!over && --flames <= 0) { over = demo ? 1.5 : 3.5; things = []; break; }
      }
    }
    if (over > 0) {
      over -= dt;
      if (over <= 0) begin(true);
    }
    for (i = bits.length - 1; i >= 0; i--) {
      o = bits[i];
      o.x += o.vx * dt; o.y += o.vy * dt; o.life -= dt;
      if (o.life <= 0) bits.splice(i, 1);
    }

    // the picture: the chalk, the ward on it, the candle, and what's coming
    var a, b, w = half();
    for (i = 0; i < 60; i += 2) {
      a = TURN * i / 60; b = TURN * (i + 1) / 60;
      v.line(R * Math.cos(a), R * Math.sin(a), R * Math.cos(b), R * Math.sin(b), CHALK, 0.002);
    }
    for (i = 0; i < 12; i++) {
      a = TURN * i / 12 + t * 0.02;
      v.line(0.93 * Math.cos(a), 0.93 * Math.sin(a), 0.97 * Math.cos(a), 0.97 * Math.sin(a), CHALK, 0.002);
    }
    for (i = 0; i < 14; i++) {
      a = ward - w + 2 * w * i / 14; b = ward - w + 2 * w * (i + 1) / 14;
      v.line(R * Math.cos(a), R * Math.sin(a), R * Math.cos(b), R * Math.sin(b), WARD, 0.0048);
    }
    if (flames > 0) {
      var lean = 0.012 * Math.sin(t * 9) + 0.008 * Math.sin(t * 23);
      v.poly([0.022, 0, 0.014, 0.03, lean, 0.075 + 0.01 * Math.sin(t * 17), -0.014, 0.03, -0.022, 0], 0, -0.02, 0, 1, FLAME);
    }
    v.line(0, -0.02, 0, -0.07, DIM, 0.006);
    for (i = 0; i < things.length; i++) {
      o = things[i];
      v.poly(SHAPES[o.kind], o.r * Math.cos(o.a), o.r * Math.sin(o.a), t * (o.kind + 1) + i, 0.036, o.kind === 2 ? VIOLET : BONE);
    }
    for (i = 0; i < bits.length; i++) {
      o = bits[i];
      var m = Math.min(1, o.life * 2.5);
      v.dot(o.x, o.y, [o.c[0] * m, o.c[1] * m, o.c[2] * m], 0.004);
    }

    v.text(score, -v.aspect + 0.08, 0.86, 0.065, WARD);
    for (i = 0; i < flames; i++) v.poly([0.02, 0, 0, 0.06, -0.02, 0], v.aspect - 0.1 - i * 0.07, 0.86, 0, 1, FLAME);
    if (over > 0 && !demo) v.text('THE CANDLE IS OUT', 0, 0.5, 0.1, RED, 0.5, 0.0036);
    if (demo) {
      v.text('WARD', 0, 0.55, 0.2, WHITE, 0.5, 0.004);
      if (Math.floor(t * 1.6) % 2) v.text('PRESS ANY KEY', 0, -0.62, 0.055, WARD, 0.5);
      v.text('ARROWS TURN THE WARD - SPACE THROWS IT ACROSS', 0, -0.76, 0.032, DIM, 0.5);
      if (best) v.text('BEST ' + best, v.aspect - 0.08, -0.93, 0.035, DIM, 1);
    }
  }

  NoshiGPU.vector({ title: 'Ward by the Candle Guild', persist: 0.66, frame: frame });
})();
