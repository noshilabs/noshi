// BELT LINE, by Kenji Moro: a rock belt round a small world, and a ship in it. Everything falls toward the world: the
// rocks, the ship, its shots and the dust of whatever breaks, so a shot fired along the orbit flies off straight and
// one fired against it curls in. Nothing wraps; at the rim of the field a long pull turns everything back. Each rock
// shows the seam it will break along, and the two halves go round on orbits of their own. Now and then a hunter comes
// in from the rim under its own power, and its shots fall like everything else. The dotted line ahead of the ship is
// where it will be in two seconds; red where that ends on the world. Until a key is pressed it plays itself.
//
//   left, right: turn      up: thrust      space: fire      down: jump      M: sound      (A, D, W and S work too)

(function () {
  var GM = 0.2, WORLD = 0.105, SOFT = 0.003, TILT = 0.4;
  var SIZE = [0, 0.048, 0.078, 0.125], WORTH = [0, 100, 50, 20];
  var WHITE = [1, 1, 1], ROCK = [0.86, 0.88, 0.9], GREY = [0.5, 0.52, 0.56], DIM = [0.28, 0.29, 0.31], FAINT = [0.13, 0.13, 0.14];
  var RED = [1, 0.3, 0.2];
  // the ship: a round cabin, a nose, two swept fins
  var CABIN = [], NOSE = [0.017, 0, 0.05, 0], FIN = [-0.006, 0.016, -0.036, 0.032, -0.028, 0.011];
  for (var k = 0; k < 8; k++) CABIN.push(Math.cos(k * 0.7854) * 0.017, Math.sin(k * 0.7854) * 0.017);
  // the hunter: a small triangle with three hooked arms, always turning
  var CORE = [0.022, 0, -0.011, 0.019, -0.011, -0.019];
  var ARM = [0.022, 0, 0.052, 0, Math.cos(0.5) * 0.06, Math.sin(0.5) * 0.06];
  var A = 1.6, t = 0, demo = true, ship = null, shots, rocks, dust, flares, sparks, hunter, score, best = 0, lives, wave;
  var lull, cool, over, wait, jumpCool, age = 0, seed = 1;
  var p = [0, 0], q = [0, 0], ghost = { x: 0, y: 0, vx: 0, vy: 0 }, aimer = { x: 0, y: 0, vx: 0, vy: 0 };

  /** The same numbers every time from the same seed, so a thumbnail is always the same picture. */
  function rand() {
    seed = (seed + 0x6d2b79f5) | 0;
    var r = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  }
  function across(d, half) { return d - 2 * half * Math.round(d / (2 * half)); }
  function dist(a, b) { return Math.hypot(b.x - a.x, b.y - a.y); }

  /** One small step of falling toward the world. */
  function fall(o, h) {
    var r2 = o.x * o.x + o.y * o.y, g = GM / ((r2 + SOFT) * Math.sqrt(r2 + 1e-6));
    o.vx -= o.x * g * h; o.vy -= o.y * g * h;
  }
  /** Past the rim of the field the pull grows the further out it goes, and the speed outward bleeds off. */
  function rim(o, h) {
    var ex = A - 0.05, ey = 0.95, over;
    if ((over = Math.abs(o.x) - ex) > 0) { o.vx -= Math.sign(o.x) * over * 16 * h; if (o.vx * o.x > 0) o.vx *= 1 - 2.5 * h; }
    if ((over = Math.abs(o.y) - ey) > 0) { o.vy -= Math.sign(o.y) * over * 16 * h; if (o.vy * o.y > 0) o.vy *= 1 - 2.5 * h; }
  }
  function move(o, h) { o.x += o.vx * h; o.y += o.vy * h; }
  function onWorld(o, pad) { return o.x * o.x + o.y * o.y < (WORLD + pad) * (WORLD + pad); }

  // ---- sound: a few small voices, made after the first key, only while someone plays ----
  var ear = null, hush = false, noise = null, hiss = null, hissGain = null;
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
  /** The engine's hiss runs all the time, turned up only while it burns. */
  function burn(on) {
    if (!ear) return;
    if (!hiss) {
      hiss = ear.createBufferSource();
      hiss.buffer = noise;
      hiss.loop = true;
      var f = ear.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 520;
      hissGain = ear.createGain();
      hissGain.gain.value = 0;
      hiss.connect(f); f.connect(hissGain); hissGain.connect(ear.destination);
      hiss.start();
    }
    hissGain.gain.setTargetAtTime(on && !hush && !demo ? 0.09 : 0, ear.currentTime, 0.03);
  }

  // ---- rocks ----
  /** A rough round outline, its corners going round the same way. */
  function outline(radius) {
    var pts = [], n = 11 + Math.floor(rand() * 3);
    for (var i = 0; i < n; i++) {
      var a = (i + (rand() - 0.5) * 0.5) / n * 6.2832, r = radius * (0.74 + rand() * 0.26);
      pts.push(Math.cos(a) * r, Math.sin(a) * r);
    }
    return pts;
  }
  /** The seam runs between two corners about opposite, with a kink in it. */
  function rock(size, x, y, vx, vy, pts, a, spin) {
    var n = pts.length / 2, i = Math.floor(rand() * n), j = (i + Math.floor(n / 2) + Math.floor(rand() * 3) - 1) % n, r = 0;
    for (var c = 0; c < n; c++) r = Math.max(r, Math.hypot(pts[c * 2], pts[c * 2 + 1]));
    var dx = pts[j * 2] - pts[i * 2], dy = pts[j * 2 + 1] - pts[i * 2 + 1], bend = (rand() - 0.5) * 0.36;
    rocks.push({
      size: size, x: x, y: y, vx: vx, vy: vy, pts: pts, a: a, spin: spin, i: i, j: j, r: r,
      mx: (pts[i * 2] + pts[j * 2]) / 2 - dy * bend, my: (pts[i * 2 + 1] + pts[j * 2 + 1]) / 2 + dx * bend,
    });
  }
  /** The longest edge of a half gets a new corner, pushed out a little, so a half still looks like a rock. */
  function roughen(q) {
    var n = q.length / 2, at = 0, most = 0;
    for (var i = 0; i < n; i++) {
      var b = (i + 1) % n, len = Math.hypot(q[b * 2] - q[i * 2], q[b * 2 + 1] - q[i * 2 + 1]);
      if (len > most) { most = len; at = i; }
    }
    var e = (at + 1) % n, dx = q[e * 2] - q[at * 2], dy = q[e * 2 + 1] - q[at * 2 + 1], out = (rand() - 0.3) * 0.26;
    q.splice((at + 1) * 2, 0, (q[at * 2] + q[e * 2]) / 2 + dy * out, (q[at * 2 + 1] + q[e * 2 + 1]) / 2 - dx * out);
  }
  /** It comes apart along its seam: each half its own rock, pushed off the seam and on a little by the shot. */
  function halve(k, kx, ky) {
    var n = k.pts.length / 2, ca = Math.cos(k.a), sa = Math.sin(k.a), ends = [[k.i, k.j], [k.j, k.i]];
    for (var h = 0; h < 2; h++) {
      var q = [], c = ends[h][0];
      for (var guard = 0; guard <= n; guard++) {
        q.push(k.pts[c * 2], k.pts[c * 2 + 1]);
        if (c === ends[h][1]) break;
        c = (c + 1) % n;
      }
      q.push(k.mx, k.my);
      var cx = 0, cy = 0, m = q.length / 2, i;
      for (i = 0; i < m; i++) { cx += q[i * 2]; cy += q[i * 2 + 1]; }
      cx /= m; cy /= m;
      for (i = 0; i < m; i++) { q[i * 2] -= cx; q[i * 2 + 1] -= cy; }
      while (q.length < 18) roughen(q);
      var wx = cx * ca - cy * sa, wy = cx * sa + cy * ca, d = Math.hypot(wx, wy) || 1, push = 0.08 + rand() * 0.06;
      rock(k.size - 1, k.x + wx, k.y + wy, k.vx + wx / d * push + kx * 0.06, k.vy + wy / d * push + ky * 0.06,
        q, k.a, k.spin + (rand() - 0.5) * 2.4);
    }
  }
  /** The point (lx, ly) of a rock, where it is on the field, into `out`. */
  function place(k, lx, ly, out) {
    var ca = Math.cos(k.a), sa = Math.sin(k.a);
    out[0] = k.x + lx * ca - ly * sa; out[1] = k.y + lx * sa + ly * ca;
    return out;
  }

  // ---- the game ----
  function begin(self) {
    demo = self; score = 0; lives = 3; wave = 0; over = 0; lull = 0; age = 0;
    shots = []; rocks = []; dust = []; flares = []; sparks = []; hunter = null;
    launch();
    field();
  }
  /** The ship comes in on a round orbit, at the quietest place on it. */
  function launch() {
    var at = Math.PI / 2, room = -1, r = 0.62;
    for (var k = 0; k < 16; k++) {
      var a = k / 16 * 6.2832, x = Math.cos(a) * r, y = Math.sin(a) * r, near = 9;
      for (var i = 0; i < rocks.length; i++) near = Math.min(near, Math.hypot(rocks[i].x - x, rocks[i].y - y));
      if (hunter) near = Math.min(near, Math.hypot(hunter.x - x, hunter.y - y));
      if (near > room) { room = near; at = a; }
    }
    var s = Math.sqrt(GM / r);
    ship = { x: Math.cos(at) * r, y: Math.sin(at) * r, vx: -Math.sin(at) * s, vy: Math.cos(at) * s, a: at + Math.PI / 2, safe: 2.5, gone: 0, jump: 0, burn: false };
    cool = 0; jumpCool = 0;
  }
  /** A new belt, the rocks spread round the orbit away from the ship; from the third some go round the wrong way. */
  function field() {
    wave++;
    var count = Math.min(4 + wave, 9), from = Math.atan2(ship.y, ship.x);
    for (var i = 0; i < count; i++) {
      var r = 0.42 + rand() * 0.46, a = from + 0.9 + (i + rand() * 0.7) / count * (6.2832 - 1.8);
      var dir = wave >= 3 && rand() < 0.25 ? -1 : 1, s = Math.sqrt(GM / r) * (0.9 + rand() * 0.16);
      rock(3, Math.cos(a) * r, Math.sin(a) * r, -Math.sin(a) * s * dir, Math.cos(a) * s * dir, outline(SIZE[3]), rand() * 6.2832, (rand() - 0.5) * 1.6);
    }
    ship.safe = Math.max(ship.safe, 1.2);
    wait = 13 + rand() * 9;
  }
  function burst(x, y, vx, vy, c, count, speed) {
    for (var i = 0; i < count; i++) {
      var a = rand() * 6.2832, s = speed * (0.3 + rand());
      sparks.push({ x: x, y: y, vx: vx + Math.cos(a) * s, vy: vy + Math.sin(a) * s, a: rand() * 6, spin: (rand() - 0.5) * 9, len: 0.008 + rand() * 0.02, life: 0.6 + rand() * 0.9, c: c });
    }
  }
  function flare(kind, x, y, x2, y2, life, c) { flares.push({ kind: kind, x: x, y: y, x2: x2, y2: y2, life: life, max: life, c: c }); }
  function lose() {
    burst(ship.x, ship.y, ship.vx * 0.5, ship.vy * 0.5, WHITE, 18, 0.35);
    flare('ring', ship.x, ship.y, 0.09, 0, 0.5, WHITE);
    ship.gone = 1.9;
    lives--;
    burn(false);
    sound('noise', 2400, 60, 1.1, 0.35);
  }
  function crack(k, s) {
    score += WORTH[k.size];
    if (!demo) best = Math.max(best, score);
    place(k, k.pts[k.i * 2], k.pts[k.i * 2 + 1], p);
    place(k, k.pts[k.j * 2], k.pts[k.j * 2 + 1], q);
    flare('line', p[0], p[1], q[0], q[1], 0.35, WHITE);
    burst(k.x, k.y, k.vx, k.vy, ROCK, 3 + k.size * 3, 0.18);
    rocks.splice(rocks.indexOf(k), 1);
    if (k.size > 1) {
      var d = Math.hypot(s.vx, s.vy) || 1;
      halve(k, s.vx / d, s.vy / d);
    }
    sound('noise', 300 + k.size * 500, 50, 0.25 + k.size * 0.12, 0.3);
    if (!rocks.length) lull = 2;
  }
  /** Where to put a hunter's shot. A young hunter leads its aim in a straight line; from the third wave it lets
   *  each heading it might fire on fall a while, beside where the ship will fall, and fires the one that passes
   *  nearest. */
  function aimFrom(h, speed) {
    var d = dist(h, ship), lead = d / speed;
    var base = Math.atan2(ship.y + ship.vy * lead - h.y, ship.x + ship.vx * lead - h.x);
    if (!h.sharp) return base + (rand() - 0.5) * 0.25;
    var best = base, near = 9;
    for (var k = -7; k <= 7; k++) {
      var a = base + k * 0.08;
      ghost.x = h.x; ghost.y = h.y; ghost.vx = h.vx + Math.cos(a) * speed; ghost.vy = h.vy + Math.sin(a) * speed;
      aimer.x = ship.x; aimer.y = ship.y; aimer.vx = ship.vx; aimer.vy = ship.vy;
      for (var s = 0; s < 70; s++) {
        fall(ghost, 1 / 30); move(ghost, 1 / 30); fall(aimer, 1 / 30); move(aimer, 1 / 30);
        if (onWorld(ghost, 0)) break;
        var m = dist(ghost, aimer);
        if (m < near) { near = m; best = a; }
      }
    }
    return best;
  }
  function hunt() {
    var a = rand() * 6.2832;
    hunter = {
      x: Math.max(-A - 0.1, Math.min(A + 0.1, Math.cos(a) * 3)), y: Math.max(-1.1, Math.min(1.1, Math.sin(a) * 3)),
      vx: 0, vy: 0, spin: 0, life: 16, cool: 2, round: rand() * 6.2832, sharp: wave >= 3, beat: 0,
    };
  }
  function slay() {
    score += hunter.sharp ? 1000 : 500;
    if (!demo) best = Math.max(best, score);
    burst(hunter.x, hunter.y, hunter.vx, hunter.vy, RED, 22, 0.32);
    flare('ring', hunter.x, hunter.y, 0.12, 0, 0.45, RED);
    sound('noise', 3000, 80, 0.8, 0.35);
    hunter = null;
  }

  /** The ship's own pilot, for the attract mode: keep a round orbit, and shoot what's nearest when the orbit's good. */
  function pilot() {
    var c = { turn: 0, thrust: false, fire: false, jump: false };
    if (ship.gone > 0 || ship.jump > 0) return c;
    var r = Math.hypot(ship.x, ship.y), ux = ship.x / r, uy = ship.y / r;
    var spin = ship.x * ship.vy - ship.y * ship.vx >= 0 ? 1 : -1, vc = Math.sqrt(GM / r);
    var dvx = -uy * vc * spin + ux * (0.6 - r) * 0.8 - ship.vx, dvy = ux * vc * spin + uy * (0.6 - r) * 0.8 - ship.vy;
    var need = Math.hypot(dvx, dvy) > (r < 0.34 ? 0.06 : 0.22), aim = null, near = 9, i, k, heading;
    for (i = 0; i < rocks.length; i++) {
      k = rocks[i];
      var d = dist(ship, k) - k.r;
      if (d < near) { near = d; aim = k; }
      // one about to land on it: away
      var cx = k.x - ship.x, cy = k.y - ship.y;
      if (d < 0.07 && cx * (k.vx - ship.vx) + cy * (k.vy - ship.vy) < 0 && ship.safe <= 0) c.jump = true;
    }
    if (hunter && dist(ship, hunter) < 0.9) { aim = hunter; near = dist(ship, hunter); }
    if (need) heading = Math.atan2(dvy, dvx);
    else if (aim) {
      var lead = near / 1.1;
      heading = Math.atan2(aim.y + (aim.vy - ship.vy) * lead - ship.y, aim.x + (aim.vx - ship.vx) * lead - ship.x);
    } else return c;
    var off = across(heading - ship.a, Math.PI);
    c.turn = off > 0.04 ? 1 : off < -0.04 ? -1 : 0;
    if (need) c.thrust = Math.abs(off) < 0.35;
    // it lets the belt be seen a while before it starts on it, and never shoots as fast as a player can
    else c.fire = Math.abs(off) < 0.1 && near < 0.75 && age > 4 && cool < -0.12;
    return c;
  }

  function frame(v, dt) {
    dt = Math.min(dt, 0.05);
    t += dt;
    age += dt;
    A = v.aspect;
    if (!ship) { seed = v.still ? 1980 : Date.now() % 1000000007; begin(true); }
    if (demo && v.tap()) begin(false);
    if (!demo && v.tap('KeyM')) { hush = !hush; burn(false); }
    var i, j, k, s, b, f, c;

    // the controls: the player's, or the ship's own
    if (demo) c = pilot();
    else c = {
      turn: (v.down('ArrowLeft') || v.down('KeyA') ? 1 : 0) - (v.down('ArrowRight') || v.down('KeyD') ? 1 : 0),
      thrust: v.down('ArrowUp') || v.down('KeyW'), fire: v.down('Space'), jump: v.tap('ArrowDown') || v.tap('KeyS'),
    };
    var alive = ship.gone <= 0 && ship.jump <= 0;

    if (ship.gone > 0) {
      ship.gone -= dt;
      if (ship.gone <= 0) {
        if (lives > 0) launch();
        else if (!over) { over = 4; ship.gone = 99; }
      }
    } else if (ship.jump > 0) {
      // between here and wherever it comes out
      ship.jump -= dt;
      if (ship.jump <= 0) {
        // a round orbit somewhere, the same way round; one jump in six loses most of its speed on the way
        var r = 0.36 + rand() * 0.52, a = rand() * 6.2832, dir = ship.x * ship.vy - ship.y * ship.vx >= 0 ? 1 : -1;
        var sp = Math.sqrt(GM / r) * (rand() < 1 / 6 ? 0.45 : 1);
        ship.x = Math.cos(a) * r; ship.y = Math.sin(a) * r;
        ship.vx = -Math.sin(a) * sp * dir; ship.vy = Math.cos(a) * sp * dir;
        ship.a = Math.atan2(ship.vy, ship.vx);
        ship.safe = 0.35;
        flare('grow', ship.x, ship.y, 0.08, 0, 0.35, WHITE);
      }
    } else {
      ship.a += c.turn * 4 * dt;
      ship.burn = c.thrust;
      ship.safe -= dt;
      cool -= dt;
      jumpCool -= dt;
      var ca = Math.cos(ship.a), sa = Math.sin(ship.a);
      if (c.fire && cool <= 0 && shots.length < 6) {
        shots.push({ x: ship.x + ca * 0.05, y: ship.y + sa * 0.05, vx: ship.vx + ca * 1.05, vy: ship.vy + sa * 1.05, life: 2.4, px: ship.x, py: ship.y });
        cool = 0.2;
        sound('square', 1300, 320, 0.09, 0.05);
      }
      if (c.jump && jumpCool <= 0) {
        flare('ring', ship.x, ship.y, 0.08, 0, 0.35, WHITE);
        ship.jump = 0.55;
        jumpCool = 2;
        ship.burn = false;
        sound('sine', 180, 1800, 0.4, 0.12);
      }
    }
    burn(ship.burn && alive);
    if (over > 0) {
      over -= dt;
      if (over <= 0) { begin(true); return; }
    }
    if (lull > 0) {
      lull -= dt;
      if (lull <= 0 && !rocks.length) field();
    }
    if (!hunter && ship.gone <= 0 && (wait -= dt) <= 0) { hunt(); wait = 18 + rand() * 12; }

    // everything falls, in small steps, so a close pass round the world comes out right
    var steps = Math.max(1, Math.ceil(dt * 150)), h = dt / steps;
    for (var step = 0; step < steps; step++) {
      if (ship.gone <= 0 && ship.jump <= 0) {
        if (ship.burn) { ship.vx += Math.cos(ship.a) * 0.85 * h; ship.vy += Math.sin(ship.a) * 0.85 * h; }
        fall(ship, h); rim(ship, h); move(ship, h);
        var speed = Math.hypot(ship.vx, ship.vy);
        if (speed > 1.5) { ship.vx *= 1.5 / speed; ship.vy *= 1.5 / speed; }
      }
      for (i = 0; i < rocks.length; i++) { k = rocks[i]; fall(k, h); rim(k, h); move(k, h); }
      for (i = shots.length - 1; i >= 0; i--) {
        s = shots[i];
        fall(s, h); move(s, h);
        var hit = null;
        for (j = 0; j < rocks.length && !hit; j++) if (dist(s, rocks[j]) < rocks[j].r * 0.88) hit = rocks[j];
        if (hit) crack(hit, s);
        else if (hunter && dist(s, hunter) < 0.048) { slay(); hit = true; }
        if (hit || onWorld(s, 0)) shots.splice(i, 1);
      }
      for (i = sparks.length - 1; i >= 0; i--) {
        b = sparks[i];
        fall(b, h);
        move(b, h);
        if (onWorld(b, 0)) sparks.splice(i, 1);
      }
    }
    for (i = shots.length - 1; i >= 0; i--) {
      s = shots[i];
      s.life -= dt;
      if (s.life <= 0 || Math.abs(s.x) > A + 0.1 || Math.abs(s.y) > 1.1) shots.splice(i, 1);
    }
    for (i = rocks.length - 1; i >= 0; i--) {
      k = rocks[i];
      k.a += k.spin * dt;
      if (onWorld(k, k.r * 0.5)) {
        // it comes down on the world: a flash on the ground there, and the dust of it
        var at = Math.atan2(k.y, k.x);
        flare('arc', at, 0, 0.5 + k.size * 0.2, 0, 0.7, WHITE);
        burst(Math.cos(at) * WORLD * 1.1, Math.sin(at) * WORLD * 1.1, Math.cos(at) * 0.1, Math.sin(at) * 0.1, ROCK, 4 + k.size * 2, 0.12);
        rocks.splice(i, 1);
        sound('sine', 120, 35, 0.5, 0.25);
        if (!rocks.length) lull = 2;
        continue;
      }
      if (alive && ship.safe <= 0 && dist(ship, k) < k.r * 0.8 + 0.02) { lose(); alive = false; }
    }
    if (alive && onWorld(ship, 0.012)) { lose(); alive = false; }

    if (hunter) {
      // it keeps a ring round the ship, off the world, and leaves when its time is up
      var u = hunter, gx, gy;
      u.life -= dt; u.spin += dt * 3.2; u.round += dt * 0.45;
      if (u.life > 0 && ship.gone <= 0) {
        gx = Math.max(-A + 0.15, Math.min(A - 0.15, ship.x + Math.cos(u.round) * 0.6));
        gy = Math.max(-0.85, Math.min(0.85, ship.y + Math.sin(u.round) * 0.6));
      } else { gx = u.x * 4 + 0.1; gy = u.y * 4; }
      var gr = Math.hypot(gx, gy);
      if (gr < 0.34) { gx *= 0.34 / gr; gy *= 0.34 / gr; }
      u.vx += ((gx - u.x) * 1.5 - u.vx * 1.1) * dt;
      u.vy += ((gy - u.y) * 1.5 - u.vy * 1.1) * dt;
      var ur = Math.hypot(u.x, u.y);
      if (ur < 0.26) { u.vx += u.x / ur * 2 * dt; u.vy += u.y / ur * 2 * dt; }
      var us = Math.hypot(u.vx, u.vy);
      if (us > 0.6) { u.vx *= 0.6 / us; u.vy *= 0.6 / us; }
      move(u, dt);
      u.beat -= dt;
      if (u.beat <= 0) { u.beat = 0.32; sound('triangle', u.spin % 2 < 1 ? 520 : 390, 380, 0.12, 0.05); }
      u.cool -= dt;
      if (u.cool <= 0 && u.life > 0 && alive) {
        var fa = aimFrom(u, 0.72);
        sparks.push({ x: u.x, y: u.y, vx: u.vx + Math.cos(fa) * 0.72, vy: u.vy + Math.sin(fa) * 0.72, life: 3.2, shot: true, c: RED });
        u.cool = 1.4 + rand() * 0.9;
        sound('sawtooth', 700, 140, 0.18, 0.05);
      }
      if (alive && ship.safe <= 0 && dist(ship, u) < 0.05) { lose(); alive = false; slay(); }
      else if (u.life <= 0 && (Math.abs(u.x) > A + 0.15 || Math.abs(u.y) > 1.15)) hunter = null;
    }
    for (i = sparks.length - 1; i >= 0; i--) {
      b = sparks[i];
      b.life -= dt;
      if (b.shot) {
        if (alive && ship.safe <= 0 && dist(ship, b) < 0.028) { lose(); alive = false; b.life = 0; }
      } else b.a += b.spin * dt;
      if (b.life <= 0) sparks.splice(i, 1);
    }
    for (i = flares.length - 1; i >= 0; i--) if ((flares[i].life -= dt) <= 0) flares.splice(i, 1);

    // ---- the picture ----
    // the corners of the field
    var cx = A - 0.04, cy = 0.96;
    for (i = -1; i <= 1; i += 2) for (j = -1; j <= 1; j += 2) {
      v.line(cx * i, cy * j, cx * i - 0.07 * i, cy * j, FAINT);
      v.line(cx * i, cy * j, cx * i, cy * j - 0.07 * j, FAINT);
    }
    globe(v);
    // where the ship will be: two seconds of falling, ahead of it
    if (alive) {
      ghost.x = ship.x; ghost.y = ship.y; ghost.vx = ship.vx; ghost.vy = ship.vy;
      for (s = 1; s <= 100; s++) {
        fall(ghost, 0.02); rim(ghost, 0.02); move(ghost, 0.02);
        if (onWorld(ghost, 0.01)) {
          v.line(ghost.x - 0.016, ghost.y - 0.016, ghost.x + 0.016, ghost.y + 0.016, RED);
          v.line(ghost.x - 0.016, ghost.y + 0.016, ghost.x + 0.016, ghost.y - 0.016, RED);
          break;
        }
        if (s % 5 === 0 && s > 5) { var fade = 0.32 * (1 - s / 115); v.dot(ghost.x, ghost.y, [fade, fade, fade], 0.0032); }
      }
    }
    for (i = 0; i < rocks.length; i++) {
      k = rocks[i];
      v.poly(k.pts, k.x, k.y, k.a, 1, ROCK);
      // the seam it will break along
      place(k, k.pts[k.i * 2], k.pts[k.i * 2 + 1], p);
      place(k, k.mx, k.my, q);
      v.line(p[0], p[1], q[0], q[1], DIM, 0.002);
      place(k, k.pts[k.j * 2], k.pts[k.j * 2 + 1], p);
      v.line(q[0], q[1], p[0], p[1], DIM, 0.002);
    }
    for (i = 0; i < shots.length; i++) {
      s = shots[i];
      v.line(s.x - s.vx * 0.022, s.y - s.vy * 0.022, s.x, s.y, WHITE, 0.0034);
    }
    for (i = 0; i < sparks.length; i++) {
      b = sparks[i];
      if (b.shot) { v.dot(b.x, b.y, RED, 0.0055); v.line(b.x - b.vx * 0.03, b.y - b.vy * 0.03, b.x, b.y, [0.5, 0.15, 0.1], 0.003); continue; }
      var m = Math.min(1, b.life * 1.5), ex = Math.cos(b.a) * b.len, ey = Math.sin(b.a) * b.len;
      v.line(b.x - ex, b.y - ey, b.x + ex, b.y + ey, [b.c[0] * m, b.c[1] * m, b.c[2] * m]);
    }
    for (i = 0; i < flares.length; i++) {
      f = flares[i];
      var w = f.life / f.max, col = [f.c[0] * w, f.c[1] * w, f.c[2] * w];
      if (f.kind === 'line') v.line(f.x, f.y, f.x2, f.y2, col, 0.004);
      else if (f.kind === 'ring' || f.kind === 'grow') {
        var rr = f.kind === 'ring' ? f.x2 * (1.2 - w) : f.x2 * w;
        ring(v, f.x, f.y, rr, col, 14);
      } else {
        // a flash along the ground where a rock came down, and a ring of heat over it
        for (j = -3; j < 3; j++) {
          var a0 = f.x + j * f.x2 / 6 * w, a1 = f.x + (j + 1) * f.x2 / 6 * w, rd = WORLD * (1.04 + (1 - w) * 0.25);
          v.line(Math.cos(a0) * WORLD * 1.02, Math.sin(a0) * WORLD * 1.02, Math.cos(a1) * WORLD * 1.02, Math.sin(a1) * WORLD * 1.02, col, 0.004);
          v.line(Math.cos(a0) * rd, Math.sin(a0) * rd, Math.cos(a1) * rd, Math.sin(a1) * rd, [col[0] * 0.5, col[1] * 0.5, col[2] * 0.5]);
        }
      }
    }
    if (hunter) {
      var hb = 0.75 + 0.25 * Math.sin(t * 14);
      v.poly(CORE, hunter.x, hunter.y, -hunter.spin * 1.6, 1, RED);
      for (j = 0; j < 3; j++) v.poly(ARM, hunter.x, hunter.y, hunter.spin + j * 2.0944, 1, RED, true);
      v.dot(hunter.x, hunter.y, [hb, hb * 0.4, hb * 0.25], 0.005);
    }
    // just launched, it blinks: nothing can touch it yet
    if (alive && (ship.safe <= 0 || Math.floor(t * 10) % 2)) {
      drawShip(v, ship.x, ship.y, ship.a, 1, WHITE);
      if (ship.burn) {
        var fl = 0.04 + rand() * 0.035, ba = ship.a + Math.PI, bx = ship.x + Math.cos(ba) * 0.02, by = ship.y + Math.sin(ba) * 0.02;
        for (j = -1; j <= 1; j++) v.line(bx, by, bx + Math.cos(ba + j * 0.3) * fl * (j ? 0.6 : 1), by + Math.sin(ba + j * 0.3) * fl * (j ? 0.6 : 1), GREY);
      }
    }

    v.text(score, -A + 0.08, 0.86, 0.065, WHITE);
    v.text('BELT ' + wave, 0, 0.885, 0.035, GREY, 0.5);
    for (i = 0; i < lives; i++) drawShip(v, A - 0.1 - i * 0.08, 0.9, Math.PI / 2, 0.7, GREY);
    if (hush && !demo) v.text('SOUND OFF', A - 0.08, -0.93, 0.03, DIM, 1);
    if (over > 0 && !demo) v.text('GAME OVER', 0, 0.3, 0.13, WHITE, 0.5);
    if (demo) {
      v.text('BELT LINE', 0, 0.5, 0.17, WHITE, 0.5, 0.0042);
      v.text('KENJI MORO', 0, 0.42, 0.04, GREY, 0.5);
      if (Math.floor(t * 1.6) % 2 || v.still) v.text('PRESS ANY KEY', 0, -0.68, 0.055, WHITE, 0.5);
      v.text('ARROWS TURN AND THRUST - SPACE FIRES - DOWN JUMPS', 0, -0.81, 0.03, GREY, 0.5);
      if (best) v.text('BEST ' + best, A - 0.08, -0.93, 0.035, GREY, 1);
    }
  }

  function ring(v, x, y, r, c, n) {
    for (var i = 0; i < n; i++) {
      var a0 = i / n * 6.2832, a1 = (i + 1) / n * 6.2832;
      v.line(x + Math.cos(a0) * r, y + Math.sin(a0) * r, x + Math.cos(a1) * r, y + Math.sin(a1) * r, c);
    }
  }
  function drawShip(v, x, y, a, s, c) {
    v.poly(CABIN, x, y, a, s, c);
    v.poly(NOSE, x, y, a, s, c, true);
    v.poly(FIN, x, y, a, s, c, true);
    v.poly(FIN, x, y, a, -s, c, true);
  }
  /** The world: its edge, and lines of latitude and longitude going round, tipped toward us, the far side left out. */
  var g0 = [0, 0, 0], g1 = [0, 0, 0];
  function sphere(lat, lon, out) {
    var x = Math.cos(lat) * Math.sin(lon), y = Math.sin(lat), z = Math.cos(lat) * Math.cos(lon);
    out[0] = x * WORLD; out[1] = (y * Math.cos(TILT) - z * Math.sin(TILT)) * WORLD; out[2] = y * Math.sin(TILT) + z * Math.cos(TILT);
  }
  function globe(v) {
    var i, j, spin = t * 0.3;
    ring(v, 0, 0, WORLD, GREY, 36);
    for (i = 0; i < 6; i++) {
      for (j = 0; j < 10; j++) {
        sphere(-1.5708 + j * 0.31416, spin + i * 0.5236, g0);
        sphere(-1.5708 + (j + 1) * 0.31416, spin + i * 0.5236, g1);
        if (g0[2] > 0 && g1[2] > 0) v.line(g0[0], g0[1], g1[0], g1[1], DIM, 0.0022);
      }
    }
    for (i = -1; i <= 1; i++) {
      for (j = 0; j < 24; j++) {
        sphere(i * 0.6, spin + j * 0.2618, g0);
        sphere(i * 0.6, spin + (j + 1) * 0.2618, g1);
        if (g0[2] > 0 && g1[2] > 0) v.line(g0[0], g0[1], g1[0], g1[1], DIM, 0.0022);
      }
    }
  }

  NoshiGPU.vector({ title: 'Belt Line by Kenji Moro', persist: 0.7, frame: frame });
})();
