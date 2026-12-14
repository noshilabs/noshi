// hollowrelay/sim.js — everything that happens on the station, with nothing drawn. The squad of three,
// the swarm and its three kinds, the doors, welds, sentries, acid, sparks and shell casings, the
// director that decides when a vent opens, and the three jobs of the mission: power the generator,
// hold the relay core while it restarts, and get to the lift. One step moves the whole state on by dt;
// game.js draws it and turns events into sound through HR.emit, which is absent when this runs headless.

(function (HR) {
  var cos = Math.cos, sin = Math.sin, atan2 = Math.atan2, hypot = Math.hypot, abs = Math.abs, floor = Math.floor, min = Math.min, max = Math.max, sqrt = Math.sqrt, round = Math.round, random = Math.random, pow = Math.pow, PI = Math.PI;
  var T = HR.T, TAU = PI * 2, G;
  var KINDS = HR.KINDS = {
    run: { hp: 26, r: 9, speed: 205, acc: 9, dmg: 7, legs: 6, len: 15, value: 10, kb: 150 },
    spit: { hp: 60, r: 12, speed: 118, acc: 6, dmg: 9, legs: 8, len: 13, value: 25, kb: 70 },
    brute: { hp: 300, r: 19, speed: 82, acc: 3, dmg: 22, legs: 6, len: 24, value: 120, kb: 12 }
  };
  var LINES = {
    contact: ['Contact', 'Movement', 'Got one', 'In the vents'],
    vent: ['Venting', 'Barrel’s hot'],
    down: ['I’m down!', 'It got me'],
    up: ['Back on my feet', 'Good. Go.'],
    hurt: ['Hit!', 'It bit me', 'Burning!'],
    door: ['They’re through the door!'],
    power: ['Power’s back. Core is east.'],
    hold: ['Restart’s running. Hold here.', 'Watch the vents.', 'Here they come.'],
    core: ['Relay’s live. Lift, now.', 'That’s the signal. Get to the lift.'],
    dry: ['Sentry’s dry']
  };
  function fx() { if (HR.emit) HR.emit.apply(null, arguments); }
  function rnd(a, b) { return a + random() * (b - a); }
  function ri(a, b) { return a + floor(random() * (b - a + 1)); }
  function wrapA(a) { return a - round(a / TAU) * TAU; }
  function turn(a, b, rate) { var d = wrapA(b - a); return a + max(-rate, min(rate, d)); }
  function dist(a, b) { return hypot(a.x - b.x, a.y - b.y); }
  function pickOf(list) { return list[floor(random() * list.length)]; }

  function marine(i, x, y) {
    return { i: i, name: ['You', 'Ilves', 'Okafor'][i], x: x, y: y, vx: 0, vy: 0, r: 11, ang: 0, head: 0, hp: 100, heat: 0, vent: 0, ventRate: 0,
      fireT: 0, flash: 0, recoil: 0, walk: 0, down: false, dead: false, out: false, bleed: 0, revive: 0, barkT: 2 + i, tgt: null, tgtT: 0,
      scan: random() * 6, hurtT: 0, quiet: 9 };
  }

  /** A fresh mission on the station grown from seed. demo means the leader plays itself. */
  HR.start = function (seed, demo) {
    var W = HR.makeWorld(seed), d = W.dock, x = (d.cx + 0.5) * T, y = (d.cy + 0.5) * T;
    G = HR.G = {
      W: W, seed: seed, demo: demo, t: 0, time: 0, phase: 0, prog: 0, held: false, power: false, alarm: false, over: null,
      m: [marine(0, x, y), marine(1, x - 34, y - 26), marine(2, x - 34, y + 26)],
      bugs: [], corpses: [], parts: [], decals: [], shots: [], globs: [], pools: [], turrets: [], barks: [],
      sentries: 3, kills: 0, score: 0, shake: 0, hurt: 0, noise: null, weld: null, spawnT: 24, bruteT: 0,
      bugF: new Float32Array(W.n), folF: new Float32Array(W.n), objF: new Float32Array(W.n), fT: 0, ver: -1, folCell: -1, objPhase: -1,
      head: new Int32Array(W.n), nextB: new Int32Array(512), inZone: false
    };
    G.obj = [
      { rm: W.gen, hold: 4, rad: 3.4 * T, label: 'Restore power at the generator' },
      { rm: W.core, hold: 50, rad: 5.6 * T, label: 'Restart the relay core' },
      { rm: W.lift, hold: 3.5, rad: 2.3 * T, label: 'Reach the lift' }
    ];
    G.obj.forEach(function (o) {
      o.x = o.rm.cx * T; o.y = o.rm.cy * T;
      o.ax = o.x; o.ay = o.rm.kind === 'lift' ? o.y : o.y + 1.5 * T;
    });
    // A few of them are already here, curled up asleep in the dark rooms.
    W.rooms.filter(function (r) { return r.kind === 'room' && r.c > 0; }).sort(function () { return random() - 0.5; }).slice(0, 4).forEach(function (r) {
      for (var k = ri(1, 3), tries = 0; k > 0 && tries < 40; tries++) {
        var tx = ri(r.x0, r.x0 + r.w - 1), ty = ri(r.y0, r.y0 + r.h - 1);
        if (W.cell[ty * W.w + tx] !== 0) continue;
        var b = HR.addBug('run', (tx + 0.5) * T, (ty + 0.5) * T, 0);
        b.sleep = true; k--;
      }
    });
    return G;
  };

  HR.addBug = function (type, x, y, emerge) {
    var k = KINDS[type], b = { type: type, k: k, x: x, y: y, vx: 0, vy: 0, ang: random() * TAU, hp: k.hp, r: k.r, emerge: emerge, gait: random() * 6,
      flank: rnd(-0.9, 0.9), tgt: null, tgtT: 0, seen: false, atkT: 0, spitT: rnd(1, 2), hit: 0, h: 0, climb: 0, charge: -3, sleep: false, seed: random(), dead: false };
    G.bugs.push(b);
    return b;
  };

  function bark(m, kind, force) {
    if (!m || m.dead || m.i === 0 || (!force && m.barkT > 0)) return;
    var text = typeof kind === 'string' && LINES[kind] ? pickOf(LINES[kind]) : kind;
    m.barkT = 4;
    G.barks.push({ who: m.name, text: text, t: 4 });
    if (G.barks.length > 4) G.barks.shift();
    fx('radio', m.x, m.y);
  }
  function anyMate() { var a = G.m.filter(function (m) { return m.i && !m.dead && !m.down; }); return a.length ? pickOf(a) : null; }

  function part(k, x, y, vx, vy, life, s) {
    if (G.parts.length > 900) return null;
    var p = { k: k, x: x, y: y, vx: vx, vy: vy, t: 0, life: life, s: s || 1, z: 0, vz: 0, rot: random() * TAU, vr: 0 };
    G.parts.push(p);
    return p;
  }
  function sparks(x, y, nx, ny, count, speed) {
    var a0 = atan2(ny, nx);
    for (var i = 0; i < count; i++) { var a = a0 + rnd(-1.2, 1.2), s = rnd(0.4, 1) * (speed || 340); part(0, x, y, cos(a) * s, sin(a) * s, rnd(0.12, 0.35)); }
  }
  function smoke(x, y, s) { part(2, x, y, rnd(-12, 12), rnd(-12, 12), rnd(1.2, 2.4), s); }
  function decal(x, y, r, kind) {
    G.decals.push({ x: x, y: y, r: r, a: random() * TAU, kind: kind, seed: random() });
    if (G.decals.length > 420) G.decals.shift();
  }
  function pool(x, y, r, life) {
    if (G.W.solidAt(x, y)) return;
    G.pools.push({ x: x, y: y, r: r, life: life, t: 0 });
    decal(x, y, r * 0.9, 2);
  }

  function startVent(m, forced) {
    if (m.vent > 0 || m.heat < 5) return;
    m.vent = forced ? 2 : 1;
    m.ventRate = m.heat / m.vent;
    fx('vent', m.x, m.y, forced ? 1 : 0);
  }

  /** One round from a squad rifle or a sentry: a hitscan along the barrel, a tracer, a casing, a flash. */
  function shoot(m, dmg) {
    var W = G.W, ca, sa, a, spread = m.isTurret ? 0.03 : 0.02 + m.heat * 0.00035 + hypot(m.vx, m.vy) * 0.00018;
    a = m.ang + rnd(-spread, spread); ca = cos(a); sa = sin(a);
    var mx = m.x + cos(m.ang) * 20 - sin(m.ang) * 3, my = m.y + sin(m.ang) * 20 + cos(m.ang) * 3;
    var d = W.ray(m.x, m.y, ca, sa, 900), hit = null;
    for (var i = 0; i < G.bugs.length; i++) {
      var b = G.bugs[i];
      if (b.emerge > 0.25) continue;
      var px = b.x - m.x, py = b.y - m.y, pr = px * ca + py * sa;
      if (pr < 0 || pr > d) continue;
      if (abs(px * sa - py * ca) < b.r + 2 + b.h * 2) { d = pr; hit = b; }
    }
    var ex = m.x + ca * d, ey = m.y + sa * d;
    G.shots.push({ x1: mx, y1: my, x2: ex, y2: ey, t: 0.05 });
    m.flash = 0.055; m.recoil = 1;
    if (hit) hurtBug(hit, dmg, ca, sa, ex, ey);
    else {
      sparks(ex - ca * 3, ey - sa * 3, -ca, -sa, 3);
      if (random() < 0.12) decal(ex - ca * 3, ey - sa * 3, rnd(3, 5), 1);
    }
    var c = part(1, m.x - sa * 6, m.y + ca * 6, -sa * rnd(60, 120) + ca * rnd(-30, 10), ca * rnd(60, 120) + sa * rnd(-30, 10), m.isTurret ? 1.5 : 5);
    if (c) { c.z = 10; c.vz = rnd(50, 110); c.vr = rnd(-25, 25); }
    if (random() < 0.25) smoke(mx, my, 0.8);
    fx(m.isTurret ? 'turret' : 'shot', mx, my, m.i === 0 ? 1 : 0.55);
    if (m.i === 0) G.shake = min(1, G.shake + 0.045);
    G.noise = { x: m.x, y: m.y, t: 0.6 };
  }
  function fire(m) {
    if (m.vent > 0 || m.fireT > 0 || m.down || m.dead) return;
    m.fireT = m.i === 0 ? 0.082 : 0.1;
    m.heat += m.i === 0 ? 3.6 : 3.1;
    shoot(m, m.i === 0 ? 13 : 10);
    if (m.heat >= 100) { m.heat = 100; startVent(m, true); bark(m, 'vent'); }
  }

  function hurtBug(b, dmg, dx, dy, hx, hy) {
    b.hp -= dmg; b.hit = 0.07;
    b.vx += dx * b.k.kb; b.vy += dy * b.k.kb;
    if (b.sleep) wake(b);
    for (var i = 0; i < 3; i++) part(3, hx, hy, dx * rnd(40, 170) + rnd(-60, 60), dy * rnd(40, 170) + rnd(-60, 60), rnd(0.2, 0.45), rnd(1, 2));
    if (random() < 0.6) decal(hx + dx * rnd(6, 26) + rnd(-5, 5), hy + dy * rnd(6, 26) + rnd(-5, 5), rnd(2.5, 6), 0);
    if (b.hp <= 0) kill(b, dx, dy);
  }
  function kill(b, dx, dy) {
    b.dead = true;
    G.bugs.splice(G.bugs.indexOf(b), 1);
    G.corpses.push({ type: b.type, k: b.k, x: b.x, y: b.y, ang: b.ang, gait: b.gait, seed: b.seed, vx: dx * 90 + b.vx * 0.3, vy: dy * 90 + b.vy * 0.3, t: 0 });
    if (G.corpses.length > 60) G.corpses.shift();
    decal(b.x + dx * 8, b.y + dy * 8, b.r * 1.5, 0);
    for (var i = 0; i < 3; i++) decal(b.x + dx * rnd(10, 40) + rnd(-8, 8), b.y + dy * rnd(10, 40) + rnd(-8, 8), rnd(2, 5), 0);
    for (i = 0; i < 4; i++) { var g = part(5, b.x, b.y, dx * rnd(30, 140) + rnd(-70, 70), dy * rnd(30, 140) + rnd(-70, 70), rnd(1.5, 3), rnd(0.8, 1.6)); if (g) g.vr = rnd(-15, 15); }
    G.kills++; G.score += b.k.value;
    fx('die', b.x, b.y, b.type === 'brute' ? 2 : b.type === 'spit' ? 1 : 0);
    if (b.type === 'spit') pool(b.x, b.y, 26, 6);
  }
  function wake(b) { if (!b.sleep) return; b.sleep = false; b.tgtT = 0; fx('screech', b.x, b.y, 0.8); }

  /** Damage to a squad member or a sentry. Squad members fall to the floor at zero; the leader at zero ends it. */
  function hurt(m, dmg, ux, uy, quiet) {
    if (m.dead || m.out) return;
    if (m.isTurret) {
      m.hp -= dmg;
      if (m.hp <= 0 && !m.dead) { m.dead = true; sparks(m.x, m.y, 0, -1, 14, 260); smoke(m.x, m.y, 2); fx('breach', m.x, m.y); bark(anyMate(), 'dry'); }
      return;
    }
    if (G.demo) dmg *= 0.3;
    if (m.down) { m.bleed -= dmg * 0.12; return; }
    m.hp -= dmg; m.hurtT = 0.25;
    if (ux !== undefined) { m.vx += ux * 120; m.vy += uy * 120; }
    if (m.i === 0) { G.hurt = min(1, G.hurt + dmg / 22); if (!quiet) G.shake = min(1, G.shake + dmg / 35); }
    if (!quiet) fx('hurt', m.x, m.y, m.i);
    if (G.demo) m.hp = max(m.hp, 25);
    if (m.hp <= 0) {
      m.hp = 0;
      if (m.i === 0) { m.dead = true; end(false); }
      else { m.down = true; m.bleed = 30; m.revive = 0; m.vent = 0; bark(m, 'down', true); }
    } else if (m.i && !quiet && random() < 0.25) bark(m, 'hurt');
  }

  function end(win) {
    if (G.over) return;
    var lift = G.obj[2], surv = G.m.filter(function (m) { return m.i && !m.dead && (!m.down || hypot(m.x - lift.x, m.y - lift.y) < lift.rad * 1.4); }).length;
    if (!win) surv = 0;
    var score = G.score + surv * 400 + (win ? max(0, round((660 - G.time) * 3)) : 0);
    G.over = { win: win, t: 0, time: G.time, surv: surv, kills: G.kills, score: score };
    fx(win ? 'win' : 'lose', G.m[0].x, G.m[0].y);
  }

  function near(e, dr, reach) {
    var ax = abs(e.x - dr.x), ay = abs(e.y - dr.y);
    return dr.hz ? ax < 48 + reach * 0.6 && ay < reach : ay < 48 + reach * 0.6 && ax < reach;
  }
  function inDoor(e, dr) {
    var ax = abs(e.x - dr.x), ay = abs(e.y - dr.y), r = e.r || 10;
    return dr.hz ? ax < 48 + r && ay < 16 + r : ay < 48 + r && ax < 16 + r;
  }
  function blockedDoor(dr) {
    var i;
    for (i = 0; i < G.m.length; i++) if (!G.m[i].dead && !G.m[i].out && inDoor(G.m[i], dr)) return true;
    for (i = 0; i < G.bugs.length; i++) if (inDoor(G.bugs[i], dr)) return true;
    return false;
  }
  function doors(dt) {
    var W = G.W;
    W.doors.forEach(function (dr) {
      dr.glow = max(0, (dr.glow || 0) - dt * 0.12);
      if (dr.broken) { dr.open = min(1, dr.open + dt * 3); W.setDoor(dr, false); return; }
      var want = false, i;
      if (dr.weld <= 0 && !(G.weld && G.weld.dr === dr && !G.weld.cut)) {
        for (i = 0; i < G.m.length && !want; i++) if (!G.m[i].dead && !G.m[i].out && near(G.m[i], dr, 70)) want = true;
        for (i = 0; i < G.bugs.length && !want; i++) if (!G.bugs[i].sleep && G.bugs[i].emerge <= 0 && near(G.bugs[i], dr, 46)) want = true;
      }
      if (!want && dr.open > 0 && blockedDoor(dr)) want = true;
      var o = dr.open;
      dr.open = max(0, min(1, o + (want ? 3.2 : -2.4) * dt));
      if ((o === 0 && dr.open > 0) || (o === 1 && dr.open < 1)) fx('door', dr.x, dr.y);
      W.setDoor(dr, dr.open < 0.55);
    });
  }
  function claw(b, dr, dt) {
    dr.hp -= b.k.dmg * 0.9 * dt;
    if (random() < dt * 5) sparks(dr.x + rnd(-30, 30) * (dr.hz ? 1 : 0), dr.y + rnd(-30, 30) * (dr.hz ? 0 : 1), b.x - dr.x, b.y - dr.y, 2, 200);
    if (random() < dt * 1.6) fx('scrape', dr.x, dr.y);
    if (dr.hp <= 0) {
      dr.weld = 0; dr.broken = true; G.W.version++;
      fx('breach', dr.x, dr.y); G.shake = min(1, G.shake + 0.35);
      sparks(dr.x, dr.y, b.x - dr.x, b.y - dr.y, 20, 380); smoke(dr.x, dr.y, 2.5);
      bark(anyMate(), 'door', true);
    }
  }

  function fields(dt) {
    var W = G.W, L = G.m[0], changed = G.ver !== W.version;
    G.fT -= dt;
    if (G.fT <= 0 || changed) {
      G.fT = 0.35;
      var src = [];
      G.m.forEach(function (m) { if (!m.dead && !m.out) src.push([m.x, m.y]); });
      G.turrets.forEach(function (t) { if (!t.dead) src.push([t.x, t.y]); });
      W.field(src, 30, G.bugF);
    }
    var lc = floor(L.y / T) * W.w + floor(L.x / T);
    if (lc !== G.folCell || changed) { G.folCell = lc; W.field([[L.x, L.y]], Infinity, G.folF); }
    if (G.phase < 3 && (G.objPhase !== G.phase || changed)) { G.objPhase = G.phase; var o = G.obj[G.phase]; W.field([[o.ax, o.ay]], Infinity, G.objF); }
    G.ver = W.version;
  }

  function physics(m, dt) {
    m.x += m.vx * dt; m.y += m.vy * dt;
    G.W.push(m, m.r);
    var sp = hypot(m.vx, m.vy);
    m.walk += sp * dt;
    if (sp > 25) m.head = turn(m.head, atan2(m.vy, m.vx), dt * 4);
  }
  function tick(m, dt) {
    m.fireT -= dt; m.flash -= dt; m.barkT -= dt; m.hurtT -= dt;
    m.recoil = max(0, m.recoil - dt * 9);
    if (m.vent > 0) { m.vent -= dt; m.heat = max(0, m.heat - dt * m.ventRate); if (m.vent <= 0) m.heat = 0; }
    else if (m.fireT < -0.3) m.heat = max(0, m.heat - dt * 20);
  }
  /** The best creature for this marine to shoot: near, in sight, and inside its arc if it has one. */
  function choose(m, arc, width) {
    var best = null, bs = 1e9;
    for (var i = 0; i < G.bugs.length; i++) {
      var b = G.bugs[i];
      if (b.emerge > 0.2) continue;
      var d = dist(m, b);
      if (d > 440) continue;
      var s = d + (abs(wrapA(atan2(b.y - m.y, b.x - m.x) - arc)) > width ? 240 : 0) - (b.tgt === m ? 90 : 0) + (b.sleep ? 120 : 0);
      if (s < bs && G.W.los(m.x, m.y, b.x, b.y)) { bs = s; best = b; }
    }
    return best;
  }
  function aimFire(m, dt, arc, width) {
    m.tgtT -= dt;
    if (m.tgt && m.tgt.dead) m.tgt = null;
    if (m.tgtT <= 0) {
      m.tgtT = 0.2;
      var prev = m.tgt;
      m.tgt = choose(m, arc, width);
      if (m.tgt && !prev && m.quiet > 5) {
        var L = G.m[0], rel = wrapA(atan2(m.tgt.y - L.y, m.tgt.x - L.x) - L.head);
        bark(m, pickOf(LINES.contact) + (abs(rel) > 2.3 ? ', behind us' : rel > 0.4 ? ', right' : rel < -0.4 ? ', left' : ', ahead'));
      }
    }
    if (m.tgt) {
      m.quiet = 0;
      var aa = atan2(m.tgt.y + m.tgt.vy * 0.07 - m.y, m.tgt.x + m.tgt.vx * 0.07 - m.x);
      m.ang = turn(m.ang, aa, dt * 9);
      if (abs(wrapA(aa - m.ang)) < 0.12) fire(m);
    } else {
      m.quiet += dt;
      m.ang = turn(m.ang, arc + sin(G.t * 0.6 + m.scan) * 0.75, dt * 2.4);
      if (m.heat > 55) startVent(m);
    }
  }
  function steer(m, gx, gy, field, sp, dt) {
    var dx = gx - m.x, dy = gy - m.y, d = hypot(dx, dy), wx = 0, wy = 0;
    if (d > 16) {
      if (d < 320 && G.W.los(m.x, m.y, gx, gy)) { wx = dx / d; wy = dy / d; }
      else {
        var j = G.W.step(field, m.x, m.y);
        if (j >= 0) { var tx = (j % G.W.w + 0.5) * T - m.x, ty = (((j / G.W.w) | 0) + 0.5) * T - m.y, tl = hypot(tx, ty) || 1; wx = tx / tl; wy = ty / tl; }
      }
      sp *= min(1, d / 50);
    }
    for (var i = 0; i < G.m.length; i++) {
      var o = G.m[i];
      if (o === m || o.dead) continue;
      var ox = m.x - o.x, oy = m.y - o.y, od = hypot(ox, oy);
      if (od < 28 && od > 0.1) { wx += ox / od * (28 - od) / 28 * 1.2; wy += oy / od * (28 - od) / 28 * 1.2; }
    }
    m.vx += (wx * sp - m.vx) * min(1, dt * 8);
    m.vy += (wy * sp - m.vy) * min(1, dt * 8);
    physics(m, dt);
  }

  function leader(dt, inp) {
    var L = G.m[0];
    tick(L, dt);
    if (L.dead) return;
    if (G.demo || !inp) {
      var o = G.obj[min(G.phase, 2)], gx = o.ax, gy = o.ay;
      if (G.phase === 1 && G.inZone) { gx = o.x + cos(G.t * 0.35) * 2.6 * T; gy = o.y + sin(G.t * 0.35) * 2.4 * T; if (G.W.solidAt(gx, gy)) { gx = o.ax; gy = o.ay; } }
      steer(L, gx, gy, G.objF, G.inZone ? 70 : 138, dt);
      aimFire(L, dt, L.head, 1.6);
      if (L.heat > 82 && (!L.tgt || dist(L, L.tgt) > 160)) startVent(L);
      return;
    }
    var welding = G.weld && !G.weld.cut, mx = inp.x, my = inp.y, ml = hypot(mx, my);
    if (ml > 1) { mx /= ml; my /= ml; }
    var sp = 150 * (inp.fire ? 0.8 : 1) * (welding ? 0.15 : 1);
    L.vx += (mx * sp - L.vx) * min(1, dt * 12);
    L.vy += (my * sp - L.vy) * min(1, dt * 12);
    physics(L, dt);
    L.ang = atan2(inp.ay - L.y, inp.ax - L.x);
    if (inp.fire && !G.weld) fire(L);
    if (inp.vent) startVent(L);
    if (inp.weld) weldStart();
    if (inp.drop) dropSentry();
  }

  function mates(dt) {
    var L = G.m[0];
    for (var i = 1; i < 3; i++) {
      var m = G.m[i];
      tick(m, dt);
      if (m.dead || m.out) continue;
      if (m.down) {
        m.vx *= 0.9; m.vy *= 0.9; physics(m, dt);
        m.bleed -= dt;
        if (!L.dead && dist(L, m) < 46) {
          m.revive += dt;
          if (m.revive >= 2.5) { m.down = false; m.hp = 45; m.revive = 0; bark(m, 'up', true); }
        } else m.revive = max(0, m.revive - dt);
        if (m.bleed <= 0) { m.dead = true; var o = G.m[3 - i]; if (!o.dead && !o.down) bark(o, 'We lost ' + m.name, true); }
        continue;
      }
      var side = i === 1 ? -1 : 1, hd = L.head, back = G.inZone ? 10 : 42, wide = G.inZone ? 58 : 30;
      var gx = L.x - cos(hd) * back + cos(hd + side * 1.5708) * wide, gy = L.y - sin(hd) * back + sin(hd + side * 1.5708) * wide;
      if (G.W.solidAt(gx, gy) || !G.W.los(L.x, L.y, gx, gy)) { gx = L.x - cos(hd) * 30; gy = L.y - sin(hd) * 30; if (G.W.solidAt(gx, gy)) { gx = L.x; gy = L.y; } }
      // A downed squadmate is worth going to; the leader still has to kneel for the revive.
      steer(m, gx, gy, G.folF, dist(m, L) > 160 ? 175 : 140, dt);
      aimFire(m, dt, hd + side * (G.inZone ? 1.9 : 1.35), 1.25);
    }
  }

  function weldStart() {
    if (G.weld) return;
    var L = G.m[0], best = null, bd = 80;
    G.W.doors.forEach(function (dr) { var d = dist(L, dr); if (!dr.broken && d < bd) { bd = d; best = dr; } });
    if (!best) { fx('deny', L.x, L.y); return; }
    if (best.weld > 0) { G.weld = { dr: best, t: 0.8, cut: true }; return; }
    G.weld = { dr: best, t: 1.4, cut: false };
  }
  function welding(dt) {
    var w = G.weld;
    if (!w) return;
    var L = G.m[0], dr = w.dr;
    if (L.dead || dist(L, dr) > 110) { G.weld = null; return; }
    if (!w.cut && w.t < 0.9 && dr.open > 0.05) { if (blockedDoor(dr)) { G.weld = null; fx('deny', L.x, L.y); } return; }
    w.t -= dt;
    var k = rnd(-40, 40);
    if (random() < dt * 30) sparks(dr.x + (dr.hz ? k : 0), dr.y + (dr.hz ? 0 : k), L.x - dr.x, L.y - dr.y, 1, 220);
    fx('weld', dr.x, dr.y);
    if (w.t <= 0) {
      if (w.cut) { dr.weld = 0; dr.hp = 0; }
      else { dr.weld = 1; dr.hp = 360; dr.glow = 1; dr.open = 0; G.W.setDoor(dr, true); }
      G.W.version++;
      fx('welded', dr.x, dr.y);
      G.weld = null;
    }
  }
  function dropSentry() {
    if (G.sentries <= 0) { fx('deny', G.m[0].x, G.m[0].y); return; }
    var L = G.m[0], x = L.x + cos(L.ang) * 24, y = L.y + sin(L.ang) * 24;
    if (G.W.solidAt(x, y)) { x = L.x; y = L.y; }
    G.turrets.push({ isTurret: true, x: x, y: y, vx: 0, vy: 0, ang: L.ang, ammo: 180, fireT: 0, hp: 90, r: 10, tgt: null, tgtT: 0, flash: 0, recoil: 0, heat: 0, deploy: 0.8, dead: false, dry: false });
    G.sentries--;
    fx('deploy', x, y);
  }
  function turrets(dt) {
    G.turrets.forEach(function (t) {
      t.flash -= dt; t.fireT -= dt; t.recoil = max(0, t.recoil - dt * 9);
      if (t.dead) { if (random() < dt * 2) smoke(t.x, t.y, 0.7); return; }
      if (t.deploy > 0) { t.deploy -= dt; return; }
      t.tgtT -= dt;
      if (t.tgt && t.tgt.dead) t.tgt = null;
      if (t.tgtT <= 0) { t.tgtT = 0.2; t.tgt = choose(t, t.ang, 9); if (t.tgt && dist(t, t.tgt) > 340) t.tgt = null; }
      if (t.tgt && t.ammo > 0) {
        var aa = atan2(t.tgt.y - t.y, t.tgt.x - t.x);
        t.ang = turn(t.ang, aa, dt * 5);
        if (abs(wrapA(aa - t.ang)) < 0.1 && t.fireT <= 0) {
          t.fireT = 0.11; t.ammo--; shoot(t, 8);
          if (!t.ammo && !t.dry) { t.dry = true; bark(anyMate(), 'dry'); }
        }
      } else t.ang += dt * 0.5;
    });
  }

  function bugs(dt) {
    var W = G.W, B = G.bugs, head = G.head, nxt = G.nextB, i, j, b;
    head.fill(-1);
    if (nxt.length < B.length) nxt = G.nextB = new Int32Array(B.length * 2);
    for (i = 0; i < B.length; i++) { b = B[i]; j = floor(b.y / T) * W.w + floor(b.x / T); if (j >= 0 && j < W.n) { nxt[i] = head[j]; head[j] = i; } else nxt[i] = -1; }
    var targets = G.m.filter(function (m) { return !m.dead && !m.out; }).concat(G.turrets.filter(function (t) { return !t.dead; }));
    for (i = B.length - 1; i >= 0; i--) {
      b = B[i];
      if (!b) continue;
      b.atkT -= dt; b.hit -= dt; b.spitT -= dt; b.charge -= dt;
      if (b.emerge > 0) { b.emerge -= dt; b.gait += dt * 14; continue; }
      if (b.sleep) {
        var woke = G.noise && hypot(b.x - G.noise.x, b.y - G.noise.y) < 300;
        for (j = 0; j < 3 && !woke; j++) { var mm = G.m[j]; if (!mm.dead && dist(b, mm) < 170 && W.los(b.x, b.y, mm.x, mm.y)) woke = true; }
        if (woke) wake(b); else { b.gait += dt * (random() < 0.02 ? 30 : 0.5); continue; }
      }
      b.tgtT -= dt;
      if (b.tgtT <= 0) {
        b.tgtT = rnd(0.25, 0.45);
        var bd = 1e9; b.tgt = null;
        for (j = 0; j < targets.length; j++) { var dd = dist(b, targets[j]) + (targets[j].down ? 60 : 0) + (targets[j].isTurret ? 30 : 0); if (dd < bd) { bd = dd; b.tgt = targets[j]; } }
        b.seen = b.tgt && bd < 420 && W.los(b.x, b.y, b.tgt.x, b.tgt.y);
      }
      var tg = b.tgt, wx = 0, wy = 0, d = 1e9, ux = 0, uy = 0;
      if (tg) { var dx = tg.x - b.x, dy = tg.y - b.y; d = hypot(dx, dy) || 1; ux = dx / d; uy = dy / d; }
      if (tg && b.seen) {
        if (b.type === 'spit') {
          var s = b.flank > 0 ? 1 : -1;
          if (d < 150) { wx = -ux - uy * s * 0.5; wy = -uy + ux * s * 0.5; } else if (d > 250) { wx = ux; wy = uy; } else { wx = -uy * s * 0.7; wy = ux * s * 0.7; }
          if (b.spitT <= 0 && d < 330) {
            b.spitT = rnd(2, 3.2);
            var lx = tg.x + (tg.vx || 0) * 0.45, ly = tg.y + (tg.vy || 0) * 0.45;
            G.globs.push({ x: b.x, y: b.y, sx: b.x, sy: b.y, tx: lx, ty: ly, t: 0, T: hypot(lx - b.x, ly - b.y) / 270 + 0.25, z: 0 });
            fx('spit', b.x, b.y);
          }
        } else {
          wx = ux; wy = uy;
          if (d > 60) { var f = b.flank * min(1, (d - 60) / 150); wx = ux - uy * f; wy = uy + ux * f; }
          if (b.type === 'brute' && d < 220 && b.charge < -2.5) { b.charge = 0.9; fx('screech', b.x, b.y, 1.6); }
        }
      } else if (tg) {
        j = W.step(G.bugF, b.x, b.y);
        if (j >= 0) {
          if (W.cell[j] === 3 && W.block[j]) {
            var dr = W.doors[W.doorAt[j]];
            if (dr.weld > 0 && !dr.broken && dist(b, dr) < 72) claw(b, dr, dt);
          }
          var tx = (j % W.w + 0.5) * T - b.x, ty = (((j / W.w) | 0) + 0.5) * T - b.y, tl = hypot(tx, ty) || 1;
          wx = tx / tl; wy = ty / tl;
        } else { wx = cos(b.ang + sin(G.t + b.seed * 9)); wy = sin(b.ang + sin(G.t + b.seed * 9)); }
      }
      // Keep apart from the others, unless climbing over them.
      var sx = 0, sy = 0, crowd = 0, cx0 = floor(b.x / T), cy0 = floor(b.y / T);
      for (var gy = cy0 - 1; gy <= cy0 + 1; gy++) for (var gx = cx0 - 1; gx <= cx0 + 1; gx++) {
        if (gx < 0 || gy < 0 || gx >= W.w || gy >= W.h) continue;
        for (var k = head[gy * W.w + gx]; k >= 0; k = nxt[k]) {
          var o = B[k];
          if (o === b || !o || o.emerge > 0) continue;
          var ox = b.x - o.x, oy = b.y - o.y, rr = (b.r + o.r) * 0.95, d2 = ox * ox + oy * oy;
          if (d2 < rr * rr && d2 > 0.01) { var od = sqrt(d2), p = (rr - od) / rr; sx += ox / od * p; sy += oy / od * p; crowd++; }
        }
      }
      if (crowd >= 3 && b.climb <= 0 && b.type === 'run' && random() < dt * 4) b.climb = 0.7;
      var sepK = 2.2;
      if (b.climb > 0) { b.climb -= dt; sepK = 0.3; }
      b.h += ((b.climb > 0 ? 1 : 0) - b.h) * min(1, dt * 7);
      var sp = b.k.speed * (b.charge > 0 ? 2.6 : 1) * (b.hit > 0 ? 0.35 : 1) * (b.climb > 0 ? 0.85 : 1) * (b.seen ? 1 : 0.92);
      b.vx += (wx * sp + sx * sp * sepK - b.vx) * min(1, b.k.acc * dt);
      b.vy += (wy * sp + sy * sp * sepK - b.vy) * min(1, b.k.acc * dt);
      b.x += b.vx * dt; b.y += b.vy * dt;
      W.push(b, b.r * 0.8);
      for (j = 0; j < targets.length; j++) {
        var m = targets[j], mx = b.x - m.x, my = b.y - m.y, md = hypot(mx, my), mr = b.r + m.r;
        if (md < mr && md > 0.01) { var pu = (mr - md) / md; b.x += mx * pu * 0.85; b.y += my * pu * 0.85; if (!m.isTurret) { m.x -= mx * pu * 0.15; m.y -= my * pu * 0.15; } }
      }
      if (tg && d < b.r + tg.r + 7 && b.atkT <= 0) {
        b.atkT = b.type === 'brute' ? 1.3 : rnd(0.6, 0.9);
        hurt(tg, b.k.dmg, ux, uy);
        b.vx += ux * 120; b.vy += uy * 120;
        if (random() < 0.4) fx('screech', b.x, b.y, 0.5);
      }
      var va = hypot(b.vx, b.vy) > 30 ? atan2(b.vy, b.vx) : tg ? atan2(uy, ux) : b.ang;
      b.ang = turn(b.ang, tg && d < 50 ? atan2(uy, ux) : va, dt * 10);
      b.gait += hypot(b.vx, b.vy) * dt * 0.085;
    }
  }

  function acid(dt) {
    var i, j, g, p;
    for (i = G.globs.length - 1; i >= 0; i--) {
      g = G.globs[i]; g.t += dt;
      var q = min(1, g.t / g.T);
      g.x = g.sx + (g.tx - g.sx) * q; g.y = g.sy + (g.ty - g.sy) * q; g.z = sin(q * PI) * 40;
      if (q >= 1 || (q > 0.3 && G.W.solidAt(g.x, g.y))) {
        G.globs.splice(i, 1);
        pool(g.x, g.y, rnd(24, 32), 7);
        fx('splash', g.x, g.y);
        for (j = 0; j < 3; j++) { var m = G.m[j]; if (hypot(m.x - g.x, m.y - g.y) < 24) hurt(m, 10); }
      }
    }
    for (i = G.pools.length - 1; i >= 0; i--) {
      p = G.pools[i]; p.t += dt;
      if (p.t > p.life) { G.pools.splice(i, 1); continue; }
      if (random() < dt * 6) { var a = random() * TAU, rr = random() * p.r * 0.8; part(4, p.x + cos(a) * rr, p.y + sin(a) * rr, 0, 0, rnd(0.3, 0.7), rnd(1.5, 3)); }
      for (j = 0; j < 3; j++) {
        var mm = G.m[j];
        if (!mm.dead && !mm.out && hypot(mm.x - p.x, mm.y - p.y) < p.r * 0.85) { hurt(mm, 13 * dt, undefined, undefined, true); if (random() < dt * 2) fx('hiss', p.x, p.y); }
      }
    }
  }

  function director(dt) {
    var W = G.W, L = G.m[0], ph = G.phase, hold = ph === 1 && G.held;
    G.spawnT -= dt;
    var cap = [14, 24, 46, 40][min(ph, 3)];
    if (G.spawnT > 0 || G.bugs.length >= cap || ph > 2) return;
    G.spawnT = ph === 0 ? rnd(9, 15) : ph === 1 ? (hold ? rnd(2.2, 3.4) : rnd(6, 9)) : rnd(3, 4.5);
    var core = G.obj[1], c = W.vents.filter(function (v) {
      var d = hypot(v.x - L.x, v.y - L.y);
      if (d < 6 * T || d > (hold ? 18 : 24) * T) return false;
      if (d < 13 * T && W.los(L.x, L.y, v.x, v.y)) return false;
      return !hold || hypot(v.x - core.x, v.y - core.y) < 15 * T;
    });
    if (!c.length) return;
    var v = pickOf(c), count = ph === 0 ? ri(2, 3) : ri(3, hold ? 6 : 5);
    for (var k = 0; k < count; k++) HR.addBug(random() < (ph ? 0.22 : 0.08) ? 'spit' : 'run', v.x + rnd(-5, 5), v.y + rnd(-5, 5), 0.45 + k * 0.32);
    if (ph >= 1 && G.t - G.bruteT > 22 && random() < 0.5) { G.bruteT = G.t; HR.addBug('brute', v.x, v.y, 0.5 + count * 0.32); }
    v.rattle = 1 + count * 0.32;
    fx('grate', v.x, v.y);
  }

  function objectives(dt) {
    if (G.phase > 2) return;
    var o = G.obj[G.phase], L = G.m[0];
    G.inZone = !L.dead && hypot(L.x - o.x, L.y - o.y) < o.rad;
    if (!G.inZone) return;
    if (G.phase === 1 && !G.held) { G.held = true; G.alarm = true; G.spawnT = 3; fx('alarm', o.x, o.y); bark(anyMate(), 'hold', true); }
    G.prog += dt / o.hold;
    if (G.prog < 1) return;
    G.prog = 0; G.phase++; G.score += 500;
    if (G.phase === 1) { G.power = true; G.spawnT = 6; fx('power', o.x, o.y); bark(anyMate(), 'power', true); }
    else if (G.phase === 2) { G.spawnT = 2; fx('online', o.x, o.y); bark(anyMate(), 'core', true); }
    else end(true);
  }

  function particles(dt) {
    var P = G.parts, i, p, W = G.W;
    for (i = P.length - 1; i >= 0; i--) {
      p = P[i]; p.t += dt;
      if (p.t >= p.life) { P[i] = P[P.length - 1]; P.pop(); continue; }
      if (p.k === 1 || p.k === 5) {
        if (p.k === 1) { p.vz -= 520 * dt; p.z += p.vz * dt; if (p.z < 0) { p.z = 0; if (abs(p.vz) > 30 && random() < 0.1) fx('tink', p.x, p.y); p.vz *= -0.35; p.vx *= 0.55; p.vy *= 0.55; p.vr *= 0.5; } }
        else { p.vx *= pow(0.04, dt); p.vy *= pow(0.04, dt); }
        var nx = p.x + p.vx * dt, ny = p.y + p.vy * dt;
        if (W.solidAt(nx, p.y)) p.vx *= -0.4; else p.x = nx;
        if (W.solidAt(p.x, ny)) p.vy *= -0.4; else p.y = ny;
        p.rot += p.vr * dt;
        if (p.z <= 0) { p.vx *= pow(0.15, dt); p.vy *= pow(0.15, dt); }
      } else {
        var drag = p.k === 0 ? 0.02 : p.k === 2 ? 0.4 : 0.05;
        p.vx *= pow(drag, dt); p.vy *= pow(drag, dt);
        p.x += p.vx * dt; p.y += p.vy * dt;
      }
    }
    for (i = G.shots.length - 1; i >= 0; i--) if ((G.shots[i].t -= dt) <= 0) G.shots.splice(i, 1);
    for (i = G.barks.length - 1; i >= 0; i--) if ((G.barks[i].t -= dt) <= 0) G.barks.splice(i, 1);
    for (i = G.corpses.length - 1; i >= 0; i--) {
      var c = G.corpses[i];
      c.t += dt; c.vx *= pow(0.02, dt); c.vy *= pow(0.02, dt);
      c.x += c.vx * dt; c.y += c.vy * dt; W.push(c, 6);
      if (c.t > 40) G.corpses.splice(i, 1);
    }
    W.vents.forEach(function (v) { v.rattle = max(0, v.rattle - dt); });
    G.shake = max(0, G.shake - dt * 1.8);
    G.hurt = max(0, G.hurt - dt * 1.2);
    if (G.noise && (G.noise.t -= dt) <= 0) G.noise = null;
  }

  /** Moves the whole mission on by dt seconds. inp is the player's input, or null when the squad plays itself. */
  HR.step = function (dt, inp) {
    G = HR.G;
    G.t += dt;
    if (G.over) { G.over.t += dt; particles(dt); return; }
    G.time += dt;
    doors(dt);
    fields(dt);
    leader(dt, G.demo ? null : inp);
    welding(dt);
    mates(dt);
    turrets(dt);
    bugs(dt);
    acid(dt);
    director(dt);
    objectives(dt);
    particles(dt);
  };
})(typeof window !== 'undefined' ? window.HR : globalThis.HR);
