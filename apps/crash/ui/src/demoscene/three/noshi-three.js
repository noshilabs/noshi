// noshi-three.js — the stage a three.js scene is played on, in one inscription every such site shares, as they share
// three.js itself (three.min.js, the library whole, one inscription too). A scene is a file of its own in its site's
// tree, so that another site, a benchmark say, can name the same inscription:
//
//   NoshiThree.define('teapot', function (THREE, stage) { …; return { scene: scene, camera: camera, frame: function (t, dt) { … } }; });
//
// and its page starts it: NoshiThree.run({ scene: 'teapot', title: '…', note: '…' }). The stage makes the canvas and
// the renderer (stage.renderer, for a scene that wants shadows or a tone curve), keeps the camera to the window's
// shape, calls `frame` with the scene's clock and draws. A scene can say what's on now in stage.caption, which takes
// the place of the note in the lines at the top left.
//
// Keys, as on the other runtime (noshi-gpu.js): H the lines, F full screen, Space pauses, and B measures 300 frames as
// fast as the GPU finishes them. window.ni.still (a thumbnail) draws one frame, `still` seconds in (8 by default),
// and stops. run() returns the machine, which is window.noshiGpu too, so the same tools measure both runtimes:
// stats(), seek(t), bench(n), measure(n, done, tick) and close(). `size: [1920, 1080]` draws at that size whatever
// the window's, `idle: true` draws only when it's measured, `at` is where the scene's clock starts, and `type` is the
// lines' type as CSS, for a page that brings a font of its own.

