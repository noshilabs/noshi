// breachline/drones.js — the sentinels, and their bolts. A sentinel is a pale ceramic sphere in a dark armoured
// ring, an eye in front, a thruster pod either side. It flies by steering: it picks a place to be, turns its velocity
// toward it a little at a time, keeps clear of the others and is pushed out of anything solid. In the fight it
// circles the player at a range of its own, one way and then the other, rising and dropping; hurt badly enough, or
// after a few shots, it breaks off to hide behind a pillar, a crate stack or the spine, waits, and comes out again.
// Before it fires its eye heats from blue to orange for most of a second, which is the player's warning; then comes
// a bolt, which flies, glows, and can be dodged. From the third wave a heavier kind comes too, slower, firing in threes.

(function () {
  'use strict';
  var BL = window.BL, V3 = THREE.Vector3;
  function R() { return BL.rnd(); }
  var CHARGE = 0.8, SPEED = 23;

  BL.makeDrones = function (scene, arena, fx, snd, hooks) {
    var glowTex = BL.tex.glow(), C = fx.C, list = [], pools = [[], []];
    var G = {
      body: new THREE.SphereGeometry(0.4, 28, 18), cap: new THREE.SphereGeometry(0.46, 28, 10, 0, Math.PI * 2, 0, Math.PI * 0.34),
      ring: new THREE.TorusGeometry(0.56, 0.065, 10, 40), house: new THREE.CylinderGeometry(0.17, 0.21, 0.16, 24), eye: new THREE.SphereGeometry(0.11, 16, 12),
      pod: new THREE.BoxGeometry(0.16, 0.2, 0.46), strut: new THREE.BoxGeometry(1.12, 0.06, 0.1), nozzle: new THREE.CylinderGeometry(0.085, 0.06, 0.1, 14, 1, true),
      fin: new THREE.BoxGeometry(0.03, 0.22, 0.2), mast: new THREE.CylinderGeometry(0.012, 0.012, 0.3, 6), dot: new THREE.SphereGeometry(0.025, 8, 6),
      armor: new THREE.BoxGeometry(0.5, 0.08, 0.6),
    };
    // only the large parts cast shadows, which keeps the shadow pass short
    G.body.big = G.ring.big = G.pod.big = G.armor.big = true;
    var dark = new THREE.MeshStandardMaterial({ color: 0x23262b, metalness: 0.85, roughness: 0.32 });
    var shells = [new THREE.MeshStandardMaterial({ color: 0xd8dbde, metalness: 0.12, roughness: 0.36 }), new THREE.MeshStandardMaterial({ color: 0x4b5058, metalness: 0.6, roughness: 0.4 })];
    var jet = new THREE.SpriteMaterial({ map: glowTex, color: new THREE.Color(0.5, 0.8, 1.4), transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false });
    var IDLE = [new THREE.Color(0.45, 2.4, 3.6), new THREE.Color(4, 2, 0.4)], HOT = new THREE.Color(6, 1.2, 0.2);
    var HALO = [new THREE.Color(0.35, 0.8, 1.3), new THREE.Color(1.3, 0.7, 0.2)], HALO_HOT = new THREE.Color(1.6, 0.4, 0.08);
    var tmp = new V3(), tmp2 = new V3(), aim = new V3(), from = new V3(), prev = new V3(), dummy = new THREE.Object3D();

    function build(heavy) {
      var g = new THREE.Group(), body = new THREE.Group(), h = heavy ? 1 : 0, shell = shells[h].clone(), eye = new THREE.MeshBasicMaterial({ color: IDLE[h].clone() });
      function part(geo, mat, x, y, z, rx, rz) { var m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx || 0, 0, rz || 0); m.castShadow = geo.big; body.add(m); return m; }
      function glow(mat, x, y, z, s) { var sp = new THREE.Sprite(mat); sp.position.set(x, y, z); sp.scale.set(s, s, 1); body.add(sp); return sp; }
      part(G.body, shell, 0, 0, 0).scale.set(1, 0.88, 1);
      part(G.cap, dark, 0, 0.02, 0); part(G.ring, dark, 0, -0.02, 0, Math.PI / 2); part(G.house, dark, 0, 0, 0.35, Math.PI / 2); part(G.eye, eye, 0, 0, 0.42);
      part(G.strut, dark, 0, -0.02, -0.02); part(G.fin, dark, 0, -0.42, -0.05); part(G.fin, dark, 0.2, -0.36, -0.05, 0, 0.5); part(G.fin, dark, -0.2, -0.36, -0.05, 0, -0.5);
      part(G.mast, dark, 0.12, 0.52, -0.1); part(G.dot, eye, 0.12, 0.68, -0.1);
      for (var s = -1; s <= 1; s += 2) {
        part(G.pod, shell, s * 0.62, -0.02, -0.02); part(G.nozzle, dark, s * 0.62, -0.02, -0.29, -Math.PI / 2); part(G.dot, eye, s * 0.56, -0.02, 0.2);
        glow(jet, s * 0.62, -0.02, -0.38, 0.45);
      }
      if (heavy) { part(G.armor, dark, 0, 0.42, 0); part(G.armor, dark, 0, -0.3, 0.08, 0.3); g.scale.setScalar(1.45); }
      glow(jet, 0, -0.5, 0, 0.7);
      var halo = glow(new THREE.SpriteMaterial({ map: glowTex, color: HALO[h].clone(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }), 0, 0, 0.5, 0.9);
      g.add(body); scene.add(g);
      return { g: g, body: body, shell: shell, eye: eye, halo: halo, heavy: heavy, h: h, vel: new V3(), want: new V3(), cover: new V3() };
    }

    /** A drone at `at` with hp to it. `placed` drones are already in the fight; the rest fly in from a vent. */
    function spawn(heavy, at, hp, placed) {
      var d = pools[heavy ? 1 : 0].pop() || build(heavy);
      d.g.visible = true; d.g.position.copy(at); d.vel.set(-at.x, 4 - at.y, -at.z).normalize().multiplyScalar(placed ? 0 : 7);
      d.max = d.hp = hp * (heavy ? 3.6 : 1); d.state = placed ? 'engage' : 'enter'; d.timer = placed ? 0.5 + R() * 2 : 1.1; d.cool = 0.8 + R() * 1.8;
      d.charge = d.burst = d.burstT = d.flash = d.hurt = d.volleys = d.bank = d.pitch = d.fired = d.smokeT = d.losT = 0;
      d.orbit = Math.atan2(at.z, at.x); d.dir = R() < 0.5 ? 1 : -1; d.range = 9 + R() * 7; d.alt = 2 + R() * 4; d.los = false; d.phase = R() * 6.28;
      d.shell.emissive.setRGB(0, 0, 0);
      list.push(d);
      if (!placed) fx.portal(at);
      return d;
    }

    /** Behind the cover nearest the drone, on the far side from the target. */
    function takeCover(d, target) {
      var best = 1e9, p = d.g.position;
      arena.covers.forEach(function (c) {
        var dx = c.x - target.x, dz = c.z - target.z, l = Math.sqrt(dx * dx + dz * dz) || 1, cx = c.x + dx / l * (c.r + 1.5), cz = c.z + dz / l * (c.r + 1.5);
        if (l < 4 || Math.abs(cx) > 27 || Math.abs(cz) > 17) return;
        var score = Math.hypot(cx - p.x, cz - p.z) + R() * 4;
        if (score < best) { best = score; d.cover.set(cx, Math.min(c.h - 0.8, 1.6 + R() * 1.6), cz); }
      });
      if (best > 1e8) return;
      d.state = 'cover'; d.timer = 1.4 + R() * 2.2; d.hurt = d.volleys = d.charge = 0;
    }

    function shoot(d, o) {
      d.g.localToWorld(from.set(0, 0, 0.62));
      aim.copy(o.target).addScaledVector(o.tvel, from.distanceTo(o.target) / SPEED * 0.75);
      var miss = o.attract ? 1.8 : d.heavy ? 1.1 : 0.85;
      aim.x += (R() - 0.5) * miss * 2; aim.y += (R() - 0.5) * miss * 1.4 - 0.3; aim.z += (R() - 0.5) * miss * 2;
      bolt(from, tmp.subVectors(aim, from).normalize().multiplyScalar(d.heavy ? SPEED * 0.85 : SPEED), o.dmg * (d.heavy ? 1.3 : 1));
      snd.play('zap', from);
      d.fired = 1;
    }

    /** One step for every drone. o: target (the eye), tvel, feet, player (bolts can hurt), attract, fire, rate, dmg, hurt. */
    function update(dt, t, o) {
      var target = o.target;
      for (var i = 0; i < list.length; i++) {
        var d = list[i], p = d.g.position, sc = d.heavy ? 1.45 : 1, dist = p.distanceTo(target), k = 0, j;
        if ((d.losT -= dt) <= 0) { d.losT = 0.2 + R() * 0.15; d.los = arena.clear(p, target); }
        // where it wants to be
        if (d.state === 'enter') {
          d.want.copy(p).addScaledVector(d.vel, 0.5);
          if ((d.timer -= dt) <= 0) { d.state = 'engage'; d.orbit = Math.atan2(p.z - target.z, p.x - target.x); }
        } else if (d.state === 'engage') {
          d.orbit += d.dir * dt * (d.heavy ? 0.14 : 0.32) * (10 / d.range);
          if ((d.timer -= dt) <= 0) { if (R() < 0.55) d.dir = -d.dir; d.range = (d.heavy ? 12 : 8) + R() * 8; d.alt = 1.6 + R() * 5.5; d.timer = 1.4 + R() * 2.6; }
          d.want.set(Math.max(-27, Math.min(27, target.x + Math.cos(d.orbit) * d.range)), d.alt, Math.max(-17.5, Math.min(17.5, target.z + Math.sin(d.orbit) * d.range)));
          if (!o.attract && d.charge <= 0 && (d.hurt > d.max * 0.38 || (d.volleys >= 3 && R() < 0.01))) takeCover(d, target);
        } else {
          d.want.copy(d.cover);
          if (p.distanceTo(d.cover) < 1.5 && (d.timer -= dt) <= 0) { d.state = 'engage'; d.timer = 0; d.orbit = Math.atan2(p.z - target.z, p.x - target.x); }
        }
        // steering: toward the place, apart from the others, slowed while it charges
        var max = (d.heavy ? 3.6 : 6.2) * (d.state === 'cover' ? 1.35 : 1) * (d.charge > 0 ? 0.3 : 1);
        tmp.subVectors(d.want, p);
        var l = tmp.length();
        tmp.multiplyScalar(l > 2 ? max / l : max / 2);
        for (j = 0; j < list.length; j++) {
          if (j === i) continue;
          var s = tmp2.subVectors(p, list[j].g.position).length();
          if (s < 2.6 && s > 0.001) tmp.addScaledVector(tmp2, (2.6 - s) * 2.5 / s);
        }
        tmp.sub(d.vel);
        var acc = (d.heavy ? 7 : 13) * dt, al = tmp.length();
        if (al > acc) tmp.multiplyScalar(acc / al);
        d.vel.add(tmp);
        p.addScaledVector(d.vel, dt);
        arena.pushSphere(p, 0.62 * sc, d.vel);
        if (p.y < 1.1) { p.y = 1.1; d.vel.y = Math.max(0, d.vel.y); }
        if (p.y > 12.2) { p.y = 12.2; d.vel.y = Math.min(0, d.vel.y); }
        // face the target, and lean into the turn
        dummy.position.copy(p); dummy.lookAt(target);
        d.g.quaternion.slerp(dummy.quaternion, 1 - Math.exp(-dt * (d.charge > 0 ? 9 : 4.5)));
        var side = d.vel.dot(tmp.set(1, 0, 0).applyQuaternion(d.g.quaternion)), ahead = d.vel.dot(tmp.set(0, 0, 1).applyQuaternion(d.g.quaternion)), e = 1 - Math.exp(-dt * 5);
        d.bank += (-side * 0.07 - d.bank) * e; d.pitch += (ahead * 0.05 - d.pitch) * e;
        d.body.rotation.set(d.pitch, 0, d.bank); d.body.position.y = Math.sin(t * 2.1 + d.phase) * 0.07;
        // firing: a charge the player can see and hear, then a bolt, or three
        d.cool -= dt * o.rate;
        if (o.fire && d.state === 'engage' && d.los && d.cool <= 0 && d.charge <= 0 && d.burst <= 0 && dist < 42) { d.charge = 0.0001; snd.play('charge', p); }
        if (d.charge > 0) {
          d.charge += dt; k = Math.min(1, d.charge / CHARGE);
          if (d.charge >= CHARGE) { d.charge = 0; d.burst = d.heavy ? 3 : 1; d.burstT = 0; d.cool = (d.heavy ? 2.6 : 1.7) + R() * 1.8; d.volleys++; }
        }
        if (d.burst > 0 && (d.burstT -= dt) <= 0) { shoot(d, o); d.burst--; d.burstT = 0.15; }
        // the eye: blue at rest, orange as it charges, a white jump when it fires; the shell flashes when hit
        d.fired = Math.max(0, d.fired - dt * 8); d.flash = Math.max(0, d.flash - dt * 10);
        var flicker = d.hp < d.max * 0.35 && R() < 0.12 ? 0.25 : 1;
        d.eye.color.copy(IDLE[d.h]).lerp(HOT, k * k).multiplyScalar(flicker * (1 + d.fired * 1.5));
        d.halo.material.color.copy(HALO[d.h]).lerp(HALO_HOT, k).multiplyScalar(flicker * (1 + d.fired));
        d.halo.scale.setScalar(0.9 + k * 1.3 + d.fired * 0.8);
        d.shell.emissive.setRGB(d.flash * 2.2, d.flash * 2, d.flash * 1.8);
        // badly hurt, it smokes and spits sparks
        if (d.hp < d.max * 0.45 && (d.smokeT -= dt) <= 0) {
          d.smokeT = 0.06 + R() * 0.08;
          fx.smoke.emit(p.x, p.y + 0.2 * sc, p.z, (R() - 0.5) * 0.4, 0.8, (R() - 0.5) * 0.4, 1.2, 0.3 * sc, 1.4 * sc, C.SMOKE0, C.SMOKE1, 1, -0.4);
          if (R() < 0.15) fx.impact(p.x, p.y, p.z, R() - 0.5, R(), R() - 0.5, 'drone');
        }
      }
      updateBolts(dt, o);
    }

    /** Damage to a drone where a round struck it, along dir; true if that was the end of it. */
    function hit(d, dmg, point, dir) {
      d.hp -= dmg; d.flash = 1; d.hurt += dmg; d.vel.addScaledVector(dir, d.heavy ? 0.5 : 1.5);
      fx.impact(point.x, point.y, point.z, -dir.x, -dir.y, -dir.z, 'drone');
      if (d.hp > 0) { if (d.charge > 0 && R() < 0.12) d.charge = 0; return false; }
      var p = d.g.position, s = d.heavy ? 1.55 : 1;
      fx.explode(p, s); snd.play('boom', p, s);
      if (hooks.boom) hooks.boom(p, s);
      d.g.visible = false; list.splice(list.indexOf(d), 1); pools[d.h].push(d);
      return true;
    }

    /** The nearest drone the ray o + dir·t passes through before tmax, as { d, t }, or null. */
    var RAY = { d: null, t: 0 };
    function ray(o, dir, tmax) {
      RAY.d = null; RAY.t = tmax;
      for (var i = 0; i < list.length; i++) {
        var d = list[i], r = d.heavy ? 0.9 : 0.62;
        tmp.subVectors(d.g.position, o);
        var tca = tmp.dot(dir), d2 = tmp.lengthSq() - tca * tca;
        if (d2 > r * r) continue;
        var t = tca - Math.sqrt(r * r - d2);
        if (t > 0 && t < RAY.t) { RAY.t = t; RAY.d = d; }
      }
      return RAY.d ? RAY : null;
    }

    // the bolts: a hot core in a glow, leaving a short trail
    var boltCore = new THREE.MeshBasicMaterial({ color: new THREE.Color(7, 1.7, 0.45) }), boltGeo = new THREE.SphereGeometry(1, 10, 8);
    var boltHalo = new THREE.SpriteMaterial({ map: glowTex, color: new THREE.Color(1.4, 0.45, 0.15), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }), BOLTS = [];
    for (var b = 0; b < 40; b++) {
      var bg = new THREE.Group(), core = new THREE.Mesh(boltGeo, boltCore);
      core.scale.set(0.055, 0.055, 0.4); bg.add(core, new THREE.Sprite(boltHalo)); bg.visible = false; scene.add(bg);
      BOLTS.push({ g: bg, vel: new V3(), life: 0, dmg: 0, on: false, whiz: false });
    }
    function bolt(at, vel, dmg) {
      for (var i = 0; i < BOLTS.length; i++) {
        var q = BOLTS[i];
        if (q.on) continue;
        q.on = q.g.visible = true; q.whiz = false; q.g.position.copy(at); q.vel.copy(vel); q.life = 3; q.dmg = dmg; q.g.lookAt(tmp.copy(at).add(vel));
        return;
      }
    }
    function end(q) { q.on = q.g.visible = false; }
    function updateBolts(dt, o) {
      for (var i = 0; i < BOLTS.length; i++) {
        var q = BOLTS[i], p = q.g.position;
        if (!q.on) continue;
        prev.copy(p); p.addScaledVector(q.vel, dt);
        if ((q.life -= dt) <= 0) { end(q); continue; }
        fx.glow.emit(p.x, p.y, p.z, 0, 0, 0, 0.12, 0.32, 0.08, C.TRAIL0, C.TRAIL1, 0, 0);
        // the player: a column from the feet to just over the eye
        for (var s = 0; o.player && q.on && s <= 1; s += 0.5) {
          var x = prev.x + (p.x - prev.x) * s, y = prev.y + (p.y - prev.y) * s, z = prev.z + (p.z - prev.z) * s;
          if (Math.hypot(x - o.target.x, z - o.target.z) < 0.45 && y > o.feet + 0.1 && y < o.target.y + 0.2) {
            o.hurt(q.dmg, prev); fx.impact(x, y, z, -q.vel.x / SPEED, -q.vel.y / SPEED, -q.vel.z / SPEED, 'bolt'); end(q);
          }
        }
        if (!q.on) continue;
        if (!q.whiz && p.distanceTo(o.target) < 2.2) { q.whiz = true; snd.play('whiz', p); }
        if (arena.segment(prev, p)) {
          var n = arena.hit.n;
          tmp.copy(prev).lerp(p, arena.hit.t);
          fx.impact(tmp.x, tmp.y, tmp.z, n[0], n[1], n[2], 'bolt'); fx.light(tmp, 6); snd.play('boltHit', tmp);
          end(q);
        }
      }
    }

    return {
      list: list, spawn: spawn, update: update, hit: hit, ray: ray,
      /** Clears the air of drones and bolts, for a new run. */
      clear: function () {
        while (list.length) { var d = list.pop(); d.g.visible = false; pools[d.h].push(d); }
        BOLTS.forEach(end);
      },
    };
  };
})();
