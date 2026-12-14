// breachline/fx.js — what burns, sparks, smokes and falls, all drawn from pools made once, so a long fight makes no
// garbage: two clouds of soft particles (fire and flashes added onto the scene, smoke laid over it), sparks drawn as
// short streaks that bounce on the deck, fragments of drone that tumble and settle, the marks rounds leave on steel,
// tracers, and two lights kept for explosions. No light is added or taken away in play, so no shader is rebuilt mid
// fight; a light not in use is turned down to nothing.

(function () {
  'use strict';
  var BL = window.BL;
  function R() { return BL.rnd(); }
  var VS = 'attribute float size; attribute vec4 tint; uniform float scale; varying vec4 vTint;\n' +
    'void main() { vTint = tint; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = size * scale / max(0.05, -mv.z); gl_Position = projectionMatrix * mv; }';
  var FS = 'uniform sampler2D map; varying vec4 vTint;\nvoid main() { gl_FragColor = vec4(vTint.rgb, texture2D(map, gl_PointCoord).a * vTint.a);\n' +
    '#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}';

  function pool(max, make) { var a = []; for (var i = 0; i < max; i++) a.push(make()); return a; }
  function attr(g, name, arr, n) { g.setAttribute(name, new THREE.BufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage)); }
  /** Takes the dead out of a pool's live run (the first n) by swapping each with the last live one. */
  function cull(o, i) { var ps = o.ps, p = ps[i]; ps[i] = ps[o.n - 1]; ps[o.n - 1] = p; o.n--; }

  /** A cloud of round particles, each with its own life, size, drag, lift, and colour running from c0 to c1. */
  function Cloud(scene, max, blending, map, order) {
    var g = this.geo = new THREE.BufferGeometry();
    this.n = 0;
    this.ps = pool(max, function () { return {}; });
    attr(g, 'position', this.pos = new Float32Array(max * 3), 3); attr(g, 'tint', this.tint = new Float32Array(max * 4), 4); attr(g, 'size', this.size = new Float32Array(max), 1);
    g.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({ uniforms: { map: { value: map }, scale: { value: 600 } }, vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false, blending: blending });
    var pts = new THREE.Points(g, this.mat);
    pts.frustumCulled = false; pts.renderOrder = order; scene.add(pts);
  }
  Cloud.prototype.emit = function (x, y, z, vx, vy, vz, life, s0, s1, c0, c1, drag, grav) {
    if (this.n >= this.ps.length) return;
    var p = this.ps[this.n++];
    p.x = x; p.y = y; p.z = z; p.vx = vx; p.vy = vy; p.vz = vz; p.life = p.max = life; p.s0 = s0; p.s1 = s1; p.c0 = c0; p.c1 = c1; p.drag = drag; p.grav = grav;
  };
  Cloud.prototype.update = function (dt) {
    for (var i = 0; i < this.n;) {
      var p = this.ps[i];
      if ((p.life -= dt) <= 0) { cull(this, i); continue; }
      var k = Math.exp(-p.drag * dt), f = 1 - p.life / p.max, a = p.c0, b = p.c1;
      p.vx *= k; p.vy = p.vy * k - p.grav * dt; p.vz *= k; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z;
      this.size[i] = p.s0 + (p.s1 - p.s0) * (1 - (1 - f) * (1 - f));
      for (var j = 0; j < 4; j++) this.tint[i * 4 + j] = a[j] + (b[j] - a[j]) * f;
      i++;
    }
    var at = this.geo.attributes;
    at.position.needsUpdate = at.tint.needsUpdate = at.size.needsUpdate = true;
    this.geo.setDrawRange(0, this.n);
  };

  /** Sparks: short bright streaks, each a line from where it is back along where it came from, bouncing on the deck. */
  function Sparks(scene, max) {
    var g = this.geo = new THREE.BufferGeometry();
    this.n = 0;
    this.ps = pool(max, function () { return {}; });
    attr(g, 'position', this.pos = new Float32Array(max * 6), 3); attr(g, 'color', this.col = new Float32Array(max * 6), 3);
    g.setDrawRange(0, 0);
    var lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    lines.frustumCulled = false; lines.renderOrder = 4; scene.add(lines);
  }
  Sparks.prototype.emit = function (x, y, z, vx, vy, vz, life, c) {
    if (this.n >= this.ps.length) return;
    var p = this.ps[this.n++];
    p.x = x; p.y = y; p.z = z; p.vx = vx; p.vy = vy; p.vz = vz; p.life = p.max = life; p.c = c;
  };
  Sparks.prototype.update = function (dt) {
    var k = Math.exp(-0.8 * dt);
    for (var i = 0; i < this.n;) {
      var p = this.ps[i];
      if ((p.life -= dt) <= 0) { cull(this, i); continue; }
      p.vx *= k; p.vy = p.vy * k - 11 * dt; p.vz *= k; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < 0.02 && p.vy < 0) { p.y = 0.02; p.vy *= -0.35; p.vx *= 0.6; p.vz *= 0.6; }
      var f = p.life / p.max, j = i * 6, c = p.c, pos = this.pos, col = this.col;
      pos[j] = p.x; pos[j + 1] = p.y; pos[j + 2] = p.z; pos[j + 3] = p.x - p.vx * 0.022; pos[j + 4] = p.y - p.vy * 0.022; pos[j + 5] = p.z - p.vz * 0.022;
      col[j] = c[0] * f; col[j + 1] = c[1] * f; col[j + 2] = c[2] * f; col[j + 3] = c[0] * f * 0.15; col[j + 4] = c[1] * f * 0.15; col[j + 5] = c[2] * f * 0.15;
      i++;
    }
    this.geo.attributes.position.needsUpdate = this.geo.attributes.color.needsUpdate = true;
    this.geo.setDrawRange(0, this.n * 2);
  };

  // colours as linear rgb and alpha; above 1 is brighter than white, and the tone curve takes care of it
  var C = {
    CORE0: [14, 10, 7, 1], CORE1: [3, 1.2, 0.4, 0], FIRE0: [8, 3.6, 1, 1], FIRE1: [1, 0.2, 0.04, 0], SMOKE0: [0.05, 0.05, 0.055, 0.6], SMOKE1: [0.03, 0.03, 0.032, 0],
    DUST0: [0.22, 0.21, 0.2, 0.32], DUST1: [0.12, 0.12, 0.12, 0], FLASH0: [6, 4.5, 2.5, 1], FLASH1: [2, 0.8, 0.2, 0], BOLT0: [6, 1.4, 0.35, 1], BOLT1: [1.5, 0.2, 0.05, 0],
    TRAIL0: [3, 0.7, 0.18, 0.8], TRAIL1: [0.6, 0.1, 0.02, 0], CYAN0: [0.6, 2.6, 4, 1], CYAN1: [0.05, 0.3, 0.6, 0],
    SPARK: [5, 3.2, 1.4], HOT: [6, 2.6, 0.9], ICE: [1, 3, 5], RED: [6, 1.4, 0.4],
  };

  BL.makeFx = function (scene) {
    var T = BL.tex, glowTex = T.glow(), U = new THREE.Vector3(), look = new THREE.Vector3(), col = new THREE.Color(), dummy = new THREE.Object3D(), i;
    var smoke = new Cloud(scene, 260, THREE.NormalBlending, glowTex, 5), glow = new Cloud(scene, 700, THREE.AdditiveBlending, glowTex, 6), sparks = new Sparks(scene, 500);
    // fragments: one instanced box, each instance with its own size, spin and colour
    var debris = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ metalness: 0.6, roughness: 0.45 }), 90), bits = { n: 0, ps: pool(90, function () { return {}; }) };
    debris.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (i = 0; i < 90; i++) debris.setColorAt(i, col.setRGB(0.2, 0.2, 0.2));
    debris.count = 0; debris.frustumCulled = false; debris.castShadow = true; scene.add(debris);
    var decalMat = new THREE.MeshStandardMaterial({ map: T.decal(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, roughness: 0.85, metalness: 0.3 });
    var plane = new THREE.PlaneGeometry(1, 1), di = 0, DECALS = pool(60, function () { var m = new THREE.Mesh(plane, decalMat); m.visible = false; m.receiveShadow = true; scene.add(m); return m; });
    var trGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5);
    var trCore = new THREE.MeshBasicMaterial({ color: new THREE.Color(7, 4.6, 2), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    var trGlow = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.2, 0.55, 0.18), transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false });
    var TRACERS = pool(20, function () {
      var m = new THREE.Mesh(trGeo, trCore), g = new THREE.Mesh(trGeo, trGlow);
      g.scale.set(4, 4, 1); m.add(g); m.visible = false; m.renderOrder = 4; scene.add(m);
      return { m: m, a: new THREE.Vector3(), d: new THREE.Vector3(), dist: 0, head: 0, len: 0, on: false };
    });
    var LIGHTS = pool(2, function () { var l = new THREE.PointLight(0xff9a50, 0, 30, 2); scene.add(l); return { l: l, i0: 0, age: 9 }; });
    function unit() { var z = R() * 2 - 1, a = R() * 6.2832, r = Math.sqrt(1 - z * z); return U.set(r * Math.cos(a), z, r * Math.sin(a)); }

    var fx = {
      glow: glow, smoke: smoke, C: C,
      /** Sets the particles' size to the screen: drawing-buffer height over twice the tangent of half the view. */
      scale: function (s) { glow.mat.uniforms.scale.value = smoke.mat.uniforms.scale.value = s; },
      /** The dimmer of the two explosion lights, lit at p. */
      light: function (p, power) { var L = LIGHTS[0].l.intensity <= LIGHTS[1].l.intensity ? LIGHTS[0] : LIGHTS[1]; L.l.position.copy(p); L.i0 = power; L.age = 0; },
      /** A drone coming apart: a white core, a fireball, smoke that rises, sparks, fragments and a light. */
      explode: function (p, s) {
        var i, d, sp;
        fx.light(p, 160 * s);
        glow.emit(p.x, p.y, p.z, 0, 0, 0, 0.16, 2.4 * s, 7 * s, C.CORE0, C.CORE1, 0, 0);
        for (i = 0; i < 16; i++) {
          d = unit(); sp = (1.5 + R() * 4) * s;
          glow.emit(p.x + d.x * 0.3 * s, p.y + d.y * 0.3 * s, p.z + d.z * 0.3 * s, d.x * sp, d.y * sp, d.z * sp, 0.35 + R() * 0.4, (0.8 + R() * 0.6) * s, (2.2 + R() * 1.6) * s, C.FIRE0, C.FIRE1, 3.5, -1.5);
        }
        for (i = 0; i < 12; i++) { d = unit(); smoke.emit(p.x + d.x * 0.5, p.y + d.y * 0.5, p.z + d.z * 0.5, d.x * 1.4 * s, d.y * 1.4 * s + 0.4, d.z * 1.4 * s, 1.6 + R() * 1.5, 1.2 * s, (3.4 + R() * 2.2) * s, C.SMOKE0, C.SMOKE1, 1.8, -0.5); }
        for (i = 0; i < 70; i++) { d = unit(); sp = 5 + R() * 15; sparks.emit(p.x, p.y, p.z, d.x * sp, d.y * sp + 2, d.z * sp, 0.5 + R(), C.HOT); }
        for (i = 0; i < 9 * s; i++) { d = unit(); fx.debris(p, d.x * (3 + R() * 6), d.y * 4 + 3 + R() * 3, d.z * (3 + R() * 6), 0.05 + R() * 0.14, R() < 0.45); }
      },
      /** One fragment flung from p; `pale` paints it the drones' shell rather than dark metal. */
      debris: function (p, vx, vy, vz, size, pale) {
        if (bits.n >= 90) return;
        var q = bits.ps[bits.n];
        q.x = p.x; q.y = p.y; q.z = p.z; q.vx = vx; q.vy = vy; q.vz = vz; q.rx = R() * 6; q.ry = R() * 6; q.rz = R() * 6;
        q.wx = (R() - 0.5) * 18; q.wy = (R() - 0.5) * 18; q.wz = (R() - 0.5) * 18; q.sx = size * (0.6 + R()); q.sy = size * (0.3 + R() * 0.5); q.sz = size * (0.6 + R());
        q.life = 3 + R() * 2; q.hot = R() < 0.5 ? 1.2 : 0; q.pale = pale;
        bits.n++;
      },
      /** A round arriving: sparks off the surface and a flash; on walls a puff of dust and a mark; a bolt burns. */
      impact: function (x, y, z, nx, ny, nz, kind) {
        var c = kind === 'drone' ? C.HOT : kind === 'bolt' ? C.RED : C.SPARK;
        for (var i = 0; i < (kind === 'wall' ? 7 : 12); i++) {
          var d = unit(), sp = 3 + R() * 8, vx = nx + d.x * 0.8, vy = ny + d.y * 0.8, vz = nz + d.z * 0.8, l = Math.sqrt(vx * vx + vy * vy + vz * vz) || 1;
          sparks.emit(x, y, z, vx / l * sp, vy / l * sp, vz / l * sp, 0.12 + R() * 0.35, c);
        }
        if (kind === 'bolt') {
          glow.emit(x + nx * 0.1, y + ny * 0.1, z + nz * 0.1, 0, 0, 0, 0.18, 0.6, 1.6, C.BOLT0, C.BOLT1, 0, 0);
          smoke.emit(x + nx * 0.2, y + ny * 0.2, z + nz * 0.2, nx * 0.6, ny * 0.6 + 0.3, nz * 0.6, 0.9, 0.3, 1.2, C.SMOKE0, C.SMOKE1, 2, -0.3);
          return;
        }
        glow.emit(x + nx * 0.05, y + ny * 0.05, z + nz * 0.05, 0, 0, 0, 0.06, 0.25, 0.55, C.FLASH0, C.FLASH1, 0, 0);
        if (kind !== 'wall') return;
        smoke.emit(x + nx * 0.1, y + ny * 0.1, z + nz * 0.1, nx * 0.9 + (R() - 0.5) * 0.3, ny * 0.9 + 0.2, nz * 0.9 + (R() - 0.5) * 0.3, 0.5 + R() * 0.5, 0.12, 0.8, C.DUST0, C.DUST1, 3, -0.2);
        var m = DECALS[di++ % DECALS.length], s = 0.13 + R() * 0.09;
        m.position.set(x + nx * 0.004, y + ny * 0.004, z + nz * 0.004); m.lookAt(look.set(x + nx, y + ny, z + nz)); m.rotateZ(R() * 6.28);
        m.scale.set(s, s, 1); m.visible = true;
      },
      /** A blue-white burst where a drone comes in through a vent. */
      portal: function (p) {
        for (var i = 0; i < 14; i++) { var d = unit(), sp = 2 + R() * 4; sparks.emit(p.x, p.y, p.z, d.x * sp, d.y * sp, d.z * sp, 0.3 + R() * 0.4, C.ICE); }
        glow.emit(p.x, p.y, p.z, 0, 0, 0, 0.4, 1, 3.5, C.CYAN0, C.CYAN1, 0, 0);
      },
      /** A tracer from a towards b: a short streak that runs the distance at 380 m/s. */
      tracer: function (a, b) {
        for (var i = 0; i < TRACERS.length; i++) {
          var t = TRACERS[i];
          if (t.on) continue;
          t.a.copy(a); t.d.subVectors(b, a); t.dist = t.d.length(); t.d.multiplyScalar(1 / (t.dist || 1));
          t.head = 0; t.len = Math.min(5, t.dist * 0.6); t.on = true;
          return;
        }
      },
      update: function (dt) {
        var i;
        glow.update(dt); smoke.update(dt); sparks.update(dt);
        for (i = 0; i < TRACERS.length; i++) {
          var t = TRACERS[i];
          if (!t.on) continue;
          t.head += 380 * dt;
          var h = Math.min(t.head, t.dist), tl = Math.max(0, t.head - t.len);
          if (tl >= t.dist) { t.on = t.m.visible = false; continue; }
          t.m.visible = true; t.m.position.copy(t.a).addScaledVector(t.d, tl); t.m.scale.set(0.014, 0.014, Math.max(0.01, h - tl));
          t.m.lookAt(look.copy(t.a).addScaledVector(t.d, h + 1));
        }
        for (i = 0; i < 2; i++) { var L = LIGHTS[i]; L.age += dt; L.l.intensity = L.age < 2 ? L.i0 * Math.exp(-L.age * 6) * (0.85 + R() * 0.3) : 0; }
        for (i = 0; i < bits.n;) {
          var q = bits.ps[i];
          if ((q.life -= dt) <= 0) { cull(bits, i); continue; }
          q.vy -= 14 * dt; q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt; q.rx += q.wx * dt; q.ry += q.wy * dt; q.rz += q.wz * dt;
          if (q.y < q.sy / 2) { q.y = q.sy / 2; q.vy *= -0.3; q.vx *= 0.6; q.vz *= 0.6; q.wx *= 0.5; q.wy *= 0.5; q.wz *= 0.5; }
          if (q.hot > 0 && (q.hot -= dt) > 0 && R() < 0.5) glow.emit(q.x, q.y, q.z, 0, 0.3, 0, 0.25, 0.12, 0.3, C.FIRE0, C.FIRE1, 1, 0);
          var f = Math.min(1, q.life * 2);
          dummy.position.set(q.x, q.y, q.z); dummy.rotation.set(q.rx, q.ry, q.rz); dummy.scale.set(q.sx * f, q.sy * f, q.sz * f); dummy.updateMatrix();
          debris.setMatrixAt(i, dummy.matrix); debris.setColorAt(i, q.pale ? col.setRGB(0.68, 0.7, 0.72) : col.setRGB(0.08, 0.085, 0.095));
          i++;
        }
        debris.count = bits.n; debris.instanceMatrix.needsUpdate = debris.instanceColor.needsUpdate = true;
      },
      /** Puts everything out, for a new run. */
      clear: function () {
        glow.n = smoke.n = sparks.n = bits.n = 0;
        TRACERS.forEach(function (t) { t.on = t.m.visible = false; });
        DECALS.forEach(function (m) { m.visible = false; });
        LIGHTS.forEach(function (L) { L.age = 9; L.l.intensity = 0; });
      },
    };
    return fx;
  };
})();
