// hollowrelay/game.js — HOLLOW RELAY, by Tomás Reyes, as you see and hear it. A salvage squad of three is
// sent to restart a dead relay station; something lives in its vents. This file reads the keys and mouse,
// moves the camera, draws the station, the squad and the swarm into the renderer's batches, places every
// light (the flashlights, muzzle flashes, red and amber emergency lamps, acid and the machines), runs the
// tracker and paints the small HUD over it all. Until a key or click the squad plays itself under the title;
// for a thumbnail it stages one fight in a corridor, draws it once and stops.
//
//   WASD move   mouse aim   hold click fire   R vent heat   E weld or cut a door   Q drop a sentry   M mute

(function (HR) {
  var cos = Math.cos, sin = Math.sin, atan2 = Math.atan2, hypot = Math.hypot, abs = Math.abs, floor = Math.floor, min = Math.min, max = Math.max, round = Math.round, random = Math.random, ceil = Math.ceil, PI = Math.PI;
  var T = HR.T, TAU = PI * 2, gfx = HR.gfx, A = HR.audio, G;
  var still = !!(window.ni && window.ni.still);
  var cv = document.getElementById('gl'), hud = document.getElementById('hud'), hx = hud.getContext('2d');
  var SANS = 'ui-sans-serif, -apple-system, "Helvetica Neue", sans-serif', MONO = 'ui-monospace, Menlo, monospace';
  var dpr = 1, cw = 1, ch = 1, zoom = 1, cam = { x: 0, y: 0, sx: 0, sy: 0 }, keys = {}, mouse = { x: 0, y: 0, down: false, seen: false };
  // held: paused, by Esc or P, or because the page is covered (the window has lost the keys) mid-game
  var once = {}, last = 0, demo = true, held = false, now = 0, genSpin = 0, coreSpin = 0, poly = new Float32Array(20000), view = [0, 0, 0, 0];
  var trk = { t: 0, period: 1.4, ping: -9, blips: [], near: 1e9 }, RANGE = 24 * T;
  var FLOOR = [0.36, 0.37, 0.38], CORR = [0.34, 0.35, 0.35], LIFT = [0.42, 0.43, 0.44], WALL = [0.1, 0.105, 0.115], RIM = [0.5, 0.52, 0.55];
  var CRATE = [0.4, 0.34, 0.24], CRIM = [0.6, 0.52, 0.36], BLACK = [0, 0, 0], WHITE = [1, 1, 1], ICHOR = [0.66, 0.63, 0.4], ACID = [0.55, 1, 0.12];
  var LEG = [0.07, 0.07, 0.08], SHELL = [0.17, 0.16, 0.18], ARMOR = [0.56, 0.57, 0.55], DARK = [0.15, 0.16, 0.17], BRASS = [0.78, 0.6, 0.3];
  var STRIPE = [[0.92, 0.92, 0.9], [0.3, 0.78, 0.82], [0.95, 0.55, 0.2]], AMBER = [1, 0.62, 0.15];

  function resize() {
    dpr = min(2, window.devicePixelRatio || 1); cw = window.innerWidth || 1; ch = window.innerHeight || 1;
    cv.width = hud.width = round(cw * dpr); cv.height = hud.height = round(ch * dpr);
    gfx.resize(cv.width, cv.height);
    zoom = max(cv.height / 600, cv.width / 1000);
  }
  function sr(s, k) { var x = sin(s * 91.37 + k * 17.71) * 43758.55; return x - floor(x); }
  function mix(a, b, k) { return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]; }

  function attract() { demo = true; G = HR.start((random() * 1e9) | 0, true); snap(); }
  function begin() { demo = false; G = HR.start((random() * 1e9) | 0, false); snap(); document.body.className = 'play'; }
  function snap() { cam.x = G.m[0].x; cam.y = G.m[0].y; trk.blips = []; }
  function press() {
    A.init();
    if (still) return true;
    if (held) { held = false; return true; }
    if (demo || (G.over && G.over.t > 1.5)) { begin(); return true; }
    return false;
  }

  function hold() { if (!demo && !G.over) { held = true; keys = {}; mouse.down = false; } }
  window.addEventListener('keydown', function (e) {
    var c = e.code;
    if ((c === 'Escape' || c === 'KeyP') && !held) { hold(); return; }
    if (c === 'KeyM') A.mute();
    if (!keys[c] && !e.metaKey && !e.ctrlKey && !press()) {
      if (c === 'KeyR') once.vent = 1;
      if (c === 'KeyE') once.weld = 1;
      if (c === 'KeyQ') once.drop = 1;
    }
    keys[c] = true;
    if (/^(Space|Arrow)/.test(c)) e.preventDefault();
  });
  window.addEventListener('keyup', function (e) { keys[e.code] = false; });
  window.addEventListener('pointerdown', function (e) { mouse.x = e.clientX; mouse.y = e.clientY; mouse.seen = true; if (!press() && e.button === 0) mouse.down = true; });
  window.addEventListener('pointerup', function () { mouse.down = false; });
  window.addEventListener('pointermove', function (e) { mouse.x = e.clientX; mouse.y = e.clientY; mouse.seen = true; });
  window.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  window.addEventListener('blur', function () { keys = {}; mouse.down = false; hold(); });
  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', function () { A.pause(document.hidden); });

  function k2(a, b) { return (keys[a] || keys[b]) ? 1 : 0; }
  function input() {
    var r = {
      x: k2('KeyD', 'ArrowRight') - k2('KeyA', 'ArrowLeft'), y: k2('KeyS', 'ArrowDown') - k2('KeyW', 'ArrowUp'),
      ax: cam.x + (mouse.x - cw / 2) * dpr / zoom, ay: cam.y + (mouse.y - ch / 2) * dpr / zoom, fire: mouse.down || !!keys.Space,
      vent: once.vent, weld: once.weld, drop: once.drop
    };
    once = {};
    return r;
  }

  HR.emit = function (name, x, y, a) {
    if (still || !A.ready) return;
    var dx = x - cam.x, d = hypot(dx, y - cam.y), v = 1 / (1 + d / 420);
    if (name === 'shot') v *= a;
    if (name === 'hurt' && a === 0) v = 1;
    A.play(name, max(-1, min(1, dx / 600)) * 0.8, min(1, v), a);
  };

  // ——— lights ———
  function light(x, y, r, c, i, dir, half, machine) {
    if (i < 0.02 || x + r < view[0] || x - r > view[2] || y + r < view[1] || y - r > view[3]) return;
    var omni = half === undefined || half < 0 || half >= 3.1;
    var m = G.W.vis(x, y, r, dir || 0, omni ? 4 : half + 0.08, poly, machine);
    gfx.L.fan({ x: x, y: y, r: r, c: c, i: i, dir: dir || 0, half: half === undefined ? 4 : half }, poly, m, omni);
  }
  function flashAt(m) {
    if (m.flash <= 0) return;
    var x = m.x + cos(m.ang) * 14, y = m.y + sin(m.ang) * 14;
    if (G.W.solidAt(x, y)) { x = m.x; y = m.y; }
    light(x, y, 330, [1, 0.72, 0.38], 1.8 * m.flash / 0.055);
  }
  function lights() {
    var W = G.W, t = G.t, i, m;
    G.m.forEach(function (m) {
      if (m.out) return;
      var flick = m.dead ? (random() < 0.1 ? 0.05 : 0.22) : m.down ? (random() < 0.04 ? 0.1 : 0.5) : 1;
      var dir = m.down || m.dead ? m.head + 1.2 : m.ang;
      if (m.i === 0) { light(m.x, m.y, 620, [1, 0.95, 0.86], 1.25 * flick, dir, 0.44); light(m.x, m.y, 110, [1, 0.95, 0.9], 0.22); }
      else { light(m.x, m.y, 460, [0.84, 0.93, 1], 0.85 * flick, dir, 0.36); if (!m.dead) light(m.x, m.y, 80, [0.85, 0.93, 1], 0.14); }
      flashAt(m);
    });
    G.turrets.forEach(function (tu) { if (!tu.dead && tu.deploy <= 0) light(tu.x, tu.y, 290, [1, 0.3, 0.25], tu.ammo ? 0.5 : 0.15, tu.ang, 0.22); flashAt(tu); });
    if (G.weld) { var dr = G.weld.dr, L = G.m[0], dl = hypot(L.x - dr.x, L.y - dr.y) || 1; light(dr.x + (L.x - dr.x) / dl * 18, dr.y + (L.y - dr.y) / dl * 18, 260, [0.65, 0.8, 1], 0.5 + random() * 0.9); }
    G.pools.forEach(function (p) { light(p.x, p.y, p.r * 2.6, ACID, 0.45 * min(1, (p.life - p.t) / 2)); });
    G.globs.forEach(function (g) { light(g.x, g.y, 80, ACID, 0.5); });
    for (i = 0; i < W.lamps.length; i++) {
      var lp = W.lamps[i], br = lp.broken && random() < 0.18 ? 0.1 : 1;
      if (lp.kind === 'beacon') light(lp.x, lp.y, 380, lp.col, 0.9 * br, t * lp.speed * 1.6 + lp.phase, -0.55);
      else if (lp.kind === 'strobe') { var s = (t * lp.speed * 0.45 + lp.phase / 6.28) % 1; light(lp.x, lp.y, 330, lp.col, (s < 0.07 || (s > 0.14 && s < 0.2) ? 1.3 : 0.07) * br); }
      else if (G.power) light(lp.x, lp.y, 260, lp.col, 0.3 * (random() < 0.015 ? 0.3 : 1));
    }
    var g = G.obj[0], c = G.obj[1], f = G.obj[2];
    if (G.power) light(g.x, g.y, 300, [0.35, 0.75, 1], 0.55 + 0.1 * sin(t * 8), 0, undefined, true);
    else light(g.x, g.y, 130, [1, 0.2, 0.1], 0.25 + 0.2 * sin(t * 3), 0, undefined, true);
    var ci = G.phase === 1 ? (G.held ? 0.3 + G.prog * 0.9 : 0.15) : G.phase > 1 ? 1.1 : 0.06;
    light(c.x, c.y, 380, [0.45, 0.65, 1], ci * (0.85 + 0.15 * sin(t * (4 + G.prog * 10))), 0, undefined, true);
    if (G.phase === 2) light(f.x, f.y, 220, [0.4, 1, 0.6], 0.55);
  }

  // ——— the station ———
  function station() {
    var W = G.W, S = gfx.S, Gl = gfx.G, x, y, tx, ty, i, c;
    var tx0 = max(0, floor(view[0] / T)), tx1 = min(W.w - 1, floor(view[2] / T)), ty0 = max(0, floor(view[1] / T)), ty1 = min(W.h - 1, floor(view[3] / T));
    for (ty = ty0; ty <= ty1; ty++) for (tx = tx0; tx <= tx1; tx++) {
      i = ty * W.w + tx; c = W.cell[i]; x = tx * T; y = ty * T;
      if (c === 1) S.rect(x, y, T, T, WALL, 1, 3);
      else if (c === 2) S.rect(x, y, T, T, CRATE, 1, 5);
      else { var d = W.deco[i]; S.rect(x, y, T, T, d === 1 ? CORR : d === 3 ? LIFT : FLOOR, 1, d === 1 ? 4 : 1); }
    }
    // Lit rims on wall faces and a soft shadow on the floor beside them.
    for (ty = ty0; ty <= ty1; ty++) for (tx = tx0; tx <= tx1; tx++) {
      c = W.cell[ty * W.w + tx];
      if (c !== 1 && c !== 2) continue;
      x = tx * T; y = ty * T;
      var rim = c === 1 ? RIM : CRIM;
      for (var k = 0; k < 4; k++) {
        var dx = [1, -1, 0, 0][k], dy = [0, 0, 1, -1][k], nx = tx + dx, ny = ty + dy;
        if (nx < 0 || ny < 0 || nx >= W.w || ny >= W.h || W.cell[ny * W.w + nx] === 1 || W.cell[ny * W.w + nx] === 2) continue;
        // The edge shared with the open cell runs from (ax, ay) to (bx, by); (dx, dy) points out into the room.
        var ax = x + (dx > 0 ? T : 0), ay = y + (dy > 0 ? T : 0), bx = ax + (dy ? T : 0), by = ay + (dx ? T : 0);
        S.quad(ax, ay, bx, by, bx - dx * 3, by - dy * 3, ax - dx * 3, ay - dy * 3, rim, 1, 0);
        S.v(ax, ay, BLACK, 0.5, 0); S.v(bx, by, BLACK, 0.5, 0); S.v(bx + dx * 14, by + dy * 14, BLACK, 0, 0);
        S.v(ax, ay, BLACK, 0.5, 0); S.v(bx + dx * 14, by + dy * 14, BLACK, 0, 0); S.v(ax + dx * 14, ay + dy * 14, BLACK, 0, 0);
      }
    }

    W.vents.forEach(function (v) {
      if (!vis(v.x, v.y, 20)) return;
      var j = v.rattle > 0 ? 2.5 : 0, jx = (random() - 0.5) * j, jy = (random() - 0.5) * j;
      S.rect(v.x - 13, v.y - 13, 26, 26, [0.2, 0.21, 0.22], 1);
      S.rect(v.x - 11, v.y - 11, 22, 22, BLACK, 1);
      S.box(v.x + jx + v.rattle * 5, v.y + jy - v.rattle * 3, 10, 10, v.rattle * 0.35, [0.34, 0.35, 0.36], 1, 2);
    });
    G.decals.forEach(function (dc) {
      if (!vis(dc.x, dc.y, dc.r * 3)) return;
      if (dc.kind === 0) {
        S.oval(dc.x, dc.y, dc.r, dc.r * 0.7, dc.a, ICHOR, 0.85, 9);
        for (var q = 0; q < 3; q++) S.disc(dc.x + (sr(dc.seed, q) - 0.5) * dc.r * 3, dc.y + (sr(dc.seed, q + 5) - 0.5) * dc.r * 3, dc.r * (0.15 + sr(dc.seed, q + 9) * 0.25), ICHOR, 0.8, 6);
      } else if (dc.kind === 1) S.disc(dc.x, dc.y, dc.r, BLACK, 0.55, 8);
      else S.oval(dc.x, dc.y, dc.r, dc.r * 0.8, dc.a, [0.16, 0.2, 0.05], 0.65, 12);
    });

    // The lift, the generator and the relay core.
    var f = G.obj[2], lx = f.x - 2 * T, ly = f.y - 2 * T;
    if (vis(f.x, f.y, 90)) {
      S.rect(lx, ly, 128, 7, AMBER, 1, 6); S.rect(lx, ly + 121, 128, 7, AMBER, 1, 6); S.rect(lx, ly, 7, 128, AMBER, 1, 6); S.rect(lx + 121, ly, 7, 128, AMBER, 1, 6);
      if (G.phase === 2) Gl.ring(f.x, f.y, 60, 1.5, [0.5, 1, 0.7], 0.25 + 0.15 * sin(G.t * 5), 4, PI / 4, PI / 4 + TAU);
    }
    var g = G.obj[0];
    if (vis(g.x, g.y, 60)) {
      S.rect(g.x - 32, g.y - 32, 64, 64, [0.18, 0.19, 0.2], 1, 3);
      S.disc(g.x, g.y, 27, [0.33, 0.34, 0.35], 1, 22); S.disc(g.x, g.y, 22, [0.1, 0.11, 0.12], 1, 22);
      for (i = 0; i < 6; i++) { var a = genSpin + i * TAU / 6; S.box(g.x + cos(a) * 11, g.y + sin(a) * 11, 10, 3, a + 0.3, [0.5, 0.51, 0.52], 1); }
      S.disc(g.x, g.y, 5, [0.42, 0.44, 0.46], 1, 10);
      if (G.power) { Gl.ring(g.x, g.y, 25, 2, [0.4, 0.8, 1], 0.45, 32); Gl.glow(g.x, g.y, 46, [0.3, 0.65, 1], 0.2); }
      else Gl.disc(g.x + 24, g.y - 24, 2, [1, 0.2, 0.1], 0.5 + 0.5 * sin(G.t * 3), 8);
    }
    var co = G.obj[1];
    if (vis(co.x, co.y, 70)) {
      var ci = G.phase === 1 ? (G.held ? 0.25 + G.prog * 0.75 : 0.1) : G.phase > 1 ? 1 : 0.04;
      S.rect(co.x - 32, co.y - 32, 64, 64, [0.16, 0.17, 0.19], 1, 3);
      S.disc(co.x, co.y, 30, [0.28, 0.29, 0.31], 1, 26); S.disc(co.x, co.y, 25, [0.07, 0.08, 0.09], 1, 26);
      for (i = 0; i < 3; i++) { var a0 = coreSpin + i * TAU / 3; S.ring(co.x, co.y, 23, 6, [0.46, 0.48, 0.52], 1, 8, a0, a0 + 1.5); Gl.ring(co.x, co.y, 21, 2, [0.5, 0.75, 1], 0.5 * ci, 8, a0, a0 + 1.5); }
      S.disc(co.x, co.y, 8, [0.22, 0.26, 0.32], 1, 12);
      Gl.glow(co.x, co.y, 70, [0.4, 0.62, 1], 0.35 * ci); Gl.disc(co.x, co.y, 6, [0.75, 0.88, 1], 0.9 * ci, 12);
    }

    W.doors.forEach(function (dr) {
      if (!vis(dr.x, dr.y, 60)) return;
      function pr(u0, u1, v0, v1, c, a, k) { if (dr.hz) S.rect(dr.x + u0, dr.y + v0, u1 - u0, v1 - v0, c, a, k); else S.rect(dr.x + v0, dr.y + u0, v1 - v0, u1 - u0, c, a, k); }
      var pl = 48 * (1 - dr.open * 0.94), dent = dr.weld > 0 ? (1 - dr.hp / 360) * 3 : 0, jit = dent * sin(G.t * 31);
      pr(-54, -46, -14, 14, [0.22, 0.23, 0.25], 1); pr(46, 54, -14, 14, [0.22, 0.23, 0.25], 1);
      if (dr.broken) {
        var bx = dr.hz ? 1 : 0, by = 1 - bx;
        S.box(dr.x - (40 * bx), dr.y - (40 * by), 9, 5, (dr.hz ? 0 : 1.57) + 0.5, [0.3, 0.31, 0.32], 1);
        S.box(dr.x + (40 * bx), dr.y + (40 * by), 9, 5, (dr.hz ? 0 : 1.57) - 0.6, [0.3, 0.31, 0.32], 1);
      } else if (pl > 1) {
        pr(-48, -48 + pl, -8 + jit, 8 + jit, [0.37, 0.39, 0.41], 1); pr(48 - pl, 48, -8 - jit, 8 - jit, [0.37, 0.39, 0.41], 1);
        pr(-48 + pl - 7, -48 + pl, -8, 8, AMBER, 1, 6); pr(48 - pl, 48 - pl + 7, -8, 8, AMBER, 1, 6);
      }
      if (dr.weld > 0) {
        pr(-1.5, 1.5, -9, 9, [0.62, 0.58, 0.5], 1);
        if (dr.hz) Gl.line(dr.x, dr.y - 9, dr.x, dr.y + 9, 2.5, [1, 0.45, 0.1], 0.15 + dr.glow * 0.8); else Gl.line(dr.x - 9, dr.y, dr.x + 9, dr.y, 2.5, [1, 0.45, 0.1], 0.15 + dr.glow * 0.8);
      }
      var lx = dr.x + (dr.hz ? -50 : 11), ly = dr.y + (dr.hz ? 11 : -50);
      Gl.disc(lx, ly, 1.6, dr.broken ? [0.3, 0.3, 0.3] : dr.weld > 0 ? [1, 0.15, 0.1] : dr.open > 0.5 ? [0.3, 1, 0.5] : AMBER, 0.85, 6);
    });

    W.lamps.forEach(function (lp) {
      if (!vis(lp.x, lp.y, 20) || (lp.kind === 'panel' && !G.power)) return;
      var wall = W.solidAt(lp.x, lp.y - 8) ? [0, -6] : W.solidAt(lp.x, lp.y + 8) ? [0, 6] : W.solidAt(lp.x - 8, lp.y) ? [-6, 0] : [6, 0];
      if (lp.kind === 'panel') { Gl.box(lp.x, lp.y, 7, 2, 0, lp.col, 0.25, 0); return; }
      S.rect(lp.x + wall[0] - 5, lp.y + wall[1] - 4, 10, 8, [0.16, 0.16, 0.17], 1);
      var on = lp.kind === 'beacon' ? 0.55 + 0.45 * cos(G.t * lp.speed * 1.6 + lp.phase - atan2(cam.y - lp.y, cam.x - lp.x)) : (((G.t * lp.speed * 0.45 + lp.phase / 6.28) % 1) < 0.2 ? 1 : 0.15);
      Gl.disc(lp.x + wall[0], lp.y + wall[1], 2.6, lp.col, on, 8); Gl.glow(lp.x + wall[0], lp.y + wall[1], 16, lp.col, on * 0.3);
    });
  }
  function vis(x, y, r) { return x + r > view[0] && x - r < view[2] && y + r > view[1] && y - r < view[3]; }

  // ——— the swarm ———
  /** A creature, or its corpse: a jointed fringe of legs round a carapace in segments. */
  function bug(b, corpse) {
    if (!vis(b.x, b.y, 50)) return;
    var S = gfx.S, Gl = gfx.G, k = b.k, L = k.len * (1 + (b.h || 0) * 0.22), x = b.x, y = b.y, a = b.ang, ca = cos(a), sa = sin(a);
    var em = b.emerge > 0 ? max(0, 1 - b.emerge / 0.7) : 1, fade = corpse ? max(0, min(1, (40 - b.t) / 4)) : 1;
    if (em <= 0) return;
    L *= 0.35 + 0.65 * em;
    var tw = corpse ? max(0, 1 - b.t / 1.6) : 0, curl = corpse ? 0.8 + tw * 0.3 * sin(G.t * 47 + b.seed * 9) : b.sleep ? 0.65 : 0;
    var shell = mix(b.type === 'brute' ? [0.25, 0.23, 0.21] : SHELL, WHITE, b.hit > 0 ? 0.7 : 0), lw = k.r / 9;
    if (b.h > 0.05) S.oval(x + 5, y + 7, L * 0.9, L * 0.6, a, BLACK, 0.45 * b.h, 10);
    var n = k.legs, fw = b.type === 'brute' ? 2 : 0;
    for (var i = fw; i < n; i++) {
      var side = i % 2 ? 1 : -1, row = (i >> 1) / max(1, (n >> 1) - 1);
      var ph = b.gait * 2.2 + ((((i >> 1) + (side > 0 ? 1 : 0)) % 2) ? PI : 0) + tw * sin(G.t * 60 + i);
      var hip = a + side * (0.6 + row * 1.7 + sin(ph) * 0.3 * (1 - curl));
      var hx = x + ca * L * (0.15 - row * 0.3), hy = y + sa * L * (0.15 - row * 0.3);
      var kl = L * (0.8 - curl * 0.35), kx = hx + cos(hip) * kl, ky = hy + sin(hip) * kl;
      var fa = hip + side * (0.55 - curl * 2.4) + (row - 0.5) * 0.3, fl = L * (0.95 - curl * 0.4);
      S.line(hx, hy, kx, ky, 2.3 * lw, LEG, fade); S.line(kx, ky, kx + cos(fa) * fl, ky + sin(fa) * fl, 1.4 * lw, LEG, fade);
    }
    if (b.type === 'brute') {
      for (i = -1; i <= 1; i += 2) {
        var sx = x + ca * L * 0.45 - sa * L * 0.38 * i, sy = y + sa * L * 0.45 + ca * L * 0.38 * i, s1 = a + i * (0.55 + sin(b.gait * 2 + i) * 0.12), mx = sx + cos(s1) * L * 0.75, my = sy + sin(s1) * L * 0.75;
        S.line(sx, sy, mx, my, 4, [0.2, 0.19, 0.18], fade); S.line(mx, my, mx + cos(s1 - i * 1.1) * L * 0.7, my + sin(s1 - i * 1.1) * L * 0.7, 2.5, [0.32, 0.3, 0.27], fade, 0.6 * fade);
      }
      for (i = 0; i < 4; i++) { var o = L * (0.35 - i * 0.3); S.oval(x + ca * o, y + sa * o, L * 0.24, L * (0.6 - i * 0.07), a, mix(shell, BLACK, i * 0.08), fade, 12); S.line(x + ca * (o - L * 0.15) - sa * L * 0.5, y + sa * (o - L * 0.15) + ca * L * 0.5, x + ca * (o - L * 0.15) + sa * L * 0.5, y + sa * (o - L * 0.15) - ca * L * 0.5, 1.2, BLACK, 0.5 * fade); }
      S.tri(x + ca * L * 0.85, y + sa * L * 0.85, x + ca * L * 0.5 - sa * L * 0.25, y + sa * L * 0.5 + ca * L * 0.25, x + ca * L * 0.5 + sa * L * 0.25, y + sa * L * 0.5 - ca * L * 0.25, shell, fade, 0);
    } else {
      var spit = b.type === 'spit', ab = spit ? 0.62 : 0.55, ax = x - ca * L * ab, ay = y - sa * L * ab;
      S.oval(ax, ay, L * (spit ? 0.78 : 0.6), L * (spit ? 0.6 : 0.36), a, spit ? mix([0.24, 0.29, 0.11], WHITE, b.hit > 0 ? 0.6 : 0) : shell, fade, 14);
      S.oval(ax + sa * L * 0.1, ay - ca * L * 0.1, L * 0.36, L * 0.1, a, [0.45, 0.43, 0.45], 0.45 * fade, 8);
      for (i = 0; i < 3; i++) { var r0 = L * (0.25 + i * 0.3); S.line(x - ca * r0 - sa * L * 0.22, y - sa * r0 + ca * L * 0.22, x - ca * r0 + sa * L * 0.22, y - sa * r0 - ca * L * 0.22, 1, BLACK, 0.5 * fade); }
      S.oval(x, y, L * 0.34, L * 0.28, a, mix(shell, WHITE, 0.08), fade, 10);
      var hx2 = x + ca * L * 0.45, hy2 = y + sa * L * 0.45;
      S.oval(hx2, hy2, L * 0.2, L * 0.16, a, LEG, fade, 8);
      var bite = b.atkT > 0.45 ? 0.15 : 0.45;
      S.line(hx2, hy2, hx2 + cos(a - bite) * L * 0.38, hy2 + sin(a - bite) * L * 0.38, 1.6, LEG, fade, 0.3);
      S.line(hx2, hy2, hx2 + cos(a + bite) * L * 0.38, hy2 + sin(a + bite) * L * 0.38, 1.6, LEG, fade, 0.3);
      if (spit && !corpse) Gl.oval(ax, ay, L * 0.6, L * 0.44, a, [0.5, 0.95, 0.15], 0.16 + 0.1 * sin(G.t * 5 + b.seed * 9), 12);
    }
    // The pale lights along a creature's back: all that shows of one in the dark.
    if (!corpse && !b.sleep) {
      var pulse = 0.4 + 0.3 * sin(G.t * 3 + b.seed * 20), dots = b.type === 'brute' ? 4 : 2;
      for (i = 0; i < dots; i++) { var dd = L * (0.25 + i * 0.28); Gl.disc(x - ca * dd, y - sa * dd, 1.3 * lw, [0.6, 0.95, 0.88], pulse * em, 6); }
    }
  }

  // ——— the squad ———
  function marine(m) {
    var S = gfx.S, Gl = gfx.G, x = m.x, y = m.y, a = m.ang, ca = cos(a), sa = sin(a), st = STRIPE[m.i];
    if (!vis(x, y, 40) || m.out) return;
    var armor = mix(ARMOR, [0.9, 0.15, 0.1], m.hurtT > 0 ? 0.45 : 0);
    if (m.down || m.dead) {
      var h = m.head + 1.2, hc = cos(h), hs = sin(h);
      S.oval(x, y, 13, 7, h, m.dead ? [0.3, 0.3, 0.29] : armor, 1, 12);
      S.disc(x + hc * 12, y + hs * 12, 5.5, [0.4, 0.42, 0.41], 1, 10);
      S.box(x - hs * 9, y + hc * 9, 11, 2, h + 0.4, DARK, 1);
      if (m.down) { Gl.ring(x, y, 20, 1.5, [1, 0.25, 0.2], 0.35, 24, -1.57, -1.57 + TAU * m.bleed / 30); if (m.revive > 0) Gl.ring(x, y, 24, 2, WHITE, 0.7, 24, -1.57, -1.57 + TAU * m.revive / 2.5); }
      return;
    }
    var w = m.walk * 0.11, hc2 = cos(m.head), hs2 = sin(m.head), sw = sin(w) * 6 * min(1, hypot(m.vx, m.vy) / 60);
    S.oval(x - hs2 * 5 + hc2 * sw, y + hc2 * 5 + hs2 * sw, 4, 2.8, m.head, DARK, 1, 8);
    S.oval(x + hs2 * 5 - hc2 * sw, y - hc2 * 5 - hs2 * sw, 4, 2.8, m.head, DARK, 1, 8);
    S.box(x - ca * 8, y - sa * 8, 4.5, 8, a, [0.27, 0.29, 0.27], 1);
    S.oval(x, y, 8, 11, a, armor, 1, 14);
    S.oval(x - sa * 9, y + ca * 9, 5, 4, a, mix(armor, WHITE, 0.1), 1, 8);
    S.oval(x + sa * 9, y - ca * 9, 5, 4, a, mix(armor, WHITE, 0.1), 1, 8);
    S.oval(x + sa * 9, y - ca * 9, 3, 2.2, a, st, 1, 8);
    var r = m.recoil * 3, gx = x + ca * (13 - r) - sa * 3.5, gy = y + sa * (13 - r) + ca * 3.5;
    S.line(x - sa * 9, y + ca * 9, gx - ca * 6, gy - sa * 6, 3.5, mix(armor, BLACK, 0.25), 1);
    S.line(x + sa * 9, y - ca * 9, gx + ca * 5, gy + sa * 5, 3.5, mix(armor, BLACK, 0.25), 1);
    S.box(gx, gy, 12, 2.2, a, [0.13, 0.14, 0.15], 1);
    S.box(gx - ca * 4 + sa * 2.5, gy - sa * 4 - ca * 2.5, 2.5, 1.8, a, [0.2, 0.21, 0.22], 1);
    S.disc(x + ca, y + sa, 6.2, [0.44, 0.46, 0.45], 1, 12);
    S.oval(x + ca * 4, y + sa * 4, 2.4, 4.6, a, [0.05, 0.07, 0.09], 1, 8);
    var mx = gx + ca * 12, my = gy + sa * 12;
    Gl.disc(gx + ca * 11, gy + sa * 11, 1.5, WHITE, 0.9, 6);
    if (m.heat > 20) Gl.glow(mx, my, 5, [1, 0.45, 0.1], m.heat / 100 * 0.6);
    if (m.flash > 0) {
      var fk = m.flash / 0.055;
      Gl.glow(mx + ca * 5, my + sa * 5, 20, [1, 0.8, 0.45], 0.9 * fk);
      Gl.line(mx, my, mx + ca * (16 + random() * 10), my + sa * (16 + random() * 10), 3, [1, 0.9, 0.6], fk, 0);
      Gl.line(mx - sa * 6, my + ca * 6, mx + sa * 6, my - ca * 6, 1.5, [1, 0.8, 0.5], 0.6 * fk, 0.6 * fk);
    }
  }
  function sentry(t) {
    if (!vis(t.x, t.y, 30)) return;
    var S = gfx.S, Gl = gfx.G, s = t.deploy > 0 ? 1 - t.deploy / 0.8 : 1, ca = cos(t.ang), sa = sin(t.ang);
    for (var i = 0; i < 3; i++) { var a = i * TAU / 3 + 0.5; S.line(t.x, t.y, t.x + cos(a) * 12 * s, t.y + sin(a) * 12 * s, 2, DARK, 1); }
    S.disc(t.x, t.y, 6.5, t.dead ? [0.12, 0.12, 0.12] : [0.24, 0.25, 0.26], 1, 10);
    if (t.dead) return;
    var r = t.recoil * 2;
    S.box(t.x + ca * (9 - r), t.y + sa * (9 - r), 6, 1.5, t.ang, [0.12, 0.12, 0.13], 1);
    S.box(t.x, t.y, 5, 4, t.ang, [0.38, 0.39, 0.4], 1);
    Gl.disc(t.x - ca * 3, t.y - sa * 3, 1.4, [1, 0.2, 0.15], t.ammo ? 0.5 + 0.5 * sin(G.t * 6) : 0.2, 6);
    if (t.flash > 0) Gl.glow(t.x + ca * 15, t.y + sa * 15, 14, [1, 0.8, 0.45], 0.8);
  }

  function draw() {
    var S = gfx.S, Gl = gfx.G, L = G.m[0], i, p;
    var hw = cv.width / 2 / zoom + 48, hh = cv.height / 2 / zoom + 48, cx = cam.x + cam.sx, cy = cam.y + cam.sy;
    view[0] = cx - hw; view[1] = cy - hh; view[2] = cx + hw; view[3] = cy + hh;
    gfx.begin();
    station();
    G.pools.forEach(function (pl) {
      var f = min(1, (pl.life - pl.t) / 2, pl.t * 6);
      S.oval(pl.x, pl.y, pl.r, pl.r * 0.82, pl.x, [0.32, 0.45, 0.07], 0.85 * f, 14);
      Gl.oval(pl.x, pl.y, pl.r * (0.8 + 0.05 * sin(G.t * 4 + pl.x)), pl.r * 0.65, pl.x, [0.45, 0.85, 0.08], 0.16 * f, 14);
    });
    G.corpses.forEach(function (c) { bug(c, true); });
    var list = G.bugs.slice().sort(function (a, b) { return a.h - b.h; });
    list.forEach(function (b) { bug(b, false); });
    for (i = 0; i < G.parts.length; i++) {
      p = G.parts[i];
      if (!vis(p.x, p.y, 30)) continue;
      var life = 1 - p.t / p.life;
      if (p.k === 0) Gl.line(p.x, p.y, p.x - p.vx * 0.03, p.y - p.vy * 0.03, 1.3, [1, 0.75, 0.35], life, 0);
      else if (p.k === 1) S.box(p.x, p.y - p.z * 0.5, 2.6, 1.1, p.rot, BRASS, min(1, life * 4));
      else if (p.k === 3) S.disc(p.x, p.y, 1.4 * p.s, ICHOR, 1, 5);
      else if (p.k === 4) Gl.ring(p.x, p.y, p.s * (0.6 + p.t / p.life), 0.8, ACID, 0.5 * life, 8);
      else if (p.k === 5) S.box(p.x, p.y, 3 * p.s, 1.6 * p.s, p.rot, SHELL, min(1, life * 3));
    }
    G.turrets.forEach(sentry);
    for (i = 2; i >= 0; i--) marine(G.m[i]);
    for (i = 0; i < G.parts.length; i++) { p = G.parts[i]; if (p.k === 2 && vis(p.x, p.y, 40)) S.disc(p.x, p.y, (5 + p.t * 16) * p.s, [0.55, 0.55, 0.57], 0.15 * (1 - p.t / p.life), 10); }
    G.shots.forEach(function (s) { Gl.line(s.x1, s.y1, s.x2, s.y2, 1.4, [1, 0.85, 0.55], 0.15, 0.9 * s.t / 0.05); });
    G.globs.forEach(function (g) { S.disc(g.x, g.y, 4, BLACK, 0.3, 8); Gl.glow(g.x, g.y - g.z * 0.6, 10, ACID, 0.6); Gl.disc(g.x, g.y - g.z * 0.6, 2.5, [0.8, 1, 0.5], 0.9, 8); });
    if (G.weld) { var dr = G.weld.dr, u = (random() - 0.5) * 30; Gl.glow(dr.x + (dr.hz ? 0 : u * 0.2), dr.y + (dr.hz ? u * 0.2 : 0), 26, [0.7, 0.85, 1], 0.5 + random() * 0.5); }
    if (!L.dead && !G.over) {
      var la = L.ang, mx = L.x + cos(la) * 24, my = L.y + sin(la) * 24, d = G.W.ray(L.x, L.y, cos(la), sin(la), 640);
      if (d > 26) { Gl.line(mx, my, L.x + cos(la) * d, L.y + sin(la) * d, 0.9, [1, 0.22, 0.15], 0.16, 0.03); Gl.disc(L.x + cos(la) * d, L.y + sin(la) * d, 1.4, [1, 0.3, 0.2], 0.7, 6); }
    }
    if (G.phase < 3) {
      var o = G.obj[G.phase];
      if (hypot(L.x - o.x, L.y - o.y) < 26 * T) {
        for (i = 0; i < 48; i += 2) Gl.ring(o.x, o.y, o.rad, 1.2, WHITE, G.inZone ? 0.16 : 0.07, 1, i * TAU / 48 + G.t * 0.1, (i + 1) * TAU / 48 + G.t * 0.1);
        if (G.prog > 0) Gl.ring(o.x, o.y, o.rad + 5, 2, WHITE, 0.45, 64, -1.5708, -1.5708 + G.prog * TAU);
      }
    }
    lights();
    gfx.render(cx, cy, zoom, { t: now, hurt: G.hurt * 0.9 + (L.hp < 30 && !demo ? 0.25 + 0.1 * sin(now * 5) : 0), amb: G.power ? 0.05 : 0.032 });
  }

  // ——— HUD ———
  function txt(s, x, y, size, al, align, mono, col) { hx.font = size + 'px ' + (mono ? MONO : SANS); hx.textAlign = align || 'left'; hx.fillStyle = col || 'rgba(255,255,255,' + al + ')'; hx.fillText(s, x, y); }
  function spaced(s, x, y, size, al, gap, align) {
    hx.font = size + 'px ' + SANS; hx.textAlign = 'left'; hx.fillStyle = 'rgba(255,255,255,' + al + ')';
    var w = 0, i;
    for (i = 0; i < s.length; i++) w += hx.measureText(s[i]).width + gap;
    w -= gap;
    x = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
    for (i = 0; i < s.length; i++) { hx.fillText(s[i], x, y); x += hx.measureText(s[i]).width + gap; }
  }
  function bar(x, y, w, f, col) { hx.fillStyle = 'rgba(255,255,255,.13)'; hx.fillRect(x, y, w, 1); hx.fillStyle = col; hx.fillRect(x, y - 0.5, w * max(0, min(1, f)), 2); }
  function compass(a) { return ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'][((round(a / (PI / 4)) % 8) + 8) % 8]; }
  function clock(s) { s = floor(s); return floor(s / 60) + ':' + ('0' + s % 60).slice(-2); }
  var RED = 'rgba(255,80,70,.95)', AMB = 'rgba(255,170,60,.95)';

  function tracker(dt) {
    var L = G.m[0], near = 1e9;
    G.bugs.forEach(function (b) { if (!b.sleep) near = min(near, hypot(b.x - L.x, b.y - L.y)); });
    trk.near = near; trk.t += dt;
    if (trk.t < trk.period) return;
    trk.t = 0; trk.ping = now;
    var inR = near < RANGE;
    trk.period = inR ? 0.32 + 1.05 * near / RANGE : 1.6;
    trk.blips = G.bugs.filter(function (b) { return !b.sleep && hypot(b.x - L.x, b.y - L.y) < RANGE; }).map(function (b) {
      var d = hypot(b.x - L.x, b.y - L.y);
      return { dx: b.x - L.x, dy: b.y - L.y, d: d, born: now + d / RANGE * 0.55 };
    });
    if (!still && !demo) A.play(inR ? 'ping' : 'tick', 0, 1, inR ? 1 - near / RANGE : 0);
  }
  function hudTracker() {
    var R = 52, cx = 28 + R, cy = ch - 30 - R, L = G.m[0], i;
    hx.lineWidth = 1;
    for (i = 1; i <= 3; i++) { hx.strokeStyle = 'rgba(255,255,255,' + (i === 3 ? 0.16 : 0.07) + ')'; hx.beginPath(); hx.arc(cx, cy, R * i / 3, 0, TAU); hx.stroke(); }
    hx.fillStyle = 'rgba(255,255,255,.05)'; hx.beginPath(); hx.moveTo(cx, cy); hx.arc(cx, cy, R, L.ang - 0.44, L.ang + 0.44); hx.fill();
    var age = now - trk.ping;
    if (age < 0.55) { hx.strokeStyle = 'rgba(255,255,255,' + 0.35 * (1 - age / 0.55) + ')'; hx.beginPath(); hx.arc(cx, cy, R * age / 0.55, 0, TAU); hx.stroke(); }
    trk.blips.forEach(function (b) {
      if (now < b.born) return;
      var k = 1 - (now - b.born) / 1.3;
      if (k <= 0) return;
      var x = cx + b.dx / RANGE * R, y = cy + b.dy / RANGE * R, close = b.d < 7 * T;
      hx.fillStyle = close ? 'rgba(255,80,70,' + k * 0.18 + ')' : 'rgba(255,255,255,' + k * 0.12 + ')'; hx.beginPath(); hx.arc(x, y, 5, 0, TAU); hx.fill();
      hx.fillStyle = close ? 'rgba(255,90,80,' + k + ')' : 'rgba(255,255,255,' + k * 0.9 + ')'; hx.beginPath(); hx.arc(x, y, 1.8, 0, TAU); hx.fill();
    });
    hx.fillStyle = 'rgba(255,255,255,.8)'; hx.fillRect(cx - 1, cy - 1, 2, 2);
    spaced('TRACKER', cx + R + 14, cy + R - 14, 11, 0.35, 1.5);
    var m = trk.near < RANGE ? round(trk.near / T) + ' m' : '—';
    txt(m, cx + R + 14, cy + R + 2, 12, 0.85, 'left', true, trk.near < 7 * T ? RED : null);
  }
  function hudDraw() {
    hx.setTransform(dpr, 0, 0, dpr, 0, 0); hx.clearRect(0, 0, cw, ch);
    var L = G.m[0], i, y;
    hudTracker();
    for (i = 0, y = ch - 36; i < G.barks.length; i++) {
      var b = G.barks[G.barks.length - 1 - i], al = min(1, b.t) * (1 - i * 0.25);
      hx.font = '12px ' + SANS; var w1 = hx.measureText(b.who + '   ').width, w2 = hx.measureText(b.text).width;
      txt(b.who, cw / 2 - (w1 + w2) / 2, y, 12, 0.45 * al); txt(b.text, cw / 2 - (w1 + w2) / 2 + w1, y, 12, 0.88 * al);
      y -= 18;
    }
    if (G.phase < 3) {
      var o = G.obj[G.phase], d = hypot(o.x - L.x, o.y - L.y);
      spaced('OBJECTIVE ' + (G.phase + 1) + ' / 3', 24, 30, 11, 0.4, 1.5);
      txt(o.label, 24, 48, 13, 0.92);
      if (G.inZone) { bar(24, 60, 170, G.prog, 'rgba(255,255,255,.85)'); txt((G.phase === 1 ? 'relay restart ' : G.phase === 0 ? 'generator spinning up ' : 'lift rising ') + floor(G.prog * 100) + '%', 24, 76, 11, 0.55); }
      else txt(round(d / T) + ' m ' + compass(atan2(o.y - L.y, o.x - L.x)), 24, 66, 11, 0.5, 'left', true);
      var sx = (o.x - cam.x) * zoom / dpr + cw / 2, sy = (o.y - cam.y) * zoom / dpr + ch / 2, M = 46;
      if (sx < M || sy < M || sx > cw - M || sy > ch - M) {
        var ang = atan2(sy - ch / 2, sx - cw / 2), k = min((cw / 2 - M) / abs(cos(ang) || 1e-6), (ch / 2 - M) / abs(sin(ang) || 1e-6));
        var ex = cw / 2 + cos(ang) * k, ey = ch / 2 + sin(ang) * k;
        hx.save(); hx.translate(ex, ey); hx.rotate(ang); hx.strokeStyle = 'rgba(255,255,255,.55)'; hx.lineWidth = 1.5;
        hx.beginPath(); hx.moveTo(-5, -6); hx.lineTo(2, 0); hx.lineTo(-5, 6); hx.stroke(); hx.restore();
      }
    }
    txt(clock(G.time) + '   ' + G.kills + ' killed', cw / 2, 30, 11, 0.4, 'center', true);
    for (i = 1, y = 30; i < 3; i++, y += 34) {
      var m = G.m[i], st = m.dead ? 'lost' : m.down ? 'down ' + ceil(m.bleed) + 's' : m.vent > 0 ? 'venting' : '';
      txt(m.name, cw - 24, y, 12, m.dead ? 0.3 : 0.75, 'right');
      if (st) txt(st, cw - 24 - 74, y, 11, 0, 'right', false, m.down ? RED : m.dead ? 'rgba(255,255,255,.3)' : AMB);
      if (!m.dead) bar(cw - 24 - 70, y + 10, 70, m.hp / 100, m.down || m.hp < 35 ? RED : 'rgba(255,255,255,.7)');
    }
    if (demo) {
      spaced('HOLLOW RELAY', cw / 2, ch * 0.42, 13, 0.92, 6, 'center');
      if (!still) {
        txt('press any key to start', cw / 2, ch * 0.42 + 44, 11, 0.5 + 0.25 * sin(now * 2.5), 'center');
        txt('WASD move · mouse aim · hold click fire · R vent · E weld · Q sentry · M mute', cw / 2, ch - 14, 11, 0.32, 'center');
      }
      return;
    }
    var vx = cw - 24 - 160, vy = ch - 70;
    spaced('HEALTH', vx, vy, 11, 0.4, 1.5); bar(vx, vy + 9, 160, L.hp / 100, L.hp < 35 ? RED : 'rgba(255,255,255,.85)');
    spaced('HEAT', vx, vy + 30, 11, 0.4, 1.5); bar(vx, vy + 39, 160, L.heat / 100, 'rgba(255,170,60,' + (0.35 + 0.6 * L.heat / 100) + ')');
    if (L.vent > 0) txt('venting', vx + 160, vy + 30, 11, 0, 'right', false, AMB);
    txt('sentries ' + G.sentries, vx + 160, vy, 11, 0.4, 'right', true);
    if (A.muted) txt('muted', vx + 160, vy + 58, 11, 0.35, 'right');
    var hint = '';
    G.W.doors.forEach(function (dr) { if (!dr.broken && hypot(dr.x - L.x, dr.y - L.y) < 80) hint = dr.weld > 0 ? 'E  cut the weld' : 'E  weld the door'; });
    G.m.forEach(function (mm) { if (mm.down && !mm.dead && hypot(mm.x - L.x, mm.y - L.y) < 46) hint = 'reviving ' + mm.name; });
    if (G.weld) hint = G.weld.cut ? 'cutting' : 'welding';
    if (hint && !G.over) txt(hint, cw / 2, ch / 2 + 70, 11, 0.55, 'center');
    if (mouse.seen && !G.over) {
      var gap = 5 + L.heat * 0.07, c = L.vent > 0 ? AMB : 'rgba(255,255,255,.85)';
      hx.fillStyle = c;
      hx.fillRect(mouse.x - gap - 5, mouse.y - 0.5, 5, 1); hx.fillRect(mouse.x + gap, mouse.y - 0.5, 5, 1);
      hx.fillRect(mouse.x - 0.5, mouse.y - gap - 5, 1, 5); hx.fillRect(mouse.x - 0.5, mouse.y + gap, 1, 5);
      hx.fillRect(mouse.x - 0.5, mouse.y - 0.5, 1, 1);
    }
    if (G.over) {
      var ov = G.over, cy = ch / 2 - 60;
      hx.fillStyle = 'rgba(0,0,0,' + min(0.6, ov.t * 0.4) + ')'; hx.fillRect(0, 0, cw, ch);
      spaced(ov.win ? 'RELAY ONLINE' : 'SIGNAL LOST', cw / 2, cy, 13, 0.95, 6, 'center');
      txt(ov.win ? 'The lift is rising. The station is talking again.' : 'The relay stays dark.', cw / 2, cy + 22, 12, 0.55, 'center');
      [['score', String(ov.score)], ['time', clock(ov.time)], ['squad out', (ov.win ? ov.surv + 1 : 0) + ' of 3'], ['killed', String(ov.kills)]].forEach(function (r, k) {
        txt(r[0], cw / 2 - 8, cy + 58 + k * 20, 11, 0.45, 'right'); txt(r[1], cw / 2 + 8, cy + 58 + k * 20, 12, 0.9, 'left', true);
      });
      if (ov.t > 1.5) txt('click to play again', cw / 2, cy + 154, 11, 0.45, 'center');
    }
    if (held) {
      hx.fillStyle = 'rgba(0,0,0,0.55)'; hx.fillRect(0, 0, cw, ch);
      spaced('PAUSED', cw / 2, ch / 2 - 6, 13, 0.95, 6, 'center');
      txt('click or press a key to go on', cw / 2, ch / 2 + 16, 11, 0.5, 'center');
    }
  }

  function camera(dt) {
    var L = G.m[0], lx, ly;
    if (!demo && mouse.seen) { lx = (mouse.x - cw / 2) * dpr / zoom * 0.25; ly = (mouse.y - ch / 2) * dpr / zoom * 0.25; }
    else { lx = cos(L.ang) * 60; ly = sin(L.ang) * 60; }
    var lm = hypot(lx, ly);
    if (lm > 130) { lx *= 130 / lm; ly *= 130 / lm; }
    var k = min(1, dt * 5);
    cam.x += (L.x + lx - cam.x) * k; cam.y += (L.y + ly - cam.y) * k;
    var s = G.shake * G.shake * 14;
    cam.sx = (random() - 0.5) * 2 * s; cam.sy = (random() - 0.5) * 2 * s;
  }

  function frame(ts) {
    requestAnimationFrame(frame);
    var dt = min(0.05, max(0, (ts - last) / 1000));
    last = ts;
    if (document.hidden || !dt) return;
    if (held) { draw(); hudDraw(); return; }
    now += dt;
    var inp = demo ? null : input(), n = dt > 0.0175 ? 2 : 1;
    for (var i = 0; i < n; i++) { HR.step(dt / n, inp); if (inp) inp.vent = inp.weld = inp.drop = 0; }
    if (demo && (G.over && G.over.t > 4 || G.t > 420)) attract();
    if (G.over && document.body.className) document.body.className = '';
    genSpin += dt * (G.power ? 9 : G.phase === 0 && G.inZone ? 2 + G.prog * 6 : 0);
    coreSpin += dt * (G.phase === 1 && G.held ? 0.6 + G.prog * 5 : G.phase > 1 ? 4 : 0.05);
    camera(dt);
    tracker(dt);
    A.update(dt, G.alarm && !G.over);
    if (A.ready && G.bugs.length && random() < dt * 0.5) { var b = G.bugs[floor(random() * G.bugs.length)]; HR.emit('chitter', b.x, b.y); }
    draw();
    hudDraw();
  }

  /** The thumbnail: the squad in a corridor, the swarm coming down it, one burst in the air. */
  function stage() {
    G = HR.start(7, false); demo = false;
    var W = G.W, best = W.legs[0];
    W.legs.forEach(function (lg) { if (max(lg.x1 - lg.x0, lg.y1 - lg.y0) > max(best.x1 - best.x0, best.y1 - best.y0)) best = lg; });
    var hz = best.x1 - best.x0 > best.y1 - best.y0, ux = hz ? 1 : 0, uy = 1 - ux, x0 = (best.x0 + (hz ? 1.5 : 1.5)) * T, y0 = (best.y0 + 1.5) * T, len = (hz ? best.x1 - best.x0 : best.y1 - best.y0) * T;
    W.doors.forEach(function (dr) { dr.open = 1; W.setDoor(dr, false); });
    G.bugs.length = 0; G.spawnT = 999;
    var L = G.m[0];
    L.x = x0 + ux * 90; L.y = y0 + uy * 90; L.ang = L.head = atan2(uy, ux);
    G.m[1].x = L.x - ux * 40 - uy * 26; G.m[1].y = L.y - uy * 40 + ux * 26; G.m[2].x = L.x - ux * 46 + uy * 26; G.m[2].y = L.y - uy * 46 - ux * 26;
    G.m[1].ang = G.m[2].ang = G.m[1].head = G.m[2].head = L.ang;
    for (var i = 0; i < 13; i++) {
      var u = min(len, 330 + i * 26 + random() * 60), v = (random() - 0.5) * 60;
      var b = HR.addBug(i === 5 ? 'spit' : 'run', x0 + ux * u - uy * v, y0 + uy * u + ux * v, 0);
      if (W.solidAt(b.x, b.y)) { b.x = x0 + ux * u; b.y = y0 + uy * u; }
      b.ang = atan2(-uy, -ux);
    }
    G.pools.push({ x: L.x + ux * 150 + uy * 22, y: L.y + uy * 150 - ux * 22, r: 26, life: 9, t: 2 });
    for (i = 0; i < 46; i++) {
      var nb = null, nd = 1e9;
      G.bugs.forEach(function (bb) { var d = hypot(bb.x - L.x, bb.y - L.y); if (d < nd) { nd = d; nb = bb; } });
      HR.step(1 / 60, { x: 0, y: 0, ax: nb ? nb.x : L.x + ux * 100, ay: nb ? nb.y : L.y + uy * 100, fire: i > 20 });
    }
    L.flash = 0.05; G.m[1].flash = 0.04; G.shake = 0; G.hurt = 0;
    cam.x = L.x + ux * 130; cam.y = L.y + uy * 130; cam.sx = cam.sy = 0;
    trk.near = 300; trk.ping = -9;
    trk.blips = G.bugs.map(function (bb) { return { dx: bb.x - L.x, dy: bb.y - L.y, d: hypot(bb.x - L.x, bb.y - L.y), born: -0.2 }; });
    now = 0;
  }

  resize();
  if (!gfx.init(cv)) { hx.setTransform(dpr, 0, 0, dpr, 0, 0); txt('Hollow Relay needs WebGL2.', cw / 2, ch / 2, 12, 0.6, 'center'); return; }
  gfx.resize(cv.width, cv.height);
  if (still) { stage(); draw(); hudDraw(); return; }
  attract();
  requestAnimationFrame(function (ts) { last = ts; requestAnimationFrame(frame); });
})(window.HR);
