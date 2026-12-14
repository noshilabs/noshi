// noshi-gpu.js — a site's whole graphics machine, in one inscription every site here shares (by recursion:
// /content/<id>, or a path in its tree that names the same id). It draws at the display's full resolution on WebGL2,
// two ways:
//
//   NoshiGPU.run({ scene: '<glsl>', look: 'film', labels: ['…'], hud: false })
//     a Shadertoy-style scene, `mainImage(out vec4, in vec2)` with iResolution, iTime, iTimeDelta, iFrame, iMouse,
//     iChannel0 (the scroller's text) and iLabel(i, uv) (a line of `labels`, iLabelAspect wide for its height).
//     A scene can keep up to four buffers, float pictures that last from one frame to the next. It paints them in
//     `mainA` … `mainD` (the same shape as mainImage), in that order and before the picture, and every pass reads
//     them as iBufferA … iBufferD, its own as it stood a step ago. A line in the scene says how each is kept:
//       // buffer A: half, 24 steps, exact
//     its size (half or quarter the picture's, or 1024x1024; the picture's if it doesn't say; `coarse` counts the
//     page's pixels, not the display's, so a dense display has no more to keep), how many times a frame it's
//     painted, and `exact` for 32 bits a channel read to the dot (16 and smoothed otherwise). A line
//       // points A
//     draws one dot for every element of that buffer, added over the picture, where the scene's
//     `mainPoint(in vec4 it, in vec2 id, out vec4 at, out float size, out vec3 color)` puts it; `// points A onto B`
//     adds them to buffer B instead, once B is painted, so they last if B fades. `// trails A onto B` draws a line
//     for every element, from where it was a step ago to where it is (mainPoint places each end; an element whose w
//     is 0 hasn't begun, and leaves none). A scene that has points is compiled for both stages, so it keeps to what
//     both have (no derivatives, no discard). That's enough for a fluid, a path tracer that keeps its samples, or a
//     million particles.
//
//   NoshiGPU.vector({ frame: function (v, dt) { v.line(x1, y1, x2, y2, [r, g, b]); … } })
//     a vector display, for games and plotted films: every frame the site draws lines (v.line, v.dot, v.poly, v.text
//     in a stroke face) in a space that's 2 high and 2 × v.aspect wide, reads keys (v.down(code), v.tap(code)), and
//     the screen keeps what was drawn a moment, as phosphor does (`persist`).
//
// A second pass gives the picture its look, one a site picks and P turns off and on:
//   clean   bloom from the scene's own mip chain, nothing else (the default)
//   crt     the 1990s party screen: the tube's curve, scanlines, an aperture grille, fringes, and ordered dithering
//           down to `palette` (VGA's 6 bits, the Amiga's 4, EGA's 2)
//   film    1960s black and white stock: grain, gate weave, flicker, a scratch, dust
//   vector  a vector monitor: no raster at all, every line glows
//
// It keeps its frame rate the way consoles do: under the target (60 by default) a scene draws fewer pixels and scales
// them up, and climbs back to the display's full resolution when there's room. `adaptive: false` keeps it at full,
// and a scene with buffers is always at full: what it keeps is the size it was made.
//
// Keys: H the frame-rate lines, F full screen; in a scene also S adaptive or full resolution, P the look, Space
// pauses, and B measures it: 300 frames as fast as the GPU finishes them, at full resolution, for a number that
// doesn't stop at the display's refresh rate (frames a second, milliseconds a frame, and the slowest hundredth of
// them). window.ni.still (a thumbnail) draws one frame, the scene `still` seconds in (8 by default), and stops.
//
// Both calls return the machine, which is window.noshiGpu too: stats() reports what it measured, seek(t) jumps a
// scene's clock, bench(n) measures n frames at once, measure(n, done, tick) does it without stopping the page, and
// close() takes it down. `size: [1920, 1080]` draws at that size whatever the window's, and `idle: true` draws only
// when it's measured: a benchmark page runs one scene after another that way.
//
// A scene is a file of its own in its site's tree, so that another site can name the same inscription: the page has
// <link rel="x-scene" id="scene" href="scene.glsl">, and NoshiGPU.read('scene', then) hands its text to `then`.
//
// `type` is the lines' type, as CSS (the font and its spacing), for a page that brings a font of its own; without it
// they are set in the reader's own Courier.

