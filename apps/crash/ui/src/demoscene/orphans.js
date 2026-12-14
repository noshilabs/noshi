// ORPHANS, by Reorg: a ship adrift among orphan blocks, the ones the chain left behind. Hit one and it breaks in two;
// the smallest are gone for good. The field wraps at every edge. Until a key is pressed it plays itself.
//
//   left, right: turn      up: thrust      space: fire      (A, D and W work too)

(function () {
  var SHIP = [0.054, 0.026, -0.016, 0.026, -0.046, 0, -0.016, -0.026, 0.054, -0.026];
  var FLAME = [-0.034, 0.012, -0.08, 0, -0.034, -0.012];
  var SIZE = [0, 0.05, 0.088, 0.145], WORTH = [0, 100, 50, 20];
  var EDGES = [0, 1, 1, 3, 3, 2, 2, 0, 4, 5, 5, 7, 7, 6, 6, 4, 0, 4, 1, 5, 2, 6, 3, 7];
  var TINTS = [null, [1, 0.9, 0.45], [1, 0.72, 0.2], [1, 0.5, 0.08]];
  var ICE = [0.5, 0.85, 1], WHITE = [1, 1, 1], GREEN = [0.3, 1, 0.45], MOSS = [0.12, 0.45, 0.2], RED = [1, 0.25, 0.2];
  var A = 1.6, t = 0, demo = true, ship, shots, cubes, bits, score, best = 0, lives, wave, lull, cool, over;
  var px = [], py = [];

  /** The shorter way from one place to another on a field that wraps every 2 × half. */
  function across(d, half) { return d - 2 * half * Math.round(d / (2 * half)); }
  function apart(a, b) { return Math.hypot(across(b.x - a.x, A), across(b.y - a.y, 1)); }
  function wrap(o, edge) {
    if (o.x > A + edge) o.x -= 2 * (A + edge); else if (o.x < -A - edge) o.x += 2 * (A + edge);
    if (o.y > 1 + edge) o.y -= 2 * (1 + edge); else if (o.y < -1 - edge) o.y += 2 * (1 + edge);
  }

  function begin(self) {
    demo = self; score = 0; lives = 3; wave = 0; over = 0; lull = 0; shots = []; cubes = []; bits = [];
    launch();
    field();
  }
  function launch() { ship = { x: 0, y: 0, vx: 0, vy: 0, a: Math.PI / 2, safe: 2.5, gone: 0, burn: false }; cool = 0; }
  function cube(x, y, size, heading) {
    var speed = (0.07 + Math.random() * 0.09) * (4.4 - size) * 0.75 + wave * 0.008;
    cubes.push({
      x: x, y: y, size: size, vx: Math.cos(heading) * speed, vy: Math.sin(heading) * speed,
      a: Math.random() * 6, b: Math.random() * 6, ra: (Math.random() - 0.5) * 2.4, rb: (Math.random() - 0.5) * 2.4,
    });
  }
  /** A new wave comes in over the edges. */
  function field() {
    wave++;
    ship.safe = Math.max(ship.safe, 1.5);
    for (var i = 0; i < Math.min(3 + wave, 9); i++) {
      if (Math.random() < 0.5) cube(A + SIZE[3], Math.random() * 2 - 1, 3, Math.random() * 6.2832);
      else cube((Math.random() * 2 - 1) * A, 1 + SIZE[3], 3, Math.random() * 6.2832);
    }
  }
  function burst(x, y, c, count, speed) {
    for (var i = 0; i < count; i++) {
      var a = Math.random() * 6.2832, s = speed * (0.3 + Math.random());
      bits.push({ x: x, y: y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, a: Math.random() * 6, spin: (Math.random() - 0.5) * 9, len: 0.012 + Math.random() * 0.03, life: 0.5 + Math.random() * 0.7, c: c });
    }
  }
  function split(c) {
    score += WORTH[c.size];
    if (!demo) best = Math.max(best, score);
    burst(c.x, c.y, TINTS[c.size], 5 + c.size * 3, 0.35);
    cubes.splice(cubes.indexOf(c), 1);
    if (c.size > 1) {
      var heading = Math.atan2(c.vy, c.vx);
      cube(c.x, c.y, c.size - 1, heading + 0.4 + Math.random() * 0.7);
      cube(c.x, c.y, c.size - 1, heading - 0.4 - Math.random() * 0.7);
    }
    if (!cubes.length) lull = 1.6;
  }

  function frame(v, dt) {
    dt = Math.min(dt, 0.05);
    t += dt;
    A = v.aspect;
    if (!ship) begin(true);
    if (demo && v.tap()) begin(false);
    var i, j, c, s, b;

    // the controls: the player's, or the ship's own
    var turn = 0, thrust = false, fire = false;
    if (demo) {
      var aim = null, near = 9;
      for (i = 0; i < cubes.length; i++) {
        var d = apart(ship, cubes[i]) - SIZE[cubes[i].size];
        if (d < near) { near = d; aim = cubes[i]; }
      }
      if (aim) {
        // where it will be when a shot gets there
        var lead = near / 1.5;
        var want = Math.atan2(across(aim.y + aim.vy * lead - ship.y, 1), across(aim.x + aim.vx * lead - ship.x, A));
        var off = across(want - ship.a, Math.PI);
        turn = off > 0.04 ? 1 : off < -0.04 ? -1 : 0;
        fire = Math.abs(off) < 0.1;
        thrust = near > 0.75 && Math.abs(off) < 0.4 && Math.hypot(ship.vx, ship.vy) < 0.3;
      }
    } else {
      turn = (v.down('ArrowLeft') || v.down('KeyA') ? 1 : 0) - (v.down('ArrowRight') || v.down('KeyD') ? 1 : 0);
      thrust = v.down('ArrowUp') || v.down('KeyW');
      fire = v.down('Space');
    }

    if (ship.gone > 0) {
      ship.gone -= dt;
      if (ship.gone <= 0) {
        if (lives > 0) launch();
        else if (!over) { over = 3.5; ship.gone = 9; }
      }
    } else {
      var cos = Math.cos(ship.a), sin = Math.sin(ship.a);
      ship.a += turn * 3.9 * dt;
      ship.burn = thrust;
      if (thrust) { ship.vx += cos * 1.15 * dt; ship.vy += sin * 1.15 * dt; }
      var drag = Math.pow(0.6, dt);
      ship.vx *= drag; ship.vy *= drag;
      ship.x += ship.vx * dt; ship.y += ship.vy * dt;
      wrap(ship, 0);
      ship.safe -= dt;
      cool -= dt;
      if (fire && cool <= 0 && shots.length < 5) {
        shots.push({ x: ship.x + cos * 0.05, y: ship.y + sin * 0.05, vx: ship.vx + cos * 1.5, vy: ship.vy + sin * 1.5, life: 0.95 });
        cool = 0.17;
      }
    }
    if (over > 0) {
      over -= dt;
      if (over <= 0) begin(true);
    }
    if (lull > 0) {
      lull -= dt;
      if (lull <= 0 && !cubes.length) field();
    }

    for (i = shots.length - 1; i >= 0; i--) {
      s = shots[i];
      s.x += s.vx * dt; s.y += s.vy * dt; s.life -= dt;
      wrap(s, 0);
      var hit = null;
      for (j = 0; j < cubes.length && !hit; j++) if (apart(s, cubes[j]) < SIZE[cubes[j].size] * 0.9) hit = cubes[j];
      if (hit) split(hit);
      if (hit || s.life <= 0) shots.splice(i, 1);
    }
    for (i = cubes.length - 1; i >= 0; i--) {
      c = cubes[i];
      c.x += c.vx * dt; c.y += c.vy * dt; c.a += c.ra * dt; c.b += c.rb * dt;
      wrap(c, SIZE[c.size]);
      if (ship.gone <= 0 && ship.safe <= 0 && apart(ship, c) < SIZE[c.size] * 0.75 + 0.03) {
        burst(ship.x, ship.y, ICE, 14, 0.5);
        ship.gone = 1.7;
        lives--;
      }
    }
    for (i = bits.length - 1; i >= 0; i--) {
      b = bits[i];
      b.x += b.vx * dt; b.y += b.vy * dt; b.a += b.spin * dt; b.life -= dt;
      if (b.life <= 0) bits.splice(i, 1);
    }

    // the picture
    for (i = 0; i < cubes.length; i++) {
      c = cubes[i];
      var k = SIZE[c.size] / 1.732, ca = Math.cos(c.a), sa = Math.sin(c.a), cb = Math.cos(c.b), sb = Math.sin(c.b);
      for (j = 0; j < 8; j++) {
        var x = j & 1 ? 1 : -1, y = j & 2 ? 1 : -1, z = j & 4 ? 1 : -1;
        var y1 = y * ca - z * sa, z1 = y * sa + z * ca;
        px[j] = c.x + (x * cb + z1 * sb) * k;
        py[j] = c.y + y1 * k;
      }
      for (j = 0; j < 24; j += 2) v.line(px[EDGES[j]], py[EDGES[j]], px[EDGES[j + 1]], py[EDGES[j + 1]], TINTS[c.size]);
    }
    for (i = 0; i < shots.length; i++) v.dot(shots[i].x, shots[i].y, WHITE, 0.005);
    for (i = 0; i < bits.length; i++) {
      b = bits[i];
      var m = Math.min(1, b.life * 2), ex = Math.cos(b.a) * b.len, ey = Math.sin(b.a) * b.len;
      v.line(b.x - ex, b.y - ey, b.x + ex, b.y + ey, [b.c[0] * m, b.c[1] * m, b.c[2] * m]);
    }
    // just launched, it blinks: nothing can touch it yet
    if (ship.gone <= 0 && (ship.safe <= 0 || Math.floor(t * 10) % 2)) {
      v.poly(SHIP, ship.x, ship.y, ship.a, 1, ICE, true);
      if (ship.burn && Math.floor(t * 30) % 2) v.poly(FLAME, ship.x, ship.y, ship.a, 1, TINTS[3], true);
    }

    v.text(score, -A + 0.08, 0.86, 0.065, GREEN);
    v.text('WAVE ' + wave, 0, 0.89, 0.035, MOSS, 0.5);
    for (i = 0; i < lives; i++) v.poly(SHIP, A - 0.1 - i * 0.085, 0.9, Math.PI / 2, 0.62, ICE, true);
    if (over > 0 && !demo) v.text('GAME OVER', 0, -0.06, 0.15, RED, 0.5);
    if (demo) {
      v.text('ORPHANS', 0, 0.36, 0.2, WHITE, 0.5, 0.004);
      if (Math.floor(t * 1.6) % 2) v.text('PRESS ANY KEY', 0, -0.66, 0.055, GREEN, 0.5);
      v.text('ARROWS TURN AND THRUST - SPACE FIRES', 0, -0.8, 0.032, MOSS, 0.5);
      if (best) v.text('BEST ' + best, A - 0.08, -0.93, 0.035, MOSS, 1);
    }
  }

  NoshiGPU.vector({ title: 'Orphans by Reorg', persist: 0.72, frame: frame });
})();
