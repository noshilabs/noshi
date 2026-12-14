// breachline/tex.js — every surface in the hangar, painted on canvases while the page loads, for the site carries no
// image files. A surface is drawn twice, as a height field (seams cut low, plates and rivets raised) and as a coat of
// paint; from the two come its colour, with grime settled in the seams and worn off the edges, a roughness map and a
// normal map. The soft glows for lamps, bolts and the muzzle are here too, the stars, and the floor's markings.

(function () {
  'use strict';
  var BL = window.BL = window.BL || {}, T = BL.tex = {};
  var FONT = 'px ui-sans-serif, -apple-system, "Helvetica Neue", sans-serif';

  /** A small seeded generator (mulberry32), so the hangar is the same hangar every time. */
  BL.rng = function (seed) {
    var s = seed >>> 0;
    return function () {
      s = (s + 0x6d2b79f5) >>> 0;
      var t = Math.imul(s ^ (s >>> 15), s | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  function canvas(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h || w; return c; }
  function smooth(a, b, x) { x = Math.max(0, Math.min(1, (x - a) / (b - a))); return x * x * (3 - 2 * x); }
  function texture(c, srgb, repeat) {
    var t = new THREE.CanvasTexture(c);
    if (repeat !== false) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = BL.aniso || 4;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  /** Value noise that tiles, summed over octaves: one number from 0 to 1 a pixel. */
  function noise(n, cells, octaves, seed) {
    var r = BL.rng(seed), out = new Float32Array(n * n), amp = 1, total = 0;
    for (var o = 0; o < octaves; o++, amp *= 0.5) {
      var c = cells << o, g = new Float32Array(c * c);
      for (var i = 0; i < g.length; i++) g[i] = r();
      for (var y = 0; y < n; y++) {
        var fy = y / n * c, y0 = fy | 0, ty = fy - y0, y1 = (y0 + 1) % c;
        ty = ty * ty * (3 - 2 * ty);
        for (var x = 0; x < n; x++) {
          var fx = x / n * c, x0 = fx | 0, tx = fx - x0, x1 = (x0 + 1) % c;
          tx = tx * tx * (3 - 2 * tx);
          var a = g[y0 * c + x0] + (g[y0 * c + x1] - g[y0 * c + x0]) * tx, b = g[y1 * c + x0] + (g[y1 * c + x1] - g[y1 * c + x0]) * tx;
          out[y * n + x] += (a + (b - a) * ty) * amp;
        }
      }
      total += amp;
    }
    for (var j = 0; j < out.length; j++) out[j] /= total;
    return out;
  }

  /** A surface from a drawing: o.draw paints the height (h) and the paint (p); the rest is worked out from those. */
  function surface(o) {
    var n = o.size || 512, hc = canvas(n), h = hc.getContext('2d'), pc = canvas(n), p = pc.getContext('2d');
    h.fillStyle = '#262626'; h.fillRect(0, 0, n, n);
    p.fillStyle = o.base; p.fillRect(0, 0, n, n);
    o.draw(h, p, n, BL.rng(o.seed));
    var hd = h.getImageData(0, 0, n, n).data, paint = p.getImageData(0, 0, n, n), pd = paint.data;
    var grime = noise(n, 3, 5, o.seed + 1), fine = noise(n, 64, 2, o.seed + 2), H = new Float32Array(n * n), i, x, y;
    for (i = 0; i < n * n; i++) H[i] = hd[i * 4] / 255 + (fine[i] - 0.5) * 0.04;
    var rc = canvas(n), rx = rc.getContext('2d'), rough = rx.createImageData(n, n), rd = rough.data;
    var nc = canvas(n), nx = nc.getContext('2d'), norm = nx.createImageData(n, n), nd = norm.data, k = o.bump;
    for (y = 0; y < n; y++) {
      for (x = 0; x < n; x++) {
        i = y * n + x;
        var dx = (H[y * n + (x + 1) % n] - H[y * n + (x + n - 1) % n]) * k, dy = (H[((y + 1) % n) * n + x] - H[((y + n - 1) % n) * n + x]) * k;
        var len = Math.sqrt(dx * dx + dy * dy + 1), j = i * 4;
        nd[j] = (-dx / len * 0.5 + 0.5) * 255; nd[j + 1] = (dy / len * 0.5 + 0.5) * 255; nd[j + 2] = (0.5 / len + 0.5) * 255; nd[j + 3] = 255;
        // grime settles where the surface is low and lies about in patches; raised edges are rubbed bright
        var dirt = Math.min(1, Math.max(0, 0.5 - H[i]) * 1.9 + smooth(0.45, 0.8, grime[i]) * o.grime);
        var edge = H[i] > 0.52 ? Math.min(1, (len - 1) * 4) : 0, shade = 1 - dirt * 0.62 + edge * 0.3 + (fine[i] - 0.5) * 0.16;
        pd[j] *= shade; pd[j + 1] *= shade; pd[j + 2] *= shade * (1 - dirt * 0.06);
        rd[j] = rd[j + 1] = rd[j + 2] = (o.rough + dirt * 0.32 - edge * 0.22 + (fine[i] - 0.5) * 0.18) * 255; rd[j + 3] = 255;
      }
    }
    p.putImageData(paint, 0, 0); rx.putImageData(rough, 0, 0); nx.putImageData(norm, 0, 0);
    return { map: texture(pc, true), roughnessMap: texture(rc), normalMap: texture(nc) };
  }

  // the strokes the height fields are drawn with
  function plate(h, x, y, w, ht, tone) { h.fillStyle = '#6a6a6a'; h.fillRect(x, y, w, ht); h.fillStyle = tone || '#8c8c8c'; h.fillRect(x + 3, y + 3, w - 6, ht - 6); }
  function rivet(h, x, y, r) {
    var g = h.createRadialGradient(x - 1, y - 1, 0, x, y, r);
    g.addColorStop(0, '#e0e0e0'); g.addColorStop(1, '#7a7a7a');
    h.fillStyle = g; h.beginPath(); h.arc(x, y, r, 0, 6.2832); h.fill();
  }
  function stencil(p, text, x, y, size, fill) { p.font = '700 ' + size + FONT; p.fillStyle = fill; p.fillText(text, x, y); }

  /** Deck plating, 2 m a tile: four plates, two of them tread plate, two with a hatch, rivets at the corners. */
  T.floor = function () {
    return surface({ seed: 11, base: '#5b5f65', rough: 0.52, grime: 0.6, bump: 6, draw: function (h, p, n, r) {
      var s = n / 2;
      for (var j = 0; j < 4; j++) {
        var x = (j & 1) * s + 3, y = (j >> 1) * s + 3, w = s - 6;
        plate(h, x, y, w, w);
        if (j === 1 || j === 2) {
          h.fillStyle = '#b4b4b4';
          for (var a = 0; a < w - 40; a += 22) for (var b = 0; b < w - 40; b += 22) {
            h.save(); h.translate(x + 26 + a, y + 26 + b); h.rotate(((a + b) / 22) & 1 ? 0.785 : -0.785); h.fillRect(-8, -2, 16, 4); h.restore();
          }
        } else plate(h, x + w * 0.28, y + w * 0.28, w * 0.44, w * 0.44, '#868686');
        for (var k = 0; k < 4; k++) rivet(h, x + 12 + (k & 1) * (w - 24), y + 12 + (k >> 1) * (w - 24), 4);
        var v = r();
        p.fillStyle = v < 0.5 ? 'rgba(0,0,0,' + v * 0.25 + ')' : 'rgba(255,255,255,' + (v - 0.5) * 0.1 + ')'; p.fillRect(x, y, w, w);
      }
    } });
  };
  /** Hull plating, 4 m a tile: a plain upper plate with rivets, a band of vents, ribbed plate below. */
  T.wall = function () {
    return surface({ seed: 23, base: '#5d636b', rough: 0.48, grime: 0.55, bump: 5, draw: function (h, p, n) {
      for (var i = 0; i < 2; i++) {
        var x = i * n / 2 + 3, w = n / 2 - 6, k;
        plate(h, x, 3, w, 186);
        for (k = 0; k < 8; k++) { rivet(h, x + 10 + k * 30.8, 13, 3); rivet(h, x + 10 + k * 30.8, 179, 3); }
        plate(h, x, 195, w, 58, '#747474');
        h.fillStyle = '#1c1c1c';
        for (k = 0; k < 12; k++) h.fillRect(x + 18 + (k % 6) * 39, k < 6 ? 216 : 230, 28, 5);
        plate(h, x, 259, w, 250);
        for (k = 0; k < 7; k++) { h.fillStyle = '#5c5c5c'; h.fillRect(x + 15 + k * 34, 274, 15, 220); h.fillStyle = '#a8a8a8'; h.fillRect(x + 17 + k * 34, 276, 11, 216); }
        p.fillStyle = 'rgba(0,0,0,0.2)'; p.fillRect(x, 195, w, 58);
      }
      stencil(p, 'BAY 9 · DECK C', 26, 176, 13, 'rgba(235,235,230,0.24)');
      stencil(p, 'HULL SECTION 41', n / 2 + 26, 176, 13, 'rgba(235,235,230,0.24)');
    } });
  };
  /** A cargo crate's face, 1.3 m: a raised frame, a brace across, a stencilled code. */
  T.crate = function () {
    return surface({ seed: 37, size: 256, base: '#c4c4bf', rough: 0.55, grime: 0.5, bump: 4, draw: function (h, p, n, r) {
      h.fillStyle = '#5c5c5c'; h.fillRect(0, 0, n, n);
      h.lineWidth = 26; h.strokeStyle = '#a2a2a2'; h.strokeRect(13, 13, n - 26, n - 26);
      h.lineWidth = 16; h.strokeStyle = '#949494'; h.beginPath(); h.moveTo(28, 28); h.lineTo(n - 28, n - 28); h.stroke();
      for (var k = 0; k < 4; k++) rivet(h, 13 + (k & 1) * (n - 26), 13 + (k >> 1) * (n - 26), 5);
      stencil(p, 'B9-' + (100 + Math.floor(r() * 800)), 44, n - 40, 22, 'rgba(18,18,18,0.6)');
      p.fillStyle = 'rgba(240,240,235,0.55)'; p.fillRect(44, 42, 46, 6);
    } });
  };
  /** Painted structural steel, 2 m: three big plates and not much else. */
  T.trim = function () {
    return surface({ seed: 51, size: 256, base: '#9a9a9a', rough: 0.45, grime: 0.45, bump: 3, draw: function (h, p, n) {
      plate(h, 2, 2, n - 4, n / 2 - 4); plate(h, 2, n / 2 + 2, n / 2 - 4, n / 2 - 4); plate(h, n / 2 + 2, n / 2 + 2, n / 2 - 4, n / 2 - 4);
    } });
  };
  /** Fine grain for roughness, from 0.7 to 1, so it varies a finish without changing it. */
  T.grain = function () {
    var n = 128, f = noise(n, 32, 3, 77), c = canvas(n), g = c.getContext('2d'), img = g.createImageData(n, n);
    for (var i = 0; i < n * n; i++) { img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = (0.7 + f[i] * 0.3) * 255; img.data[i * 4 + 3] = 255; }
    g.putImageData(img, 0, 0);
    return texture(c);
  };
  /** The catwalks' grating as an alpha map: bars a little wider than the holes, so it stays solid far off. */
  T.grate = function () {
    var c = canvas(128), g = c.getContext('2d');
    g.fillStyle = '#000'; g.fillRect(0, 0, 128, 128); g.fillStyle = '#fff';
    for (var i = 0; i < 128; i += 16) { g.fillRect(i, 0, 6, 128); g.fillRect(0, i, 128, 6); }
    return texture(c);
  };
  /** Yellow and black warning stripes, scuffed. */
  T.hazard = function () {
    var c = canvas(128), g = c.getContext('2d'), r = BL.rng(5), i;
    g.fillStyle = '#b8901f'; g.fillRect(0, 0, 128, 128); g.fillStyle = '#16171a';
    for (i = -128; i < 256; i += 32) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 16, 0); g.lineTo(i - 112, 128); g.lineTo(i - 128, 128); g.fill(); }
    for (i = 0; i < 260; i++) { g.fillStyle = 'rgba(0,0,0,' + r() * 0.25 + ')'; g.fillRect(r() * 128, r() * 128, 1 + r() * 7, 1 + r() * 3); }
    return texture(c, true);
  };

  /** A white glow on a canvas w by h, its alpha from a gradient made by `make` with the given stops. */
  function glowCanvas(w, h, make, stops) {
    var c = canvas(w, h), g = c.getContext('2d'), gr = make(g);
    stops.forEach(function (s) { gr.addColorStop(s[0], 'rgba(255,255,255,' + s[1] + ')'); });
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    return c;
  }
  var cache = {};
  /** A round soft glow, for sprites and particles. */
  T.glow = function () {
    return cache.glow || (cache.glow = texture(glowCanvas(128, 128, function (g) { return g.createRadialGradient(64, 64, 0, 64, 64, 64); },
      [[0, 1], [0.1, 0.8], [0.3, 0.28], [0.6, 0.07], [1, 0]]), true, false));
  };
  /** A long soft glow, brightest along the middle and fading at the ends, for lit strips. */
  T.bar = function () {
    if (cache.bar) return cache.bar;
    var c = glowCanvas(256, 64, function (g) { return g.createLinearGradient(0, 0, 0, 64); }, [[0, 0], [0.3, 0.18], [0.5, 1], [0.7, 0.18], [1, 0]]);
    var g = c.getContext('2d'), u = g.createLinearGradient(0, 0, 256, 0);
    [[0, 0], [0.08, 1], [0.92, 1], [1, 0]].forEach(function (s) { u.addColorStop(s[0], 'rgba(0,0,0,' + s[1] + ')'); });
    g.globalCompositeOperation = 'destination-in'; g.fillStyle = u; g.fillRect(0, 0, 256, 64);
    return (cache.bar = texture(c, true, false));
  };
  /** The same glow without ends, to wrap round the reactor's rings. */
  T.band = function () {
    return cache.band || (cache.band = texture(glowCanvas(4, 64, function (g) { return g.createLinearGradient(0, 0, 0, 64); },
      [[0, 0], [0.35, 0.2], [0.5, 1], [0.65, 0.2], [1, 0]]), true));
  };
  /** The muzzle flash seen end on: a hot core and six uneven spikes. */
  T.flash = function () {
    var c = glowCanvas(128, 128, function (g) { return g.createRadialGradient(64, 64, 0, 64, 64, 30); }, [[0, 1], [0.4, 0.6], [1, 0]]);
    var g = c.getContext('2d'), r = BL.rng(3);
    g.translate(64, 64);
    for (var k = 0; k < 6; k++) {
      g.rotate(1.047 + (r() - 0.5) * 0.4);
      var l = 36 + r() * 26, gr = g.createLinearGradient(0, 0, l, 0);
      gr.addColorStop(0, '#fff'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.beginPath(); g.moveTo(0, -6); g.lineTo(l, 0); g.lineTo(0, 6); g.fill();
    }
    return texture(c, true, false);
  };
  /** A bullet's mark on steel: a dark pit in a scorched ring. */
  T.decal = function () {
    var c = canvas(64), g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 30);
    [[0, 'rgba(0,0,0,0.98)'], [0.18, 'rgba(10,8,6,0.95)'], [0.32, 'rgba(40,34,28,0.6)'], [0.7, 'rgba(25,22,20,0.22)'], [1, 'rgba(0,0,0,0)']].forEach(function (s) { gr.addColorStop(s[0], s[1]); });
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    return texture(c, true, false);
  };
  /** What the viewport looks out on: stars, a faint haze, and the lit edge of a planet low on the right. */
  T.stars = function () {
    var c = canvas(1024, 512), g = c.getContext('2d'), r = BL.rng(19), k;
    g.fillStyle = '#010204'; g.fillRect(0, 0, 1024, 512);
    for (k = 0; k < 5; k++) {
      var x = r() * 1024, y = r() * 300, gr = g.createRadialGradient(x, y, 0, x, y, 120 + r() * 160);
      gr.addColorStop(0, 'rgba(70,80,120,0.12)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, 1024, 512);
    }
    for (k = 0; k < 1100; k++) { var b = Math.pow(r(), 3), s = 0.6 + b * 1.6; g.fillStyle = 'rgba(220,230,255,' + (0.25 + b * 0.75) + ')'; g.fillRect(r() * 1024, r() * 512, s, s); }
    g.shadowColor = 'rgba(110,160,255,0.9)'; g.shadowBlur = 40; g.fillStyle = '#04060a';
    g.beginPath(); g.arc(760, 1180, 760, 0, 6.2832); g.fill(); g.shadowBlur = 0;
    var lim = g.createRadialGradient(760, 1180, 740, 760, 1180, 772);
    lim.addColorStop(0, 'rgba(60,110,200,0)'); lim.addColorStop(0.8, 'rgba(140,190,255,0.85)'); lim.addColorStop(1, 'rgba(140,190,255,0)');
    g.fillStyle = lim; g.fillRect(0, 300, 1024, 212);
    return texture(c, true, false);
  };
  /** The paint on the deck, 60 by 40 m: a walkway, the rings round the reactor, the door's apron, the bay number. */
  T.markings = function () {
    var w = 2048, h = 1366, s = w / 60, c = canvas(w, h), g = c.getContext('2d'), r = BL.rng(29), k;
    function X(x) { return (x + 30) * s; }
    function Z(z) { return (z + 20) * s; }
    function ring(rad, width, style, dash) { g.lineWidth = width * s; g.strokeStyle = style; g.setLineDash(dash); g.beginPath(); g.arc(X(0), Z(0), rad * s, 0, 6.2832); g.stroke(); }
    var yellow = 'rgba(214,170,40,0.85)', white = 'rgba(225,228,232,0.55)';
    ring(5.2, 0.16, yellow, []);
    ring(6.2, 0.08, white, [0.5 * s, 0.5 * s]);
    g.setLineDash([1.2 * s, 0.8 * s]); g.lineWidth = 0.16 * s; g.strokeStyle = yellow; g.strokeRect(X(-28.6), Z(-14.8), 57.2 * s, 29.6 * s); g.setLineDash([]);
    g.save(); g.beginPath(); g.rect(X(24), Z(-7.5), 5.5 * s, 15 * s); g.clip();
    g.strokeStyle = 'rgba(214,170,40,0.45)'; g.lineWidth = 0.35 * s;
    for (k = -20; k < 20; k += 1.2) { g.beginPath(); g.moveTo(X(24), Z(k)); g.lineTo(X(29.5), Z(k + 5.5)); g.stroke(); }
    g.restore();
    g.strokeStyle = yellow; g.lineWidth = 0.14 * s; g.strokeRect(X(24), Z(-7.5), 5.5 * s, 15 * s);
    g.strokeStyle = white; g.lineWidth = 0.2 * s;
    for (k = 0; k < 4; k++) { g.beginPath(); g.moveTo(X(14 + k * 2), Z(-1.2)); g.lineTo(X(14.8 + k * 2), Z(0)); g.lineTo(X(14 + k * 2), Z(1.2)); g.stroke(); }
    g.fillStyle = 'rgba(225,228,232,0.42)'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '700 ' + (3.4 * s | 0) + FONT; g.fillText('09', X(-17.5), Z(-8));
    g.font = '600 ' + (0.6 * s | 0) + FONT; g.fillText('KEEP CLEAR · REACTOR SPINE', X(0), Z(7.2));
    // worn away by boots and cargo
    g.globalCompositeOperation = 'destination-out';
    for (k = 0; k < 5000; k++) { g.fillStyle = 'rgba(0,0,0,' + (0.2 + r() * 0.6) + ')'; g.fillRect(r() * w, r() * h, 1 + r() * 5, 1 + r() * 3); }
    return texture(c, true, false);
  };
})();
