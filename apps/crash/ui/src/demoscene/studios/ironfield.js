// IRONFIELD, by Kenji Moro: a tank on a plain at night, seen from inside it, with mountains all round the horizon and
// a ringed world low over them. Crawlers come over the plain, close in, stop, and turn to fire; a shell can be seen
// coming and driven out of the way of. Slabs, tank teeth and pylons stand about, and a shell, yours or theirs, stops
// at them. Now and then a skimmer comes in fast and low, weaving, and turns to follow you; put a pylon between you
// and it. The scope at the top right sweeps round and lights what it passes. A hit cracks the glass. Until a key is
// pressed it plays itself.
//
//   up, down: forward and back      left, right: turn      space: fire      M: sound      (W, S, A and D work too)

(function () {
  var W = 144, CELL = 9, EYE = 0.9, F = 2.5, NEAR = 0.3, FAR = 74, RANGE = 60, SHELL = 34, BOLT = 17;
  var GREEN = [0.32, 1, 0.42], MID = [0.15, 0.55, 0.22], LOW = [0.07, 0.27, 0.11], RED = [1, 0.28, 0.2], GLASS = [0.8, 1, 0.86];
  var A = 1.6, t = 0, demo = true, me = null, tanks, rocks, shell, bolts, missile, debris, blasts, glass, score, best = 0;
  var lives, kills, over, tankWait, missileWait, quake = 0, sweep = 0, seed = 1, beep = 0, age = 0;
  var V, ca = 1, sa = 0, hy = 0, jx = 0, jy = 0, cr = 1, sr = 0, roll = 0, sink = 0;
  var P = [], u0 = [0, 0, 0], u1 = [0, 0, 0], s0 = [0, 0], s1 = [0, 0];

  function rand() {
    seed = (seed + 0x6d2b79f5) | 0;
    var r = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  }
  /** The plain goes on for ever, being round: the shorter way across it. */
  function across(d) { return d - W * Math.round(d / W); }
  function turnOf(d) { return d - 6.2832 * Math.round(d / 6.2832); }
  function wrap(o) { o.x = ((o.x % W) + W) % W; o.y = ((o.y % W) + W) % W; }
  function apart(a, b) { return Math.hypot(across(b.x - a.x), across(b.y - a.y)); }
  function hash(i, j) { var h = Math.imul(i * 374761393 + j * 668265263, 1274126177); return (h ^ (h >>> 13)) >>> 0; }

  // ---- shapes, as corners and the edges between them; f is forward, l is left, z is up ----
  function shape() { return { p: [], e: [] }; }
  function at(m, f, l, z) { m.p.push(f, l, z); return m.p.length / 3 - 1; }
  function edge(m, a, b) { m.e.push(a, b); }
  /** A closed ring of corners at height z, from [f, l, f, l, …]; returns its first corner. */
  function loop(m, pts, z) {
    var s = m.p.length / 3, n = pts.length / 2;
    for (var i = 0; i < n; i++) at(m, pts[i * 2], pts[i * 2 + 1], z);
    for (i = 0; i < n; i++) edge(m, s + i, s + (i + 1) % n);
    return s;
  }
  function posts(m, a, b, n) { for (var i = 0; i < n; i++) edge(m, a + i, b + i); }
  function round(n, r, f, turn) {
    var pts = [];
    for (var i = 0; i < n; i++) pts.push(f + Math.cos(i / n * 6.2832 + turn) * r, Math.sin(i / n * 6.2832 + turn) * r);
    return pts;
  }
  function square(h) { return [h, h, -h, h, -h, -h, h, -h]; }

  // the crawler: a pointed hull on two track rails, a low six-sided drum set back on it, twin barrels, two stacks
  var CRAWLER = shape();
  (function (m) {
    var lo = loop(m, [1.4, 0, 0.95, 0.85, -1.25, 0.85, -1.25, -0.85, 0.95, -0.85], 0.28);
    var hi = loop(m, [0.95, 0, 0.62, 0.62, -1.05, 0.62, -1.05, -0.62, 0.62, -0.62], 0.74);
    posts(m, lo, hi, 5);
    for (var s = -1; s <= 1; s += 2) {
      var a = at(m, 1.2, s, 0.03), b = at(m, -1.38, s, 0.03);
      edge(m, a, b); edge(m, a, lo + (s > 0 ? 1 : 4)); edge(m, b, lo + (s > 0 ? 2 : 3));
      edge(m, at(m, -0.5, s * 0.99, 0.03), at(m, -0.5, s * 0.85, 0.28));
      edge(m, at(m, 0.3, s * 0.99, 0.03), at(m, 0.3, s * 0.85, 0.28));
      edge(m, at(m, 0.1, s * 0.08, 0.93), at(m, 2.05, s * 0.08, 0.93));
      edge(m, at(m, -1, s * 0.4, 0.74), at(m, -1, s * 0.4, 1.04));
    }
    edge(m, at(m, 2.05, 0.13, 0.93), at(m, 2.05, -0.13, 0.93));
    posts(m, loop(m, round(6, 0.5, -0.3, 0.5236), 0.74), loop(m, round(6, 0.36, -0.32, 0.5236), 1.12), 6);
  })(CRAWLER);

  // the skimmer: a long dart, four fins at the back
  var SKIMMER = shape();
  (function (m) {
    var nose = at(m, 1.25, 0, 0), dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]], mid = [], tail = [];
    for (var i = 0; i < 4; i++) {
      mid.push(at(m, 0.1, dirs[i][0] * 0.2, dirs[i][1] * 0.2));
      tail.push(at(m, -1, dirs[i][0] * 0.14, dirs[i][1] * 0.14));
    }
    for (i = 0; i < 4; i++) {
      edge(m, nose, mid[i]); edge(m, mid[i], tail[i]); edge(m, tail[i], tail[(i + 1) % 4]);
      var tip = at(m, -1.15, dirs[i][0] * 0.5, dirs[i][1] * 0.5);
      edge(m, tail[i], tip); edge(m, tip, at(m, -0.55, dirs[i][0] * 0.16, dirs[i][1] * 0.16));
    }
  })(SKIMMER);

  // a shell: a small diamond
  var SHOT = shape();
  (function (m) {
    var c = [at(m, 0.35, 0, 0), at(m, 0, 0.12, 0), at(m, -0.35, 0, 0), at(m, 0, -0.12, 0), at(m, 0, 0, 0.12), at(m, 0, 0, -0.12)];
    for (var i = 0; i < 4; i += 2) for (var j = 1; j < 6; j++) if (j !== 2) edge(m, c[i], c[j]);
    edge(m, c[1], c[4]); edge(m, c[4], c[3]); edge(m, c[3], c[5]); edge(m, c[5], c[1]);
  })(SHOT);

  // what stands on the plain: a slab, a tank tooth, a pylon of open lattice
  var SLAB = shape(), TOOTH = shape(), PYLON = shape();
  (function () {
    var box = [0.45, 1.15, -0.45, 1.15, -0.45, -1.15, 0.45, -1.15];
    posts(SLAB, loop(SLAB, box, 0), loop(SLAB, box, 3.3), 4);
    loop(SLAB, box, 2.5);
    posts(TOOTH, loop(TOOTH, square(1.2), 0), loop(TOOTH, square(0.42), 1.9), 4);
    var a = loop(PYLON, square(0.85), 0), b = loop(PYLON, square(0.55), 3), c = loop(PYLON, square(0.25), 6.2);
    posts(PYLON, a, b, 4); posts(PYLON, b, c, 4);
    for (var i = 0; i < 4; i++) {
      edge(PYLON, a + i, b + (i + 1) % 4); edge(PYLON, a + (i + 1) % 4, b + i);
      edge(PYLON, b + i, c + (i + 1) % 4);
    }
    edge(PYLON, at(PYLON, 0, 0, 6.2), at(PYLON, 0, 0, 7.1));
  })();
  var KINDS = [{ m: SLAB, r: 1.3 }, { m: TOOTH, r: 1.35 }, { m: PYLON, r: 1.0 }];

  // the mountains, as a height for every half degree of the horizon, and the ridges down their faces
  var SKY = 360, HILLS = [], PEAKS = [];

  // ---- sound: a few small voices, made after the first key, only while someone plays ----
  var ear = null, hush = false, noise = null, motor = null, motorGain = null;
  function wake() {
    if (!ear) {
      try { ear = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; }
      noise = ear.createBuffer(1, ear.sampleRate, ear.sampleRate);
      var d = noise.getChannelData(0);
      for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ear.state === 'suspended') ear.resume();
  }
  if (window.addEventListener) { window.addEventListener('keydown', wake); window.addEventListener('pointerdown', wake); }
  function sound(shape, f0, f1, len, vol) {
    if (!ear || hush || demo) return;
    var now = ear.currentTime, g = ear.createGain(), src;
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + len);
    if (shape === 'noise') {
      src = ear.createBufferSource();
      src.buffer = noise;
      var f = ear.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(f0, now);
      f.frequency.exponentialRampToValueAtTime(f1, now + len);
      src.connect(f); f.connect(g);
    } else {
      src = ear.createOscillator();
      src.type = shape;
      src.frequency.setValueAtTime(f0, now);
      src.frequency.exponentialRampToValueAtTime(f1, now + len);
      src.connect(g);
    }
    g.connect(ear.destination);
    src.start(now);
    src.stop(now + len + 0.05);
  }
  /** The engine's low growl, up a little with the speed. */
  function growl(speed) {
    if (!ear) return;
    if (!motor) {
      motor = ear.createOscillator();
      motor.type = 'sawtooth';
      var f = ear.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 260;
      motorGain = ear.createGain();
      motorGain.gain.value = 0;
      motor.connect(f); f.connect(motorGain); motorGain.connect(ear.destination);
      motor.start();
    }
    var on = !hush && !demo && me.gone <= 0;
    motor.frequency.setTargetAtTime(36 + Math.abs(speed) * 7, ear.currentTime, 0.1);
    motorGain.gain.setTargetAtTime(on ? 0.035 + Math.abs(speed) * 0.006 : 0, ear.currentTime, 0.08);
  }

  // ---- the plain ----
  function lay() {
    var i, k;
    rocks = [];
    for (var tries = 0; rocks.length < 48 && tries < 2000; tries++) {
      var x = rand() * W, y = rand() * W, ok = Math.hypot(across(x), across(y)) > 11;
      for (i = 0; i < rocks.length && ok; i++) if (Math.hypot(across(x - rocks[i].x), across(y - rocks[i].y)) < 8) ok = false;
      if (!ok) continue;
      var kind = KINDS[rand() < 0.4 ? 0 : rand() < 0.6 ? 1 : 2];
      rocks.push({ x: x, y: y, a: rand() * 6.2832, m: kind.m, r: kind.r, pylon: kind.m === PYLON, blink: rand() * 6 });
    }
    HILLS = []; PEAKS = [];
    for (k = 0; k < 12; k++) PEAKS.push({ c: rand() * 6.2832, w: 0.1 + rand() * 0.28, h: 0.025 + rand() * 0.07 });
    for (i = 0; i < SKY; i++) {
      var th = i / SKY * 6.2832, h = 0.004 + rand() * 0.004;
      for (k = 0; k < PEAKS.length; k++) {
        var d = Math.abs(turnOf(th - PEAKS[k].c)) / PEAKS[k].w;
        if (d < 1) h = Math.max(h, PEAKS[k].h * (1 - d) * (0.9 + rand() * 0.15));
      }
      HILLS.push(h);
    }
  }
  function begin(self) {
    demo = self; score = 0; lives = 3; kills = 0; over = 0; age = 0;
    me = { x: 0, y: 0, a: 0, speed: 0, turn: 0, gone: 0, wait: 0 };
    tanks = []; shell = null; bolts = []; missile = null; debris = []; blasts = []; glass = null;
    tankWait = 5; missileWait = demo ? 16 : 32 + rand() * 16;
    // the first one is out ahead, a little to the left, and takes its time
    crawler(me.a + 0.3, 26);
    if (tanks.length) tanks[0].cool = 7;
  }
  /** A crawler comes on at `bearing` from the tank, `far` away, clear of anything standing there. */
  function crawler(bearing, far) {
    for (var tries = 0; tries < 20; tries++) {
      var e = { x: me.x + Math.cos(bearing) * far, y: me.y + Math.sin(bearing) * far, a: bearing + Math.PI, speed: 0, state: 'roam', timer: 4, cool: 2.5, gx: me.x, gy: me.y, err: 0, ping: 0 };
      wrap(e);
      if (!blocked(e, 2.5)) { goal(e); tanks.push(e); return; }
      bearing += 0.7;
    }
  }
  /** Where it goes next: somewhere round the tank, at a middling range, from its own side or round to a flank. */
  function goal(e) {
    var from = Math.atan2(across(e.y - me.y), across(e.x - me.x)) + (rand() - 0.5) * 2.4, r = 14 + rand() * 12;
    e.gx = me.x + Math.cos(from) * r; e.gy = me.y + Math.sin(from) * r;
    e.state = 'roam'; e.timer = 5 + rand() * 4;
  }
  function blocked(o, pad) {
    for (var i = 0; i < rocks.length; i++) if (apart(o, rocks[i]) < rocks[i].r + pad) return true;
    return false;
  }
  /** Out of whatever it ran into; whether it ran into anything. */
  function shove(o, pad, others) {
    var hit = false, i, b, dx, dy, d, min;
    for (i = 0; i < others.length; i++) {
      b = others[i];
      if (b === o) continue;
      dx = across(o.x - b.x); dy = across(o.y - b.y); d = Math.hypot(dx, dy); min = (b.r || 1.4) + pad;
      if (d < min && d > 1e-6) { o.x += dx / d * (min - d); o.y += dy / d * (min - d); hit = true; }
    }
    return hit;
  }
  /** Whether a shell could go straight from one to the other. */
  function clear(a, b) {
    var dx = across(b.x - a.x), dy = across(b.y - a.y), dd = dx * dx + dy * dy;
    for (var i = 0; i < rocks.length; i++) {
      var o = rocks[i], ox = across(o.x - a.x), oy = across(o.y - a.y), u = Math.max(0, Math.min(1, (ox * dx + oy * dy) / dd));
      if (Math.hypot(ox - dx * u, oy - dy * u) < o.r * 0.9) return false;
    }
    return true;
  }

  /** It breaks up into its own edges, and they fly. */
  function wreck(m, x, y, z, a, s, c, power) {
    var cos = Math.cos(a) * s, sin = Math.sin(a) * s;
    for (var i = 0; i < m.e.length; i += 2) {
      var p = m.e[i] * 3, q = m.e[i + 1] * 3;
      var ax = m.p[p] * cos - m.p[p + 1] * sin, ay = m.p[p] * sin + m.p[p + 1] * cos, az = m.p[p + 2] * s;
      var bx = m.p[q] * cos - m.p[q + 1] * sin, by = m.p[q] * sin + m.p[q + 1] * cos, bz = m.p[q + 2] * s;
      var cx = (ax + bx) / 2, cy = (ay + by) / 2, out = Math.hypot(cx, cy) || 1, kick = power * (0.5 + rand());
      var kx = rand() - 0.5, ky = rand() - 0.5, kz = rand() - 0.5, kl = Math.hypot(kx, ky, kz) || 1;
      debris.push({
        x: x + cx, y: y + cy, z: z + (az + bz) / 2, hx: (bx - ax) / 2, hy: (by - ay) / 2, hz: (bz - az) / 2,
        vx: cx / out * kick + (rand() - 0.5) * 2, vy: cy / out * kick + (rand() - 0.5) * 2, vz: power * (0.6 + rand() * 0.9),
        kx: kx / kl, ky: ky / kl, kz: kz / kl, w: 2 + rand() * 7, life: 2.2 + rand() * 1.6, c: c,
      });
    }
    blasts.push({ x: x, y: y, life: 0.9, max: 0.9, size: s * 5, c: c });
  }
  function spark(x, y, z) {
    for (var i = 0; i < 6; i++) {
      var a = rand() * 6.2832, l = 0.15 + rand() * 0.2;
      debris.push({ x: x, y: y, z: z, hx: Math.cos(a) * l, hy: Math.sin(a) * l, hz: (rand() - 0.5) * l, vx: Math.cos(a) * 3, vy: Math.sin(a) * 3, vz: 2 + rand() * 3, kx: 0, ky: 0, kz: 1, w: 6, life: 0.5 + rand() * 0.4, c: GREEN });
    }
  }

  /** The glass takes a blow at (ix, iy): rays out from it, kinked and branching, and rings across them nearer in. */
  function shatter(ix, iy) {
    var segs = [], rays = [], n = 8 + Math.floor(rand() * 4), i, j;
    for (i = 0; i < n; i++) {
      var a = (i + (rand() - 0.5) * 0.6) / n * 6.2832, x = ix, y = iy, len = 0, reach = 0.45 + rand() * 1.5, pts = [x, y];
      while (len < reach) {
        var step = 0.04 + rand() * 0.1 + len * 0.08;
        a += (rand() - 0.5) * 0.45;
        var nx = x + Math.cos(a) * step, ny = y + Math.sin(a) * step;
        segs.push(x, y, nx, ny, 1 - len / 2.4);
        if (rand() < 0.18 && len > 0.1) {
          var ba = a + (rand() < 0.5 ? 1 : -1) * (0.45 + rand() * 0.5), bx = nx, by = ny;
          for (j = 0; j < 2 + Math.floor(rand() * 3); j++) {
            var bl = 0.03 + rand() * 0.07, ex = bx + Math.cos(ba) * bl, ey = by + Math.sin(ba) * bl;
            segs.push(bx, by, ex, ey, 0.6);
            bx = ex; by = ey; ba += (rand() - 0.5) * 0.6;
          }
        }
        x = nx; y = ny; len += step;
        pts.push(x, y);
      }
      rays.push(pts);
    }
    var bands = [1, 3, 5];
    for (j = 0; j < bands.length; j++) {
      var k = bands[j];
      for (i = 0; i < n; i++) {
        var r0 = rays[i], r1 = rays[(i + 1) % n];
        if (r0.length > k * 2 + 1 && r1.length > k * 2 + 1 && rand() < 0.85 - j * 0.2) {
          var mx = (r0[k * 2] + r1[k * 2]) / 2 + (rand() - 0.5) * 0.03, my = (r0[k * 2 + 1] + r1[k * 2 + 1]) / 2 + (rand() - 0.5) * 0.03;
          segs.push(r0[k * 2], r0[k * 2 + 1], mx, my, 0.8, mx, my, r1[k * 2], r1[k * 2 + 1], 0.8);
        }
      }
    }
    return { segs: segs, life: 1 };
  }
  function lose(from) {
    if (me.gone > 0) return;
    me.gone = 3.2;
    lives--;
    quake = 0.6;
    // the glass breaks on the side the blow came from
    var rel = turnOf(Math.atan2(across(from.y - me.y), across(from.x - me.x)) - me.a);
    var ix = Math.abs(rel) < 1.2 ? Math.max(-A * 0.7, Math.min(A * 0.7, -F * Math.tan(rel))) : (rand() - 0.5) * A;
    glass = shatter(ix, (rand() - 0.6) * 0.3);
    bolts = [];
    sound('noise', 7000, 200, 0.7, 0.4);
    sound('sawtooth', 220, 30, 0.9, 0.12);
  }
  function award(n) { score += n; if (!demo) best = Math.max(best, score); }

  /** The tank's own driver, for the attract mode: the skimmer first, else the nearest crawler; keep a middling range,
   *  get out from behind cover, and drive out of the way of a shell. */
  function driver() {
    var c = { turn: 0, move: 0, fire: false }, aim = missile, d = 9e9, i;
    if (!aim) for (i = 0; i < tanks.length; i++) { var di = apart(me, tanks[i]); if (di < d) { d = di; aim = tanks[i]; } }
    if (!aim) { c.turn = 0.25; c.move = 0.6; return c; }
    d = apart(me, aim);
    var lead = d / SHELL, vx = Math.cos(aim.a) * aim.speed, vy = Math.sin(aim.a) * aim.speed;
    var want = Math.atan2(across(aim.y - me.y) + vy * lead, across(aim.x - me.x) + vx * lead), off = turnOf(want - me.a);
    var open = clear(me, aim);
    c.turn = Math.max(-1, Math.min(1, off * 4));
    c.fire = Math.abs(off) < 0.03 && open && d < 58 && age > 6;
    c.move = d > 26 ? 1 : d < 11 ? -0.7 : 0;
    if (!open) { c.move = 1; c.turn = Math.max(-1, Math.min(1, c.turn + 0.7)); }
    // something standing in the way
    for (i = 0; i < rocks.length; i++) {
      var o = rocks[i], ox = across(o.x - me.x), oy = across(o.y - me.y), ahead = ox * Math.cos(me.a) + oy * Math.sin(me.a);
      var side = ox * Math.sin(me.a) - oy * Math.cos(me.a);
      if (c.move > 0 && ahead > 0 && ahead < 6 && Math.abs(side) < o.r + 1.4) c.turn = side > 0 ? 1 : -1;
    }
    // a shell coming: forward or back, whichever takes the tank further from where it will pass
    for (i = 0; i < bolts.length; i++) {
      var b = bolts[i], rx = across(b.x - me.x), ry = across(b.y - me.y), bx = Math.cos(b.a) * BOLT, by = Math.sin(b.a) * BOLT;
      var tc = -(rx * bx + ry * by) / (BOLT * BOLT);
      if (tc > 0 && tc < 1.8) {
        var px = rx + bx * tc, py = ry + by * tc;
        if (Math.hypot(px, py) < 2.2) c.move = px * Math.cos(me.a) + py * Math.sin(me.a) > 0 ? -1 : 1;
      }
    }
    return c;
  }

  /** A crawler's mind: roam to a place near the tank, stop and turn to it, fire when it's lined up and clear, and
   *  swerve when a shell goes close by. */
  function think(e, dt) {
    var dx = across(me.x - e.x), dy = across(me.y - e.y), d = Math.hypot(dx, dy), toMe = Math.atan2(dy, dx), want = e.a, go = 0, i;
    e.timer -= dt; e.cool -= dt;
    if (e.state === 'roam') {
      var gx = across(e.gx - e.x), gy = across(e.gy - e.y);
      want = Math.atan2(gy, gx); go = 1;
      if (Math.hypot(gx, gy) < 3 || e.timer <= 0) {
        e.state = 'aim'; e.timer = 3.5 + rand() * 2.5;
        e.err = (rand() - 0.5) * Math.max(0.015, 0.1 - kills * 0.007);
      }
    } else if (e.state === 'aim') {
      // from a few kills on they lead their aim
      var lead = kills >= 5 ? d / BOLT * 0.7 : 0;
      want = Math.atan2(dy + Math.sin(me.a) * me.speed * lead, dx + Math.cos(me.a) * me.speed * lead) + e.err;
      if (Math.abs(turnOf(want - e.a)) < 0.04 && e.cool <= 0 && d < 48 && me.gone <= 0 && clear(e, me)) {
        bolts.push({ x: e.x + Math.cos(e.a) * 2.2, y: e.y + Math.sin(e.a) * 2.2, a: e.a, life: 3.4, spin: 0 });
        e.cool = Math.max(1.8, 4.5 - kills * 0.15) + rand() * 1.5;
        sound('noise', 1400, 90, 0.5, 0.14 * Math.max(0.3, 1 - d / 60));
      }
      if (e.timer <= 0 || d < 7) goal(e);
    } else {
      want = e.dodge; go = 1;
      if (e.timer <= 0) { e.state = 'aim'; e.timer = 2.5 + rand() * 2; }
    }
    if (go) {
      for (i = 0; i < rocks.length; i++) {
        var o = rocks[i], ox = across(o.x - e.x), oy = across(o.y - e.y), ahead = ox * Math.cos(e.a) + oy * Math.sin(e.a);
        var side = ox * Math.sin(e.a) - oy * Math.cos(e.a);
        if (ahead > 0 && ahead < 5 && Math.abs(side) < o.r + 1.5) want = e.a + (side > 0 ? 0.9 : -0.9);
      }
    }
    var off = turnOf(want - e.a), rate = Math.min(1.4, 0.8 + kills * 0.04) * dt;
    e.a += Math.max(-rate, Math.min(rate, off));
    var target = go * (Math.abs(off) < 0.8 ? 3.4 + Math.min(kills, 10) * 0.1 : 0.8);
    e.speed += (target - e.speed) * Math.min(1, dt * 2);
    e.x += Math.cos(e.a) * e.speed * dt; e.y += Math.sin(e.a) * e.speed * dt;
    if (shove(e, 1.4, rocks) && e.state === 'roam') e.timer = Math.min(e.timer, 0.6);
    shove(e, 1.4, tanks);
    if (me.gone <= 0 && d < 2.8 && d > 0.01) { e.x -= dx / d * (2.8 - d); e.y -= dy / d * (2.8 - d); }
    wrap(e);
  }

  function frame(v, dt) {
    dt = Math.min(dt, 0.05);
    t += dt;
    age += dt;
    A = v.aspect;
    V = v;
    if (!me) { seed = v.still ? 1980 : Date.now() % 1000000007; lay(); begin(true); }
    if (demo && v.tap()) begin(false);
    if (!demo && v.tap('KeyM')) hush = !hush;
    var i, j, e, b, d;

    // the controls: the player's, or the tank's own
    var c = demo ? driver() : {
      turn: (v.down('ArrowLeft') || v.down('KeyA') ? 1 : 0) - (v.down('ArrowRight') || v.down('KeyD') ? 1 : 0),
      move: (v.down('ArrowUp') || v.down('KeyW') ? 1 : 0) - (v.down('ArrowDown') || v.down('KeyS') ? 1 : 0),
      fire: v.down('Space'),
    };
    if (me.gone > 0) {
      me.gone -= dt;
      me.speed *= Math.pow(0.05, dt);
      roll += (0.07 - roll) * Math.min(1, dt * 3);
      sink += (0.06 - sink) * Math.min(1, dt * 3);
      if (me.gone <= 0) {
        if (lives > 0) {
          // a new tank where the old one stood; whatever was close is sent back out
          for (i = 0; i < tanks.length; i++) {
            e = tanks[i];
            if (apart(me, e) < 30) {
              var ba = rand() * 6.2832;
              e.x = me.x + Math.cos(ba) * (32 + rand() * 8); e.y = me.y + Math.sin(ba) * (32 + rand() * 8);
              wrap(e); goal(e); e.cool = 3;
            }
          }
          missile = null;
          missileWait = Math.max(missileWait, 15);
          me.wait = 0;
          if (glass) glass.fade = true;
        } else if (!over) { over = 4.5; me.gone = 99; }
      }
    } else {
      roll *= Math.pow(0.02, dt);
      sink *= Math.pow(0.02, dt);
      me.turn += (c.turn - me.turn) * Math.min(1, dt * 8);
      me.a = turnOf(me.a + me.turn * 1.25 * dt);
      var top = c.move > 0 ? 5.2 * c.move : 3.2 * c.move;
      me.speed += (top - me.speed) * Math.min(1, dt * 2.5);
      me.x += Math.cos(me.a) * me.speed * dt; me.y += Math.sin(me.a) * me.speed * dt;
      if (shove(me, 1.1, rocks) || shove(me, 1.6, tanks)) {
        if (Math.abs(me.speed) > 1.5) { quake = Math.max(quake, 0.12); sound('noise', 400, 60, 0.25, 0.2); }
        me.speed *= 0.3;
      }
      wrap(me);
      me.wait -= dt;
      if (c.fire && !shell && me.wait <= 0) {
        shell = { x: me.x + Math.cos(me.a) * 1.5, y: me.y + Math.sin(me.a) * 1.5, a: me.a, life: 1.9 };
        me.wait = 0.5;
        quake = Math.max(quake, 0.08);
        sound('noise', 3200, 150, 0.35, 0.3);
        sound('square', 150, 50, 0.2, 0.08);
      }
    }
    growl(me.speed);
    if (over > 0) {
      over -= dt;
      if (over <= 0) { begin(true); return; }
    }
    if (glass && glass.fade && (glass.life -= dt * 1.6) <= 0) glass = null;
    quake = Math.max(0, quake - dt);

    // more come on as the kills mount
    tankWait -= dt;
    if (tanks.length < (kills < 4 ? 1 : kills < 10 ? 2 : 3) && tankWait <= 0 && me.gone <= 0) {
      crawler(rand() * 6.2832, 34 + rand() * 10);
      tankWait = 4 + rand() * 3;
    }
    if (!missile && (demo || kills >= 2) && me.gone <= 0 && (missileWait -= dt) <= 0) {
      var ma = rand() * 6.2832;
      missile = { x: me.x + Math.cos(ma) * 56, y: me.y + Math.sin(ma) * 56, a: ma + Math.PI, z: 0.6, weave: 0, life: 18, speed: 15, ping: 0 };
      wrap(missile);
    }
    for (i = 0; i < tanks.length; i++) think(tanks[i], dt);

    // the shells, in short steps so none goes through anything
    if (shell) {
      var steps = Math.ceil(SHELL * dt / 0.6), h = dt / steps, done = false;
      for (j = 0; j < steps && !done; j++) {
        shell.x += Math.cos(shell.a) * SHELL * h; shell.y += Math.sin(shell.a) * SHELL * h;
        for (i = 0; i < rocks.length && !done; i++) if (apart(shell, rocks[i]) < rocks[i].r) { spark(shell.x, shell.y, 0.6); done = true; sound('noise', 900, 100, 0.2, 0.15); }
        for (i = 0; i < tanks.length && !done; i++) {
          e = tanks[i];
          if (apart(shell, e) < 1.6) {
            wreck(CRAWLER, e.x, e.y, 0, e.a, 1, GREEN, 5);
            tanks.splice(i, 1);
            kills++; award(300);
            tankWait = Math.max(tankWait, 3);
            done = true;
            sound('noise', 1800, 40, 1.4, 0.45);
          } else if (e.state !== 'dodge' && apart(shell, e) < 5 && rand() < 0.04) {
            e.state = 'dodge'; e.timer = 1.3; e.dodge = e.a + (rand() < 0.5 ? 1.5 : -1.5);
          }
        }
        if (!done && missile && apart(shell, missile) < 1.5) {
          wreck(SKIMMER, missile.x, missile.y, missile.z, missile.a, 1.2, RED, 7);
          missile = null; missileWait = 22 + rand() * 20;
          award(750); done = true;
          sound('noise', 4000, 60, 1.1, 0.45);
        }
      }
      if (shell) {
        wrap(shell);
        if (done || (shell.life -= dt) <= 0) shell = null;
      }
    }
    for (i = bolts.length - 1; i >= 0; i--) {
      b = bolts[i];
      var gone = false;
      b.spin += dt * 9;
      for (j = 0; j < 4 && !gone; j++) {
        b.x += Math.cos(b.a) * BOLT * dt / 4; b.y += Math.sin(b.a) * BOLT * dt / 4;
        for (var r = 0; r < rocks.length && !gone; r++) if (apart(b, rocks[r]) < rocks[r].r) { spark(b.x, b.y, 0.6); gone = true; }
        if (!gone && me.gone <= 0 && apart(b, me) < 1.1) { lose(b); gone = true; }
      }
      wrap(b);
      if (gone || (b.life -= dt) <= 0) bolts.splice(i, 1);
    }
    if (missile) {
      // it skims: low and weaving, hopping a little, and turning (not quickly) to follow
      var m = missile, mx = across(me.x - m.x), my = across(me.y - m.y), off = turnOf(Math.atan2(my, mx) - m.a);
      m.weave += dt * 2.6;
      m.a += Math.max(-0.95 * dt, Math.min(0.95 * dt, off));
      var lat = Math.cos(m.weave) * 3.4;
      m.x += (Math.cos(m.a) * m.speed - Math.sin(m.a) * lat) * dt;
      m.y += (Math.sin(m.a) * m.speed + Math.cos(m.a) * lat) * dt;
      m.z = 0.45 + 0.35 * Math.abs(Math.sin(m.weave * 0.8));
      wrap(m);
      m.life -= dt;
      beep -= dt;
      if (beep <= 0) { beep = 0.3; sound('square', Math.floor(t / 0.3) % 2 ? 880 : 660, 600, 0.12, 0.04); }
      if (me.gone <= 0 && apart(me, m) < 1.5) { lose(m); wreck(SKIMMER, m.x, m.y, m.z, m.a, 1.2, RED, 6); missile = null; }
      else if (blocked(m, 0.2) || m.life <= 0) {
        // into something standing: gone, and no harm done
        wreck(SKIMMER, m.x, m.y, m.z, m.a, 1.2, RED, 6);
        missile = null; missileWait = 22 + rand() * 20;
        sound('noise', 2500, 60, 0.9, 0.3);
      }
    }
    for (i = debris.length - 1; i >= 0; i--) {
      b = debris[i];
      b.vz -= 9.8 * dt;
      b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      if (b.z < 0) { b.z = 0; b.vz *= -0.3; b.vx *= 0.5; b.vy *= 0.5; b.w *= 0.5; }
      // turned about its own axis
      var th = b.w * dt, co = Math.cos(th), si = Math.sin(th), kd = b.kx * b.hx + b.ky * b.hy + b.kz * b.hz;
      var cx = b.ky * b.hz - b.kz * b.hy, cy = b.kz * b.hx - b.kx * b.hz, cz = b.kx * b.hy - b.ky * b.hx;
      b.hx = b.hx * co + cx * si + b.kx * kd * (1 - co);
      b.hy = b.hy * co + cy * si + b.ky * kd * (1 - co);
      b.hz = b.hz * co + cz * si + b.kz * kd * (1 - co);
      if ((b.life -= dt) <= 0) debris.splice(i, 1);
    }
    for (i = blasts.length - 1; i >= 0; i--) if ((blasts[i].life -= dt) <= 0) blasts.splice(i, 1);

    // ---- the picture ----
    ca = Math.cos(me.a); sa = Math.sin(me.a);
    cr = Math.cos(roll); sr = Math.sin(roll);
    var shake = quake * quake * 0.12;
    jx = (rand() - 0.5) * shake; jy = (rand() - 0.5) * shake + Math.sin(t * 23) * 0.0016 * Math.abs(me.speed) / 5;
    hy = -sink;
    sky();
    ground();
    for (i = 0; i < rocks.length; i++) {
      var o = rocks[i];
      model(o.m, o.x, o.y, 0, o.a, 1, MID);
      if (o.pylon && Math.sin(t * 2 + o.blink) > 0.6) dot3(o.x, o.y, 7.1, GREEN);
    }
    for (i = 0; i < tanks.length; i++) model(CRAWLER, tanks[i].x, tanks[i].y, 0, tanks[i].a, 1, GREEN);
    if (missile) model(SKIMMER, missile.x, missile.y, missile.z, missile.a, 1.2, RED);
    if (shell) model(SHOT, shell.x, shell.y, 0.62, shell.a, 1, GREEN);
    for (i = 0; i < bolts.length; i++) model(SHOT, bolts[i].x, bolts[i].y, 0.62, bolts[i].a + bolts[i].spin, 1.5, GREEN);
    for (i = 0; i < debris.length; i++) {
      b = debris[i];
      var dx = across(b.x - me.x), dy = across(b.y - me.y), fade = Math.min(1, b.life);
      rel(dx - b.hx, dy - b.hy, b.z - b.hz, u0); rel(dx + b.hx, dy + b.hy, b.z + b.hz, u1);
      seg(u0, u1, [b.c[0] * fade, b.c[1] * fade, b.c[2] * fade]);
    }
    for (i = 0; i < blasts.length; i++) {
      // a ring along the ground, opening
      b = blasts[i];
      var w = b.life / b.max, rr = b.size * (1.15 - w), bc = [b.c[0] * w, b.c[1] * w, b.c[2] * w];
      var ex = across(b.x - me.x), ey = across(b.y - me.y);
      for (j = 0; j < 12; j++) {
        var a0 = j / 12 * 6.2832, a1 = (j + 1) / 12 * 6.2832;
        rel(ex + Math.cos(a0) * rr, ey + Math.sin(a0) * rr, 0, u0); rel(ex + Math.cos(a1) * rr, ey + Math.sin(a1) * rr, 0, u1);
        seg(u0, u1, bc);
      }
    }
    hud(v, dt);
  }

  // ---- drawing in three dimensions ----
  /** A point (dx, dy) from the tank and z up, into the eye's own frame: across, up, and away. */
  function rel(dx, dy, z, out) {
    out[0] = dx * sa - dy * ca; out[1] = z - EYE; out[2] = dx * ca + dy * sa;
    return out;
  }
  function screen(x, y, z, out) {
    var X = x * F / z, Y = y * F / z;
    out[0] = jx + X * cr - Y * sr; out[1] = hy + jy + X * sr + Y * cr;
  }
  /** A line in the eye's frame: cut where it passes behind the eye, and dimmer the further off it is. */
  function seg(a, b, c, width) {
    var ax = a[0], ay = a[1], az = a[2], bx = b[0], by = b[1], bz = b[2], u;
    if (az < NEAR && bz < NEAR) return;
    if (az < NEAR) { u = (NEAR - az) / (bz - az); ax += (bx - ax) * u; ay += (by - ay) * u; az = NEAR; }
    else if (bz < NEAR) { u = (NEAR - bz) / (az - bz); bx += (ax - bx) * u; by += (ay - by) * u; bz = NEAR; }
    var d = (az + bz) / 2;
    if (d > FAR) return;
    var f = d < 14 ? 1 : 1 - (d - 14) / (FAR - 14);
    f = 0.12 + 0.88 * f;
    screen(ax, ay, az, s0); screen(bx, by, bz, s1);
    V.line(s0[0], s0[1], s1[0], s1[1], [c[0] * f, c[1] * f, c[2] * f], width);
  }
  function dot3(x, y, z, c) {
    rel(across(x - me.x), across(y - me.y), z, u0);
    if (u0[2] < NEAR || u0[2] > FAR) return;
    screen(u0[0], u0[1], u0[2], s0);
    V.dot(s0[0], s0[1], c, 0.004);
  }
  /** A shape stood at (x, y, z), turned to `a`, `s` times its size; nothing drawn if it's all out of sight. */
  function model(m, x, y, z, a, s, c) {
    var dx = across(x - me.x), dy = across(y - me.y);
    rel(dx, dy, z, u0);
    var reach = 8 * s;
    if (u0[2] < -reach || u0[2] > FAR + reach || Math.abs(u0[0]) > u0[2] * (A / F) * 1.15 + reach) return;
    var cos = Math.cos(a) * s, sin = Math.sin(a) * s, n = m.p.length / 3, i;
    while (P.length < n) P.push([0, 0, 0]);
    for (i = 0; i < n; i++) {
      var f = m.p[i * 3], l = m.p[i * 3 + 1];
      rel(dx + f * cos - l * sin, dy + f * sin + l * cos, z + m.p[i * 3 + 2] * s, P[i]);
    }
    for (i = 0; i < m.e.length; i += 2) seg(P[m.e[i]], P[m.e[i + 1]], c);
  }
  /** A direction on the horizon, `h` above it, as if at no distance short of the mountains: into `out`. */
  function far(th, h, out) {
    var r = turnOf(th - me.a), d = Math.cos(r);
    if (d < 0.3) return false;
    screen(-Math.sin(r), h, d, out);
    return true;
  }
  function sky() {
    var i, wide = A + 0.1;
    V.line(jx - wide * cr, hy + jy - wide * sr, jx + wide * cr, hy + jy + wide * sr, MID);
    for (i = 0; i < SKY; i++) {
      var a0 = i / SKY * 6.2832, a1 = (i + 1) / SKY * 6.2832;
      if (far(a0, HILLS[i], s0) && far(a1, HILLS[(i + 1) % SKY], s1)) V.line(s0[0], s0[1], s1[0], s1[1], MID);
    }
    for (i = 0; i < PEAKS.length; i++) {
      var p = PEAKS[i];
      if (far(p.c, p.h * 0.95, s0) && far(p.c + p.w * 0.3, p.h * 0.35, s1)) V.line(s0[0], s0[1], s1[0], s1[1], LOW);
      if (far(p.c, p.h * 0.95, s0) && far(p.c - p.w * 0.18, p.h * 0.5, s1)) V.line(s0[0], s0[1], s1[0], s1[1], LOW);
    }
    // the ringed world over the mountains, its ring in front of it below and behind it above
    if (far(-0.15, 0.2, s0)) {
      var px = s0[0], py = s0[1], R = 0.055, tilt = 0.22 + roll;
      for (i = 0; i < 24; i++) {
        var b0 = i / 24 * 6.2832, b1 = (i + 1) / 24 * 6.2832;
        V.line(px + Math.cos(b0) * R, py + Math.sin(b0) * R, px + Math.cos(b1) * R, py + Math.sin(b1) * R, MID);
        var e0 = Math.cos(b0) * 0.12, f0 = Math.sin(b0) * 0.026, e1 = Math.cos(b1) * 0.12, f1 = Math.sin(b1) * 0.026;
        var x0 = px + e0 * Math.cos(tilt) - f0 * Math.sin(tilt), y0 = py + e0 * Math.sin(tilt) + f0 * Math.cos(tilt);
        var x1 = px + e1 * Math.cos(tilt) - f1 * Math.sin(tilt), y1 = py + e1 * Math.sin(tilt) + f1 * Math.cos(tilt);
        if (Math.sin(b0) < 0 || (Math.hypot(x0 - px, y0 - py) > R && Math.hypot(x1 - px, y1 - py) > R)) V.line(x0, y0, x1, y1, LOW);
      }
    }
  }
  /** Marks on the plain, so its going by can be seen: a small cross in each square of a grid, never quite in line. */
  function ground() {
    var n = W / CELL, gi = Math.floor(me.x / CELL), gj = Math.floor(me.y / CELL), R = 5;
    for (var i = -R; i <= R; i++) for (var j = -R; j <= R; j++) {
      var h = hash(((gi + i) % n + n) % n, ((gj + j) % n + n) % n);
      var dx = (gi + i) * CELL + (h & 255) / 255 * CELL - me.x, dy = (gj + j) * CELL + (h >>> 8 & 255) / 255 * CELL - me.y;
      if (dx * dx + dy * dy > 44 * 44) continue;
      rel(dx - 0.3, dy, 0, u0); rel(dx + 0.3, dy, 0, u1); seg(u0, u1, LOW);
      rel(dx, dy - 0.3, 0, u0); rel(dx, dy + 0.3, 0, u1); seg(u0, u1, LOW);
    }
  }

  // ---- what's drawn on the glass ----
  function hud(v, dt) {
    var i, e, cx = jx, cy = hy + jy;
    // the sight: four ticks that close in when a shell would hit what's under it
    var lock = false;
    for (i = 0; i < tanks.length + 1 && !lock; i++) {
      e = i < tanks.length ? tanks[i] : missile;
      if (!e) continue;
      var dx = across(e.x - me.x), dy = across(e.y - me.y), ahead = dx * ca + dy * sa, side = dx * sa - dy * ca;
      if (ahead > 0 && ahead < SHELL * 1.9 && Math.abs(side) < 1.4 && clear(me, e)) lock = true;
    }
    if (me.gone <= 0) {
      var g = lock ? 0.024 : 0.036, gc = lock ? GREEN : MID;
      for (i = 0; i < 4; i++) {
        var qx = i & 1 ? 1 : -1, qy = i & 2 ? 1 : -1;
        v.line(cx + qx * g, cy + qy * g, cx + qx * (g + 0.028), cy + qy * (g + 0.028), gc);
      }
      v.dot(cx, cy, LOW, 0.003);
      // under it, how near the gun is to ready
      var ready = shell ? 0 : Math.max(0, Math.min(1, 1 - me.wait / 0.5));
      v.line(cx - 0.04, cy - 0.1, cx - 0.04 + 0.08 * ready, cy - 0.1, ready >= 1 ? GREEN : LOW);
    }
    // the nearest crawler out of sight: a mark at the edge on its side
    var near = null, nd = 9e9;
    for (i = 0; i < tanks.length; i++) { var di = apart(me, tanks[i]); if (di < nd) { nd = di; near = tanks[i]; } }
    if (near && Math.floor(t * 3) % 2) {
      var nx = across(near.x - me.x), ny = across(near.y - me.y), na = nx * ca + ny * sa, ns = nx * sa - ny * ca;
      if (na < 0 || Math.abs(ns) > na * A / F) {
        var sgn = ns > 0 ? 1 : -1, ex = sgn * (A - 0.08);
        v.line(ex - sgn * 0.04, cy + 0.04, ex, cy, MID); v.line(ex, cy, ex - sgn * 0.04, cy - 0.04, MID);
        v.line(ex - sgn * 0.08, cy + 0.04, ex - sgn * 0.04, cy, LOW); v.line(ex - sgn * 0.04, cy, ex - sgn * 0.08, cy - 0.04, LOW);
      }
    }

    // the scope, ahead up; its sweep lights a contact as it passes, and the light fades till next time round
    var rx = A - 0.24, ry = 0.74, R = 0.17, was = sweep;
    sweep = (sweep + dt * 2.4) % 6.2832;
    var swept = (sweep - was + 6.2832) % 6.2832;
    for (i = 0; i < 32; i++) {
      var a0 = i / 32 * 6.2832, a1 = (i + 1) / 32 * 6.2832;
      v.line(rx + Math.cos(a0) * R, ry + Math.sin(a0) * R, rx + Math.cos(a1) * R, ry + Math.sin(a1) * R, MID);
      if (i % 2) v.line(rx + Math.cos(a0) * R * 0.5, ry + Math.sin(a0) * R * 0.5, rx + Math.cos(a1) * R * 0.5, ry + Math.sin(a1) * R * 0.5, LOW);
    }
    var half = Math.atan(A / F);
    v.line(rx, ry, rx + Math.sin(half) * R, ry + Math.cos(half) * R, LOW);
    v.line(rx, ry, rx - Math.sin(half) * R, ry + Math.cos(half) * R, LOW);
    for (i = 0; i < 4; i++) {
      var sw = sweep - i * 0.07, k = 1 - i * 0.28;
      v.line(rx, ry, rx + Math.sin(sw) * R, ry + Math.cos(sw) * R, [GREEN[0] * k, GREEN[1] * k, GREEN[2] * k]);
    }
    var contacts = tanks.concat(missile ? [missile] : []);
    for (i = 0; i < contacts.length; i++) {
      e = contacts[i];
      var cx2 = across(e.x - me.x), cy2 = across(e.y - me.y), up = cx2 * ca + cy2 * sa, right = cx2 * sa - cy2 * ca;
      var range = Math.hypot(up, right);
      e.ping = Math.max(0, (e.ping || 0) - dt * 0.6);
      if (range > RANGE) continue;
      var bearing = (Math.atan2(right, up) + 6.2832) % 6.2832;
      if ((bearing - was + 6.2832) % 6.2832 < swept) { e.ping = 1; sound('sine', e === missile ? 1500 : 1100, 1000, 0.07, 0.035); }
      var bc = e === missile ? RED : GREEN, lit = 0.15 + e.ping * 0.85;
      v.dot(rx + right / RANGE * R, ry + up / RANGE * R, [bc[0] * lit, bc[1] * lit, bc[2] * lit], 0.006);
    }
    v.dot(rx, ry, MID, 0.003);
    if (missile && Math.floor(t * 4) % 2) v.text('SKIMMER', rx, ry - R - 0.07, 0.035, RED, 0.5);

    v.text(score, -A + 0.08, 0.86, 0.065, GREEN);
    for (i = 0; i < lives; i++) {
      var lx = -A + 0.1 + i * 0.1, ly = 0.79;
      v.line(lx - 0.035, ly, lx + 0.04, ly, MID); v.line(lx + 0.04, ly, lx + 0.025, ly + 0.014, MID);
      v.line(lx + 0.025, ly + 0.014, lx - 0.035, ly + 0.014, MID); v.line(lx - 0.035, ly + 0.014, lx - 0.035, ly, MID);
      v.line(lx - 0.012, ly + 0.014, lx - 0.008, ly + 0.026, MID); v.line(lx - 0.008, ly + 0.026, lx + 0.012, ly + 0.026, MID);
      v.line(lx + 0.012, ly + 0.026, lx + 0.014, ly + 0.014, MID); v.line(lx + 0.012, ly + 0.021, lx + 0.05, ly + 0.021, MID);
    }
    if (hush && !demo) v.text('SOUND OFF', -A + 0.08, -0.93, 0.03, LOW);
    if (glass) {
      var gl = glass.life, segs = glass.segs;
      for (i = 0; i < segs.length; i += 5) {
        var k2 = segs[i + 4] * gl;
        v.line(segs[i] + jx, segs[i + 1] + jy, segs[i + 2] + jx, segs[i + 3] + jy, [GLASS[0] * k2, GLASS[1] * k2, GLASS[2] * k2], 0.0024);
      }
    }
    if (over > 0 && !demo) v.text('GAME OVER', 0, 0.3, 0.13, GREEN, 0.5);
    if (demo) {
      v.text('IRONFIELD', 0, 0.5, 0.17, GREEN, 0.5, 0.0042);
      v.text('KENJI MORO', 0, 0.42, 0.04, MID, 0.5);
      if (Math.floor(t * 1.6) % 2 || v.still) v.text('PRESS ANY KEY', 0, -0.7, 0.055, GREEN, 0.5);
      v.text('ARROWS DRIVE AND TURN - SPACE FIRES', 0, -0.83, 0.03, MID, 0.5);
      if (best) v.text('BEST ' + best, A - 0.08, -0.93, 0.035, MID, 1);
    }
  }

  NoshiGPU.vector({ title: 'Ironfield by Kenji Moro', persist: 0.5, frame: frame });
})();
