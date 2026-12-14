// LONGEST CHAIN, by Fork Choice: a chain that grows by a block for every transaction it reaches. Run into the wall,
// or into the chain itself, and it forks: the game ends at that height. Until a key is pressed it plays itself.
//
//   arrows: turn      (W, A, S and D work too)

(function () {
  var ROWS = 17, CELL = 0.1, TOP = 0.8;
  var GREEN = [0.3, 1, 0.45], MOSS = [0.1, 0.4, 0.18], WHITE = [1.3, 1.3, 1.3], GOLD = [1.2, 0.8, 0.2], RED = [1, 0.25, 0.2];
  var SQUARE = [-1, -1, 1, -1, 1, 1, -1, 1], DIAMOND = [0, -1, 1, 0, 0, 1, -1, 0];
  var DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  var KEYS = [['ArrowRight', 'KeyD'], ['ArrowUp', 'KeyW'], ['ArrowLeft', 'KeyA'], ['ArrowDown', 'KeyS']];
  var cols = 0, chain, dir, turns, food, wait, t = 0, demo = true, dead = 0, best = 0, flash = 0;

  function taken(x, y, upTo) {
    for (var i = 0; i < upTo; i++) if (chain[i].x === x && chain[i].y === y) return true;
    return false;
  }
  function free(x, y) { return x >= 0 && y >= 0 && x < cols && y < ROWS && !taken(x, y, chain.length - 1); }
  function feed() {
    do food = { x: Math.floor(Math.random() * cols), y: Math.floor(Math.random() * ROWS) }; while (taken(food.x, food.y, chain.length));
  }
  function begin(self) {
    demo = self; dead = 0; dir = 0; turns = []; wait = 0; chain = [];
    for (var i = 0; i < 4; i++) chain.push({ x: 6 - i, y: Math.floor(ROWS / 2) });
    feed();
  }
  /** How many cells can be reached from (x, y): the room a move leaves. */
  function room(x, y) {
    var seen = {}, queue = [[x, y]], count = 0;
    seen[x + ',' + y] = true;
    while (queue.length && count < chain.length + 12) {
      var at = queue.pop();
      count++;
      for (var d = 0; d < 4; d++) {
        var nx = at[0] + DIRS[d][0], ny = at[1] + DIRS[d][1], key = nx + ',' + ny;
        if (!seen[key] && free(nx, ny)) { seen[key] = true; queue.push([nx, ny]); }
      }
    }
    return count;
  }
  /** Its own play: towards the transaction, by a move that leaves it room. */
  function think() {
    var head = chain[0], pick = dir, low = 1e9;
    for (var d = 0; d < 4; d++) {
      if (d === (dir + 2) % 4) continue;
      var nx = head.x + DIRS[d][0], ny = head.y + DIRS[d][1];
      if (!free(nx, ny)) continue;
      var cost = Math.abs(food.x - nx) + Math.abs(food.y - ny) + (room(nx, ny) < chain.length + 12 ? 500 : 0);
      if (cost < low) { low = cost; pick = d; }
    }
    return pick;
  }
  function step() {
    if (demo) dir = think();
    else if (turns.length) dir = turns.shift();
    var head = { x: chain[0].x + DIRS[dir][0], y: chain[0].y + DIRS[dir][1] };
    if (!free(head.x, head.y)) { dead = demo ? 1.6 : 3.5; return; }
    chain.unshift(head);
    if (head.x === food.x && head.y === food.y) {
      flash = 0.25;
      if (!demo) best = Math.max(best, chain.length);
      feed();
    } else chain.pop();
  }

  function frame(v, dt) {
    dt = Math.min(dt, 0.05);
    t += dt;
    var fit = Math.floor((2 * v.aspect - 0.2) / CELL);
    if (fit !== cols) { cols = fit; begin(true); }
    if (demo && v.tap()) begin(false);
    if (!demo && !dead) {
      for (var d = 0; d < 4; d++) {
        var last = turns.length ? turns[turns.length - 1] : dir;
        if ((v.tap(KEYS[d][0]) || v.tap(KEYS[d][1])) && d !== last && d !== (last + 2) % 4 && turns.length < 2) turns.push(d);
      }
    }
    if (dead > 0) {
      dead -= dt;
      if (dead <= 0) begin(true);
    } else {
      wait -= dt;
      if (wait <= 0) { wait += Math.max(0.055, 0.12 - chain.length * 0.0012); step(); }
    }
    flash -= dt;

    // the picture
    var left = -cols * CELL / 2, bottom = TOP - ROWS * CELL;
    function px(x) { return left + (x + 0.5) * CELL; }
    function py(y) { return bottom + (y + 0.5) * CELL; }
    v.poly([left, bottom, -left, bottom, -left, TOP, left, TOP], 0, 0, 0, 1, MOSS);
    for (var i = chain.length - 1; i >= 0; i--) {
      var b = chain[i], c = dead ? RED : i ? GREEN : WHITE;
      v.poly(SQUARE, px(b.x), py(b.y), 0, CELL * 0.34, c);
      // each block holds on to the one before it
      if (i < chain.length - 1) {
        var p = chain[i + 1], mx = (px(b.x) + px(p.x)) / 2, my = (py(b.y) + py(p.y)) / 2;
        var hx = (px(p.x) - px(b.x)) * 0.16, hy = (py(p.y) - py(b.y)) * 0.16;
        v.line(mx - hx, my - hy, mx + hx, my + hy, dead ? RED : MOSS);
      }
    }
    if (flash > 0) v.poly(SQUARE, px(chain[0].x), py(chain[0].y), 0, CELL * (0.34 + (0.25 - flash) * 3), GOLD);
    v.poly(DIAMOND, px(food.x), py(food.y), t * 2, CELL * 0.3, GOLD);
    v.dot(px(food.x), py(food.y), GOLD, 0.004);

    v.text('HEIGHT ' + chain.length, left, 0.86, 0.06, GREEN);
    if (best) v.text('BEST ' + best, -left, 0.87, 0.04, MOSS, 1);
    if (dead > 0 && !demo) {
      v.text('FORKED', 0, 0.02, 0.17, RED, 0.5, 0.004);
      v.text('ORPHANED AT HEIGHT ' + chain.length, 0, -0.14, 0.05, RED, 0.5);
    }
    if (demo) {
      v.text('LONGEST CHAIN', 0, 0.3, 0.16, MOSS, 0.5, 0.004);
      if (Math.floor(t * 1.6) % 2) v.text('PRESS ANY KEY', 0, -0.5, 0.055, GREEN, 0.5);
      v.text('ARROWS TURN THE CHAIN', 0, -0.64, 0.032, MOSS, 0.5);
    }
  }

  NoshiGPU.vector({ title: 'Longest Chain by Fork Choice', persist: 0.55, frame: frame });
})();
