// hollowrelay/world.js — the station. A seeded generator lays out a five by three grid of rooms joined by
// corridors three tiles wide, hangs doors where the corridors pass through room walls, and scatters crates,
// floor vents and emergency lamps. Four rooms have jobs: the dock where the squad comes in, the generator,
// the relay core and the lift. The same file answers what the rest of the game keeps asking of the map:
// is this cell solid, how far a ray goes before it meets a wall, which way is shortest to somewhere, and
// what a light standing here can see.

(function (HR) {
  var cos = Math.cos, sin = Math.sin, atan2 = Math.atan2, abs = Math.abs, floor = Math.floor, min = Math.min, max = Math.max, sqrt = Math.sqrt, round = Math.round, ceil = Math.ceil, PI = Math.PI;
  var T = 32, COLS = 5, ROWS = 3, CW = 22, CH = 19;
  var SIZES = { dock: [9, 7], gen: [13, 11], core: [16, 13], lift: [9, 8] };
  var RED = [1, 0.1, 0.05], AMBER = [1, 0.5, 0.08];
  HR.T = T;

  /** A seeded random number generator (mulberry32), so one seed always builds the same station. */
  HR.rng = function (seed) {
    var s = seed >>> 0;
    return function () {
      s = (s + 0x6d2b79f5) >>> 0;
      var t = Math.imul(s ^ (s >>> 15), s | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  HR.makeWorld = function (seed) {
    var R = HR.rng(seed), w = COLS * CW + 2, h = ROWS * CH + 2, n = w * h;
    function ri(a, b) { return a + floor(R() * (b - a + 1)); }
    // cell: 0 floor, 1 wall, 2 crate, 3 door, 4 machine. block is what stops light and feet right now.
    // deco: 0 plate floor, 1 corridor grating, 2 vent, 3 the lift's hazard paint.
    var W = {
      w: w, h: h, n: n, cell: new Uint8Array(n).fill(1), block: new Uint8Array(n).fill(1), deco: new Uint8Array(n),
      room: new Int16Array(n).fill(-1), doorAt: new Int16Array(n).fill(-1),
      rooms: [], doors: [], vents: [], lamps: [], legs: [], version: 0
    };
    var cell = W.cell, block = W.block, deco = W.deco;
    function set(x, y, c) { var i = y * w + x; cell[i] = c; block[i] = c === 0 ? 0 : 1; }

    // The rooms with jobs: the dock on the left edge, the generator in the middle, the core on the right,
    // and the lift at least two rooms away from the core, so leaving is a fight too.
    var dockR = ri(0, 2), genR = ri(0, 2), coreR = ri(0, 2), liftC, liftR;
    do { liftC = ri(2, 4); liftR = ri(0, 2); } while ((liftC === 2 && liftR === genR) || abs(liftC - 4) + abs(liftR - coreR) < 2);

    var r, c, x, y, i;
    for (r = 0; r < ROWS; r++) for (c = 0; c < COLS; c++) {
      var kind = c === 0 && r === dockR ? 'dock' : c === 4 && r === coreR ? 'core' : c === 2 && r === genR ? 'gen' : c === liftC && r === liftR ? 'lift' : 'room';
      var sz = SIZES[kind] || [ri(7, 13), ri(6, 11)], gx = 1 + c * CW, gy = 1 + r * CH;
      var rm = { i: W.rooms.length, kind: kind, c: c, r: r, w: sz[0], h: sz[1], x0: gx + 3 + ri(0, CW - 6 - sz[0]), y0: gy + 3 + ri(0, CH - 6 - sz[1]) };
      rm.cx = rm.x0 + (rm.w >> 1); rm.cy = rm.y0 + (rm.h >> 1);
      for (y = rm.y0; y < rm.y0 + rm.h; y++) for (x = rm.x0; x < rm.x0 + rm.w; x++) { set(x, y, 0); W.room[y * w + x] = rm.i; }
      W.rooms.push(rm);
      if (kind !== 'room') W[kind] = rm;
    }

    // A random spanning tree over the grid of rooms, walked from the dock, and then a few extra links for loops.
    var DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]], seen = [], edges = [], stack = [[0, dockR]];
    function linked(a, b) { for (var k = 0; k < edges.length; k++) if (edges[k][0] === a && edges[k][1] === b || edges[k][0] === b && edges[k][1] === a) return true; return false; }
    seen[dockR * COLS] = 1;
    while (stack.length) {
      var top = stack[stack.length - 1], nb = [];
      DIRS.forEach(function (d) { var cc = top[0] + d[0], rr = top[1] + d[1]; if (cc >= 0 && rr >= 0 && cc < COLS && rr < ROWS && !seen[rr * COLS + cc]) nb.push([cc, rr]); });
      if (!nb.length) { stack.pop(); continue; }
      var nx = nb[ri(0, nb.length - 1)];
      seen[nx[1] * COLS + nx[0]] = 1;
      edges.push([top[1] * COLS + top[0], nx[1] * COLS + nx[0]]);
      stack.push(nx);
    }
    for (i = 0; i < 4; i++) {
      c = ri(0, COLS - 1); r = ri(0, ROWS - 1);
      var d = DIRS[ri(0, 3)], c2 = c + d[0], r2 = r + d[1];
      if (c2 >= 0 && r2 >= 0 && c2 < COLS && r2 < ROWS && !linked(r * COLS + c, r2 * COLS + c2)) edges.push([r * COLS + c, r2 * COLS + c2]);
    }

    function carve(x0, y0, x1, y1) {
      var ax = min(x0, x1), bx = max(x0, x1), ay = min(y0, y1), by = max(y0, y1);
      for (var yy = ay; yy <= by; yy++) for (var xx = ax; xx <= bx; xx++) if (cell[yy * w + xx] === 1) { set(xx, yy, 0); deco[yy * w + xx] = 1; }
      W.legs.push({ x0: ax, y0: ay, x1: bx, y1: by });
    }
    function door(x0, y0, dx, dy, must) {
      if (!must && R() > 0.7) return;
      var dr = { i: W.doors.length, tiles: [], x: (x0 + dx + 0.5) * T, y: (y0 + dy + 0.5) * T, hz: dx === 1, open: 0, weld: 0, hp: 0, broken: false, solid: true };
      for (var k = 0; k < 3; k++) { var j = (y0 + dy * k) * w + x0 + dx * k; cell[j] = 3; block[j] = 1; deco[j] = 0; W.doorAt[j] = dr.i; dr.tiles.push(j); }
      W.doors.push(dr);
    }
    // Each link is a Z of three legs, so the middle leg runs in the gap between cells and corridors never cross.
    edges.forEach(function (e) {
      var A = W.rooms[min(e[0], e[1])], B = W.rooms[max(e[0], e[1])];
      var must = A.kind === 'core' || B.kind === 'core' || A.kind === 'dock' || B.kind === 'dock';
      if (A.r === B.r) {
        var bx = 1 + B.c * CW;
        carve(A.cx, A.cy - 1, bx + 1, A.cy + 1); carve(bx - 1, A.cy - 1, bx + 1, B.cy + 1); carve(bx - 1, B.cy - 1, B.cx, B.cy + 1);
        door(A.x0 + A.w, A.cy - 1, 0, 1, must); door(B.x0 - 1, B.cy - 1, 0, 1, must);
      } else {
        var by = 1 + B.r * CH;
        carve(A.cx - 1, A.cy, A.cx + 1, by + 1); carve(A.cx - 1, by - 1, B.cx + 1, by + 1); carve(B.cx - 1, by - 1, B.cx + 1, B.cy);
        door(A.cx - 1, A.y0 + A.h, 1, 0, must); door(B.cx - 1, B.y0 - 1, 1, 0, must);
      }
    });

    function fill(x0, y0, fw, fh, c) { for (var yy = y0; yy < y0 + fh; yy++) for (var xx = x0; xx < x0 + fw; xx++) set(xx, yy, c); }
    function lamp(x, y, kind, col) { W.lamps.push({ x: x, y: y, kind: kind, col: col, phase: R() * 6.28, speed: 1.4 + R() * 1.6, broken: R() < 0.15 }); }
    function vent(x, y, room) { deco[y * w + x] = 2; W.vents.push({ x: (x + 0.5) * T, y: (y + 0.5) * T, tx: x, ty: y, room: room, rattle: 0 }); }

    W.rooms.forEach(function (rm) {
      var k, x, y, tries;
      if (rm.kind === 'room') {
        // Crates, kept off the cross through the middle of the room where every corridor comes in.
        for (k = ri(2, 6); k > 0; k--) {
          var pw = ri(1, 2), ph = ri(1, 2);
          x = ri(rm.x0, rm.x0 + rm.w - pw); y = ri(rm.y0, rm.y0 + rm.h - ph);
          if (x + pw - 1 >= rm.cx - 2 && x <= rm.cx + 2 || y + ph - 1 >= rm.cy - 2 && y <= rm.cy + 2) continue;
          fill(x, y, pw, ph, 2);
        }
      }
      if (rm.kind === 'gen' || rm.kind === 'core') fill(rm.cx - 1, rm.cy - 1, 2, 2, 4);
      if (rm.kind === 'core') { fill(rm.cx - 5, rm.cy - 4, 2, 1, 2); fill(rm.cx + 3, rm.cy - 4, 2, 1, 2); fill(rm.cx - 5, rm.cy + 3, 2, 1, 2); fill(rm.cx + 3, rm.cy + 3, 2, 1, 2); }
      if (rm.kind === 'lift') for (y = rm.cy - 2; y < rm.cy + 2; y++) for (x = rm.cx - 2; x < rm.cx + 2; x++) deco[y * w + x] = 3;
      if (rm.kind !== 'dock') {
        for (k = rm.kind === 'core' ? 5 : ri(1, 3), tries = 0; k > 0 && tries < 60; tries++) {
          x = ri(rm.x0, rm.x0 + rm.w - 1); y = ri(rm.y0, rm.y0 + rm.h - 1);
          if (cell[y * w + x] === 0 && deco[y * w + x] === 0 && abs(x - rm.cx) + abs(y - rm.cy) > 3) { vent(x, y, rm.i); k--; }
        }
      }
      // Emergency lamps on the north and south walls, and a ceiling panel that stays dark until the power is back.
      for (k = 0; k < 2; k++) {
        x = ri(rm.x0 + 1, rm.cx - 3 > rm.x0 ? rm.cx - 3 : rm.x0 + 1);
        if (R() < 0.5) x = rm.cx * 2 - x;
        lamp((x + 0.5) * T, k ? (rm.y0 + rm.h) * T - 5 : rm.y0 * T + 5, R() < 0.5 ? 'beacon' : 'strobe', R() < 0.6 ? RED : AMBER);
      }
      if (rm.kind === 'room' || rm.kind === 'dock' || rm.kind === 'lift') lamp((rm.cx + 0.5) * T + 16, (rm.cy + 0.5) * T, 'panel', [0.55, 0.66, 0.78]);
    });
    W.legs.forEach(function (lg) {
      var long = lg.x1 - lg.x0 > lg.y1 - lg.y0, len = long ? lg.x1 - lg.x0 : lg.y1 - lg.y0, k, x, y;
      if (len >= 6 && R() < 0.4) {
        x = long ? ri(lg.x0 + 2, lg.x1 - 2) : lg.x0 + 1; y = long ? lg.y0 + 1 : ri(lg.y0 + 2, lg.y1 - 2);
        if (cell[y * w + x] === 0 && deco[y * w + x] === 1) vent(x, y, -1);
      }
      for (k = 3; k < len - 2; k += 8) {
        x = long ? lg.x0 + k : lg.x0; y = long ? lg.y0 : lg.y0 + k;
        var wy = long ? y - 1 : y, wx = long ? x : x - 1;
        if (cell[y * w + x] === 0 && W.room[y * w + x] < 0 && cell[wy * w + wx] === 1) {
          lamp(long ? (x + 0.5) * T : x * T + 5, long ? y * T + 5 : (y + 0.5) * T, R() < 0.55 ? 'strobe' : 'beacon', R() < 0.5 ? RED : AMBER);
          if (k % 16 === 3) lamp((x + 1) * T + (long ? 0 : T / 2), (y + 1) * T + (long ? T / 2 : 0), 'panel', [0.55, 0.66, 0.78]);
        }
      }
    });

    attach(W);
    // Vents a squad could never reach (walled in by crates) are left as decoration.
    var reach = W.field([[(W.dock.cx + 0.5) * T, (W.dock.cy + 0.5) * T]], Infinity);
    W.vents = W.vents.filter(function (v) { return reach[v.ty * w + v.tx] < 1e8; });
    return W;
  };

  // The questions the game asks of a world, attached to each one.
  function attach(W) {
    var w = W.w, h = W.h, n = W.n, block = W.block, cell = W.cell;
    var heapI = new Int32Array(n * 9), heapK = new Float32Array(n * 9), ang = new Float64Array(8192), skipM = false;
    function S(x, y) { if (x < 0 || y < 0 || x >= w || y >= h) return 1; var i = y * w + x; return block[i] && !(skipM && cell[i] === 4) ? 1 : 0; }
    W.S = S;
    W.solidAt = function (x, y) { return S(floor(x / T), floor(y / T)); };

    /** How far a ray from (ox, oy) along the unit vector (dx, dy) goes before entering a solid cell, up to far. */
    W.ray = function (ox, oy, dx, dy, far) {
      var x = ox / T, y = oy / T, ix = floor(x), iy = floor(y), sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1;
      var tdx = dx ? abs(1 / dx) : 1e9, tdy = dy ? abs(1 / dy) : 1e9;
      var tx = dx ? (dx > 0 ? ix + 1 - x : x - ix) * tdx : 1e9, ty = dy ? (dy > 0 ? iy + 1 - y : y - iy) * tdy : 1e9, lim = far / T, t;
      for (;;) {
        if (tx < ty) { t = tx; tx += tdx; ix += sx; } else { t = ty; ty += tdy; iy += sy; }
        if (t >= lim) return far;
        if (S(ix, iy)) return t * T;
      }
    };
    W.los = function (ax, ay, bx, by) {
      var dx = bx - ax, dy = by - ay, d = sqrt(dx * dx + dy * dy);
      return d < 1 || W.ray(ax, ay, dx / d, dy / d, d) >= d - 1;
    };

    /** What a light at (ox, oy) can see: a fan of points in angle order, written into out as x, y pairs.
        A half-angle of pi or more is a full circle. Rays are cast at every wall corner in range, a hair
        either side, so shadow edges are exact, and each hit is pushed a little into the wall to light its face. */
    W.vis = function (ox, oy, r, dir, half, out, machine) {
      skipM = !!machine;
      var omni = half >= 3.1, m = 0, i, gx, gy;
      if (omni) for (i = 0; i < 72; i++) ang[m++] = -PI + i * PI / 36;
      else { var steps = max(4, ceil(half / 0.03)); for (i = 0; i <= steps; i++) ang[m++] = -half + i * 2 * half / steps; }
      var x0 = max(0, floor((ox - r) / T)), x1 = min(w, ceil((ox + r) / T)), y0 = max(0, floor((oy - r) / T)), y1 = min(h, ceil((oy + r) / T));
      for (gy = y0; gy <= y1; gy++) for (gx = x0; gx <= x1; gx++) {
        var a = S(gx - 1, gy - 1), b = S(gx, gy - 1), c = S(gx - 1, gy), d = S(gx, gy), s = a + b + c + d;
        if (!(s === 1 || s === 3 || (s === 2 && a === d))) continue;
        var px = gx * T - ox, py = gy * T - oy;
        if (px * px + py * py > r * r) continue;
        var an = atan2(py, px) - dir;
        an -= round(an / 6.283185307) * 6.283185307;
        if (!omni && (an < -half || an > half)) continue;
        if (m < 8190) { ang[m++] = an - 0.0004; ang[m++] = an + 0.0004; }
      }
      var list = ang.subarray(0, m);
      list.sort();
      for (i = 0; i < m; i++) {
        var wa = list[i] + dir, cx = cos(wa), cy = sin(wa), dd = W.ray(ox, oy, cx, cy, r);
        if (dd < r) dd = min(r, dd + 7);
        out[i * 2] = ox + cx * dd; out[i * 2 + 1] = oy + cy * dd;
      }
      skipM = false;
      return m;
    };

    function cost(j, weld) {
      var c = cell[j];
      if (c === 0) return 1;
      if (c === 3) { var dr = W.doors[W.doorAt[j]]; return dr.weld > 0 && !dr.broken ? weld : 1; }
      return Infinity;
    }
    /** Shortest distances, in tiles, from every cell to the nearest of the sources. Welded doors cost weld
        each, so the swarm will go round if it can and claw through if it cannot. */
    W.field = function (srcs, weld, out) {
      var dist = out || new Float32Array(n), hs = 0, k;
      dist.fill(1e9);
      function push(i, key) {
        var p = hs++;
        while (p > 0) { var q = (p - 1) >> 1; if (heapK[q] <= key) break; heapI[p] = heapI[q]; heapK[p] = heapK[q]; p = q; }
        heapI[p] = i; heapK[p] = key;
      }
      for (k = 0; k < srcs.length; k++) {
        var si = floor(srcs[k][1] / T) * w + floor(srcs[k][0] / T);
        if (si >= 0 && si < n && cost(si, weld) < Infinity) { dist[si] = 0; push(si, 0); }
      }
      while (hs > 0) {
        var i = heapI[0], key = heapK[0];
        hs--;
        if (hs > 0) {
          var li = heapI[hs], lk = heapK[hs], p = 0;
          for (;;) {
            var l = p * 2 + 1, rr = l + 1, s = p;
            var sk = lk;
            if (l < hs && heapK[l] < sk) { s = l; sk = heapK[l]; }
            if (rr < hs && heapK[rr] < sk) { s = rr; }
            if (s === p) break;
            heapI[p] = heapI[s]; heapK[p] = heapK[s]; p = s;
          }
          heapI[p] = li; heapK[p] = lk;
        }
        if (key > dist[i]) continue;
        var x = i % w, y = (i / w) | 0;
        for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          var nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          var j = ny * w + nx, cj = cost(j, weld);
          if (cj === Infinity) continue;
          if (dx && dy && (cost(y * w + nx, weld) === Infinity || cost(ny * w + x, weld) === Infinity)) continue;
          var nd = key + cj * (dx && dy ? 1.414 : 1);
          if (nd < dist[j] && hs < heapI.length) { dist[j] = nd; push(j, nd); }
        }
      }
      return dist;
    };
    /** The neighbouring cell one step downhill on a field from where (x, y) stands, or -1 at the bottom. */
    W.step = function (f, x, y) {
      var tx = floor(x / T), ty = floor(y / T), best = f[ty * w + tx], bi = -1;
      for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        var nx = tx + dx, ny = ty + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        if (dx && dy && (f[ty * w + nx] >= 1e8 || f[ny * w + tx] >= 1e8)) continue;
        var j = ny * w + nx;
        if (f[j] < best) { best = f[j]; bi = j; }
      }
      return bi;
    };
    /** Pushes a round body of radius r out of every solid cell it overlaps. */
    W.push = function (e, r) {
      var x0 = floor((e.x - r) / T), x1 = floor((e.x + r) / T), y0 = floor((e.y - r) / T), y1 = floor((e.y + r) / T);
      for (var ty = y0; ty <= y1; ty++) for (var tx = x0; tx <= x1; tx++) {
        if (!S(tx, ty)) continue;
        var nx = max(tx * T, min(e.x, tx * T + T)), ny = max(ty * T, min(e.y, ty * T + T));
        var dx = e.x - nx, dy = e.y - ny, d2 = dx * dx + dy * dy;
        if (d2 >= r * r) continue;
        if (d2 > 1e-6) { var d = sqrt(d2), k = (r - d) / d; e.x += dx * k; e.y += dy * k; }
        else {
          // The centre is inside the cell: leave by the nearest open side.
          var cx = tx * T + T / 2, cy = ty * T + T / 2, ox = e.x - cx, oy = e.y - cy;
          if (abs(ox) > abs(oy) ? !S(tx + (ox > 0 ? 1 : -1), ty) : S(tx, ty + (oy > 0 ? 1 : -1))) e.x = ox > 0 ? tx * T + T + r : tx * T - r;
          else e.y = oy > 0 ? ty * T + T + r : ty * T - r;
        }
      }
    };
    W.setDoor = function (dr, solid) {
      if (dr.solid === solid) return;
      dr.solid = solid;
      for (var k = 0; k < 3; k++) block[dr.tiles[k]] = solid ? 1 : 0;
      W.version++;
    };
    return W;
  }
})(typeof window !== 'undefined' ? (window.HR = window.HR || {}) : (globalThis.HR = globalThis.HR || {}));