(function () {
  'use strict';
  var scenes = {};

  function run(opts) {
    var still = !!(window.ni && window.ni.still);
    var canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;display:block;background:#000' + (opts.size ? ';object-fit:contain' : '');
    document.body.style.margin = '0';
    document.body.style.background = '#000';
    document.body.appendChild(canvas);
    var hud = document.createElement('div');
    hud.style.cssText = 'position:fixed;left:12px;top:10px;z-index:2;color:#fff;text-shadow:1px 1px 0 #000,-1px -1px 0 #000;' +
      'white-space:pre;pointer-events:none;' + (opts.type || 'font:bold 12px/1.4 "Courier New",monospace;letter-spacing:1px');
    document.body.appendChild(hud);

    var renderer, made;
    var stage = { renderer: null, caption: '', still: still };
    try {
      renderer = stage.renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, powerPreference: 'high-performance' });
      made = scenes[opts.scene](THREE, stage);
    } catch (e) {
      hud.textContent = 'THIS SCENE COULD NOT START\n' + e.message;
      console.error(e.message);
      if (opts.idle) { canvas.remove(); hud.remove(); }
      return;
    }
    var gl = renderer.getContext();
    var info = gl.getExtension('WEBGL_debug_renderer_info');
    var gpu = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER))
      .replace(/^ANGLE \(|\)$/g, '').replace(/, Unspecified Version|ANGLE Metal Renderer: /g, '');

    var w = 0, h = 0, clock = still ? opts.still || 8 : opts.at || 0, frames = 0;
    function resize() {
      // a thumbnail is drawn at half size; a dense display at no more than two dots a pixel
      var dense = opts.size ? 1 : still ? 0.5 * devicePixelRatio : Math.min(2, devicePixelRatio);
      var nw = opts.size ? opts.size[0] : Math.max(1, Math.round(canvas.clientWidth * dense));
      var nh = opts.size ? opts.size[1] : Math.max(1, Math.round(canvas.clientHeight * dense));
      if (nw === w && nh === h) return;
      w = nw;
      h = nh;
      renderer.setSize(w, h, false);
      made.camera.aspect = w / h;
      made.camera.updateProjectionMatrix();
    }
    function render(dt) {
      resize();
      made.frame(clock, dt);
      renderer.render(made.scene, made.camera);
    }

    var showHud = !still && opts.hud !== false, paused = false, last = performance.now(), before = 0;
    var times = [], total = 0, count = 0, closed = false, busy = false, measured = '';
    addEventListener('keydown', function (e) {
      if (closed || opts.idle || e.metaKey || e.ctrlKey || e.altKey) return;
      var k = e.key.toLowerCase();
      if (k === 'h') showHud = !showHud;
      else if (k === 'f') {
        if (document.fullscreenElement) document.exitFullscreen();
        else if (canvas.requestFullscreen) canvas.requestFullscreen().catch(function () {});
      } else if (k === ' ') paused = !paused;
      else if (k === 'b') {
        if (busy) return;
        showHud = true;
        api.measure(300, function (r) {
          measured = '\n300 FRAMES AT ' + r.width + 'x' + r.height + ':  ' + r.fps.toFixed(1) + ' FPS  ' + r.msPerFrame.toFixed(2) + ' MS  SLOWEST 1%: ' + r.low.toFixed(1) + ' FPS';
        }, function (i, n) { measured = '\nMEASURING  ' + i + ' / ' + n; });
      } else return;
      e.preventDefault();
    });
    canvas.addEventListener('pointerdown', function () { window.focus(); });

    /** Frames a second from milliseconds a frame, and from the slowest hundredth of them. */
    function rate(ms) {
      var sum = 0, slow = ms.slice().sort(function (a, b) { return b - a; }).slice(0, Math.max(1, Math.ceil(ms.length / 100)));
      for (var i = 0; i < ms.length; i++) sum += ms[i];
      var each = sum / Math.max(1, ms.length), worst = slow.reduce(function (a, b) { return a + b; }, 0) / slow.length;
      return { msPerFrame: each, fps: 1000 / each, low: 1000 / worst };
    }
    function say() {
      var avg = times.reduce(function (a, b) { return a + b; }, 0) / Math.max(1, times.length);
      var said = stage.caption || opts.note || '';
      hud.textContent = (opts.title || '').toUpperCase() + (said ? '\n' + said.toUpperCase() : '') +
        '\n' + Math.round(1000 / avg) + ' FPS  ' + avg.toFixed(1) + ' MS  ' + w + 'x' + h + '  ' + renderer.info.render.triangles.toLocaleString('en-US') + ' TRIANGLES' +
        '\n' + gpu.toUpperCase() + '\nH HUD  F FULL SCREEN  B MEASURE  SPACE PAUSE' + measured;
    }

    function draw(now) {
      if (closed) return;
      // while it's measured the frames are drawn there, not here
      if (busy) { last = before = now; if (showHud) say(); requestAnimationFrame(draw); return; }
      // (the first frame's time can be before the page's own start)
      var dt = paused ? 0 : Math.max(0, Math.min(0.1, (now - last) / 1000));
      last = now;
      if (!still) clock += dt;
      render(dt);
      frames++;
      if (frames > 1) {
        var ms = now - before;
        times.push(ms);
        if (times.length > 60) times.shift();
        total += ms;
        count++;
      }
      before = now;
      if (showHud && frames % 10 === 0) say();
      else if (!showHud && hud.textContent) hud.textContent = '';
      if (!still) requestAnimationFrame(draw);
    }

    // reading a dot back waits for the GPU to finish the frame
    var px = new Uint8Array(4);
    function finish() { gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
    var api = window.noshiGpu = window.noshiGpu = {
      stats: function () {
        var avg = times.reduce(function (a, b) { return a + b; }, 0) / Math.max(1, times.length);
        return { frames: count, avgMs: count ? total / count : 0, recentMs: avg, width: w, height: h, renderer: gpu, triangles: renderer.info.render.triangles };
      },
      /** Jumps the scene's clock to `to` seconds. */
      seek: function (to) { clock = to; },
      /** n frames, each finished by the GPU before the next: milliseconds per frame. */
      bench: function (n) {
        render(0);
        finish();
        var start = performance.now();
        for (var i = 0; i < n; i++) { clock += 1 / 60; render(1 / 60); finish(); }
        var ms = (performance.now() - start) / n;
        return { msPerFrame: ms, fps: 1000 / ms, width: w, height: h, renderer: gpu };
      },
      /** The same, a few frames at a time so the page goes on: `done` gets the rates, `tick` how far it is. */
      measure: function (n, done, tick) {
        var ms = [];
        busy = true;
        render(0);
        finish();
        (function some() {
          if (closed) return;
          var until = performance.now() + 30;
          while (ms.length < n && performance.now() < until) {
            var start = performance.now();
            clock += 1 / 60;
            render(1 / 60);
            finish();
            ms.push(performance.now() - start);
          }
          if (tick) tick(ms.length, n);
          if (ms.length < n) { setTimeout(some, 0); return; }
          var r = rate(ms);
          r.width = w; r.height = h; r.renderer = gpu; r.frames = n;
          busy = false;
          times = [];
          done(r);
        })();
      },
      /** Takes the machine down: its canvas, its lines, and its place on the GPU. */
      close: function () {
        closed = true;
        renderer.dispose();
        renderer.forceContextLoss();
        canvas.remove();
        hud.remove();
      },
    };
    if (!opts.idle) requestAnimationFrame(draw);
    return api;
  }

  // CrashThree and crashGpu are its old names, kept so that a page made with them works as it did (noshi-gpu.js)
  window.NoshiThree = window.CrashThree = { define: function (name, make) { scenes[name] = make; }, run: run };
})();
