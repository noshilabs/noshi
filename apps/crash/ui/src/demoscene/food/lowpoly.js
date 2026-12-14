// lowpoly.js — a small viewer for low-poly models, with no libraries: one inscription every site that shows a model
// names, and imported by noshi itself. It reads a GLB (glTF 2.0) with its colours in its vertices, as Mina Sato's
// kitchen makes them. LowPoly.parse(bytes) gives a mesh; LowPoly.view(canvas, mesh, opts) puts it on a turntable
// ({ stop(), set(mesh) }); LowPoly.still(mesh, size, opts) draws it once, as a PNG data URL. The options: spin, in
// degrees a second (20); angle, the turn it starts at (35°, three quarters); background, a CSS colour (none).

(function () {
  'use strict';
  var G = typeof globalThis !== 'undefined' ? globalThis : self;
  if (G.LowPoly) return;
  var DEG = Math.PI / 180, PITCH = 22 * DEG, FOV = 30 * DEG;

  // The studio: each light's direction and colour, the sky and ground that ambient light mixes, how far light wraps
  // round a face turned from it (soft shadows), and the contact shadow's darkness.
  var LIGHTS = {
    key: [[-0.5, 0.75, 0.55], [0.68, 0.63, 0.56]],
    fill: [[0.8, 0.25, 0.35], [0.17, 0.2, 0.26]],
    rim: [[0.3, 0.6, -1], [0.17, 0.17, 0.19]],
    sky: [0.34, 0.36, 0.42], ground: [0.18, 0.16, 0.14], wrap: 0.25, shadow: 0.3
  };

  // ---- Reading: the JSON chunk says where each attribute lies in the binary chunk.
  var WIDTH = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
  var KIND = { 5120: ['Int8', 1, 127], 5121: ['Uint8', 1, 255], 5122: ['Int16', 2, 32767], 5123: ['Uint16', 2, 65535], 5125: ['Uint32', 4, 1], 5126: ['Float32', 4, 1] };

  /** Every triangle of every mesh, unindexed, nine numbers a vertex: position, normal and colour. */
  function parse(src) {
    var u8 = src instanceof ArrayBuffer ? new Uint8Array(src) : new Uint8Array(src.buffer, src.byteOffset, src.byteLength);
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), json, bin, at = 12;
    if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('LowPoly: not a GLB');
    for (; at + 8 <= u8.length; at += 8 + dv.getUint32(at, true)) {
      var body = u8.subarray(at + 8, at + 8 + dv.getUint32(at, true)), type = dv.getUint32(at + 4, true);
      if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(body));
      if (type === 0x004e4942) bin = new DataView(body.buffer, body.byteOffset, body.byteLength);
    }
    // An accessor as plain numbers; integers marked normalized come back as 0 to 1.
    function read(i) {
      if (i === undefined) return null;
      var a = json.accessors[i], v = json.bufferViews[a.bufferView], n = WIDTH[a.type], k = KIND[a.componentType];
      var stride = v.byteStride || n * k[1], base = (v.byteOffset || 0) + (a.byteOffset || 0), scale = a.normalized ? k[2] : 1;
      var out = new Float32Array(a.count * n), get = bin['get' + k[0]].bind(bin);
      for (var e = 0; e < a.count; e++) for (var c = 0; c < n; c++) out[e * n + c] = get(base + e * stride + c * k[1], true) / scale;
      return { d: out, n: n };
    }
    var data = [], lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    json.meshes.forEach(function (m) {
      m.primitives.forEach(function (p) {
        if (p.mode !== undefined && p.mode !== 4) return;
        var A = p.attributes, pos = read(A.POSITION).d, nor = read(A.NORMAL), col = read(A.COLOR_0), idx = read(p.indices);
        var mat = json.materials && json.materials[p.material], pbr = (mat && mat.pbrMetallicRoughness) || {};
        var tint = pbr.baseColorFactor || (col ? [1, 1, 1] : [0.8, 0.8, 0.8]), count = idx ? idx.d.length : pos.length / 3;
        for (var t = 0; t < count; t++)
          for (var i = idx ? idx.d[t] : t, c = 0; c < 9; c++) {
            var a = c % 3, x = c < 3 ? pos[i * 3 + a] : c < 6 ? (nor ? nor.d[i * 3 + a] : 0) : (col ? col.d[i * col.n + a] : 1) * tint[a];
            data.push(x);
            if (c < 3) lo[c] = Math.min(lo[c], x), hi[c] = Math.max(hi[c], x);
          }
      });
    });
    var d = new Float32Array(data);
    // A model without normals is shaded flat: each triangle's own normal, from its edges.
    for (var f = 0; f < d.length; f += 27) {
      if (d[f + 3] || d[f + 4] || d[f + 5]) continue;
      var ux = d[f + 9] - d[f], uy = d[f + 10] - d[f + 1], uz = d[f + 11] - d[f + 2], vx = d[f + 18] - d[f], vy = d[f + 19] - d[f + 1], vz = d[f + 20] - d[f + 2];
      var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1;
      for (var q = 0; q < 3; q++) d.set([nx / l, ny / l, nz / l], f + q * 9 + 3);
    }
    return { data: d, count: d.length / 9, min: lo, max: hi };
  }

  // ---- Drawing: a shader for the model (flat faces, three lights and the sky) and one for its contact shadow, a
  // square on the ground under it that fades from its middle to nothing at its edge.
  function v3(a) { return 'vec3(' + a.map(function (x) { return x.toFixed(3); }).join(',') + ')'; }
  function lamp(l) { return '+lit(n,' + v3(l[0]) + ',' + v3(l[1]) + ')'; }
  var MODEL = [
    'attribute vec3 p,n,c;uniform mat4 M,VP;varying vec3 vN,vC;void main(){vN=(M*vec4(n,0.)).xyz;vC=c;gl_Position=VP*M*vec4(p,1.);}',
    'precision mediump float;varying vec3 vN,vC;vec3 lit(vec3 n,vec3 l,vec3 c){return c*max((dot(n,normalize(l))+' + LIGHTS.wrap.toFixed(3) +
      ')/' + (1 + LIGHTS.wrap).toFixed(3) + ',0.);}void main(){vec3 n=normalize(vN);vec3 c=vC*(mix(' + v3(LIGHTS.ground) + ',' + v3(LIGHTS.sky) +
      ',n.y*.5+.5)' + lamp(LIGHTS.key) + lamp(LIGHTS.fill) + lamp(LIGHTS.rim) + ');gl_FragColor=vec4(pow(min(c,1.),vec3(1./2.2)),1.);}'
  ];
  var SHADOW = [
    'attribute vec2 q;uniform mat4 M,VP;uniform vec3 C,S;varying vec3 vQ;void main(){vQ=vec3(q,S.z);gl_Position=VP*M*vec4(C.x+q.x*S.x,C.y,C.z+q.y*S.y,1.);}',
    'precision mediump float;varying vec3 vQ;void main(){gl_FragColor=vec4(0.,0.,0.,vQ.z*pow(1.-smoothstep(0.,1.,length(vQ.xy)),1.8));}'
  ];

  function program(gl, src) {
    var p = gl.createProgram();
    [gl.VERTEX_SHADER, gl.FRAGMENT_SHADER].forEach(function (kind, i) {
      var s = gl.createShader(kind);
      gl.shaderSource(s, src[i]);
      gl.compileShader(s);
      gl.attachShader(p, s);
    });
    gl.linkProgram(p);
    return p;
  }

  // Matrices are sixteen numbers, column by column, as WebGL takes them.
  function times(a, b) {
    var o = new Float32Array(16);
    for (var i = 0; i < 4; i++) for (var j = 0; j < 4; j++) o[j * 4 + i] = a[i] * b[j * 4] + a[4 + i] * b[j * 4 + 1] + a[8 + i] * b[j * 4 + 2] + a[12 + i] * b[j * 4 + 3];
    return o;
  }
  function turn(x, t) {
    var c = Math.cos(t), s = Math.sin(t);
    return x ? [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1] : [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
  }
  function shift(x, y, z) { return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]; }

  /** Where the model and the camera stand for one frame: the model turned by yaw about its middle and seen from pitch
   *  above, as far back as it takes for the whole of it to fit. */
  function place(mesh, w, h, yaw, pitch) {
    var lo = mesh.min, hi = mesh.max, cx = (lo[0] + hi[0]) / 2, cz = (lo[2] + hi[2]) / 2;
    var R = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2 || 1, dist = (R / Math.sin(FOV / 2)) * 1.04;
    var f = 1 / Math.tan(FOV / 2), a = w / h, n = dist / 20, far = dist * 3;
    var P = [a > 1 ? f / a : f, 0, 0, 0, 0, a > 1 ? f : f * a, 0, 0, 0, 0, (far + n) / (n - far), -1, 0, 0, (2 * far * n) / (n - far), 0];
    return {
      M: times(turn(0, yaw), shift(-cx, -lo[1], -cz)),
      VP: times(P, times(shift(0, 0, -dist), times(turn(1, pitch), shift(0, -(hi[1] - lo[1]) / 2, 0)))),
      C: [cx, lo[1], cz],
      S: [(hi[0] - lo[0]) * 0.62 + R * 0.12, (hi[2] - lo[2]) * 0.62 + R * 0.12, LIGHTS.shadow]
    };
  }

  /** One WebGL context made ready to draw models. */
  function stage(gl) {
    var mp = program(gl, MODEL), sp = program(gl, SHADOW), quad = load(new Float32Array([-1, -1, -1, 1, 1, -1, 1, 1]));
    function load(data) {
      var b = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      return b;
    }
    // Binds a program, its buffer and its two matrices; each attribute is [name, size, offset] within a stride.
    function use(p, buf, stride, attrs, at) {
      gl.useProgram(p);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      attrs.forEach(function (a) {
        var l = gl.getAttribLocation(p, a[0]);
        gl.enableVertexAttribArray(l);
        gl.vertexAttribPointer(l, a[1], gl.FLOAT, false, stride, a[2]);
      });
      gl.uniformMatrix4fv(gl.getUniformLocation(p, 'M'), false, at.M);
      gl.uniformMatrix4fv(gl.getUniformLocation(p, 'VP'), false, at.VP);
    }
    return {
      load: function (mesh) { return load(mesh.data); },
      draw: function (mesh, buf, w, h, yaw, pitch) {
        var at = place(mesh, w, h, yaw, pitch);
        gl.viewport(0, 0, w, h);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        // The shadow first, blended and out of the depth test, so the model stands in it; its square faces up.
        gl.disable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        use(sp, quad, 8, [['q', 2, 0]], at);
        gl.uniform3fv(gl.getUniformLocation(sp, 'C'), at.C);
        gl.uniform3fv(gl.getUniformLocation(sp, 'S'), at.S);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.disableVertexAttribArray(gl.getAttribLocation(sp, 'q'));
        gl.disable(gl.BLEND);
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.CULL_FACE);
        use(mp, buf, 36, [['p', 3, 0], ['n', 3, 12], ['c', 3, 24]], at);
        gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
      }
    };
  }

  function opt(o, key, fallback) { return o && o[key] != null ? o[key] : fallback; }

  /** A turntable on a canvas: it spins slowly, turns under a drag, keeps to the canvas's size on screen (at up to
   *  twice the pixels, on a sharp display) and rests while the canvas is out of sight. */
  function view(canvas, mesh, opts) {
    var gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: true });
    if (!gl) return { stop: function () {}, set: function () {} };
    var st = stage(gl), buf = st.load(mesh), yaw = opt(opts, 'angle', 35) * DEG, spin = opt(opts, 'spin', 20) * DEG;
    var pitch = PITCH, last = 0, raf = 0, seen = true, live = true, dirty = true, drag = null, io = null;
    if (opt(opts, 'background', null)) canvas.style.background = opts.background;
    canvas.style.touchAction = 'pan-y';
    function frame(t) {
      raf = 0;
      if (!live || !seen) return;
      var dt = last ? Math.min(0.05, (t - last) / 1000) : 0, r = Math.min(G.devicePixelRatio || 1, 2);
      var w = Math.max(1, Math.round(canvas.clientWidth * r)), h = Math.max(1, Math.round(canvas.clientHeight * r));
      last = t;
      if (!drag && spin) yaw += spin * dt, dirty = true;
      if (canvas.width !== w || canvas.height !== h) canvas.width = w, canvas.height = h, dirty = true;
      if (dirty) st.draw(mesh, buf, w, h, yaw, pitch), dirty = false;
      raf = requestAnimationFrame(frame);
    }
    function go() { if (!raf && live && seen) last = 0, raf = requestAnimationFrame(frame); }
    var on = {
      pointerdown: function (e) { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); },
      pointermove: function (e) {
        if (!drag) return;
        yaw += (e.clientX - drag.x) * 0.01;
        pitch = Math.max(0, Math.min(1.2, pitch + (e.clientY - drag.y) * 0.006));
        drag = { x: e.clientX, y: e.clientY };
        dirty = true;
      },
      pointerup: function () { drag = null; },
      pointercancel: function () { drag = null; }
    };
    for (var k in on) canvas.addEventListener(k, on[k]);
    if (G.IntersectionObserver) {
      io = new IntersectionObserver(function (es) { seen = es[es.length - 1].isIntersecting; go(); });
      io.observe(canvas);
    }
    go();
    return {
      stop: function () {
        live = false;
        if (raf) cancelAnimationFrame(raf);
        if (io) io.disconnect();
        for (var k in on) canvas.removeEventListener(k, on[k]);
        gl.deleteBuffer(buf);
      },
      set: function (m) { gl.deleteBuffer(buf); mesh = m; buf = st.load(m); dirty = true; }
    };
  }

  // Every still is drawn on one canvas and one context, made the first time: a gallery may want two dozen, and a page
  // gets only about sixteen contexts. Each is drawn at twice the size and brought down, which smooths its edges.
  var shared = null;
  function still(mesh, size, opts) {
    size = size || 256;
    if (!shared) {
      var c = document.createElement('canvas'), gl = c.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: true, preserveDrawingBuffer: true });
      shared = { c: c, gl: gl, st: gl && stage(gl), out: document.createElement('canvas') };
    }
    if (!shared.gl) return '';
    var px = Math.min(2048, size * 2), o = shared.out, buf = shared.st.load(mesh), x;
    shared.c.width = shared.c.height = px;
    shared.st.draw(mesh, buf, px, px, opt(opts, 'angle', 35) * DEG, PITCH);
    shared.gl.deleteBuffer(buf);
    o.width = o.height = size;
    x = o.getContext('2d');
    if (opt(opts, 'background', null)) x.fillStyle = opts.background, x.fillRect(0, 0, size, size);
    x.imageSmoothingQuality = 'high';
    x.drawImage(shared.c, 0, 0, size, size);
    return o.toDataURL('image/png');
  }

  G.LowPoly = { parse: parse, view: view, still: still, lights: LIGHTS, place: place };
})();
