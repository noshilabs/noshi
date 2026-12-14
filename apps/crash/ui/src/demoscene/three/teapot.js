// THE TEAPOT, by Witness Program: Martin Newell's teapot (University of Utah, 1975), shaded six ways, in the order
// the ways were found. The pot is his data as it has been passed round since: 32 bicubic Bézier patches on 290
// control points, in the proportions Jim Blinn left it in (squashed by 1.3), with the bottom that was added later;
// the numbers below are the ones three.js carries in its TeapotGeometry, after Eric Haines's SPD package. This file
// works the patches out itself, coarse or fine as each way of shading wants.
//
//   0  lines only: the patches' own curves
//   6  flat: one shade for each facet
//  12  Gouraud, 1971: light worked out at the corners and blended across. A highlight that falls inside a facet is lost
//  18  Phong, 1975: the surface's direction is blended instead, and the light worked out at every dot. Same coarse pot
//  24  Blinn and Newell, 1976: the surface mirrors a picture of the room round it
//  30  physically based (Burley at Disney, 2012): roughness, metal and glaze as numbers, lit by the whole room, with a shadow
//
// and round again every 36 seconds.

NoshiThree.define('teapot', function (THREE, stage) {
  var PATCHES = [
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 3, 16, 17, 18, 7, 19, 20, 21, 11, 22, 23, 24, 15, 25, 26, 27,
    18, 28, 29, 30, 21, 31, 32, 33, 24, 34, 35, 36, 27, 37, 38, 39, 30, 40, 41, 0, 33, 42, 43, 4, 36, 44, 45, 8, 39,
    46, 47, 12, 12, 13, 14, 15, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 15, 25, 26, 27, 51, 60, 61, 62, 55, 63,
    64, 65, 59, 66, 67, 68, 27, 37, 38, 39, 62, 69, 70, 71, 65, 72, 73, 74, 68, 75, 76, 77, 39, 46, 47, 12, 71, 78, 79,
    48, 74, 80, 81, 52, 77, 82, 83, 56, 56, 57, 58, 59, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 59, 66, 67, 68,
    87, 96, 97, 98, 91, 99, 100, 101, 95, 102, 103, 104, 68, 75, 76, 77, 98, 105, 106, 107, 101, 108, 109, 110, 104,
    111, 112, 113, 77, 82, 83, 56, 107, 114, 115, 84, 110, 116, 117, 88, 113, 118, 119, 92, 120, 121, 122, 123, 124,
    125, 126, 127, 128, 129, 130, 131, 132, 133, 134, 135, 123, 136, 137, 120, 127, 138, 139, 124, 131, 140, 141, 128,
    135, 142, 143, 132, 132, 133, 134, 135, 144, 145, 146, 147, 148, 149, 150, 151, 68, 152, 153, 154, 135, 142, 143,
    132, 147, 155, 156, 144, 151, 157, 158, 148, 154, 159, 160, 68, 161, 162, 163, 164, 165, 166, 167, 168, 169, 170,
    171, 172, 173, 174, 175, 176, 164, 177, 178, 161, 168, 179, 180, 165, 172, 181, 182, 169, 176, 183, 184, 173, 173,
    174, 175, 176, 185, 186, 187, 188, 189, 190, 191, 192, 193, 194, 195, 196, 176, 183, 184, 173, 188, 197, 198, 185,
    192, 199, 200, 189, 196, 201, 202, 193, 203, 203, 203, 203, 204, 205, 206, 207, 208, 208, 208, 208, 209, 210, 211,
    212, 203, 203, 203, 203, 207, 213, 214, 215, 208, 208, 208, 208, 212, 216, 217, 218, 203, 203, 203, 203, 215, 219,
    220, 221, 208, 208, 208, 208, 218, 222, 223, 224, 203, 203, 203, 203, 221, 225, 226, 204, 208, 208, 208, 208, 224,
    227, 228, 209, 209, 210, 211, 212, 229, 230, 231, 232, 233, 234, 235, 236, 237, 238, 239, 240, 212, 216, 217, 218,
    232, 241, 242, 243, 236, 244, 245, 246, 240, 247, 248, 249, 218, 222, 223, 224, 243, 250, 251, 252, 246, 253, 254,
    255, 249, 256, 257, 258, 224, 227, 228, 209, 252, 259, 260, 229, 255, 261, 262, 233, 258, 263, 264, 237, 265, 265,
    265, 265, 266, 267, 268, 269, 270, 271, 272, 273, 92, 119, 118, 113, 265, 265, 265, 265, 269, 274, 275, 276, 273,
    277, 278, 279, 113, 112, 111, 104, 265, 265, 265, 265, 276, 280, 281, 282, 279, 283, 284, 285, 104, 103, 102, 95,
    265, 265, 265, 265, 282, 286, 287, 266, 285, 288, 289, 270, 95, 94, 93, 92
  ];
  var POINTS = [
    1.4, 0, 2.4, 1.4, -0.784, 2.4, 0.784, -1.4, 2.4, 0, -1.4, 2.4, 1.3375, 0, 2.53125, 1.3375, -0.749, 2.53125, 0.749,
    -1.3375, 2.53125, 0, -1.3375, 2.53125, 1.4375, 0, 2.53125, 1.4375, -0.805, 2.53125, 0.805, -1.4375, 2.53125, 0,
    -1.4375, 2.53125, 1.5, 0, 2.4, 1.5, -0.84, 2.4, 0.84, -1.5, 2.4, 0, -1.5, 2.4, -0.784, -1.4, 2.4, -1.4, -0.784,
    2.4, -1.4, 0, 2.4, -0.749, -1.3375, 2.53125, -1.3375, -0.749, 2.53125, -1.3375, 0, 2.53125, -0.805, -1.4375,
    2.53125, -1.4375, -0.805, 2.53125, -1.4375, 0, 2.53125, -0.84, -1.5, 2.4, -1.5, -0.84, 2.4, -1.5, 0, 2.4, -1.4,
    0.784, 2.4, -0.784, 1.4, 2.4, 0, 1.4, 2.4, -1.3375, 0.749, 2.53125, -0.749, 1.3375, 2.53125, 0, 1.3375, 2.53125,
    -1.4375, 0.805, 2.53125, -0.805, 1.4375, 2.53125, 0, 1.4375, 2.53125, -1.5, 0.84, 2.4, -0.84, 1.5, 2.4, 0, 1.5,
    2.4, 0.784, 1.4, 2.4, 1.4, 0.784, 2.4, 0.749, 1.3375, 2.53125, 1.3375, 0.749, 2.53125, 0.805, 1.4375, 2.53125,
    1.4375, 0.805, 2.53125, 0.84, 1.5, 2.4, 1.5, 0.84, 2.4, 1.75, 0, 1.875, 1.75, -0.98, 1.875, 0.98, -1.75, 1.875, 0,
    -1.75, 1.875, 2, 0, 1.35, 2, -1.12, 1.35, 1.12, -2, 1.35, 0, -2, 1.35, 2, 0, 0.9, 2, -1.12, 0.9, 1.12, -2, 0.9, 0,
    -2, 0.9, -0.98, -1.75, 1.875, -1.75, -0.98, 1.875, -1.75, 0, 1.875, -1.12, -2, 1.35, -2, -1.12, 1.35, -2, 0, 1.35,
    -1.12, -2, 0.9, -2, -1.12, 0.9, -2, 0, 0.9, -1.75, 0.98, 1.875, -0.98, 1.75, 1.875, 0, 1.75, 1.875, -2, 1.12, 1.35,
    -1.12, 2, 1.35, 0, 2, 1.35, -2, 1.12, 0.9, -1.12, 2, 0.9, 0, 2, 0.9, 0.98, 1.75, 1.875, 1.75, 0.98, 1.875, 1.12, 2,
    1.35, 2, 1.12, 1.35, 1.12, 2, 0.9, 2, 1.12, 0.9, 2, 0, 0.45, 2, -1.12, 0.45, 1.12, -2, 0.45, 0, -2, 0.45, 1.5, 0,
    0.225, 1.5, -0.84, 0.225, 0.84, -1.5, 0.225, 0, -1.5, 0.225, 1.5, 0, 0.15, 1.5, -0.84, 0.15, 0.84, -1.5, 0.15, 0,
    -1.5, 0.15, -1.12, -2, 0.45, -2, -1.12, 0.45, -2, 0, 0.45, -0.84, -1.5, 0.225, -1.5, -0.84, 0.225, -1.5, 0, 0.225,
    -0.84, -1.5, 0.15, -1.5, -0.84, 0.15, -1.5, 0, 0.15, -2, 1.12, 0.45, -1.12, 2, 0.45, 0, 2, 0.45, -1.5, 0.84, 0.225,
    -0.84, 1.5, 0.225, 0, 1.5, 0.225, -1.5, 0.84, 0.15, -0.84, 1.5, 0.15, 0, 1.5, 0.15, 1.12, 2, 0.45, 2, 1.12, 0.45,
    0.84, 1.5, 0.225, 1.5, 0.84, 0.225, 0.84, 1.5, 0.15, 1.5, 0.84, 0.15, -1.6, 0, 2.025, -1.6, -0.3, 2.025, -1.5,
    -0.3, 2.25, -1.5, 0, 2.25, -2.3, 0, 2.025, -2.3, -0.3, 2.025, -2.5, -0.3, 2.25, -2.5, 0, 2.25, -2.7, 0, 2.025,
    -2.7, -0.3, 2.025, -3, -0.3, 2.25, -3, 0, 2.25, -2.7, 0, 1.8, -2.7, -0.3, 1.8, -3, -0.3, 1.8, -3, 0, 1.8, -1.5,
    0.3, 2.25, -1.6, 0.3, 2.025, -2.5, 0.3, 2.25, -2.3, 0.3, 2.025, -3, 0.3, 2.25, -2.7, 0.3, 2.025, -3, 0.3, 1.8,
    -2.7, 0.3, 1.8, -2.7, 0, 1.575, -2.7, -0.3, 1.575, -3, -0.3, 1.35, -3, 0, 1.35, -2.5, 0, 1.125, -2.5, -0.3, 1.125,
    -2.65, -0.3, 0.9375, -2.65, 0, 0.9375, -2, -0.3, 0.9, -1.9, -0.3, 0.6, -1.9, 0, 0.6, -3, 0.3, 1.35, -2.7, 0.3,
    1.575, -2.65, 0.3, 0.9375, -2.5, 0.3, 1.125, -1.9, 0.3, 0.6, -2, 0.3, 0.9, 1.7, 0, 1.425, 1.7, -0.66, 1.425, 1.7,
    -0.66, 0.6, 1.7, 0, 0.6, 2.6, 0, 1.425, 2.6, -0.66, 1.425, 3.1, -0.66, 0.825, 3.1, 0, 0.825, 2.3, 0, 2.1, 2.3,
    -0.25, 2.1, 2.4, -0.25, 2.025, 2.4, 0, 2.025, 2.7, 0, 2.4, 2.7, -0.25, 2.4, 3.3, -0.25, 2.4, 3.3, 0, 2.4, 1.7,
    0.66, 0.6, 1.7, 0.66, 1.425, 3.1, 0.66, 0.825, 2.6, 0.66, 1.425, 2.4, 0.25, 2.025, 2.3, 0.25, 2.1, 3.3, 0.25, 2.4,
    2.7, 0.25, 2.4, 2.8, 0, 2.475, 2.8, -0.25, 2.475, 3.525, -0.25, 2.49375, 3.525, 0, 2.49375, 2.9, 0, 2.475, 2.9,
    -0.15, 2.475, 3.45, -0.15, 2.5125, 3.45, 0, 2.5125, 2.8, 0, 2.4, 2.8, -0.15, 2.4, 3.2, -0.15, 2.4, 3.2, 0, 2.4,
    3.525, 0.25, 2.49375, 2.8, 0.25, 2.475, 3.45, 0.15, 2.5125, 2.9, 0.15, 2.475, 3.2, 0.15, 2.4, 2.8, 0.15, 2.4, 0, 0,
    3.15, 0.8, 0, 3.15, 0.8, -0.45, 3.15, 0.45, -0.8, 3.15, 0, -0.8, 3.15, 0, 0, 2.85, 0.2, 0, 2.7, 0.2, -0.112, 2.7,
    0.112, -0.2, 2.7, 0, -0.2, 2.7, -0.45, -0.8, 3.15, -0.8, -0.45, 3.15, -0.8, 0, 3.15, -0.112, -0.2, 2.7, -0.2,
    -0.112, 2.7, -0.2, 0, 2.7, -0.8, 0.45, 3.15, -0.45, 0.8, 3.15, 0, 0.8, 3.15, -0.2, 0.112, 2.7, -0.112, 0.2, 2.7, 0,
    0.2, 2.7, 0.45, 0.8, 3.15, 0.8, 0.45, 3.15, 0.112, 0.2, 2.7, 0.2, 0.112, 2.7, 0.4, 0, 2.55, 0.4, -0.224, 2.55,
    0.224, -0.4, 2.55, 0, -0.4, 2.55, 1.3, 0, 2.55, 1.3, -0.728, 2.55, 0.728, -1.3, 2.55, 0, -1.3, 2.55, 1.3, 0, 2.4,
    1.3, -0.728, 2.4, 0.728, -1.3, 2.4, 0, -1.3, 2.4, -0.224, -0.4, 2.55, -0.4, -0.224, 2.55, -0.4, 0, 2.55, -0.728,
    -1.3, 2.55, -1.3, -0.728, 2.55, -1.3, 0, 2.55, -0.728, -1.3, 2.4, -1.3, -0.728, 2.4, -1.3, 0, 2.4, -0.4, 0.224,
    2.55, -0.224, 0.4, 2.55, 0, 0.4, 2.55, -1.3, 0.728, 2.55, -0.728, 1.3, 2.55, 0, 1.3, 2.55, -1.3, 0.728, 2.4,
    -0.728, 1.3, 2.4, 0, 1.3, 2.4, 0.224, 0.4, 2.55, 0.4, 0.224, 2.55, 0.728, 1.3, 2.55, 1.3, 0.728, 2.55, 0.728, 1.3,
    2.4, 1.3, 0.728, 2.4, 0, 0, 0, 1.425, 0, 0, 1.425, 0.798, 0, 0.798, 1.425, 0, 0, 1.425, 0, 1.5, 0, 0.075, 1.5,
    0.84, 0.075, 0.84, 1.5, 0.075, 0, 1.5, 0.075, -0.798, 1.425, 0, -1.425, 0.798, 0, -1.425, 0, 0, -0.84, 1.5, 0.075,
    -1.5, 0.84, 0.075, -1.5, 0, 0.075, -1.425, -0.798, 0, -0.798, -1.425, 0, 0, -1.425, 0, -1.5, -0.84, 0.075, -0.84,
    -1.5, 0.075, 0, -1.5, 0.075, 0.798, -1.425, 0, 1.425, -0.798, 0, 0.84, -1.5, 0.075, 1.5, -0.84, 0.075
  ];

  // A cubic's four weights at t, and their slopes
  function weights(t) { var s = 1 - t; return [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t]; }
  function slopes(t) { var s = 1 - t; return [-3 * s * s, 3 * s * s - 6 * s * t, 6 * s * t - 3 * t * t, 3 * t * t]; }

  /** The pot with every patch cut n by n: where each corner is, and which way the surface faces there. */
  function pot(n) {
    var per = (n + 1) * (n + 1), position = new Float32Array(32 * per * 3), normal = new Float32Array(32 * per * 3), index = [];
    var p = [0, 0, 0], du = [0, 0, 0], dv = [0, 0, 0];
    for (var patch = 0; patch < 32; patch++) {
      for (var i = 0; i <= n; i++) for (var j = 0; j <= n; j++) {
        // at a pole (the lid's knob, the middle of the bottom) the patch has no slope one way: ask just beside it
        var u = Math.min(Math.max(i / n, 1e-3), 1 - 1e-3), v = Math.min(Math.max(j / n, 1e-3), 1 - 1e-3);
        var bu = weights(i / n), bv = weights(j / n), cu = weights(u), cv = weights(v), su = slopes(u), sv = slopes(v);
        p[0] = p[1] = p[2] = du[0] = du[1] = du[2] = dv[0] = dv[1] = dv[2] = 0;
        for (var a = 0; a < 4; a++) for (var b = 0; b < 4; b++) {
          var c = PATCHES[patch * 16 + a * 4 + b] * 3;
          for (var k = 0; k < 3; k++) {
            p[k] += bu[a] * bv[b] * POINTS[c + k];
            du[k] += su[a] * cv[b] * POINTS[c + k];
            dv[k] += cu[a] * sv[b] * POINTS[c + k];
          }
        }
        var nx = du[1] * dv[2] - du[2] * dv[1], ny = du[2] * dv[0] - du[0] * dv[2], nz = du[0] * dv[1] - du[1] * dv[0];
        var len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1, o = (patch * per + i * (n + 1) + j) * 3;
        // the data stands the pot on z; here y is up, and the pot is about one unit across
        position[o] = p[0] * 0.3; position[o + 1] = (p[2] - 1.575) * 0.3; position[o + 2] = -p[1] * 0.3;
        normal[o] = SIGN * nx / len; normal[o + 1] = SIGN * nz / len; normal[o + 2] = -SIGN * ny / len;
      }
      for (var i2 = 0; i2 < n; i2++) for (var j2 = 0; j2 < n; j2++) {
        var q = patch * per + i2 * (n + 1) + j2;
        if (SIGN > 0) index.push(q, q + n + 1, q + 1, q + 1, q + n + 1, q + n + 2);
        else index.push(q, q + 1, q + n + 1, q + 1, q + n + 2, q + n + 1);
      }
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(position, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    g.setIndex(index);
    return g;
  }
  // which way round the patches are wound: the body's first patch must face away from the pot's axis
  var SIGN = 1;
  (function () {
    var g = pot(2), at = g.getAttribute('position'), n = g.getAttribute('normal');
    if (at.getX(4) * n.getX(4) + at.getZ(4) * n.getZ(4) < 0) SIGN = -1;
  })();

  /** The patches' own curves: eleven each way across every patch, drawn fine. */
  function curves() {
    var fine = pot(30), at = fine.getAttribute('position'), per = 31 * 31, lines = [];
    for (var patch = 0; patch < 32; patch++) for (var i = 0; i <= 30; i += 3) for (var j = 0; j < 30; j++) {
      var a = patch * per + i * 31 + j, b = patch * per + j * 31 + i;
      lines.push(at.getX(a), at.getY(a), at.getZ(a), at.getX(a + 1), at.getY(a + 1), at.getZ(a + 1));
      lines.push(at.getX(b), at.getY(b), at.getZ(b), at.getX(b + 31), at.getY(b + 31), at.getZ(b + 31));
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
    return g;
  }

  /** A picture of a room to mirror: a dim studio with two windows and a lamp, all the way round. */
  function room() {
    var c = document.createElement('canvas'), x = c.getContext('2d');
    c.width = 1024;
    c.height = 512;
    var wall = x.createLinearGradient(0, 0, 0, 512);
    wall.addColorStop(0, '#20242c'); wall.addColorStop(0.48, '#5a5f6a'); wall.addColorStop(0.52, '#4a3a2c'); wall.addColorStop(1, '#1a120c');
    x.fillStyle = wall;
    x.fillRect(0, 0, 1024, 512);
    x.fillStyle = '#ffffff';
    [[120, 110, 150, 130], [330, 110, 150, 130], [690, 60, 60, 220]].forEach(function (w) {
      x.fillRect(w[0], w[1], w[2], w[3]);
      x.clearRect(w[0] + w[2] / 2 - 3, w[1], 6, w[3]);
    });
    x.fillStyle = '#20242c';
    [195, 405].forEach(function (bar) { x.fillRect(bar - 3, 110, 6, 130); x.fillRect(bar - 75, 172, 150, 6); });
    x.fillRect(717, 60, 6, 220);
    x.fillStyle = '#ffd9a0';
    x.beginPath(); x.arc(900, 150, 26, 0, 6.2832); x.fill();
    var t = new THREE.CanvasTexture(c);
    t.mapping = THREE.EquirectangularReflectionMapping;
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  var renderer = stage.renderer;
  renderer.shadowMap.enabled = true;
  var scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  var camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
  var LIGHT = new THREE.Vector3(-0.55, 0.75, 0.45).normalize();
  var key = new THREE.DirectionalLight(0xffffff, 3);
  key.position.copy(LIGHT).multiplyScalar(6);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = key.shadow.camera.bottom = -2;
  key.shadow.camera.right = key.shadow.camera.top = 2;
  key.shadow.bias = -0.0004;
  scene.add(key, new THREE.AmbientLight(0xffffff, 0.35));

  var walls = room(), lit = new THREE.PMREMGenerator(renderer).fromEquirectangular(walls).texture;
  var CLAY = 0xd8d2c4, both = THREE.DoubleSide;
  // Gouraud's way isn't one of three.js's any more, so it's written out: the light is worked out in the vertex stage
  var gouraud = new THREE.ShaderMaterial({
    side: both,
    uniforms: { light: { value: LIGHT }, clay: { value: new THREE.Color(CLAY) } },
    vertexShader: 'uniform vec3 light; uniform vec3 clay; varying vec3 shade;\n' +
      'void main() { vec4 at = modelMatrix * vec4(position, 1.0); vec3 n = normalize(mat3(modelMatrix) * normal);\n' +
      '  vec3 eye = normalize(cameraPosition - at.xyz); if (dot(n, eye) < 0.0) n = -n;\n' +
      '  shade = clay * (0.11 + 0.95 * max(dot(n, light), 0.0)) + 0.9 * pow(max(dot(n, normalize(light + eye)), 0.0), 70.0);\n' +
      '  gl_Position = projectionMatrix * viewMatrix * at; }',
    fragmentShader: 'varying vec3 shade; void main() { gl_FragColor = vec4(pow(shade, vec3(1.0 / 2.2)), 1.0); }',
  });
  var coarse = pot(5), smooth = pot(26), finest = pot(64);
  var ways = [
    { says: 'Martin Newell, Utah, 1975: 32 Bezier patches on 290 points. These are their curves.', thing: new THREE.LineSegments(curves(), new THREE.LineBasicMaterial({ color: 0x9fffb0 })) },
    { says: 'Flat shading: one shade for each facet.', thing: new THREE.Mesh(coarse, new THREE.MeshLambertMaterial({ color: CLAY, flatShading: true, side: both })) },
    { says: 'Gouraud, 1971: light worked out at the corners and blended across. Watch the highlight come and go.', thing: new THREE.Mesh(coarse, gouraud) },
    { says: 'Phong, 1975: the same coarse pot, with the light worked out at every dot.', thing: new THREE.Mesh(coarse, new THREE.MeshPhongMaterial({ color: CLAY, shininess: 70, specular: 0x999999, side: both })) },
    { says: 'Blinn and Newell, 1976: the surface mirrors a picture of the room round it.', thing: new THREE.Mesh(smooth, new THREE.MeshBasicMaterial({ color: 0xffffff, envMap: walls, side: both })) },
    { says: 'Physically based (Burley at Disney, 2012): roughness, metal and glaze as numbers, lit by the whole room.',
      thing: new THREE.Mesh(finest, new THREE.MeshPhysicalMaterial({ color: 0x2f6f62, roughness: 0.32, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.06, envMap: lit, envMapIntensity: 1.3, side: both })) },
  ];
  var turning = new THREE.Group();
  ways.forEach(function (w) { w.thing.castShadow = true; turning.add(w.thing); });
  scene.add(turning);
  var table = new THREE.Mesh(new THREE.CircleGeometry(4, 96), new THREE.MeshStandardMaterial({ color: 0x8a8378, roughness: 0.6, envMap: lit, envMapIntensity: 0.5 }));
  table.rotation.x = -Math.PI / 2;
  table.position.y = -0.4725;
  table.receiveShadow = true;
  scene.add(table);

  return {
    scene: scene, camera: camera,
    frame: function (t) {
      var now = Math.floor(t / 6) % 6;
      ways.forEach(function (w, i) { w.thing.visible = i === now; });
      // the table and its shadow come with the last way; before it there was only the pot
      table.visible = now === 5;
      scene.background.setHex(now === 5 ? 0x15181c : 0x000000);
      stage.caption = ways[now].says;
      turning.rotation.y = 0.45 * t;
      camera.position.set(0, 0.62 + 0.12 * Math.sin(0.31 * t), 3.9);
      camera.lookAt(0.03, 0.0, 0);
    },
  };
});
