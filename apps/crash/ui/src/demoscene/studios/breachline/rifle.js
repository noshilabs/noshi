// breachline/rifle.js — the rifle in the player's hands, a carbine of the arena's own design: a steel upper, sand
// coloured furniture, a long vented handguard, a reflex sight with a red dot, and a small screen on the left of the
// receiver counting the rounds left. Its parts are boxes with rounded edges and turned tubes, held in two gloved
// hands. It lives in a scene of its own, drawn over the world after the depth is cleared, so it never sinks into a wall.
//
// What it does is a pose added up each frame: hip to sight, a lag behind the mouse (sway), a figure of eight with
// each step (bob), breathing, a kick back and up on each shot that springs home, a lean away while sprinting, a dip on
// landing, and the reload, in which it rolls over, the magazine drops, a new one comes up and seats, and the hand
// works the charging handle.

(function () {
  'use strict';
  var BL = window.BL, V3 = THREE.Vector3;
  function smooth(a, b, x) { x = Math.max(0, Math.min(1, (x - a) / (b - a))); return x * x * (3 - 2 * x); }

  /** A box with rounded edges, w by h by d and centred: a rounded rectangle extruded with a bevel. */
  function rbox(w, h, d, r) {
    var b = Math.min(r, w / 4, h / 4, d / 4), sw = w - 2 * b, sh = h - 2 * b, c = Math.min(b, sw / 2.2, sh / 2.2), x = -sw / 2, y = -sh / 2, s = new THREE.Shape();
    s.moveTo(x + c, y); s.lineTo(x + sw - c, y); s.quadraticCurveTo(x + sw, y, x + sw, y + c); s.lineTo(x + sw, y + sh - c);
    s.quadraticCurveTo(x + sw, y + sh, x + sw - c, y + sh); s.lineTo(x + c, y + sh); s.quadraticCurveTo(x, y + sh, x, y + sh - c); s.lineTo(x, y + c); s.quadraticCurveTo(x, y, x + c, y);
    return new THREE.ExtrudeGeometry(s, { depth: d - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 2, curveSegments: 3 }).translate(0, 0, -(d - 2 * b) / 2);
  }

  BL.makeRifle = function (wscene) {
    var T = BL.tex, grain = T.grain();
    function mat(color, metal, rough, map) { return new THREE.MeshStandardMaterial({ color: color, metalness: metal, roughness: rough, roughnessMap: map ? grain : null }); }
    var M = {
      metal: mat(0x3a3e45, 0.9, 0.42, 1), poly: mat(0x1f2226, 0.1, 0.72, 1), sand: mat(0x6f6858, 0.05, 0.8, 1), black: mat(0x0c0d0f, 0.4, 0.6),
      rubber: mat(0x141517, 0, 0.95), glove: mat(0x1b1d20, 0, 0.88, 1), knuckle: mat(0x34383d, 0.1, 0.7), sleeve: mat(0x3b4147, 0, 0.95, 1),
    };
    var root = new THREE.Group(), gun = new THREE.Group(), mag = new THREE.Group(), lh = new THREE.Group(), flash = new THREE.Group(), i;
    root.add(gun); gun.add(mag, lh, flash); wscene.add(root);
    function add(geo, m, x, y, z, rx, parent) { var o = new THREE.Mesh(geo, M[m] || m); o.position.set(x, y, z); o.rotation.x = rx || 0; (parent || gun).add(o); return o; }
    function RB(w, h, d, r, m, x, y, z, rx, p) { return add(rbox(w, h, d, r), m, x, y, z, rx, p); }
    function B(w, h, d, m, x, y, z, p) { return add(new THREE.BoxGeometry(w, h, d), m, x, y, z, 0, p); }
    function C(r, len, m, x, y, z, seg, open) { return add(new THREE.CylinderGeometry(r, r, len, seg, 1, !!open).rotateX(Math.PI / 2), m, x, y, z); }
    /** A tapered tube from a to b, for forearms and wrists. */
    function limb(m, r0, r1, a, b, p) {
      var A = new V3().fromArray(a), Bv = new V3().fromArray(b), d = Bv.clone().sub(A), o = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, d.length(), 14), M[m]);
      o.position.copy(A).add(Bv).multiplyScalar(0.5); o.quaternion.setFromUnitVectors(new V3(0, 1, 0), d.normalize()); (p || gun).add(o);
    }

    // receiver; handguard and its vents; a rail cut into ridges; barrel, gas block, muzzle brake
    RB(0.056, 0.052, 0.3, 0.006, 'metal', 0, 0.026, 0); RB(0.05, 0.05, 0.17, 0.008, 'sand', 0, -0.022, 0.035);
    B(0.002, 0.022, 0.05, 'black', 0.0285, 0.026, 0); B(0.05, 0.01, 0.018, 'metal', 0, 0.052, 0.155); B(0.012, 0.012, 0.02, 'metal', 0.03, 0.03, 0.06);
    RB(0.062, 0.064, 0.25, 0.01, 'sand', 0, 0.018, -0.275);
    for (i = 0; i < 10; i++) B(0.064, 0.012, 0.028, 'black', 0, i & 1 ? 0 : 0.026, -0.19 - (i >> 1) * 0.042);
    B(0.03, 0.012, 0.5, 'metal', 0, 0.058, -0.12);
    for (i = 0; i < 22; i++) B(0.034, 0.006, 0.007, 'metal', 0, 0.066, 0.12 - i * 0.022);
    C(0.011, 0.17, 'metal', 0, 0.012, -0.475, 16); B(0.026, 0.024, 0.022, 'metal', 0, 0.01, -0.42); C(0.018, 0.065, 'metal', 0, 0.012, -0.59, 18);
    B(0.04, 0.008, 0.012, 'black', 0, 0.012, -0.575); B(0.04, 0.008, 0.012, 'black', 0, 0.012, -0.6);
    // magazine and well; grip, guard and trigger; stock tube, body, cheek rest and pad
    mag.position.set(0, -0.045, -0.055); mag.rotation.x = 0.14;
    RB(0.032, 0.15, 0.07, 0.006, 'poly', 0, -0.07, 0, 0, mag); RB(0.037, 0.014, 0.076, 0.004, 'metal', 0, -0.148, 0, 0, mag);
    for (i = 0; i < 3; i++) B(0.034, 0.006, 0.05, 'black', 0, -0.035 - i * 0.03, 0.004, mag);
    RB(0.048, 0.04, 0.086, 0.006, 'sand', 0, -0.04, -0.055); RB(0.034, 0.105, 0.048, 0.01, 'poly', 0, -0.085, 0.095, -0.35);
    B(0.006, 0.006, 0.065, 'metal', 0, -0.068, 0.04); B(0.004, 0.02, 0.006, 'metal', 0, -0.055, 0.032);
    C(0.015, 0.12, 'metal', 0, 0.012, 0.2, 14); RB(0.042, 0.08, 0.15, 0.012, 'sand', 0, -0.012, 0.29); RB(0.036, 0.02, 0.1, 0.006, 'poly', 0, 0.036, 0.28);
    RB(0.046, 0.095, 0.02, 0.006, 'rubber', 0, -0.012, 0.375);
    // the sight: a mount, an open tube with a lens, and a dot that sits on the line of the bore when aimed
    var SIGHT = 0.103, tube = M.metal.clone();
    tube.side = THREE.DoubleSide;
    RB(0.032, 0.016, 0.05, 0.004, 'metal', 0, 0.072, -0.005); C(0.025, 0.06, tube, 0, SIGHT, -0.005, 28, true);
    C(0.028, 0.008, 'black', 0, SIGHT, -0.035, 28, true); C(0.028, 0.008, 'black', 0, SIGHT, 0.025, 28, true);
    add(new THREE.CircleGeometry(0.024, 28), new THREE.MeshBasicMaterial({ color: 0x5a8090, transparent: true, opacity: 0.12, depthWrite: false }), 0, SIGHT, -0.03);
    add(new THREE.CircleGeometry(0.0016, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 0.5, 0.3) }), 0, SIGHT, -0.02);
    // a light on the left of the handguard, and the round counter on the receiver
    RB(0.022, 0.024, 0.05, 0.005, 'poly', -0.042, 0.012, -0.33);
    add(new THREE.CircleGeometry(0.008, 14), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.9, 0.95, 1.1) }), -0.042, 0.012, -0.3555).rotation.y = Math.PI;
    var sc = document.createElement('canvas'), sx, stex;
    sc.width = 64; sc.height = 28; sx = sc.getContext('2d'); stex = new THREE.CanvasTexture(sc); stex.colorSpace = THREE.SRGBColorSpace;
    add(new THREE.PlaneGeometry(0.03, 0.013), new THREE.MeshBasicMaterial({ map: stex, color: new THREE.Color(1.5, 1.5, 1.6) }), -0.0286, 0.03, 0.045).rotation.y = -Math.PI / 2;

    // hands: the right on the grip, the left under the handguard, each with its forearm
    RB(0.052, 0.072, 0.082, 0.014, 'glove', 0.006, -0.09, 0.1, -0.35); RB(0.02, 0.02, 0.05, 0.008, 'glove', -0.024, -0.05, 0.075);
    RB(0.05, 0.016, 0.03, 0.006, 'knuckle', 0.008, -0.07, 0.055);
    limb('glove', 0.036, 0.038, [0.012, -0.115, 0.13], [0.03, -0.15, 0.175]); limb('sleeve', 0.04, 0.05, [0.03, -0.15, 0.175], [0.15, -0.36, 0.44]);
    RB(0.074, 0.036, 0.1, 0.014, 'glove', -0.004, -0.03, -0.31, 0, lh); RB(0.02, 0.05, 0.085, 0.008, 'glove', 0.032, -0.01, -0.31, 0, lh);
    RB(0.016, 0.03, 0.07, 0.006, 'knuckle', 0.04, 0, -0.31, 0, lh);
    limb('glove', 0.034, 0.036, [-0.01, -0.045, -0.29], [-0.04, -0.08, -0.25], lh); limb('sleeve', 0.04, 0.05, [-0.04, -0.08, -0.25], [-0.21, -0.32, -0.02], lh);

    // the muzzle flash: a star seen end on, and two long petals seen from the side
    function flashMat(tex, r, g, b) { return new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(r, g, b), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }); }
    var petal = flashMat(T.glow(), 4, 2.2, 0.9);
    flash.position.set(0, 0.012, -0.63);
    flash.add(new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.2), flashMat(T.flash(), 5, 3.2, 1.5)),
      new THREE.Mesh(new THREE.PlaneGeometry(0.08, 0.3).rotateX(Math.PI / 2).translate(0, 0, -0.12), petal),
      new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.08).rotateY(Math.PI / 2).translate(0, 0, -0.12), petal));
    flash.visible = false;

    var hip = new V3(0.155, -0.15, -0.33), sight = new V3(0, -SIGHT, -0.21), base = new V3(), mp = new V3(), dir = new V3();
    var st = { sx: 0, sy: 0, kz: 0, kzv: 0, kr: 0, krv: 0, ky: 0, kyv: 0, flash: 0, sprint: 0, t: 0 }, RP = {};
    /** The reload, t seconds in: the roll, the drop, the magazine's travel, the seat and the charging handle. */
    function reloadPose(t) {
      var tilt = smooth(0, 0.3, t) * (1 - smooth(1.6, 1.9, t));
      RP.rx = tilt * 0.22; RP.rz = tilt * 0.6; RP.y = -tilt * 0.035; RP.hand = tilt;
      RP.mag = t > 0.3 && t < 0.85 ? -0.38 * smooth(0.3, 0.55, t) : t >= 0.85 && t < 1.15 ? -0.26 * (1 - smooth(0.85, 1.15, t)) - 0.01 : 0;
      if (t > 1.15 && t < 1.3) RP.rx -= 0.05 * Math.sin((t - 1.15) / 0.15 * Math.PI);
      RP.z = t > 1.45 && t < 1.65 ? 0.018 * Math.sin((t - 1.45) / 0.2 * Math.PI) : 0;
      return RP;
    }
    function spring(x, v, k, c, dt) { st[v] += (-k * st[x] - c * st[v]) * dt; st[x] += st[v] * dt; }

    return {
      root: root,
      /** The pose this frame. s: ads 0–1, sprint, phase and bob of the stride, dx and dy of the mouse, reload (seconds
       *  into it, or −1), dip (the landing). */
      update: function (dt, s) {
        var a = s.ads, k = 1 - Math.exp(-dt * 9), sw = 1 - a * 0.8, bobA = s.bob * (1 - a * 0.85);
        st.t += dt;
        base.lerpVectors(hip, sight, a);
        st.sx += (Math.max(-0.05, Math.min(0.05, -s.dx * 0.00035)) - st.sx) * k; st.sy += (Math.max(-0.05, Math.min(0.05, s.dy * 0.00035)) - st.sy) * k;
        var bx = Math.sin(s.phase) * 0.011 * bobA, by = -Math.abs(Math.cos(s.phase)) * 0.012 * bobA, breath = Math.sin(st.t * 1.6) * 0.0012 * (1 - a * 0.6);
        // the recoil springs, stiff and well damped
        spring('kz', 'kzv', 200, 20, dt); spring('kr', 'krv', 240, 21, dt); spring('ky', 'kyv', 200, 20, dt);
        st.sprint += ((s.sprint ? 1 : 0) - st.sprint) * (1 - Math.exp(-dt * 7));
        var sp = st.sprint, rp = s.reload >= 0 ? reloadPose(s.reload) : null;
        root.position.set(base.x + st.sx * sw + bx + sp * 0.03, base.y + st.sy * sw + by + breath - sp * 0.04 + (rp ? rp.y : 0) + s.dip * 0.25, base.z + st.kz + (rp ? rp.z : 0));
        root.rotation.set(st.kr + st.sy * 1.2 - sp * 0.28 + (rp ? rp.rx : 0) + bx * 0.8, st.sx * 1.6 + sp * 0.6 + st.ky, st.sx * 2.2 + (rp ? rp.rz : 0) - bx * 1.5);
        mag.position.y = -0.045 + (rp ? rp.mag : 0); mag.visible = !rp || rp.mag > -0.3;
        lh.position.set(0, rp ? -0.05 * rp.hand : 0, rp ? 0.2 * rp.hand : 0);
        flash.visible = (st.flash -= dt) > 0;
      },
      /** A shot: the kick, smaller when aimed, and the flash, turned a different way each time. */
      kick: function (ads) {
        var r = BL.rnd();
        st.kzv += 0.9 * (1 - ads * 0.45); st.krv += (1.6 + r * 0.6) * (1 - ads * 0.5); st.kyv += (r - 0.5) * 0.5;
        st.flash = 0.045; flash.rotation.z = r * 6.28; flash.scale.setScalar(0.8 + r * 0.5);
      },
      /** Where the muzzle is in the world: found on screen through the weapon's camera, then put 0.75 m out along the
       *  main camera's ray through that point, since the two cameras see with different lenses. */
      muzzle: function (cam, wcam, out) {
        root.updateMatrixWorld(true);
        out.copy(flash.getWorldPosition(mp).project(wcam)).setZ(0.5).unproject(cam);
        dir.copy(out).sub(cam.position).normalize();
        return out.copy(cam.position).addScaledVector(dir, 0.75);
      },
      /** Where the muzzle is in the weapon's own scene, for its flash light. */
      muzzleLocal: function (out) { root.updateMatrixWorld(true); return flash.getWorldPosition(out); },
      /** Writes the count on the receiver's screen. */
      ammo: function (n) {
        sx.fillStyle = '#06090c'; sx.fillRect(0, 0, 64, 28);
        sx.fillStyle = n <= 6 ? '#ff8a72' : '#d6e6ff'; sx.font = '600 21px ui-sans-serif, -apple-system, "Helvetica Neue", sans-serif';
        sx.textAlign = 'center'; sx.textBaseline = 'middle'; sx.fillText((n < 10 ? '0' : '') + n, 32, 15);
        stex.needsUpdate = true;
      },
      show: function (v) { root.visible = v; },
    };
  };
})();
