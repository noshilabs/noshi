// MENGER'S SPONGE, by Extra Nonce: the solid Karl Menger described in 1926. Cut a cube into 27, take out the middle
// one and the middle of each face, and do the same to the 20 that are left, for ever. This is four rounds of it:
// 20 to the fourth is 160,000 cubes, every one drawn, 1,920,000 triangles a frame, as one instanced mesh. What's
// left of the cube is (20/27) to the fourth of it, 30%; carried on for ever it has no volume at all and a surface
// without end. The eye flies a four-petalled loop that passes through the middle along each of the two level axes.

NoshiThree.define('sponge', function (THREE, stage) {
  var LEVELS = 4, count = Math.pow(20, LEVELS), side = Math.pow(3, -LEVELS);
  // of the 27 places, the 20 kept: those with at most one coordinate in the middle
  var kept = [];
  for (var x = 0; x < 3; x++) for (var y = 0; y < 3; y++) for (var z = 0; z < 3; z++) if ((x === 1) + (y === 1) + (z === 1) < 2) kept.push([x - 1, y - 1, z - 1]);

  var scene = new THREE.Scene();
  scene.background = new THREE.Color(0x05070c);
  scene.fog = new THREE.FogExp2(0x05070c, 0.42);
  var camera = new THREE.PerspectiveCamera(62, 1, 0.002, 12);

  var cubes = new THREE.InstancedMesh(new THREE.BoxGeometry(side, side, side), new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0 }), count);
  var at = cubes.instanceMatrix.array, color = new THREE.Color();
  for (var i = 0; i < count; i++) {
    // its place: one of the 20, at each level, a third the size each time
    var px = 0, py = 0, pz = 0, step = 1 / 3, n = i;
    for (var l = 0; l < LEVELS; l++, step /= 3, n = Math.floor(n / 20)) { var k = kept[n % 20]; px += k[0] * step; py += k[1] * step; pz += k[2] * step; }
    at.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, px, py, pz, 1], i * 16);
    // paler toward the outside, where the light gets in
    var out = Math.max(Math.abs(px), Math.abs(py), Math.abs(pz)) * 2;
    cubes.setColorAt(i, color.setRGB(0.93, 0.9, 0.84).multiplyScalar(0.3 + 0.7 * out * out));
  }
  scene.add(cubes);

  scene.add(new THREE.HemisphereLight(0xc4d6ff, 0x3a2c1c, 1.1));
  var sun = new THREE.DirectionalLight(0xfff0d8, 3.2);
  sun.position.set(0.6, 1, 0.35);
  scene.add(sun);
  // and a lamp that goes with the eye, for the inside
  var lamp = new THREE.PointLight(0xffc890, 0.1, 0, 2);
  scene.add(lamp);

  var where = new THREE.Vector3(), ahead = new THREE.Vector3(), look = new THREE.Vector3();
  function path(a, to) {
    var r = 1.6 * Math.sin(2 * a);
    return to.set(r * Math.cos(a), 0.55 * Math.sin(2 * a) * Math.sin(2 * a) * Math.sin(3 * a), r * Math.sin(a));
  }
  return {
    scene: scene, camera: camera,
    frame: function (t) {
      var a = 0.11 * t + 0.62;
      path(a, where);
      path(a + 0.03, ahead);
      // outside it looks at the whole sponge; going in, the way it's going
      var far = Math.min(1, Math.max(0, (where.length() - 0.55) / 0.5));
      look.copy(ahead).lerp(new THREE.Vector3(0, 0, 0), far * far * (3 - 2 * far));
      camera.position.copy(where);
      camera.up.set(0.25 * Math.sin(0.23 * t), 1, 0);
      camera.lookAt(look);
      lamp.position.copy(where);
    },
  };
});
