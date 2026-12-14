// HASHWELL, by Nonce Brothers: sixteen lanes run down a well, and things climb them. Hold the rim: go round it, and
// fire down the lane you stand over. Hashes hop from lane to lane as they climb, and at the top they come round the
// rim for you; darts come straight up, fast. Clear a well and you fall through it into the next, a different shape.
// Until a key is pressed it plays itself.
//
//   left, right: round the rim      space: fire      (A and D work too)

(function () {
  var N = 16;
  var WELLS = [[0.25, 0.45, 1], [0.75, 0.25, 1], [0.1, 0.8, 0.9], [1, 0.45, 0.1], [1, 0.3, 0.7]];
  var GOLD = [1, 0.85, 0.2], GREEN = [0.3, 1, 0.4], MOSS = [0.12, 0.45, 0.2], RED = [1, 0.25, 0.3], WHITE = [1, 1, 1];
  var TURRET = [-0.03, 0.035, -0.03, -0.01, 0.03, -0.01, 0.03, 0.035];
  var A = 1.6, t = 0, demo = true, rim = null, level, score, best = 0, lives, lane, pos, step, cool, shots, foes, bits;
  var left, next, warp, dug, gone, over, zoom = 1, glow = 1;
  var p = [0, 0], q = [0, 0];

  function across(d, half) { return d - 2 * half * Math.round(d / (2 * half)); }
  function around(k) { return ((k % N) + N) % N; }

  /** The well's rim for this level: a lens, three sides, a star, a clover, a ring, and round again. */
  function dig() {
    var kind = (level - 1) % 5;
    rim = [];
    for (var k = 0; k < N; k++) {
      var a = Math.PI / 2 - (k / N) * 6.2832;
      var r = kind === 1 ? 0.66 * (1 + 0.2 * Math.sin(3 * a)) : kind === 2 ? (k % 2 ? 0.54 : 0.84) : kind === 3 ? 0.62 + 0.2 * Math.cos(4 * a) : 0.76;
      rim.push([r * Math.cos(a) * (kind ? 1 : 1.32), r * Math.sin(a) * (kind ? 1 : 0.84)]);
    }
  }
  /** The point f lanes round the rim and z up the well (0 its bottom, 1 its rim), into `out`. */
  function at(f, z, out) {
    f = ((f % N) + N) % N;
    var i = Math.floor(f), u = f - i, a = rim[i], b = rim[(i + 1) % N];
    // past the rim it stands up out of the well
    var s = z > 1 ? z : 1 / (1 + 6 * (1 - z));
    out[0] = (a[0] + (b[0] - a[0]) * u) * s * zoom;
    out[1] = ((a[1] + (b[1] - a[1]) * u) * s - 0.1 * (1 - s)) * zoom;
    return out;
  }
  function fill() { left = 6 + level * 2; next = 1; }
  function begin(self) {
    demo = self; level = 1; score = 0; lives = 3; lane = 0; pos = 0; step = 0; cool = 0; warp = 0; gone = 0; over = 0;
    zoom = glow = 1;
    shots = []; foes = []; bits = [];
    dig();
    fill();
  }
  function burst(x, y, c, count) {
    for (var i = 0; i < count; i++) {
      var a = Math.random() * 6.2832, s = 0.12 + Math.random() * 0.4;
      bits.push({ x: x, y: y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, a: Math.random() * 6, spin: (Math.random() - 0.5) * 9, len: 0.01 + Math.random() * 0.025, life: 0.4 + Math.random() * 0.5, c: c });
    }
  }
  function lose() {
    at(lane + 0.5, 1, p);
    burst(p[0], p[1], GOLD, 18);
    gone = 1.5;
    lives--;
    // what was in the well goes back to the bottom of it
    left += foes.length;
    foes = [];
    shots = [];
  }

  function frame(v, dt) {
    dt = Math.min(dt, 0.05);
    t += dt;
    A = v.aspect;
    if (!rim) begin(true);
    if (demo && v.tap()) begin(false);
    var i, j, f, s, b, well = WELLS[(level - 1) % 5];

    // the controls: the player's, or the rim's own
    var dir = 0, fire = false;
    if (demo) {
      var aim = null;
      for (i = 0; i < foes.length; i++) if (!aim || foes[i].z > aim.z) aim = foes[i];
      if (aim) {
        var away = across(around(Math.round(aim.f)) - lane, N / 2);
        dir = away > 0 ? 1 : away < 0 ? -1 : 0;
        fire = Math.abs(away) <= 1;
      }
    } else {
      dir = (v.down('ArrowRight') || v.down('KeyD') ? 1 : 0) - (v.down('ArrowLeft') || v.down('KeyA') ? 1 : 0);
      fire = v.down('Space');
    }

    if (warp) {
      // through the bottom of this well, and the next one opens
      warp += dt;
      var w = warp / 1.7;
      if (w < 0.55) { zoom = 1 + Math.pow(w / 0.55, 2) * 9; glow = 1 - w / 0.55; }
      else {
        if (!dug) { level++; dug = true; dig(); well = WELLS[(level - 1) % 5]; }
        var u = Math.min(1, (w - 0.55) / 0.45);
        zoom = 0.1 + 0.9 * u * (2 - u);
        glow = u;
      }
      if (w >= 1) { warp = 0; zoom = glow = 1; fill(); }
    } else if (gone > 0) {
      gone -= dt;
      if (gone <= 0 && lives <= 0 && !over) { over = 3.5; gone = 9; }
    } else {
      step -= dt;
      if (!dir) step = 0;
      else if (step <= 0) { lane = around(lane + dir); step = demo ? 0.11 : 0.075; }
      cool -= dt;
      if (fire && cool <= 0 && shots.length < 6) { shots.push({ lane: lane, z: 0.98 }); cool = 0.11; }

      // more come up from the bottom
      next -= dt;
      if (left > 0 && next <= 0) {
        var dart = Math.random() < Math.min(0.12 + level * 0.04, 0.4);
        foes.push({ f: Math.floor(Math.random() * N), z: 0, dart: dart, hop: 0, to: 0, wait: 0.6 + Math.random(), grip: 0 });
        left--;
        next = Math.max(0.45, 1.7 - level * 0.12) * (0.6 + Math.random() * 0.8);
      }
      for (i = foes.length - 1; i >= 0; i--) {
        f = foes[i];
        if (f.dart) {
          f.z += (0.3 + level * 0.02) * dt;
          if (f.z >= 1) {
            foes.splice(i, 1);
            if (around(f.f) === lane) { lose(); break; }
          }
          continue;
        }
        var top = f.z >= 1;
        f.z = Math.min(1, f.z + (0.11 + level * 0.012) * dt);
        if (f.hop) {
          // part way between two lanes
          f.hop -= dt / (top ? 0.26 : 0.32);
          if (f.hop <= 0) { f.hop = 0; f.f = around(f.to); f.wait = top ? 0.1 : 0.7 + Math.random() * 1.2; }
          else f.f = f.to - f.dir * f.hop;
        } else if (top && around(f.f) === lane) {
          // on the rim, in the player's lane: a moment, and it has them
          f.grip += dt;
          if (f.grip > 0.3) { lose(); break; }
        } else {
          f.grip = 0;
          f.wait -= dt;
          if (f.wait <= 0) {
            f.dir = top ? (across(lane - f.f, N / 2) > 0 ? 1 : -1) : Math.random() < 0.5 ? 1 : -1;
            f.to = f.f + f.dir;
            f.hop = 1;
          }
        }
      }
      for (i = shots.length - 1; i >= 0; i--) {
        s = shots[i];
        s.z -= 2.4 * dt;
        var hit = -1;
        for (j = 0; j < foes.length && hit < 0; j++) if (around(Math.round(foes[j].f)) === s.lane && Math.abs(foes[j].z - s.z) < 0.07) hit = j;
        if (hit >= 0) {
          f = foes[hit];
          at(f.f + 0.5, f.z, p);
          burst(p[0], p[1], f.dart ? RED : GREEN, 8);
          score += f.dart ? 150 : 50;
          if (!demo) best = Math.max(best, score);
          foes.splice(hit, 1);
        }
        if (hit >= 0 || s.z <= 0) shots.splice(i, 1);
      }
      if (!left && !foes.length && gone <= 0) { warp = 0.0001; dug = false; shots = []; score += 500; }
    }
    if (over > 0) {
      over -= dt;
      if (over <= 0) begin(true);
    }
    pos = around(pos + across(lane - pos, N / 2) * Math.min(1, dt * 28));
    for (i = bits.length - 1; i >= 0; i--) {
      b = bits[i];
      b.x += b.vx * dt; b.y += b.vy * dt; b.a += b.spin * dt; b.life -= dt;
      if (b.life <= 0) bits.splice(i, 1);
    }

    // the well: its rim, its bottom, and the lanes between; the player's lane is lit
    var bright = [well[0] * glow, well[1] * glow, well[2] * glow];
    var dim = [well[0] * 0.38 * glow, well[1] * 0.38 * glow, well[2] * 0.38 * glow];
    var lit = [GOLD[0] * glow, GOLD[1] * glow, GOLD[2] * glow];
    for (i = 0; i < N; i++) {
      at(i, 1, p); at(i + 1, 1, q);
      v.line(p[0], p[1], q[0], q[1], bright);
      at(i, 0, q);
      var mine = !warp && gone <= 0 && (i === lane || i === around(lane + 1));
      v.line(p[0], p[1], q[0], q[1], mine ? lit : dim);
      at(i + 1, 0, p);
      v.line(q[0], q[1], p[0], p[1], dim);
    }
    for (i = 0; i < foes.length; i++) {
      f = foes[i];
      // a lane's width and its depth, where the thing is
      at(f.f, f.z, p); at(f.f + 1, f.z, q);
      var cx = (p[0] + q[0]) / 2, cy = (p[1] + q[1]) / 2, tx = (q[0] - p[0]) / 2, ty = (q[1] - p[1]) / 2;
      var nx = -ty * 0.8, ny = tx * 0.8;
      if (f.dart) {
        v.line(cx + tx * 0.5, cy + ty * 0.5, cx + nx, cy + ny, RED);
        v.line(cx + nx, cy + ny, cx - tx * 0.5, cy - ty * 0.5, RED);
        v.line(cx - tx * 0.5, cy - ty * 0.5, cx - nx, cy - ny, RED);
        v.line(cx - nx, cy - ny, cx + tx * 0.5, cy + ty * 0.5, RED);
      } else {
        for (j = -1; j <= 1; j += 2) {
          v.line(cx + tx * 0.3 * j - nx * 0.8, cy + ty * 0.3 * j - ny * 0.8, cx + tx * 0.3 * j + nx * 0.8, cy + ty * 0.3 * j + ny * 0.8, GREEN);
          v.line(cx + nx * 0.3 * j - tx * 0.7, cy + ny * 0.3 * j - ty * 0.7, cx + nx * 0.3 * j + tx * 0.7, cy + ny * 0.3 * j + ty * 0.7, GREEN);
        }
      }
    }
    for (i = 0; i < shots.length; i++) {
      at(shots[i].lane + 0.5, shots[i].z, p); at(shots[i].lane + 0.5, shots[i].z + 0.05, q);
      v.line(p[0], p[1], q[0], q[1], WHITE);
    }
    if (!warp && gone <= 0) {
      // the turret: a bracket across the lane, its barrel down the well
      at(pos + 0.14, 1.07, p); at(pos + 0.14, 0.99, q);
      v.line(p[0], p[1], q[0], q[1], GOLD, 0.0036);
      at(pos + 0.86, 0.99, p);
      v.line(q[0], q[1], p[0], p[1], GOLD, 0.0036);
      at(pos + 0.86, 1.07, q);
      v.line(p[0], p[1], q[0], q[1], GOLD, 0.0036);
      at(pos + 0.5, 0.99, p); at(pos + 0.5, 0.93, q);
      v.line(p[0], p[1], q[0], q[1], GOLD, 0.0036);
    }
    for (i = 0; i < bits.length; i++) {
      b = bits[i];
      var m = Math.min(1, b.life * 2.5), ex = Math.cos(b.a) * b.len, ey = Math.sin(b.a) * b.len;
      v.line(b.x - ex, b.y - ey, b.x + ex, b.y + ey, [b.c[0] * m, b.c[1] * m, b.c[2] * m]);
    }

    v.text(score, -A + 0.08, 0.86, 0.065, GREEN);
    v.text('WELL ' + level, A - 0.08, 0.88, 0.04, MOSS, 1);
    for (i = 0; i < lives; i++) v.poly(TURRET, -A + 0.11 + i * 0.09, -0.92, 0, 1, GOLD, true);
    if (over > 0 && !demo) v.text('GAME OVER', 0, -0.06, 0.15, RED, 0.5);
    if (demo) {
      v.text('HASHWELL', 0, 0.865, 0.085, WHITE, 0.5, 0.0034);
      if (Math.floor(t * 1.6) % 2) v.text('PRESS ANY KEY', 0, -0.945, 0.045, GREEN, 0.5);
      v.text('ARROWS GO ROUND THE RIM - SPACE FIRES', A - 0.08, -0.93, 0.03, MOSS, 1);
      if (best) v.text('BEST ' + best, -A + 0.08, 0.77, 0.035, MOSS);
    }
  }

  NoshiGPU.vector({ title: 'Hashwell by Nonce Brothers', persist: 0.7, frame: frame });
})();
