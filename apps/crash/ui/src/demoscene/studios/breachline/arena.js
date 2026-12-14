// breachline/arena.js — Bay Nine, the hangar the fight is in: 60 m by 40 m and 14 high, a reactor spine at the
// centre, eight pillars, a catwalk down each long wall with a stair up to it, crates and barriers for cover, a sealed
// blast door at the east end and a long viewport on the stars at the west. Light falls through four skylights, and
// the roof trusses lay their shadows across the deck.
//
// Nearly everything is a box. Boxes are gathered by material and baked into one mesh each, their texture laid on by
// world position so panels line up from box to box, and the solid ones are kept as min/max pairs: the player walks
// on them, rounds stop on them, drones steer round them. Here too are the lights that move (a gantry crane's lamp, a
// beacon over the door, a glow circling the spine) and the environment map the metal reflects.

(function () {
  'use strict';
  var BL = window.BL, W = 30, D = 20, H = 14, PI = Math.PI;
  // each face: its normal, then the across and up directions of its texture (across × up = normal)
  var FACES = [[1, 0, 0, 0, 0, -1, 0, 1, 0], [-1, 0, 0, 0, 0, 1, 0, 1, 0], [0, 1, 0, 1, 0, 0, 0, 0, -1],
    [0, -1, 0, 1, 0, 0, 0, 0, 1], [0, 0, 1, 1, 0, 0, 0, 1, 0], [0, 0, -1, -1, 0, 0, 0, 1, 0]];

  /** Boxes [x0, y0, z0, x1, y1, z1] into one geometry. `unit` lays the texture once a face (repeated every `tile`
   *  metres); otherwise it is laid by world position, one repeat every `tile` metres. */
  function bake(boxes, tile, unit) {
    var n = boxes.length, pos = new Float32Array(n * 72), nor = new Float32Array(n * 72), uv = new Float32Array(n * 48), idx = new Uint32Array(n * 36), v = 0, k = 0;
    for (var i = 0; i < n; i++) {
      var b = boxes[i], c3 = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2], h3 = [(b[3] - b[0]) / 2, (b[4] - b[1]) / 2, (b[5] - b[2]) / 2];
      for (var f = 0; f < 6; f++) {
        var F = FACES[f], hn = 0, ha = 0, hb = 0;
        for (var j = 0; j < 3; j++) { hn += Math.abs(F[j]) * h3[j]; ha += Math.abs(F[3 + j]) * h3[j]; hb += Math.abs(F[6 + j]) * h3[j]; }
        var ru = Math.max(1, Math.round(2 * ha / tile)), rv = Math.max(1, Math.round(2 * hb / tile));
        for (var c = 0; c < 4; c++) {
          var su = c === 1 || c === 2 ? 1 : -1, sv = c >= 2 ? 1 : -1, u = 0, w = 0;
          for (j = 0; j < 3; j++) {
            var p = c3[j] + F[j] * hn + F[3 + j] * ha * su + F[6 + j] * hb * sv;
            pos[v * 3 + j] = p; nor[v * 3 + j] = F[j]; u += p * F[3 + j]; w += p * F[6 + j];
          }
          uv[v * 2] = unit ? (su + 1) / 2 * ru : u / tile; uv[v * 2 + 1] = unit ? (sv + 1) / 2 * rv : w / tile;
          v++;
        }
        idx.set([v - 4, v - 3, v - 2, v - 4, v - 2, v - 1], k); k += 6;
      }
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    return g;
  }

  /** The light the metal reflects: a small model of the hangar, skylights and strips and all, blurred into a map. */
  BL.environment = function (renderer) {
    var s = new THREE.Scene();
    [[60, 14, 40, 0, 7, 0, 0.05, 0.055, 0.065], [60, 0.1, 40, 0, 0.05, 0, 0.025, 0.026, 0.028], [56, 0.1, 2, 0, 13.9, -9, 5, 5.4, 6], [56, 0.1, 2, 0, 13.9, -3, 5, 5.4, 6],
      [56, 0.1, 2, 0, 13.9, 3, 5, 5.4, 6], [56, 0.1, 2, 0, 13.9, 9, 5, 5.4, 6], [0.1, 6, 24, -29.9, 6, 0, 0.08, 0.12, 0.25], [58, 0.12, 0.1, 0, 9, 19.9, 2.5, 2.7, 3],
      [58, 0.12, 0.1, 0, 9, -19.9, 2.5, 2.7, 3], [58, 0.1, 0.1, 0, 4.1, 15.5, 3, 3.2, 3.6], [58, 0.1, 0.1, 0, 4.1, -15.5, 3, 3.2, 3.6], [0.1, 9, 0.1, 29.9, 5, 0, 4, 0.3, 0.2],
      [2.4, 8, 2.4, 0, 6, 0, 0.2, 1.4, 2]].forEach(function (b, i) {
      var m = new THREE.Mesh(new THREE.BoxGeometry(b[0], b[1], b[2]), new THREE.MeshBasicMaterial({ color: new THREE.Color(b[6], b[7], b[8]), side: i ? THREE.FrontSide : THREE.BackSide }));
      m.position.set(b[3], b[4], b[5]);
      s.add(m);
    });
    var pm = new THREE.PMREMGenerator(renderer), rt = pm.fromScene(s, 0.035, 0.1, 100, { position: new THREE.Vector3(0, 3, 0) });
    pm.dispose();
    return rt.texture;
  };

  BL.buildArena = function (scene) {
    var T = BL.tex, colliders = [], covers = [], spawns = [], sets = {};
    var fS = T.floor(), wS = T.wall(), cS = T.crate(), tS = T.trim(), glowTex = T.glow(), barTex = T.bar(), PLANE = new THREE.PlaneGeometry(1, 1);
    function std(s, color, metal) { return new THREE.MeshStandardMaterial({ map: s.map, roughnessMap: s.roughnessMap, normalMap: s.normalMap, color: color, metalness: metal, roughness: 1 }); }
    function hdr(r, g, b) { return new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b) }); }
    function set(name, mat, tile, unit, cast) { sets[name] = { mat: mat, tile: tile, unit: unit, cast: cast, boxes: [] }; }
    set('floor', std(fS, 0xffffff, 0.25), 2); set('wall', std(wS, 0xffffff, 0.3), 4); set('ceil', std(tS, 0x24272c, 0.3), 4);
    set('trim', std(tS, 0x9aa1aa, 0.35), 2, false, true); set('dark', std(tS, 0x3a3e45, 0.45), 2, false, true);
    set('crate0', std(cS, 0x6c7360, 0.25), 1.3, true, true); set('crate1', std(cS, 0x8c9096, 0.4), 1.3, true, true); set('crate2', std(cS, 0x9b6235, 0.3), 1.3, true, true);
    set('grate', new THREE.MeshStandardMaterial({ map: tS.map, roughnessMap: tS.roughnessMap, alphaMap: T.grate(), alphaTest: 0.5, side: THREE.DoubleSide, color: 0x8d949c, metalness: 0.6, roughness: 1 }), 0.5, false, true);
    set('hazard', new THREE.MeshStandardMaterial({ map: T.hazard(), roughness: 0.62, metalness: 0.2 }), 0.5, true, true);
    set('lampW', hdr(3.2, 3.4, 3.8), 1); set('lampC', hdr(0.35, 2.4, 3.6), 1); set('lampA', hdr(4, 1.8, 0.45), 1); set('lampR', hdr(4.5, 0.35, 0.25), 1); set('sky', hdr(2.6, 2.8, 3.2), 1);

    function solid(x0, y0, z0, x1, y1, z1) { colliders.push({ min: [x0, y0, z0], max: [x1, y1, z1] }); }
    /** One box of a material; `col` makes it solid too. No material makes an invisible solid. */
    function put(key, x0, y0, z0, x1, y1, z1, col) { if (key) sets[key].boxes.push([x0, y0, z0, x1, y1, z1]); if (col) solid(x0, y0, z0, x1, y1, z1); }
    function haloMat(tex, r, g, b, op) { return new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(r, g, b), transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }); }
    /** A flat glow w by h, turned (ry, rx, rz): the fake bloom round a lit strip, or a pool of its light on the deck. */
    function halo(mat, x, y, z, w, h, ry, rx, rz) {
      var m = new THREE.Mesh(PLANE, mat);
      m.position.set(x, y, z); m.scale.set(w, h, 1); m.rotation.set(rx || 0, ry || 0, rz || 0); m.renderOrder = 3;
      scene.add(m);
    }
    function sprite(color, size, op) {
      var s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: color, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false }));
      s.scale.set(size, size, 1); s.renderOrder = 3; scene.add(s);
      return s;
    }
    var barW = haloMat(barTex, 0.7, 0.78, 0.95, 0.5), barC = haloMat(barTex, 0.15, 0.7, 1, 0.55), barA = haloMat(barTex, 1, 0.5, 0.12, 0.45), barR = haloMat(barTex, 1, 0.12, 0.08, 0.55);
    var pool = haloMat(glowTex, 0.6, 0.66, 0.8, 0.16), poolC = haloMat(glowTex, 0.1, 0.55, 0.9, 0.3), glare = haloMat(barTex, 0.7, 0.75, 0.9, 0.28);
    var x, z, k;

    // the deck, the roof, the skylights, the trusses with their struts, and the purlins across them
    put('floor', -W - 1, -1, -D - 1, W + 1, 0, D + 1, true);
    put('ceil', -W, H, -D, W, H + 0.4, D); solid(-W, 13.4, -D, W, H + 1, D);
    for (z = -9; z <= 9; z += 6) { put('sky', -28, H - 0.06, z - 1, 28, H - 0.01, z + 1); halo(glare, 0, H - 0.2, z, 60, 5, 0, PI / 2); }
    for (x = -24; x <= 24; x += 8) {
      put('dark', x - 0.25, 12.6, -D, x + 0.25, 13.4, D); put('dark', x - 0.12, 11.4, -D, x + 0.12, 11.6, D);
      for (z = -D + 1.25; z < D; z += 2.5) put('dark', x - 0.05, 11.6, z - 0.05, x + 0.05, 12.6, z + 0.05);
    }
    for (z = -12; z <= 12; z += 6) put('dark', -W, 13.4, z - 0.15, W, 13.7, z + 0.15);

    // the hull, and the west end round its viewport
    put('wall', -W - 1, 0, D, W + 1, H, D + 1, true); put('wall', -W - 1, 0, -D - 1, W + 1, H, -D, true); put('wall', W, 0, -D, W + 1, H, D, true);
    put('wall', -W - 1, 0, -D, -W, 3, D); put('wall', -W - 1, 9, -D, -W, H, D); put('wall', -W - 1, 3, -D, -W, 9, -12); put('wall', -W - 1, 3, 12, -W, 9, D);
    solid(-W - 1, 0, -D, -W, H, D);
    for (z = -12; z <= 12.01; z += 4) put('dark', -W - 0.3, 3, z - 0.15, -W + 0.06, 9, z + 0.15);
    put('dark', -W - 0.4, 2.8, -12.2, -W + 0.28, 3.05, 12.2); put('dark', -W - 0.3, 8.95, -12.2, -W + 0.12, 9.2, 12.2);
    var glass = new THREE.Mesh(new THREE.PlaneGeometry(24, 6), new THREE.MeshStandardMaterial({ color: 0x0a1420, roughness: 0.04, metalness: 1, transparent: true, opacity: 0.22, depthWrite: false }));
    glass.position.set(-W - 0.45, 6, 0); glass.rotation.y = PI / 2; scene.add(glass);
    var stars = new THREE.Mesh(new THREE.PlaneGeometry(90, 45), new THREE.MeshBasicMaterial({ map: T.stars(), fog: false }));
    stars.position.set(-W - 16, 6, 0); stars.rotation.y = PI / 2; scene.add(stars);

    // the east end: the blast door, sealed, its seam lit red, and above it the vents the drones come in by
    put('wall', W - 0.3, 0, -8, W, 10, 8, true);
    put('hazard', W - 0.45, 10, -8.6, W, 10.6, 8.6, true); put('hazard', W - 0.45, 0, -8.6, W, 10, -8, true); put('hazard', W - 0.45, 0, 8, W, 10, 8.6, true);
    put('lampR', W - 0.34, 0.4, -0.05, W - 0.3, 9.6, 0.05); halo(barR, W - 0.4, 5, 0, 9.6, 0.9, -PI / 2, 0, PI / 2);
    [-13, -4.5, 4.5, 13].forEach(function (vz) {
      put('dark', W - 0.6, 11.3, vz - 1.1, W, 12.9, vz + 1.1); put('lampR', W - 0.64, 11.18, vz - 0.9, W - 0.6, 11.25, vz + 0.9);
      halo(barR, W - 0.7, 11.2, vz, 2.4, 0.6, -PI / 2);
      spawns.push(new THREE.Vector3(W - 1.8, 12.1, vz));
    });
    // and two hatches in the roof
    [-12, 12].forEach(function (hx) {
      put('dark', hx - 1.3, 13.2, -1.3, hx + 1.3, 13.4, 1.3); put('lampR', hx - 1, 13.15, -1.02, hx + 1, 13.2, -0.98); put('lampR', hx - 1, 13.15, 0.98, hx + 1, 13.2, 1.02);
      spawns.push(new THREE.Vector3(hx, 12.4, 0));
    });

    // a catwalk down each long wall, with its stair; the south one is the north one turned half round
    function side(s) {
      function P(key, x0, y0, z0, x1, y1, z1, col) { put(key, Math.min(s * x0, s * x1), y0, Math.min(s * z0, s * z1), Math.max(s * x0, s * x1), y1, Math.max(s * z0, s * z1), col); }
      function railing(x0, x1, rz) {
        for (var rx = x0; rx <= x1 + 0.01; rx += 2.5) P('trim', rx - 0.03, 4.5, rz - 0.03, rx + 0.03, 5.55, rz + 0.03);
        P('trim', x0, 5.5, rz - 0.04, x1, 5.56, rz + 0.04); P('trim', x0, 5.0, rz - 0.02, x1, 5.04, rz + 0.02); P('dark', x0, 4.5, rz - 0.015, x1, 4.66, rz + 0.015);
        P(null, x0, 4.5, rz - 0.06, x1, 5.6, rz + 0.06, true);
      }
      P('grate', -W, 4.42, 15.5, W, 4.5, D); P(null, -W, 4.2, 15.5, W, 4.5, D, true); P('dark', -W, 4.12, 15.4, W, 4.42, 15.6);
      P('lampW', -28, 4.06, 15.44, 24, 4.12, 15.56);
      for (var bx = -W + 2; bx < W; bx += 4) P('dark', bx - 0.07, 3.75, 15.6, bx + 0.07, 4.42, D);
      [-26, -18, -10, -2, 6, 14].forEach(function (px) { P('trim', px - 0.14, 0, 15.56, px + 0.14, 4.12, 15.84, true); });
      railing(-W, 25.25, 15.5);
      P('grate', 25.25, 4.42, 12.6, W, 4.5, 15.5); P(null, 25.25, 4.2, 12.6, W, 4.5, 15.5, true); P('dark', 25.25, 4.12, 12.5, W, 4.42, 12.7);
      P('trim', 25.3, 0, 12.6, 25.6, 4.12, 12.9, true);
      railing(25.25, W, 12.6);
      for (var i = 0; i < 15; i++) {
        var sx = 17 + 0.55 * i, top = 0.3 * (i + 1);
        P('trim', sx, 0, 12.6, sx + 0.55, top, 15.5, true); P('hazard', sx, top - 0.02, 12.6, sx + 0.07, top + 0.004, 15.5);
      }
      // strip lights: under the catwalk's edge, high on the wall, and a warm one along the foot of the wall
      P('lampW', -28, 9.0, D - 0.05, 28, 9.1, D); P('lampA', -W, 0.22, D - 0.04, 17, 0.3, D);
      halo(barW, -2 * s, 4.0, s * 15.5, 54, 1.0, 0, PI / 2); halo(pool, -2 * s, 0.03, s * 16.6, 56, 5.5, 0, -PI / 2);
      halo(barW, 0, 9.05, s * (D - 0.1), 58, 1.3, s > 0 ? PI : 0); halo(barA, -6.5 * s, 0.27, s * (D - 0.08), 47, 0.7, s > 0 ? PI : 0);
      put('dark', -W, 11.4, s > 0 ? D - 1.4 : -D + 0.9, W, 11.7, s > 0 ? D - 0.9 : -D + 1.4);
    }
    side(1); side(-1);

    // the pillars, each with two lit seams
    [[-21, -9], [-10, -9], [10, -9], [21, -9], [-21, 9], [-10, 9], [10, 9], [21, 9]].forEach(function (p) {
      var px = p[0], pz = p[1];
      put('trim', px - 0.7, 0, pz - 0.7, px + 0.7, H, pz + 0.7, true); put('dark', px - 0.9, 0, pz - 0.9, px + 0.9, 0.5, pz + 0.9, true);
      put('hazard', px - 0.72, 0.5, pz - 0.72, px + 0.72, 0.9, pz + 0.72); put('dark', px - 0.85, 10.9, pz - 0.85, px + 0.85, 11.5, pz + 0.85);
      put('lampC', px - 0.76, 1.2, pz - 0.04, px - 0.7, 10.6, pz + 0.04); put('lampC', px + 0.7, 1.2, pz - 0.04, px + 0.76, 10.6, pz + 0.04);
      halo(barC, px - 0.8, 5.9, pz, 9.8, 0.7, PI / 2, 0, PI / 2); halo(barC, px + 0.8, 5.9, pz, 9.8, 0.7, -PI / 2, 0, PI / 2);
      covers.push({ x: px, z: pz, r: 1.0, h: H });
    });
    // crates, as centre x, foot y, centre z, width, height, depth, paint
    [[-15, 0, 2, 2.6, 1.3, 1.3, 0], [-15.65, 1.3, 2, 1.3, 1.3, 1.3, 1], [-15, 0, -4.6, 1.3, 1.3, 1.3, 2], [-6, 0, 12, 2.6, 2.6, 2.6, 1], [-3.35, 0, 12.5, 1.3, 1.3, 1.3, 2],
      [6, 0, -12, 2.6, 2.6, 2.6, 0], [3.35, 0, -12.5, 1.3, 1.3, 1.3, 1], [15, 0, -2, 2.6, 1.3, 1.3, 1], [15.65, 1.3, -2, 1.3, 1.3, 1.3, 0], [15, 0, 4.6, 1.3, 1.3, 1.3, 2],
      [-24, 0, -6, 1.3, 2.6, 2.6, 0], [-24, 0, -3.4, 1.3, 1.3, 1.3, 2], [24, 0, 6, 1.3, 2.6, 2.6, 2], [24, 0, 3.4, 1.3, 1.3, 1.3, 1], [-9, 0, -14.5, 2.6, 1.3, 1.3, 2],
      [9, 0, 14.5, 2.6, 1.3, 1.3, 0]].forEach(function (c) {
      put('crate' + c[6], c[0] - c[3] / 2, c[1], c[2] - c[5] / 2, c[0] + c[3] / 2, c[1] + c[4], c[2] + c[5] / 2, true);
      if (c[4] > 2) covers.push({ x: c[0], z: c[2], r: Math.max(c[3], c[5]) / 2 + 0.4, h: c[4] });
    });
    // low barriers, waist high, to crouch behind or vault, as centre x, centre z, width, depth
    [[-5.5, -6.5, 3, 0.6], [5.5, 6.5, 3, 0.6], [-20, 0, 0.6, 3], [20, 0, 0.6, 3], [0, -12.5, 3, 0.6], [0, 12.5, 3, 0.6]].forEach(function (b) {
      var x0 = b[0] - b[2] / 2, x1 = b[0] + b[2] / 2, z0 = b[1] - b[3] / 2, z1 = b[1] + b[3] / 2;
      put('dark', x0, 0, z0, x1, 1.05, z1, true); put('hazard', x0 - 0.005, 0.85, z0 - 0.005, x1 + 0.005, 0.97, z1 + 0.005);
    });

    // the reactor spine: a square plinth, a steel column through the roof, rings of light climbing it inside a cage
    put('dark', -3.4, 0, -3.4, 3.4, 0.35, 3.4, true); put('dark', -1.5, 12.6, -1.5, 1.5, H, 1.5); solid(-1.75, 0, -1.75, 1.75, H, 1.75);
    put('hazard', -3.4, 0.35, -3.4, 3.4, 0.37, -3.15); put('hazard', -3.4, 0.35, 3.15, 3.4, 0.37, 3.4);
    put('hazard', -3.4, 0.35, -3.15, -3.15, 0.37, 3.15); put('hazard', 3.15, 0.35, -3.15, 3.4, 0.37, 3.15);
    covers.push({ x: 0, z: 0, r: 2.2, h: H });
    function mesh(geo, mat, x, y, z, cast) { var m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = !!cast; m.receiveShadow = true; scene.add(m); return m; }
    mesh(new THREE.CylinderGeometry(1.1, 1.1, H, 48, 1, true), new THREE.MeshStandardMaterial({ color: 0x9aa2ac, metalness: 0.92, roughness: 0.3, roughnessMap: T.grain() }), 0, H / 2, 0, true);
    mesh(new THREE.CylinderGeometry(1.75, 1.95, 0.7, 48), sets.dark.mat, 0, 0.7, 0, true);
    var barGeo = new THREE.CylinderGeometry(0.05, 0.05, 11.6, 8);
    for (k = 0; k < 8; k++) mesh(barGeo, sets.trim.mat, Math.cos(k * PI / 4 + 0.39) * 1.6, 6.15, Math.sin(k * PI / 4 + 0.39) * 1.6, true);
    var rings = [], ringGeo = new THREE.CylinderGeometry(1.13, 1.13, 0.14, 48, 1, true), bandGeo = new THREE.CylinderGeometry(1.32, 1.32, 1.0, 48, 1, true);
    for (k = 0; k < 4; k++) {
      var rm = hdr(0.35, 2.4, 3.6), bm = haloMat(T.band(), 0.15, 0.6, 1, 0.5);
      mesh(ringGeo, rm, 0, 2.2 + k * 2.6, 0); mesh(bandGeo, bm, 0, 2.2 + k * 2.6, 0).renderOrder = 3;
      rings.push({ m: rm, b: bm });
    }
    halo(poolC, 0, 0.38, 0, 11, 11, 0, -PI / 2);
    var coreLight = new THREE.PointLight(0x5fd0ff, 16, 14, 2);

    // the gantry crane that runs the length of the roof, its lamp hanging under the cab
    var crane = new THREE.Group(), cab = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.7, 1.6), sets.trim.mat), bridge = new THREE.Mesh(new THREE.BoxGeometry(1, 0.55, 2 * D - 2), sets.dark.mat);
    var lens = new THREE.Mesh(PLANE, sets.lampW.mat), cable = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 3, 6), sets.dark.mat), hook = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.5, 0.3), sets.hazard.mat);
    bridge.position.y = 11.1; cab.position.y = 10.5; lens.rotation.x = PI / 2; lens.scale.set(1.1, 0.9, 1); lens.position.y = -0.36; cable.position.y = -1.85; hook.position.y = -3.5;
    [bridge, cab, cable, hook].forEach(function (m) { m.castShadow = true; });
    cab.add(lens, cable, hook); crane.add(bridge, cab); scene.add(crane);
    var craneGlow = sprite(new THREE.Color(1, 0.9, 0.75), 2.2, 0.7), craneLight = new THREE.PointLight(0xffd6a0, 70, 26, 2);
    // the beacon over the blast door, turning
    mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.34, 14), sets.lampA.mat, W - 0.5, 11.2, 0);
    var beaconGlow = sprite(new THREE.Color(1.4, 0.6, 0.15), 2, 1), beaconLight = new THREE.PointLight(0xffa040, 14, 16, 2);
    beaconGlow.position.set(W - 0.6, 11.2, 0);
    scene.add(coreLight, craneLight, beaconLight);

    // dust hanging in the air, catching the light
    var dp = new Float32Array(1800), dr = BL.rng(41), dg = new THREE.BufferGeometry();
    for (k = 0; k < 600; k++) { dp[k * 3] = (dr() - 0.5) * 58; dp[k * 3 + 1] = dr() * 12; dp[k * 3 + 2] = (dr() - 0.5) * 38; }
    dg.setAttribute('position', new THREE.BufferAttribute(dp, 3));
    var dust = new THREE.Points(dg, new THREE.PointsMaterial({ size: 0.045, map: glowTex, color: 0x8a96a8, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }));
    scene.add(dust);
    var marks = mesh(new THREE.PlaneGeometry(2 * W, 2 * D), new THREE.MeshStandardMaterial({ map: T.markings(), transparent: true, roughness: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), 0, 0.012, 0);
    marks.rotation.x = -PI / 2;

    for (var name in sets) {
      var st = sets[name], m = new THREE.Mesh(bake(st.boxes, st.tile, st.unit), st.mat);
      m.castShadow = !!st.cast; m.receiveShadow = !st.mat.isMeshBasicMaterial;
      scene.add(m);
    }

    // rays and boxes against the solid boxes
    var HIT = { t: 0, n: [0, 0, 0] }, O = [0, 0, 0], Dv = [0, 0, 0];
    /** Where the ray O + Dv·t first meets a solid box before tmax, into HIT (the distance and the face's normal). */
    function cast(tmax) {
      var best = tmax, found = false, ax = 0, sg = 0;
      for (var i = 0; i < colliders.length; i++) {
        var b = colliders[i], t0 = -Infinity, t1 = best, a0 = 0, s0 = 0;
        for (var j = 0; j < 3; j++) {
          var inv = 1 / (Dv[j] || 1e-12), ta = (b.min[j] - O[j]) * inv, tb = (b.max[j] - O[j]) * inv, sj = -1;
          if (ta > tb) { var t = ta; ta = tb; tb = t; sj = 1; }
          if (ta > t0) { t0 = ta; a0 = j; s0 = sj; }
          if (tb < t1) t1 = tb;
          if (t0 > t1) break;
        }
        if (t0 <= t1 && t0 >= 0 && t0 < best) { best = t0; found = true; ax = a0; sg = s0; }
      }
      HIT.t = best; HIT.n[0] = HIT.n[1] = HIT.n[2] = 0; HIT.n[ax] = sg;
      return found;
    }
    var arena = {
      colliders: colliders, covers: covers, spawns: spawns, hit: HIT,
      /** A ray from o along the unit vector d, out to tmax metres. */
      ray: function (o, d, tmax) { O[0] = o.x; O[1] = o.y; O[2] = o.z; Dv[0] = d.x; Dv[1] = d.y; Dv[2] = d.z; return cast(tmax); },
      /** The segment a to b; HIT.t is then the fraction of the way along it. */
      segment: function (a, b) { O[0] = a.x; O[1] = a.y; O[2] = a.z; Dv[0] = b.x - a.x; Dv[1] = b.y - a.y; Dv[2] = b.z - a.z; return cast(1); },
      clear: function (a, b) { return !arena.segment(a, b); },
      /** Pushes a sphere at p of radius r out of every box it has sunk into, and stops it moving inward. */
      pushSphere: function (p, r, vel) {
        for (var i = 0; i < colliders.length; i++) {
          var b = colliders[i], dx = p.x - Math.max(b.min[0], Math.min(p.x, b.max[0])), dy = p.y - Math.max(b.min[1], Math.min(p.y, b.max[1])), dz = p.z - Math.max(b.min[2], Math.min(p.z, b.max[2]));
          var d2 = dx * dx + dy * dy + dz * dz;
          if (d2 >= r * r) continue;
          if (d2 < 1e-8) { p.y = b.max[1] + r; vel.y = Math.max(0, vel.y); continue; }
          var d = Math.sqrt(d2), push = (r - d) / d, into = (vel.x * dx + vel.y * dy + vel.z * dz) / d;
          p.x += dx * push; p.y += dy * push; p.z += dz * push;
          if (into < 0) { vel.x -= dx / d * into; vel.y -= dy / d * into; vel.z -= dz / d * into; }
        }
      },
      /** Moves what moves: the crane and its lamp, the beacon, the light round the spine, the rings' pulse, the dust. */
      update: function (t) {
        crane.position.x = Math.sin(t * 0.045 + 1.2) * 22; cab.position.z = 4 + Math.sin(t * 0.07) * 9;
        craneLight.position.set(crane.position.x, 9.7, cab.position.z); craneGlow.position.set(crane.position.x, 10, cab.position.z);
        var ba = t * 3.6, face = Math.max(0, Math.cos(ba + 0.3));
        beaconLight.position.set(W - 1.1 + Math.cos(ba) * 0.6, 11.2, Math.sin(ba) * 1.4);
        beaconGlow.material.opacity = 0.35 + 0.65 * face * face; beaconGlow.scale.setScalar(1.4 + face * 1.6);
        coreLight.position.set(Math.cos(t * 0.7) * 2.8, 2.6 + Math.sin(t * 0.45) * 0.8, Math.sin(t * 0.7) * 2.8);
        for (var i = 0; i < 4; i++) {
          var pulse = Math.pow(Math.max(0, Math.sin(t * 1.8 - i * 0.9)), 6);
          rings[i].m.color.setRGB(0.3 + pulse * 1.2, 1.8 + pulse * 3, 2.8 + pulse * 3.5); rings[i].b.opacity = 0.3 + pulse * 0.6;
        }
        dust.position.y = Math.sin(t * 0.13) * 0.4; dust.rotation.y = t * 0.004;
      },
    };
    return arena;
  };
})();
