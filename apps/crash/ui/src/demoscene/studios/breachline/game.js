// breachline/game.js — BREACHLINE, by Dmitri Vale: a first-person arena shooter. You hold Bay Nine against sentinel
// drones that come in waves through the vents over the blast door, more each wave, heavier ones from the third. A
// cleared wave gives back some health; armour refills when you keep out of fire for a few seconds. The run ends when
// your health does, and a short summary says how it went.
//
// This file is the game: the renderer (soft shadows from one key light, a filmic tone curve, fog), the player
// (walking, sprinting, crouching and jumping against the hangar's boxes), the rifle's rounds, the waves, the head-up
// lines, and the attract mode that plays until someone clicks, in which the camera tours the hangar on a closed curve
// while an unseen gunner fights a handful of drones. A thumbnail (window.ni.still) runs that tour a few seconds in,
// sets off a drone in the middle of the frame, draws once and stops, with no sound and no pointer lock.
//
//   WASD move   Shift sprint   Space jump   C or Ctrl crouch   mouse aim   click fire   right button aim down sights
//   R reload    M sound        Esc pause    (without pointer lock: hold a mouse button to look; arrows turn)

(function () {
  'use strict';
  var BL = window.BL, V3 = THREE.Vector3, still = !!(window.ni && window.ni.still);
  function $(id) { return document.getElementById(id); }
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  function smooth(x) { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); }
  function approach(x, to, step) { return x < to ? Math.min(to, x + step) : Math.max(to, x - step); }
  function R() { return BL.rnd(); }
  BL.rnd = BL.rng(20261113);

  var canvas = $('view'), hudEl = $('hud'), renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, powerPreference: 'high-performance' }); } catch (e) {
    $('banner').innerHTML = '<b>Breachline needs WebGL</b><span>This browser could not start it.</span>'; $('banner').style.opacity = 1;
    return;
  }
  var ratio = Math.min(still ? 1 : 2, window.devicePixelRatio || 1);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.15; renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.autoClear = false;
  BL.aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  // the world, its key light, and the muzzle's light
  var FOG = 0x0a0d12, scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(74, 1, 0.05, 140), env = BL.environment(renderer);
  scene.background = new THREE.Color(FOG); scene.fog = new THREE.FogExp2(FOG, 0.019); scene.environment = env; scene.environmentIntensity = 0.6;
  renderer.setClearColor(FOG, 1);
  camera.rotation.order = 'YXZ';
  var arena = BL.buildArena(scene), key = new THREE.DirectionalLight(0xdfe7ff, 2.3), sc = key.shadow.camera, muzzle = new THREE.PointLight(0xffa860, 0, 14, 2);
  key.position.set(9, 32, 6); key.castShadow = true; key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.0004; key.shadow.normalBias = 0.035; key.shadow.radius = 3;
  sc.left = sc.bottom = -36; sc.right = sc.top = 36; sc.near = 8; sc.far = 64; sc.updateProjectionMatrix();
  scene.add(key, key.target, new THREE.HemisphereLight(0x8ea4c8, 0x2a241e, 0.35), muzzle);
  // the rifle's own scene, drawn over the world
  var wscene = new THREE.Scene(), wcam = new THREE.PerspectiveCamera(50, 1, 0.01, 10), wkey = new THREE.DirectionalLight(0xe8eeff, 1.5), wflash = new THREE.PointLight(0xffb066, 0, 2, 2);
  wscene.environment = env; wscene.environmentIntensity = 0.75; wcam.updateMatrixWorld(); wkey.position.set(0.4, 1, 0.5);
  wscene.add(wkey, new THREE.HemisphereLight(0x9ab0d0, 0x2c2620, 0.5), wflash);
  var rifle = BL.makeRifle(wscene), fx = BL.makeFx(scene), snd = BL.sound, trauma = 0;
  rifle.ammo(30); rifle.show(false);
  var drones = BL.makeDrones(scene, arena, fx, snd, { boom: function (p, s) { trauma = Math.min(1, trauma + 0.75 * s / (1 + camera.position.distanceTo(p) * 0.12)); } });

  // the state of play
  var MAG = 30, RELOAD = 1.9, DMG = 19, RATE = 0.092, RAD = 0.35, STEP = 0.46, START = [-26, 0, 5];
  var mode = 'attract', paused = false, clock = 0, muzzleT = 0, bannerT = 0, best = 0;
  var P, W, G, mark = { hit: 0, kill: 0 };
  var keys = {}, fireHeld = false, aimHeld = false, lookX = 0, lookY = 0, locked = false, everLocked = false, fallback = false, lockWait = 0;
  var eye = new V3(), tvel = new V3(), fwd = new V3(), right = new V3(), up = new V3(), dir = new V3(), from = new V3(), pt = new V3(), ahead = new V3(), UP = new V3(0, 1, 0);
  try { best = +window.localStorage.getItem('breachline.best') || 0; } catch (e) { best = 0; }

  // the player against the hangar's boxes: a column RAD wide, h tall, feet at p
  function over(p, h, b) { return p[0] + RAD > b.min[0] && p[0] - RAD < b.max[0] && p[2] + RAD > b.min[2] && p[2] - RAD < b.max[2] && p[1] + h > b.min[1] + 0.001 && p[1] < b.max[1] - 0.001; }
  function under(p, b) { return p[0] + RAD > b.min[0] && p[0] - RAD < b.max[0] && p[2] + RAD > b.min[2] && p[2] - RAD < b.max[2]; }
  function free(p, h) { return arena.colliders.every(function (b) { return !over(p, h, b); }); }
  /** Moves along one level axis (0 or 2), stepping up onto anything low enough and stopping at anything else. */
  function slide(i, delta, h) {
    var p = P.p, C = arena.colliders;
    p[i] += delta;
    for (var k = 0; k < C.length; k++) {
      var b = C[k];
      if (!delta || !over(p, h, b)) continue;
      if (P.ground && b.max[1] - p[1] <= STEP && free([p[0], b.max[1] + 0.001, p[2]], h)) { p[1] = b.max[1]; continue; }
      p[i] = delta > 0 ? b.min[i] - RAD - 0.001 : b.max[i] + RAD + 0.001; P.v[i] = 0;
    }
  }
  function vertical(dt, h) {
    var p = P.p, C = arena.colliders, y0 = p[1], was = P.ground, fall = P.v[1], top = -9, k, b;
    p[1] += P.v[1] * dt; P.ground = false;
    for (k = 0; k < C.length; k++) {
      b = C[k];
      if (!under(p, b) || p[1] >= b.max[1] || p[1] + h <= b.min[1]) continue;
      if (P.v[1] <= 0 && y0 >= b.max[1] - 0.05) { p[1] = b.max[1]; P.ground = true; }
      else if (P.v[1] > 0 && y0 + h <= b.min[1] + 0.05) { p[1] = b.min[1] - h; P.v[1] = 0; }
    }
    // walking off a step, follow the ground down rather than fall
    if (!P.ground && was && P.v[1] <= 0) {
      for (k = 0; k < C.length; k++) { b = C[k]; if (under(p, b) && b.max[1] <= p[1] + 0.001 && b.max[1] >= p[1] - 0.45 && b.max[1] > top) top = b.max[1]; }
      if (top > -9) { p[1] = top; P.ground = true; }
    }
    if (!P.ground) return;
    if (!was && fall < -4.5) { P.dipV += fall * 0.09; snd.play('land', null, Math.min(1, -fall / 12)); }
    P.v[1] = 0;
  }
  function move(dt) {
    var f = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0), s = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0), crouch = !!(keys.KeyC || keys.ControlLeft || keys.ControlRight);
    if (!crouch && P.crouch > 0 && !free(P.p, 1.8)) crouch = true;
    P.crouch = approach(P.crouch, crouch ? 1 : 0, dt * 6);
    P.sprinting = !!(keys.ShiftLeft || keys.ShiftRight) && f > 0 && !crouch && !fireHeld && W.ads < 0.3;
    var speed = (crouch ? 2.6 : P.sprinting ? 8.4 : 5.2) * (W.ads > 0.5 ? 0.62 : 1), len = Math.hypot(f, s) || 1, sy = Math.sin(P.yaw), cy = Math.cos(P.yaw);
    var k = 1 - Math.exp(-dt * (P.ground ? 11 : 1.6)), h = 1.8 - 0.6 * P.crouch, n = dt > 1 / 90 ? 2 : 1;
    P.v[0] += ((-sy * f + cy * s) / len * speed - P.v[0]) * k; P.v[2] += ((-cy * f - sy * s) / len * speed - P.v[2]) * k;
    if ((P.jump -= dt) > 0 && P.ground && P.crouch < 0.5) { P.v[1] = 6.4; P.ground = false; P.jump = 0; snd.play('jump'); }
    P.v[1] = Math.max(-30, P.v[1] - 19 * dt);
    for (var i = 0; i < n; i++) { slide(0, P.v[0] * dt / n, h); slide(2, P.v[2] * dt / n, h); vertical(dt / n, h); }
    if (P.p[1] < -5) { P.p = START.slice(); P.v = [0, 0, 0]; }
  }
  /** The camera on the player: stride bob, the landing dip, recoil, shake, and a slight roll with strafing. */
  function view(dt) {
    var hs = Math.hypot(P.v[0], P.v[2]), before = P.phase;
    P.bobAmt += ((P.ground ? Math.min(1.3, hs / 5.2) : 0) - P.bobAmt) * (1 - Math.exp(-dt * 8));
    if (P.ground) P.phase += hs * dt * 1.6;
    if (Math.floor(before / Math.PI) !== Math.floor(P.phase / Math.PI) && hs > 1.2) snd.play('step', null, Math.min(1, hs / 6) * (1 - P.crouch * 0.6));
    P.dipV += (-90 * P.dip - 14 * P.dipV) * dt; P.dip = clamp(P.dip + P.dipV * dt, -0.35, 0.1);
    P.kick *= Math.exp(-dt * 6); P.kickYaw *= Math.exp(-dt * 6);
    var bob = P.bobAmt * (1 - 0.75 * W.adsE), bx = Math.sin(P.phase) * 0.03 * bob, by = (0.02 - Math.abs(Math.cos(P.phase)) * 0.05) * bob, sh = trauma * trauma * 0.035;
    camera.position.set(P.p[0] + Math.cos(P.yaw) * bx, P.p[1] + 1.64 - 0.58 * P.crouch + by + P.dip, P.p[2] - Math.sin(P.yaw) * bx);
    P.roll += (-(P.v[0] * Math.cos(P.yaw) - P.v[2] * Math.sin(P.yaw)) * 0.0035 - P.roll) * (1 - Math.exp(-dt * 6));
    camera.rotation.set(P.pitch + P.kick + sh * (Math.sin(clock * 41) + Math.sin(clock * 27.3)) * 0.5, P.yaw + P.kickYaw + sh * (Math.sin(clock * 37.7) + Math.sin(clock * 23.1)) * 0.5,
      P.roll + Math.sin(P.phase) * 0.004 * bob + sh * Math.sin(clock * 31) * 0.4);
    camera.updateMatrixWorld();
  }

  // the rifle's rounds
  function spread() {
    var s = 0.0035 + Math.hypot(P.v[0], P.v[2]) / 5.2 * 0.02 + (P.ground ? 0 : 0.03) + W.bloom * 0.024 - P.crouch * 0.0015;
    return s * (1 - W.adsE * 0.78);
  }
  function reload() { if (mode === 'play' && W.reload <= 0 && W.mag < MAG) { W.reload = RELOAD; W.auto = 0; } }
  function weapon(dt, lx, ly) {
    W.ads = approach(W.ads, aimHeld && W.reload <= 0 && !P.sprinting ? 1 : 0, dt / 0.16); W.adsE = smooth(W.ads);
    W.fireT -= dt; W.bloom = Math.max(0, W.bloom - dt * 2.5);
    if (W.reload > 0) {
      var a = RELOAD - W.reload, b = a + dt;
      W.reload -= dt;
      if (a < 0.3 && b >= 0.3) snd.play('magOut');
      if (a < 1.1 && b >= 1.1) snd.play('magIn');
      if (a < 1.5 && b >= 1.5) snd.play('bolt');
      if (W.reload <= 0) { W.reload = 0; W.mag = MAG; rifle.ammo(MAG); }
    }
    if (W.auto > 0 && (W.auto -= dt) <= 0) reload();
    if (W.fireT < -RATE) W.fireT = 0;
    if (fireHeld && W.fireT <= 0 && W.reload <= 0) {
      if (W.mag > 0) fire();
      else if (!W.dry) { W.dry = true; snd.play('dry'); reload(); }
    }
    if (!fireHeld) W.dry = false;
    rifle.update(dt, { ads: W.adsE, sprint: P.sprinting, phase: P.phase, bob: P.bobAmt, dx: lx, dy: ly, reload: W.reload > 0 ? RELOAD - W.reload : -1, dip: P.dip });
    if (muzzleT > 0) rifle.muzzleLocal(wflash.position);
  }
  function fire() {
    var s = spread();
    W.fireT += RATE; W.mag--; G.shots++;
    rifle.ammo(W.mag); rifle.kick(W.adsE); snd.play('shot');
    camera.getWorldDirection(dir); right.setFromMatrixColumn(camera.matrixWorld, 0); up.setFromMatrixColumn(camera.matrixWorld, 1);
    dir.addScaledVector(right, (R() + R() - 1) * s).addScaledVector(up, (R() + R() - 1) * s).normalize();
    shot(camera.position, dir, rifle.muzzle(camera, wcam, from), true);
    W.bloom = Math.min(1, W.bloom + 0.16); P.kick += 0.0105 * (1 - 0.35 * W.adsE); P.kickYaw += (R() - 0.45) * 0.005; muzzleT = 0.055;
    if (W.mag === 0) W.auto = 0.3;
  }
  /** One round from o along d, its tracer drawn from `start`; `mine` scores it for the player. */
  function shot(o, d, start, mine) {
    var t = 120, n = null, hd = null, r;
    if (arena.ray(o, d, 120)) { t = arena.hit.t; n = arena.hit.n; }
    if ((r = drones.ray(o, d, t))) { t = r.t; hd = r.d; }
    pt.copy(o).addScaledVector(d, t);
    fx.tracer(start, pt); muzzle.position.copy(start);
    if (!hd) {
      if (n) { fx.impact(pt.x, pt.y, pt.z, n[0], n[1], n[2], 'wall'); if (mine || R() < 0.4) snd.play(R() < 0.3 ? 'ping' : 'ric', pt); }
      return;
    }
    var killed = drones.hit(hd, DMG, pt, d);
    if (!mine) return;
    G.hits++;
    if (!killed) { mark.hit = 0.14; snd.play('hit'); return; }
    var worth = (hd.heavy ? 300 : 100) + 10 * G.wave;
    G.score += worth; G.kills++; mark.kill = 0.45; els.conf.textContent = '+' + worth; snd.play('kill');
  }
  function hurt(dmg, src) {
    if (mode !== 'play') return;
    var a = Math.min(P.armor, dmg * 0.66);
    P.armor -= a; P.hp -= dmg - a; P.hurtAt = G.time; P.flash = Math.min(1, P.flash + 0.3 + dmg * 0.025); P.from.copy(src); P.arc = 1;
    trauma = Math.min(1, trauma + 0.22); snd.play('hurt');
    if (P.hp <= 0) die();
  }

  // waves
  function waves(dt) {
    var S = arena.spawns;
    if (G.lull > 0) {
      if ((G.lull -= dt) > 0) return;
      G.wave++; G.left = 3 + G.wave * 2; G.heavy = G.wave >= 3 ? Math.floor((G.wave - 1) / 2) : 0; G.spawnT = 0.6;
      banner('Wave ' + G.wave, G.left + ' sentinels inbound'); snd.play('wave');
    }
    if (G.left > 0 && (G.spawnT -= dt) <= 0 && drones.list.length < Math.min(10, 3 + G.wave)) {
      var heavy = G.heavy > 0 && R() < G.heavy / G.left, a = S[Math.floor(R() * S.length)], b = S[Math.floor(R() * S.length)];
      if (heavy) G.heavy--;
      // of two vents picked at random, the one farther from the player
      drones.spawn(heavy, a.distanceToSquared(camera.position) > b.distanceToSquared(camera.position) ? a : b, 60 * (1 + 0.12 * (G.wave - 1)), false);
      G.left--; G.spawnT = Math.max(0.5, 1.5 - G.wave * 0.08);
    }
    if (G.left === 0 && drones.list.length === 0) {
      G.score += 250 * G.wave; P.hp = Math.min(100, P.hp + 25); G.lull = 4.5;
      banner('Wave ' + G.wave + ' cleared', '+' + 250 * G.wave + ' · health restored');
    }
  }
  function play(dt) {
    var sens = 0.0022 * (1 - 0.42 * W.adsE), lx = lookX, ly = lookY;
    G.time += dt;
    P.yaw += -lookX * sens + ((keys.ArrowLeft ? 1 : 0) - (keys.ArrowRight ? 1 : 0)) * 2.4 * dt;
    P.pitch = clamp(P.pitch - lookY * sens + ((keys.ArrowUp ? 1 : 0) - (keys.ArrowDown ? 1 : 0)) * 1.6 * dt, -1.45, 1.45);
    lookX = lookY = 0;
    move(dt); view(dt); weapon(dt, lx, ly); waves(dt);
    if (G.time - P.hurtAt > 4) P.armor = Math.min(50, P.armor + 14 * dt);
    // the rifle's light follows the world a little: dimmer under a catwalk
    wkey.intensity += ((arena.ray(camera.position, UP, 8) ? 0.55 : 1.5) - wkey.intensity) * (1 - Math.exp(-dt * 4));
  }
  function die() {
    var acc = G.shots ? Math.round(G.hits / G.shots * 100) : 0, s = Math.floor(G.time % 60);
    mode = 'over'; P.dead = 0; fireHeld = aimHeld = false; snd.play('down');
    if (G.score > best) { best = G.score; try { window.localStorage.setItem('breachline.best', String(best)); } catch (e) { /* storage is closed to this frame */ } }
    function cell(k, v) { return '<span><i>' + k + '</i>' + v + '</span>'; }
    els.sum.innerHTML = '<div class="h">Run ended</div><div class="row">' + cell('Wave', G.wave) + cell('Score', G.score.toLocaleString('en-US')) + cell('Best', best.toLocaleString('en-US')) +
      '</div><div class="row">' + cell('Sentinels', G.kills) + cell('Accuracy', acc + '%') + cell('Time', Math.floor(G.time / 60) + ':' + (s < 10 ? '0' : '') + s) + '</div><div class="go">Click to play again</div>';
    hudEl.className = 'over';
    if (locked && document.exitPointerLock) document.exitPointerLock();
  }
  function down(dt) {
    var k = smooth((P.dead += dt) / 1.1);
    if (P.dead > 1.2) hudEl.className = 'over done';
    if (P.dead > 0.35) rifle.show(false);
    else rifle.update(dt, { ads: 0, sprint: true, phase: P.phase, bob: 0, dx: 0, dy: 0, reload: -1, dip: -P.dead });
    camera.position.set(P.p[0], P.p[1] + (1.64 - 0.58 * P.crouch) * (1 - k) + 0.35 * k, P.p[2]);
    camera.rotation.set(P.pitch * (1 - k) - 0.2 * k, P.yaw, 0.45 * k);
    camera.updateMatrixWorld();
  }

  // attract: the camera on a closed curve through the hangar, an unseen gunner on board
  var path = new THREE.CatmullRomCurve3([[-25, 2.8, 0], [-16, 2.4, -12], [-3, 3.0, -15.3], [10, 5.5, -15], [22, 7, -6], [22, 3.6, 4], [12, 2.4, 12], [0, 6.5, 6],
    [-12, 3.0, 12.5], [-22, 4.5, 7]].map(function (a) { return new V3(a[0], a[1], a[2]); }), true, 'centripetal');
  var A = { look: new V3() };
  function attractBegin() {
    BL.rnd = BL.rng(20261113);
    mode = 'attract'; hudEl.className = 'attract';
    rifle.show(false); drones.clear(); fx.clear();
    A.t = 0; A.spawnT = 2; A.cool = 1; A.burst = 0; A.focus = null;
    path.getPointAt(0, camera.position); path.getPointAt(0.012, A.look);
    [[-17, 4.2, -7], [-11, 5.6, -4], [-14, 2.8, -11.5], [-7, 6.5, -10], [-19, 7, -3]].forEach(function (p, i) { drones.spawn(i === 3, new V3(p[0], p[1], p[2]), 60, true); });
  }
  function attract(dt) {
    var u = ((A.t += dt) / 64) % 1, list = drones.list, pick = null, top = -9, held = -9;
    path.getPointAt(u, camera.position); path.getPointAt((u + 0.012) % 1, ahead);
    if (list.length < 5 && (A.spawnT -= dt) <= 0) { drones.spawn(R() < 0.2, arena.spawns[Math.floor(R() * arena.spawns.length)], 60, false); A.spawnT = 1.8; }
    // look at the drone most nearly ahead, holding on one a while rather than flicking between them
    fwd.subVectors(ahead, camera.position).normalize();
    list.forEach(function (d) {
      var dist = dir.subVectors(d.g.position, camera.position).length(), score = dir.dot(fwd) / dist - dist * 0.015;
      if (dist > 30 || score < 0.05) return;
      if (d === A.focus) held = score;
      if (score > top) { top = score; pick = d; }
    });
    if (held > top - 0.3) pick = A.focus;
    A.focus = pick;
    A.look.lerp(pick ? pt.copy(pick.g.position) : pt.copy(ahead).addScaledVector(fwd, 8), 1 - Math.exp(-dt * 2.2));
    camera.lookAt(A.look); camera.rotateZ(Math.sin(A.t * 0.31) * 0.025); camera.updateMatrixWorld();
    if (pick && A.burst <= 0 && (A.cool -= dt) <= 0 && camera.getWorldDirection(fwd).dot(dir.subVectors(pick.g.position, camera.position).normalize()) > 0.97 &&
      arena.clear(camera.position, pick.g.position)) { A.burst = 5 + Math.floor(R() * 5); A.shotT = 0; }
    if (A.burst > 0 && (A.shotT -= dt) <= 0) {
      A.shotT = RATE;
      if (!--A.burst) A.cool = 0.5 + R() * 1.3;
      if (pick) ghostShot(pick); else A.burst = 0;
    }
  }
  function ghostShot(d) {
    pt.copy(d.g.position); pt.x += (R() - 0.5) * 1.3; pt.y += (R() - 0.5); pt.z += (R() - 0.5) * 1.3;
    dir.subVectors(pt, camera.position).normalize();
    shot(camera.position, dir.clone(), camera.localToWorld(from.set(0.32, -0.3, -0.7)).clone(), false);
    muzzleT = 0.05;
  }

  function step(dt) {
    clock += dt;
    arena.update(clock);
    if (mode === 'attract') attract(dt); else if (mode === 'play') play(dt); else down(dt);
    eye.copy(camera.position); tvel.set(mode === 'play' ? P.v[0] : 0, 0, mode === 'play' ? P.v[2] : 0);
    drones.update(dt, clock, { target: eye, tvel: tvel, feet: P.p[1], player: mode === 'play', attract: mode === 'attract', fire: mode !== 'over',
      rate: 1 + 0.08 * Math.max(0, G.wave - 1), dmg: 7 + G.wave * 0.7, hurt: hurt });
    fx.update(dt);
    muzzle.intensity = (muzzleT -= dt) > 0 ? 10 * (0.7 + Math.random() * 0.6) : 0; wflash.intensity = muzzleT > 0 && mode === 'play' ? 1.4 : 0;
    trauma = Math.max(0, trauma - dt * 1.4);
    if (still) return;
    hud(dt);
    // the listener, and the hum of the nearest drones
    var level = 0, pan = 0, loud = 0;
    right.setFromMatrixColumn(camera.matrixWorld, 0); snd.listen(camera.position, right);
    drones.list.forEach(function (d) {
      var dd = d.g.position.distanceTo(camera.position), w = 1 / (1 + dd * dd * 0.02);
      level += w;
      if (w > loud) { loud = w; pan = dir.subVectors(d.g.position, camera.position).normalize().dot(right); }
    });
    snd.hum(Math.min(1, level), pan, 1 + Math.min(0.15, level * 0.05));
  }

  // the head-up lines
  var els = {}, cache = {}, pips = [];
  'vig arc xh hit conf hp hpb ar arb mag pips st wv left sc banner sum pause mute bestA'.split(' ').forEach(function (id) { els[id] = $(id); });
  for (var pi = 0; pi < MAG; pi++) pips.push(els.pips.appendChild(document.createElement('i')));
  function text(id, v) { if (cache[id] !== v) { cache[id] = v; els[id].textContent = v; } }
  function style(id, prop, v) { if (cache[id + prop] !== v) { cache[id + prop] = v; els[id].style[prop] = v; } }
  function banner(a, b) { els.banner.innerHTML = '<b>' + a + '</b><span>' + b + '</span>'; els.banner.style.opacity = 1; bannerT = 2.8; }
  if (best) els.bestA.textContent = 'Best ' + best.toLocaleString('en-US');
  function hud(dt) {
    P.flash = Math.max(0, P.flash - dt * 1.4); P.arc = Math.max(0, P.arc - dt * 0.9); mark.hit -= dt; mark.kill -= dt;
    if (bannerT > 0 && (bannerT -= dt) <= 0) els.banner.style.opacity = 0;
    if (mode === 'attract') return;
    var kill = mark.kill > 0, gap = Math.round(4 + Math.tan(spread()) / Math.tan(camera.fov * Math.PI / 360) * (vh / 2)), xl = els.xh.children, i;
    style('vig', 'opacity', Math.min(1, P.flash + (P.hp < 30 && mode === 'play' ? 0.3 + 0.15 * Math.sin(clock * 5) : 0)).toFixed(2));
    text('hp', String(Math.max(0, Math.ceil(P.hp)))); text('ar', String(Math.ceil(P.armor)));
    style('hpb', 'transform', 'scaleX(' + (clamp(P.hp, 0, 100) / 100).toFixed(3) + ')'); style('arb', 'transform', 'scaleX(' + (P.armor / 50).toFixed(3) + ')');
    text('mag', W.reload > 0 ? '–' : String(W.mag));
    if (cache.pips !== W.mag) { cache.pips = W.mag; for (i = 0; i < MAG; i++) pips[i].className = i < W.mag ? '' : 'e'; }
    text('st', W.reload > 0 ? 'Reloading' : W.mag === 0 ? 'Empty · R' : W.mag <= 6 ? 'Low' : '');
    text('wv', String(G.wave)); text('left', String(G.left + drones.list.length)); text('sc', G.score.toLocaleString('en-US'));
    // the crosshair opens with the spread, as the screen sees it
    if (cache.gap !== gap) {
      cache.gap = gap;
      ['-0.5px,' + (-gap - 7) + 'px', '-0.5px,' + gap + 'px', (-gap - 7) + 'px,-0.5px', gap + 'px,-0.5px'].forEach(function (t, j) { xl[j].style.transform = 'translate(' + t + ')'; });
    }
    style('xh', 'opacity', ((1 - W.adsE) * (P.sprinting ? 0.25 : 0.9) * (mode === 'play' ? 1 : 0)).toFixed(2));
    style('hit', 'opacity', kill ? '1' : mark.hit > 0 ? '0.9' : '0');
    if (cache.kill !== kill) { cache.kill = kill; els.hit.className = kill ? 'kill' : ''; }
    style('conf', 'opacity', kill ? Math.min(1, mark.kill * 4).toFixed(2) : '0');
    // an arc round the crosshair toward whatever hit last
    var dx = P.from.x - P.p[0], dz = P.from.z - P.p[2], c = Math.cos(P.yaw), s = Math.sin(P.yaw);
    if (P.arc > 0) style('arc', 'transform', 'rotate(' + Math.atan2(dx * c - dz * s, -dx * s - dz * c).toFixed(2) + 'rad)');
    style('arc', 'opacity', P.arc.toFixed(2));
  }
  function setPaused(v) { paused = v; els.pause.style.display = v && mode === 'play' ? 'flex' : 'none'; if (v) fireHeld = aimHeld = false; }

  /** A new player, rifle and run. */
  function fresh() {
    P = { p: START.slice(), v: [0, 0, 0], from: new V3(), yaw: -Math.PI / 2 - 0.12, pitch: -0.02, ground: true, crouch: 0, hp: 100, armor: 50, hurtAt: -9,
      phase: 0, bobAmt: 0, dip: 0, dipV: 0, kick: 0, kickYaw: 0, roll: 0, flash: 0, arc: 0, jump: 0, dead: 0, sprinting: false };
    W = { mag: MAG, reload: 0, fireT: 0, bloom: 0, ads: 0, adsE: 0, auto: 0, dry: false };
    G = { wave: 0, left: 0, heavy: 0, spawnT: 0, lull: 1.4, score: 0, kills: 0, shots: 0, hits: 0, time: 0 };
  }
  fresh();
  function start() {
    snd.init();
    BL.rnd = BL.rng((Math.random() * 4294967295) >>> 0);
    mode = 'play'; setPaused(false); drones.clear(); fx.clear(); fresh();
    rifle.ammo(MAG); rifle.show(true);
    hudEl.className = 'play'; cache = {}; lookX = lookY = 0;
    lock();
  }

  var vw = 0, vh = 0, vr = 0;
  function resize() {
    var w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
    if (w === vw && h === vh && ratio === vr) return;
    vw = w; vh = h; vr = ratio;
    renderer.setPixelRatio(ratio); renderer.setSize(w, h, false);
    camera.aspect = wcam.aspect = w / h; wcam.updateProjectionMatrix();
  }
  function render() {
    camera.fov = mode === 'play' ? 74 - 22 * W.adsE : 70; camera.updateProjectionMatrix();
    fx.scale(vh * ratio / (2 * Math.tan(camera.fov * Math.PI / 360)));
    renderer.clear(); renderer.render(scene, camera);
    if (rifle.root.visible) { renderer.clearDepth(); renderer.render(wscene, wcam); }
  }

  // the thumbnail: a few seconds into the tour, the drone nearest the middle of the frame goes up; one frame, done
  function centred() {
    var pick = null, top = 0.8;
    camera.getWorldDirection(fwd);
    drones.list.forEach(function (d) { var dist = dir.subVectors(d.g.position, camera.position).length(), s = dir.dot(fwd) / dist; if (dist < 26 && s > top) { top = s; pick = d; } });
    return pick;
  }
  attractBegin();
  resize();
  if (still) {
    var si, c0;
    for (si = 0; si < 400; si++) step(1 / 60);
    if ((c0 = centred())) drones.hit(c0, 1e4, c0.g.position.clone(), fwd.clone());
    for (si = 0; si < 6; si++) step(1 / 60);
    if ((c0 = centred())) ghostShot(c0);
    step(1 / 60);
    render();
    return;
  }

  // input; pointer lock if the frame allows it, and if not, look while a button is held
  function lock() {
    if (fallback || !canvas.requestPointerLock) { denied(); return; }
    try { var p = canvas.requestPointerLock(); if (p && p.catch) p.catch(denied); } catch (e) { denied(); }
    // a sandbox that refuses quietly gets the same answer after a moment
    clearTimeout(lockWait);
    lockWait = setTimeout(function () { if (!locked && !everLocked && mode === 'play') denied(); }, 900);
  }
  function denied() {
    if (everLocked) return;
    if (!fallback && mode === 'play') banner('Hold a mouse button to look', 'the arrow keys turn too');
    fallback = true; setPaused(false);
  }
  document.addEventListener('pointerlockchange', function () {
    locked = document.pointerLockElement === canvas;
    if (locked) { everLocked = true; fallback = false; setPaused(false); } else if (mode === 'play' && !fallback) setPaused(true);
  });
  document.addEventListener('pointerlockerror', denied);
  window.addEventListener('keydown', function (e) {
    snd.init();
    if (e.code === 'Space' || e.code.indexOf('Arrow') === 0) e.preventDefault();
    if (e.code === 'KeyM') { if (!e.repeat) els.mute.style.opacity = snd.toggle() ? 0.55 : 0; return; }
    keys[e.code] = true;
    if (e.repeat) return;
    if (mode === 'attract') start();
    else if (mode === 'over') { if (P.dead > 1.2) start(); }
    else if (e.code === 'KeyR') reload();
    else if (e.code === 'Space') P.jump = 0.15;
    else if ((e.code === 'KeyP' || e.code === 'Escape') && fallback) setPaused(!paused);
  });
  window.addEventListener('keyup', function (e) { keys[e.code] = false; });
  window.addEventListener('blur', function () { keys = {}; fireHeld = aimHeld = false; if (mode === 'play') setPaused(true); });
  canvas.addEventListener('mousedown', function (e) {
    snd.init(); window.focus();
    if (mode === 'attract') return start();
    if (mode === 'over') { if (P.dead > 1.2) start(); return; }
    if (paused) return fallback ? setPaused(false) : lock();
    if (e.button === 0) fireHeld = true;
    if (e.button === 2) aimHeld = true;
    if (!locked && !fallback) lock();
  });
  window.addEventListener('mouseup', function (e) { if (e.button === 0) fireHeld = false; if (e.button === 2) aimHeld = false; });
  window.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  window.addEventListener('mousemove', function (e) { if (mode === 'play' && !paused && (locked || (fallback && e.buttons))) { lookX += e.movementX || 0; lookY += e.movementY || 0; } });
  document.addEventListener('visibilitychange', function () {
    snd.pause(document.hidden);
    if (document.hidden) { keys = {}; fireHeld = aimHeld = false; } else last = performance.now();
  });

  // the loop; if frames run long, the picture is drawn at a lower resolution, a quarter step at a time
  var last = performance.now(), ema = 16.7, frames = 0;
  function loop(now) {
    requestAnimationFrame(loop);
    var ms = now - last;
    last = now;
    if (document.hidden) return;
    resize();
    if (!paused) {
      step(Math.min(0.05, Math.max(0, ms / 1000)));
      if (++frames > 180) { ema += (ms - ema) * 0.04; if (frames % 90 === 0 && ema > 21 && ratio > 1) ratio = Math.max(1, ratio - 0.25); }
    }
    render();
  }
  requestAnimationFrame(loop);
})();