(function () {
  'use strict';

  var HEAD = '#version 300 es\nprecision highp float;\nprecision highp int;\n';
  var GIVEN = 'uniform vec3 iResolution;\nuniform float iTime;\nuniform float iTimeDelta;\nuniform int iFrame;\n' +
    'uniform vec4 iMouse;\nuniform sampler2D iChannel0;\nuniform vec2 iChannel0Size;\n' +
    'uniform sampler2D iChannel1;\nuniform float iLabels;\nuniform float iLabelAspect;\n' +
    'uniform sampler2D iBufferA;\nuniform sampler2D iBufferB;\nuniform sampler2D iBufferC;\nuniform sampler2D iBufferD;\n' +
    'float iLabel(int i, vec2 q) { if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) return 0.0;' +
    ' return textureLod(iChannel1, vec2(q.x, (float(i) + 1.0 - q.y) / iLabels), 0.0).r; }\n';
  var PRELUDE = HEAD + GIVEN + 'out vec4 crashOut;\n';
  var MAIN = '\nvoid main() { vec4 c = vec4(0.0); mainImage(c, gl_FragCoord.xy); crashOut = vec4(max(c.rgb, 0.0), 1.0); }\n';
  // a buffer keeps what its pass gives it, below zero too
  function mainOf(name) { return '\nvoid main() { vec4 c = vec4(0.0); main' + name + '(c, gl_FragCoord.xy); crashOut = c; }\n'; }
  // a dot for every element of a buffer: the scene says where, how big and what color
  // (a trail is two of them, one where the element was)
  var POINT_MAIN = '\nuniform sampler2D crashPoints;\nuniform sampler2D crashBefore;\nuniform int crashEnds;\nout vec3 crashTint;\nvoid main() {\n' +
    '  ivec2 size = textureSize(crashPoints, 0);\n  int n = gl_VertexID / crashEnds;\n  ivec2 id = ivec2(n % size.x, n / size.x);\n' +
    '  vec4 it = texelFetch(crashPoints, id, 0), was = texelFetch(crashBefore, id, 0);\n' +
    '  if (crashEnds == 2 && gl_VertexID % 2 == 0 && was.w != 0.0) it = was;\n' +
    '  vec4 at = vec4(0.0, 0.0, 0.0, 1.0); float wide = 1.0; vec3 tint = vec3(1.0);\n' +
    '  mainPoint(it, vec2(id), at, wide, tint);\n' +
    '  gl_Position = at; gl_PointSize = wide; crashTint = tint;\n}\n';
  var POINT_FRAGMENT = HEAD + 'in vec3 crashTint;\nout vec4 o;\n' +
    'uniform int crashEnds;\n' +
    'void main() { vec2 q = gl_PointCoord * 2.0 - 1.0; o = vec4(crashTint * (crashEnds == 2 ? 1.0 : max(0.0, 1.0 - dot(q, q))), 1.0); }\n';

  var VERTEX = '#version 300 es\nin vec2 p;\nvoid main() { gl_Position = vec4(p, 0.0, 1.0); }\n';

  // A line is a quad around its segment; `l` is where a pixel is beside it, in half-widths (x along, y across, z the length)
  var LINE_VERTEX = '#version 300 es\nin vec2 p;\nin vec3 l;\nin vec3 c;\nuniform float aspect;\nout vec3 vl;\nout vec3 vc;\n' +
    'void main() { vl = l; vc = c; gl_Position = vec4(p.x / aspect, p.y, 0.0, 1.0); }\n';
  var LINE_FRAGMENT = '#version 300 es\nprecision highp float;\nin vec3 vl;\nin vec3 vc;\nout vec4 o;\n' +
    'void main() { float d = length(vec2(max(max(-vl.x, vl.x - vl.z), 0.0), vl.y));\n' +
    '  o = vec4(vc * (1.0 - smoothstep(0.5, 1.3, d) + 0.3 * exp(-d * d * 0.45)), 1.0); }\n';
  var FADE = '#version 300 es\nprecision highp float;\nout vec4 o;\nvoid main() { o = vec4(0.0, 0.0, 0.0, 1.0); }\n';

  // The look: bloom from the mips, then what the site asked for
  var POST = '#version 300 es\nprecision highp float;\n' +
    'uniform sampler2D scene;\nuniform vec2 size;\nuniform float time;\nuniform float bloom;\nuniform float levels;\nuniform int look;\n' +
    'out vec4 o;\n' +
    'const float bayer[64] = float[64](0.,32.,8.,40.,2.,34.,10.,42.,48.,16.,56.,24.,50.,18.,58.,26.,12.,44.,4.,36.,14.,46.,6.,38.,' +
    '60.,28.,52.,20.,62.,30.,54.,22.,3.,35.,11.,43.,1.,33.,9.,41.,51.,19.,59.,27.,49.,17.,57.,25.,15.,47.,7.,39.,13.,45.,5.,37.,' +
    '63.,31.,55.,23.,61.,29.,53.,21.);\n' +
    'float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }\n' +
    'vec2 curve(vec2 uv) { uv = uv * 2.0 - 1.0; uv *= 1.0 + 0.035 * dot(uv.yx, uv.yx); return uv * 0.5 + 0.5; }\n' +
    'void main() {\n' +
    '  vec2 uv = gl_FragCoord.xy / size;\n' +
    '  float tick = floor(time * 24.0);\n' +
    '  if (look == 1) uv = curve(uv);\n' +
    // film: the gate never holds a frame quite still
    '  if (look == 2) uv += (vec2(hash(vec2(tick, 1.0)), hash(vec2(tick, 2.0))) - 0.5) * 0.0016;\n' +
    '  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { o = vec4(0, 0, 0, 1); return; }\n' +
    '  vec2 d = look == 1 ? (uv - 0.5) * 0.0035 : vec2(0.0);\n' +
    '  vec3 c = vec3(texture(scene, uv + d).r, texture(scene, uv).g, texture(scene, uv - d).b);\n' +
    '  vec3 glow = textureLod(scene, uv, 3.0).rgb * 0.30 + textureLod(scene, uv, 4.5).rgb * 0.30 + textureLod(scene, uv, 6.0).rgb * 0.40;\n' +
    // a vector tube glows round every line, and film stock has its halation; anything else blooms only where it's bright
    '  c += look == 3 ? bloom * glow * 1.5 : look == 2 ? bloom * glow * 1.1 : bloom * max(glow - 0.35, 0.0) * 1.6;\n' +
    '  c = c / (1.0 + 0.25 * c);\n' +
    '  vec2 v = uv * (1.0 - uv.yx);\n' +
    '  if (look == 1) {\n' +
    '    float line = 0.5 + 0.5 * sin(gl_FragCoord.y * 3.14159 / max(1.0, size.y / 270.0));\n' +
    '    c *= 0.72 + 0.28 * line;\n' +
    '    float grille = mod(gl_FragCoord.x, 3.0);\n' +
    '    c *= vec3(grille < 1.0 ? 1.08 : 0.96, grille >= 1.0 && grille < 2.0 ? 1.08 : 0.96, grille >= 2.0 ? 1.08 : 0.96);\n' +
    '    c *= pow(v.x * v.y * 16.0, 0.18);\n' +
    '    if (levels > 0.0) {\n' +
    '      ivec2 q = ivec2(mod(gl_FragCoord.xy, 8.0));\n' +
    '      float t = (bayer[q.y * 8 + q.x] + 0.5) / 64.0 - 0.5;\n' +
    '      c = floor(c * (levels - 1.0) + 0.5 + t) / (levels - 1.0);\n' +
    '    }\n' +
    '  }\n' +
    '  if (look == 2) {\n' +
    '    float l = smoothstep(0.015, 0.92, dot(c, vec3(0.3, 0.59, 0.11)));\n' +
    '    vec3 g = fract(vec3(floor(gl_FragCoord.xy / max(1.0, size.y / 900.0)), mod(tick, 61.0)).xyz * vec3(0.1031, 0.1030, 0.0973));\n' +
    '    g += dot(g, g.yzx + 33.33);\n' +
    '    l += (fract((g.x + g.y) * g.z) - 0.5) * 0.14;\n' +
    '    l *= 0.9 + 0.1 * hash(vec2(tick, 3.0));\n' +
    '    l *= pow(v.x * v.y * 16.0, 0.3);\n' +
    '    l += 0.2 * step(0.55, hash(vec2(tick, 6.0))) * (1.0 - smoothstep(0.0, 0.0012, abs(uv.x - hash(vec2(floor(tick / 9.0), 5.0)))));\n' +
    '    vec2 dust = vec2(hash(vec2(tick, 7.0)), hash(vec2(tick, 8.0)));\n' +
    '    l -= 0.6 * (1.0 - smoothstep(0.002, 0.005, length((uv - dust) * vec2(size.x / size.y, 1.0))));\n' +
    '    c = vec3(l);\n' +
    '  }\n' +
    '  o = vec4(clamp(c, 0.0, 1.0), 1.0);\n' +
    '}\n';

  var PALETTES = { vga: 64, amiga: 16, ega: 4, none: 0 };
  var LOOKS = { clean: 0, crt: 1, film: 2, vector: 3 };

  // The stroke face: each letter a few pen paths on a grid 4 wide and 6 tall, two digits a point
  var FACE = {
    A: '0004264440 0242', B: '00063645443303 3342413000', C: '46060040', D: '00062644422000', E: '46060040 0333',
    F: '460600 0333', G: '460600404222', H: '0006 4046 0343', I: '0040 2026 0646', J: '02004046', K: '0006 460340',
    L: '060040', M: '0006234640', N: '00064046', O: '0006464000', P: '0006464303', Q: '0006464000 2240',
    R: '0006464303 2340', S: '460603434000', T: '0646 2026', U: '06004046', V: '062046', W: '0600234046',
    X: '0046 0640', Y: '062346 2320', Z: '06460040', 0: '0006464000 0046', 1: '2026', 2: '064643030040',
    3: '06464000 0343', 4: '060343 4640', 5: '460603434000', 6: '460600404303', 7: '064640', 8: '0006464000 0343',
    9: '4046060343', '.': '2021', ':': '2122 2425', '-': '0343', '!': '2226 2021', '/': '0046', '+': '0343 2125',
  };
  Object.keys(FACE).forEach(function (ch) {
    FACE[ch] = FACE[ch].split(' ').map(function (path) { return path.split('').map(Number); });
  });

  /** The machine both ways of drawing share. `make(m)` returns what paints one frame into the bound target. */
  function boot(opts, make) {
    var still = !!(window.ni && window.ni.still);
    var game = !!opts.frame;
    var canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;display:block;background:#000;cursor:crosshair' +
      (opts.size ? ';object-fit:contain' : '');
    document.body.style.margin = '0';
    document.body.style.background = '#000';
    document.body.appendChild(canvas);

    var gl = canvas.getContext('webgl2', {
      antialias: false, alpha: false, depth: false, stencil: false, premultipliedAlpha: false,
      preserveDrawingBuffer: false, powerPreference: 'high-performance', desynchronized: true,
    });
    var hud = document.createElement('div');
    hud.style.cssText = 'position:fixed;left:12px;top:10px;z-index:2;color:#fff;text-shadow:1px 1px 0 #000,-1px -1px 0 #000;' +
      'white-space:pre;pointer-events:none;' + (opts.type || 'font:bold 12px/1.4 "Courier New",monospace;letter-spacing:1px');
    document.body.appendChild(hud);
    if (!gl) {
      hud.textContent = 'NO WEBGL2 HERE. THIS NEEDS A GPU.';
      return;
    }
    var floatTargets = !!gl.getExtension('EXT_color_buffer_float');
    var info = gl.getExtension('WEBGL_debug_renderer_info');
    var renderer = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    renderer = String(renderer).replace(/^ANGLE \(|\)$/g, '').replace(/, Unspecified Version|ANGLE Metal Renderer: /g, '');

    function shader(type, src) {
      var s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
      return s;
    }
    function program(vertex, fragment, attributes) {
      var p = gl.createProgram();
      gl.attachShader(p, shader(gl.VERTEX_SHADER, vertex));
      gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fragment));
      (attributes || ['p']).forEach(function (name, at) { gl.bindAttribLocation(p, at, name); });
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link');
      var u = {};
      var n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (var i = 0; i < n; i++) {
        var name = gl.getActiveUniform(p, i).name;
        u[name] = gl.getUniformLocation(p, name);
      }
      return { p: p, u: u };
    }

    // one triangle that covers the screen
    var whole = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, whole);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    function triangle() {
      gl.bindBuffer(gl.ARRAY_BUFFER, whole);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    var m = {
      gl: gl, still: still, float: floatTargets, w: 0, h: 0, clock: still ? opts.still || 8 : 0, frame: 0, mouse: [0, 0, 0, 0],
      keys: {}, taps: {}, program: program, triangle: triangle, fbo: null, steady: false,
    };
    var post, paint;
    try {
      post = program(VERTEX, POST);
      paint = make(m);
    } catch (e) {
      hud.textContent = 'SHADER ERROR\n' + e.message;
      console.error(e.message);
      // a page that runs many scenes goes on to the next
      if (opts.idle) { canvas.remove(); hud.remove(); }
      return;
    }

    // The site draws into a texture with mips (for the bloom), then the look draws it to the screen
    var target = gl.createTexture();
    var fbo = m.fbo = gl.createFramebuffer();
    var scale = still ? 0.5 : 1;
    var look = LOOKS[opts.look || (game ? 'vector' : 'clean')] || 0, other = look ? 0 : 1;
    var adaptive = !still && !game && !m.steady && !opts.size && opts.adaptive !== false, budget = 1000 / (opts.target || 60);
    var levels = PALETTES[opts.palette || 'none'] || 0;
    var bloom = opts.bloom === undefined ? (game ? 1 : 0.8) : opts.bloom;
    function resize() {
      var nw = opts.size ? opts.size[0] : Math.max(1, Math.round(canvas.clientWidth * devicePixelRatio * scale));
      var nh = opts.size ? opts.size[1] : Math.max(1, Math.round(canvas.clientHeight * devicePixelRatio * scale));
      if (nw === m.w && nh === m.h) return;
      m.w = canvas.width = nw;
      m.h = canvas.height = nh;
      gl.bindTexture(gl.TEXTURE_2D, target);
      gl.texImage2D(gl.TEXTURE_2D, 0, floatTargets ? gl.RGBA16F : gl.RGBA8, nw, nh, 0, gl.RGBA, floatTargets ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    var mouse = m.mouse;
    canvas.addEventListener('pointermove', function (e) {
      if (e.buttons) { mouse[0] = e.clientX * devicePixelRatio * scale; mouse[1] = m.h - e.clientY * devicePixelRatio * scale; }
    });
    canvas.addEventListener('pointerdown', function (e) {
      window.focus();
      if (held) return hold(false);
      m.taps.Pointer = true;
      mouse[0] = mouse[2] = e.clientX * devicePixelRatio * scale;
      mouse[1] = mouse[3] = m.h - e.clientY * devicePixelRatio * scale;
    });
    canvas.addEventListener('pointerup', function () { mouse[2] = -Math.abs(mouse[2]); });

    var showHud = !still && !game && opts.hud !== false, paused = false, last = performance.now(), before = 0;
    // A game holds still while it hasn't the keys (Esc, or the page covered by the browser's own sheet), and says so;
    // a click or a key goes on
    var held = false, note = document.createElement('div');
    note.style.cssText = 'position:fixed;inset:0;z-index:3;display:none;align-items:center;justify-content:center;flex-direction:column;gap:8px;' +
      'background:rgba(0,0,0,.5);color:#fff;font:600 13px/1.4 ui-monospace,Menlo,monospace;letter-spacing:.3em;pointer-events:none';
    note.innerHTML = '<b>PAUSED</b><span style="font-weight:400;font-size:11px;letter-spacing:.04em;opacity:.6">click or press a key to go on</span>';
    if (game && !still) document.body.appendChild(note);
    function hold(on) { held = on && game && !still; note.style.display = held ? 'flex' : 'none'; }
    var times = [], total = 0, count = 0, closed = false, busy = false, measured = '';
    addEventListener('keydown', function (e) {
      if (closed || opts.idle || e.metaKey || e.ctrlKey || e.altKey) return;
      if (held) { hold(false); e.preventDefault(); return; }
      if (game && e.code === 'Escape') { hold(true); return; }
      var k = e.key.toLowerCase();
      m.keys[e.code] = true;
      if (!e.repeat) m.taps[e.code] = true;
      if (k === 'h') showHud = !showHud;
      else if (k === 'f') {
        if (document.fullscreenElement) document.exitFullscreen();
        else if (canvas.requestFullscreen) canvas.requestFullscreen().catch(function () {});
      }
      // a game reads the rest itself
      else if (game) { if (!/^(Arrow|Space)/.test(e.code)) return; }
      else if (k === 's') { adaptive = !adaptive && !m.steady; scale = 1; }
      else if (k === 'b') {
        if (busy) return;
        showHud = true;
        api.measure(300, function (r) {
          measured = '\n300 FRAMES AT ' + r.width + 'x' + r.height + ':  ' + r.fps.toFixed(1) + ' FPS  ' + r.msPerFrame.toFixed(2) + ' MS  SLOWEST 1%: ' + r.low.toFixed(1) + ' FPS';
        }, function (i, n) { measured = '\nMEASURING  ' + i + ' / ' + n; });
      }
      else if (k === 'p') { var was = look; look = other; other = was; }
      else if (k === ' ') paused = !paused;
      else return;
      e.preventDefault();
    });
    addEventListener('keyup', function (e) { m.keys[e.code] = false; });
    addEventListener('blur', function () { for (var code in m.keys) m.keys[code] = false; hold(true); });

    function render(dt) {
      resize();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.viewport(0, 0, m.w, m.h);
      paint(dt);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, m.w, m.h);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, target);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.useProgram(post.p);
      gl.uniform1i(post.u.scene, 2);
      gl.uniform2f(post.u.size, m.w, m.h);
      gl.uniform1f(post.u.time, m.clock);
      gl.uniform1f(post.u.bloom, bloom);
      gl.uniform1f(post.u.levels, levels);
      gl.uniform1i(post.u.look, look);
      triangle();
    }

    /** Frames a second from milliseconds a frame, and from the slowest hundredth of them. */
    function rate(ms) {
      var sum = 0, slow = ms.slice().sort(function (a, b) { return b - a; }).slice(0, Math.max(1, Math.ceil(ms.length / 100)));
      for (var i = 0; i < ms.length; i++) sum += ms[i];
      var each = sum / Math.max(1, ms.length), worst = slow.reduce(function (a, b) { return a + b; }, 0) / slow.length;
      return { msPerFrame: each, fps: 1000 / each, low: 1000 / worst };
    }
    function say() {
      var avg = times.reduce(function (a, b) { return a + b; }, 0) / Math.max(1, times.length);
      hud.textContent = (opts.title || '').toUpperCase() + (opts.note ? '\n' + opts.note.toUpperCase() : '') +
        '\n' + Math.round(1000 / avg) + ' FPS  ' + avg.toFixed(1) + ' MS  ' + m.w + 'x' + m.h + '  ' + Math.round(scale * 100) + '%' +
        '\n' + renderer.toUpperCase() + '\nH HUD  F FULL SCREEN' + (game ? '' : (m.steady ? '' : '  S ' + (adaptive ? 'ADAPTIVE' : 'FULL')) + '  P LOOK  B MEASURE  SPACE PAUSE') + measured;
    }

    function draw(now) {
      if (closed) return;
      // while it's measured the frames are drawn there, not here
      if (busy) { last = before = now; if (showHud) say(); requestAnimationFrame(draw); return; }
      var dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (paused || held) dt = 0;
      if (!still) m.clock += dt;
      render(dt);
      m.frame++;
      m.taps = {};

      if (m.frame > 1) {
        var ms = now - before;
        times.push(ms);
        if (times.length > 60) times.shift();
        total += ms;
        count++;
      }
      before = now;
      // fewer pixels when a frame runs over, more when there's room; a step at a time, so it never flickers
      if (adaptive && m.frame % 30 === 0 && times.length >= 30) {
        var recent = times.slice(-30).reduce(function (a, b) { return a + b; }, 0) / 30;
        if (recent > budget * 1.12 && scale > 0.35) scale = Math.max(0.35, scale * 0.85);
        else if (recent < budget * 1.04 && scale < 1) scale = Math.min(1, scale * 1.08);
      }
      if (showHud && m.frame % 10 === 0) say();
      else if (!showHud && hud.textContent) hud.textContent = '';
      if (!still) requestAnimationFrame(draw);
    }

    var api = window.noshiGpu = window.noshiGpu = {
      stats: function () {
        var avg = times.reduce(function (a, b) { return a + b; }, 0) / Math.max(1, times.length);
        return { frames: count, avgMs: count ? total / count : 0, recentMs: avg, width: m.w, height: m.h, renderer: renderer };
      },
      reset: function () { total = 0; count = 0; times = []; },
      /** Jumps a scene's clock to `to` seconds. */
      seek: function (to) { m.clock = to; },
      /** n frames at full resolution, each finished by the GPU before the next: milliseconds per frame. */
      bench: function (n) {
        var was = scale;
        scale = 1;
        // reading a pixel back waits for the GPU to finish the frame (gl.finish() doesn't, in Chrome)
        var px = new Uint8Array(4);
        render(0);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        var start = performance.now();
        for (var i = 0; i < n; i++) { m.clock += 1 / 60; render(1 / 60); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
        var ms = (performance.now() - start) / n;
        scale = was;
        return { msPerFrame: ms, fps: 1000 / ms, width: m.w, height: m.h, renderer: renderer };
      },
      /** The same, a few frames at a time so the page goes on: `done` gets the rates, `tick` how far it is. */
      measure: function (n, done, tick) {
        var was = scale, px = new Uint8Array(4), ms = [];
        scale = 1;
        busy = true;
        render(0);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        (function some() {
          if (closed) return;
          var until = performance.now() + 30;
          while (ms.length < n && performance.now() < until) {
            var start = performance.now();
            m.clock += 1 / 60;
            m.frame++;
            render(1 / 60);
            gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
            ms.push(performance.now() - start);
          }
          if (tick) tick(ms.length, n);
          if (ms.length < n) { setTimeout(some, 0); return; }
          var r = rate(ms);
          r.width = m.w; r.height = m.h; r.renderer = renderer; r.frames = n;
          scale = was;
          busy = false;
          times = [];
          done(r);
        })();
      },
      /** Takes the machine down: its canvas, its lines, and its place on the GPU. */
      close: function () {
        closed = true;
        canvas.remove();
        hud.remove();
        var lose = gl.getExtension('WEBGL_lose_context');
        if (lose) lose.loseContext();
      },
    };
    if (!opts.idle) requestAnimationFrame(draw);
    return api;
  }

  /** White text on black, a line a row, as a texture. */
  function lettering(gl, rows, font, wrap, left) {
    var c = document.createElement('canvas');
    var x = c.getContext('2d');
    var high = 96;
    x.font = font;
    var wide = 256;
    rows.forEach(function (row) { wide = Math.max(wide, Math.ceil(x.measureText(row).width) + 16); });
    c.width = Math.min(wrap ? 16384 : 4096, wide);
    c.height = (wrap ? 128 : high) * rows.length;
    x.font = font;
    x.fillStyle = '#000';
    x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = '#fff';
    x.textBaseline = 'middle';
    x.textAlign = wrap || left ? 'left' : 'center';
    rows.forEach(function (row, i) { x.fillText(row, wrap ? 0 : left ? 8 : c.width / 2, wrap ? 66 : i * high + high / 2 + 3); });
    var t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return { texture: t, width: c.width, height: c.height, aspect: c.width / high };
  }

  /** A scene: one fragment shader, the whole screen, and the buffers it keeps. */
  function run(opts) {
    return boot(opts, function (m) {
      var gl = m.gl;
      var scene = m.program(VERTEX, PRELUDE + opts.scene + MAIN);
      // What the scene keeps: `// buffer A: half, 24 steps, exact`, each two sheets, one read while the other is painted
      var buffers = [], dots = null;
      'ABCD'.split('').forEach(function (name, i) {
        if (!new RegExp('void\\s+main' + name + '\\s*\\(').test(opts.scene)) return;
        var kept = (new RegExp('^// buffer ' + name + ':(.*)$', 'm').exec(opts.scene) || ['', ''])[1];
        var fixed = /(\d+)x(\d+)/.exec(kept), steps = /(\d+) steps/.exec(kept);
        buffers.push({
          name: name, unit: 3 + i, program: m.program(VERTEX, PRELUDE + opts.scene + mainOf(name)), w: 0, h: 0, read: null, write: null,
          fixed: fixed ? [+fixed[1], +fixed[2]] : null, scale: /quarter/.test(kept) ? 0.25 : /half/.test(kept) ? 0.5 : 1,
          steps: steps ? +steps[1] : 1, exact: /exact/.test(kept), coarse: /coarse/.test(kept),
        });
      });
      if (buffers.length && !m.float) throw new Error('This scene keeps float buffers, and this GPU has none to draw into.');
      m.steady = buffers.length > 0;
      var from = /^\/\/ (?:points|trails) ([A-D])(?: onto ([A-D]))?/m.exec(opts.scene);
      var named = function (name) { return buffers.filter(function (b) { return b.name === name; })[0]; };
      if (from) dots = { program: m.program(HEAD + GIVEN + opts.scene + POINT_MAIN, POINT_FRAGMENT, []), of: named(from[1]), onto: named(from[2]), ends: /^\/\/ trails/m.test(opts.scene) ? 2 : 1 };
      function sheet(b) {
        var t = gl.createTexture(), f = gl.createFramebuffer();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texImage2D(gl.TEXTURE_2D, 0, b.exact ? gl.RGBA32F : gl.RGBA16F, b.w, b.h, 0, gl.RGBA, b.exact ? gl.FLOAT : gl.HALF_FLOAT, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, b.exact ? gl.NEAREST : gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, b.exact ? gl.NEAREST : gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindFramebuffer(gl.FRAMEBUFFER, f);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
        return { texture: t, fbo: f };
      }
      /** A buffer the picture's size follows it; what it held is gone, and the scene starts it again from nothing. */
      function fit(b) {
        var by = b.scale / (b.coarse && !opts.size ? Math.max(1, devicePixelRatio) : 1);
        var w = b.fixed ? b.fixed[0] : Math.max(1, Math.round(m.w * by)), h = b.fixed ? b.fixed[1] : Math.max(1, Math.round(m.h * by));
        if (w === b.w && h === b.h) return;
        [b.read, b.write].forEach(function (s) { if (s) { gl.deleteTexture(s.texture); gl.deleteFramebuffer(s.fbo); } });
        b.w = w;
        b.h = h;
        b.read = sheet(b);
        b.write = sheet(b);
      }
      // iChannel0: the scroller's text, in a chunky face, to repeat sideways. iChannel1: the labels, a line a row.
      var chars = lettering(gl, [(opts.scroller || '') + '   '], '900 96px Impact, "Arial Black", sans-serif', true);
      var rows = opts.labels && opts.labels.length ? opts.labels : [''];
      var labels = lettering(gl, rows, opts.labelFont || '600 56px Georgia, "Times New Roman", serif', false, opts.labelAlign === 'left');
      /** What every pass is given, for a target w by h; the pointer is where it would be on that target. */
      function give(p, w, h, dt) {
        var u = p.u;
        gl.useProgram(p.p);
        if (u.iResolution) gl.uniform3f(u.iResolution, w, h, 1);
        if (u.iTime) gl.uniform1f(u.iTime, m.clock);
        if (u.iTimeDelta) gl.uniform1f(u.iTimeDelta, dt);
        if (u.iFrame) gl.uniform1i(u.iFrame, m.frame);
        if (u.iMouse) gl.uniform4f(u.iMouse, m.mouse[0] * w / m.w, m.mouse[1] * h / m.h, m.mouse[2] * w / m.w, m.mouse[3] * h / m.h);
        if (u.iChannel0Size) gl.uniform2f(u.iChannel0Size, chars.width, chars.height);
        if (u.iChannel0) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, chars.texture); gl.uniform1i(u.iChannel0, 0); }
        if (u.iChannel1) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, labels.texture); gl.uniform1i(u.iChannel1, 1); }
        if (u.iLabels) gl.uniform1f(u.iLabels, rows.length);
        if (u.iLabelAspect) gl.uniform1f(u.iLabelAspect, labels.aspect);
        buffers.forEach(function (b) {
          gl.activeTexture(gl.TEXTURE0 + b.unit);
          gl.bindTexture(gl.TEXTURE_2D, b.read.texture);
          if (u['iBuffer' + b.name]) gl.uniform1i(u['iBuffer' + b.name], b.unit);
        });
      }
      /** The buffers, in order, each as many times as it asks; dots that go onto a buffer go after every step of their own. */
      function keep(dt) {
        buffers.forEach(function (b) {
          for (var i = 0; i < b.steps; i++) {
            give(b.program, b.w, b.h, dt);
            gl.bindFramebuffer(gl.FRAMEBUFFER, b.write.fbo);
            gl.viewport(0, 0, b.w, b.h);
            m.triangle();
            var was = b.read;
            b.read = b.write;
            b.write = was;
            if (!dots || dots.of !== b || !dots.onto || !dt) continue;
            gl.bindFramebuffer(gl.FRAMEBUFFER, dots.onto.read.fbo);
            gl.viewport(0, 0, dots.onto.w, dots.onto.h);
            scatter(dots.onto.w, dots.onto.h, dt);
          }
        });
      }
      /** The dots, added to whatever is bound, w by h. */
      function scatter(w, h, dt) {
        give(dots.program, w, h, dt);
        gl.uniform1i(dots.program.u.crashPoints, dots.of.unit);
        gl.uniform1i(dots.program.u.crashEnds, dots.ends);
        // where each was: the sheet its buffer painted last time
        gl.activeTexture(gl.TEXTURE7);
        gl.bindTexture(gl.TEXTURE_2D, dots.of.write.texture);
        gl.uniform1i(dots.program.u.crashBefore, 7);
        // the buffer they're added to isn't read meanwhile
        if (dots.onto) { gl.activeTexture(gl.TEXTURE0 + dots.onto.unit); gl.bindTexture(gl.TEXTURE_2D, dots.onto.write.texture); }
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.disableVertexAttribArray(0);
        gl.drawArrays(dots.ends === 2 ? gl.LINES : gl.POINTS, 0, dots.of.w * dots.of.h * dots.ends);
        gl.enableVertexAttribArray(0);
        gl.disable(gl.BLEND);
      }
      var warm = opts.warm || 120;
      return function (dt) {
        buffers.forEach(fit);
        // a thumbnail is what the buffers hold a few seconds in
        if (m.still && buffers.length) for (var i = 0; i < warm; i++) { m.clock += 1 / 60; m.frame++; keep(1 / 60); }
        else keep(dt);
        gl.bindFramebuffer(gl.FRAMEBUFFER, m.fbo);
        gl.viewport(0, 0, m.w, m.h);
        give(scene, m.w, m.h, dt);
        m.triangle();
        if (dots && !dots.onto) scatter(m.w, m.h, dt);
      };
    });
  }

  /** A vector display: the site draws lines every frame, and the screen holds them a moment. */
  function vector(opts) {
    return boot(opts, function (m) {
      var gl = m.gl;
      var lines = m.program(LINE_VERTEX, LINE_FRAGMENT, ['p', 'l', 'c']);
      var fade = m.program(VERTEX, FADE);
      var buffer = gl.createBuffer();
      var data = new Float32Array(8 * 6 * 2048), n = 0, first = true;
      var persist = opts.persist === undefined ? 0.6 : opts.persist;
      var gain = 1 - persist * 0.6;

      function put(x, y, lx, ly, len, c) {
        data[n++] = x; data[n++] = y; data[n++] = lx; data[n++] = ly; data[n++] = len;
        data[n++] = c[0] * gain; data[n++] = c[1] * gain; data[n++] = c[2] * gain;
      }
      var v = {
        aspect: 1, time: 0, still: m.still,
        line: function (x1, y1, x2, y2, c, width) {
          if (n + 48 > data.length) { var more = new Float32Array(data.length * 2); more.set(data); data = more; }
          var hw = width || 0.0028, r = hw * 4;
          var dx = x2 - x1, dy = y2 - y1, len = Math.sqrt(dx * dx + dy * dy);
          var ux = len > 1e-6 ? dx / len : 1, uy = len > 1e-6 ? dy / len : 0;
          var ex = ux * r, ey = uy * r, nx = -uy * r, ny = ux * r, long = len / hw;
          c = c || [1, 1, 1];
          put(x1 - ex + nx, y1 - ey + ny, -4, 4, long, c);
          put(x1 - ex - nx, y1 - ey - ny, -4, -4, long, c);
          put(x2 + ex + nx, y2 + ey + ny, long + 4, 4, long, c);
          put(x2 + ex + nx, y2 + ey + ny, long + 4, 4, long, c);
          put(x1 - ex - nx, y1 - ey - ny, -4, -4, long, c);
          put(x2 + ex - nx, y2 + ey - ny, long + 4, -4, long, c);
        },
        dot: function (x, y, c, size) { v.line(x, y, x, y, c, size); },
        /** A path of [x, y, x, y, …], turned by `turn` and scaled, at (x, y); closed unless `open`. */
        poly: function (points, x, y, turn, scale, c, open, width) {
          var cos = Math.cos(turn) * scale, sin = Math.sin(turn) * scale, count = points.length / 2;
          for (var i = open ? 1 : 0; i < count; i++) {
            var a = (i + count - 1) % count * 2, b = i * 2;
            v.line(x + points[a] * cos - points[a + 1] * sin, y + points[a] * sin + points[a + 1] * cos,
              x + points[b] * cos - points[b + 1] * sin, y + points[b] * sin + points[b + 1] * cos, c, width);
          }
        },
        /** Text `size` high, from (x, y) its lower left; `align` 0.5 centers it, 1 ends it there. */
        text: function (s, x, y, size, c, align, width) {
          s = String(s).toUpperCase();
          var k = size / 6, step = k * 5.8;
          x -= (align || 0) * (s.length * step - k * 1.8);
          for (var i = 0; i < s.length; i++, x += step) {
            var paths = FACE[s[i]];
            if (!paths) continue;
            for (var j = 0; j < paths.length; j++) {
              var path = paths[j];
              for (var q = 2; q < path.length; q += 2) v.line(x + path[q - 2] * k, y + path[q - 1] * k, x + path[q] * k, y + path[q + 1] * k, c, width);
            }
          }
        },
        down: function (code) { return !!m.keys[code]; },
        /** Whether `code` went down this frame; with no code, whether anything did. */
        tap: function (code) { return code ? !!m.taps[code] : Object.keys(m.taps).length > 0; },
      };
      function emit(dt) {
        n = 0;
        v.aspect = m.w / m.h;
        v.time = m.clock;
        opts.frame(v, dt);
      }

      return function (dt) {
        // a thumbnail is the picture a few seconds in
        if (m.still) for (var i = 0; i < 300; i++) emit(1 / 60);
        else emit(dt);
        gl.enable(gl.BLEND);
        if (first || m.still || !m.float || !persist) {
          gl.clearColor(0, 0, 0, 1);
          gl.clear(gl.COLOR_BUFFER_BIT);
          first = false;
        } else {
          // what's on the screen fades, as phosphor does
          gl.blendColor(0, 0, 0, Math.pow(persist, Math.max(dt, 1 / 240) * 60));
          gl.blendFunc(gl.ZERO, gl.CONSTANT_ALPHA);
          gl.useProgram(fade.p);
          m.triangle();
        }
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.useProgram(lines.p);
        gl.uniform1f(lines.u.aspect, v.aspect);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, n), gl.DYNAMIC_DRAW);
        gl.enableVertexAttribArray(1);
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 32, 0);
        gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 8);
        gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 32, 20);
        gl.drawArrays(gl.TRIANGLES, 0, n / 8);
        gl.disableVertexAttribArray(1);
        gl.disableVertexAttribArray(2);
        gl.disable(gl.BLEND);
      };
    });
  }

  /** The text of the file a <link id> points at: a data: address where the page is shown from files kept apart, an
   *  ordinary one on a mirror. */
  function read(id, then) {
    var href = document.getElementById(id).getAttribute('href');
    if (href.slice(0, 5) !== 'data:') { fetch(href).then(function (r) { return r.text(); }).then(then); return; }
    var text = atob(href.slice(href.indexOf(',') + 1)), bytes = new Uint8Array(text.length);
    for (var i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
    then(new TextDecoder().decode(bytes));
  }

  // CrashGPU and crashGpu are its old names, kept so that a page made with them works as it did: an inscription can't
  // be changed, and ord keeps an old route working when it renames one
  window.NoshiGPU = window.CrashGPU = { run: run, vector: vector, read: read };
})();
