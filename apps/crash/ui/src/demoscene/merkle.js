// MERKLE, by Root and Branch: eight files, hashed two by two until one hash is left: the root, which stands for the
// whole site. Then a file changes, and only the four hashes above it do; the rest are as they were. The hashes are
// real (SHA-256 twice, from noshi-hash.js), and shown by their first eight digits.

(function () {
  var FILES = ['INDEX.HTML', 'STYLE.CSS', 'APP.JS', 'LOGO.SVG', 'FONT.WOFF2', 'POSTS.JSON', 'ABOUT.HTML', 'ICON.PNG'];
  var GREEN = [0.3, 1, 0.5], MOSS = [0.1, 0.36, 0.17], HOT = [1.3, 0.5, 0.12], EMBER = [0.5, 0.18, 0.04], GREY = [0.42, 0.42, 0.42];
  var HEX = '0123456789ABCDEF', CYCLE = 20, CHANGES = [7.5, 13.2];
  var versions = [1, 1, 1, 1, 1, 1, 1, 1], nodes = null, t = 0, done = 0, said = 'EIGHT FILES. ONE ROOT.';

  function y(level) { return -0.56 + level * 0.4; }

  /** The tree's hashes, leaves first, each by its first eight digits. */
  function sums() {
    var row = FILES.map(function (file, i) { return NoshiHash.twice(NoshiHash.text(file + ' ' + versions[i])); });
    var all = [row];
    while (row.length > 1) {
      var above = [];
      for (var i = 0; i < row.length; i += 2) {
        var pair = new Uint8Array(64);
        pair.set(row[i]);
        pair.set(row[i + 1], 32);
        above.push(NoshiHash.twice(pair));
      }
      all.push(row = above);
    }
    return all.map(function (r) { return r.map(function (h) { return NoshiHash.hex(h).slice(0, 8).toUpperCase(); }); });
  }
  function begin() {
    var first = [0, 2.4, 4.0, 5.4], apart = [0.25, 0.3, 0.4, 0];
    t = 0; done = 0; said = 'EIGHT FILES. ONE ROOT.';
    nodes = sums().map(function (row, level) {
      return row.map(function (sum, i) { return { sum: sum, was: null, born: first[level] + apart[level] * i, hot: false }; });
    });
  }
  /** One file is inscribed again: its hash changes, and the three above it, one after another. */
  function change() {
    var leaf = Math.floor(Math.random() * 8);
    versions[leaf]++;
    var now = sums();
    nodes.forEach(function (row, level) {
      row.forEach(function (node, i) {
        node.hot = i === leaf >> level;
        if (node.hot) { node.was = node.sum; node.sum = now[level][i]; node.born = t + 0.75 * level; }
      });
    });
    said = FILES[leaf] + ' CHANGES. FOUR HASHES CHANGE. FOUR PROVE IT.';
  }

  NoshiGPU.vector({
    title: 'Merkle by Root and Branch', persist: 0.5,
    frame: function (v, dt) {
      if (!nodes) begin();
      t += Math.min(dt, 0.05);
      if (t > CYCLE) begin();
      if (done < CHANGES.length && t > CHANGES[done]) { done++; change(); }
      var wide = Math.min(v.aspect - 0.12, 1.55);
      function x(level, i) { return wide * (-1 + (2 * i + 1) / (8 >> level)); }

      nodes.forEach(function (row, level) {
        row.forEach(function (node, i) {
          var age = t - node.born, cx = x(level, i), cy = y(level);
          // the two lines up into it: drawn as it's worked out
          if (level) {
            var reach = Math.max(0, Math.min(1, (age + 0.35) / 0.35));
            for (var side = 0; side < 2; side++) {
              var child = nodes[level - 1][i * 2 + side], fx = x(level - 1, i * 2 + side), fy = y(level - 1) + 0.06;
              if (node.was) v.line(fx, fy, cx, cy - 0.03, MOSS, 0.002);
              if (reach > 0 && !(node.was && !child.hot)) {
                v.line(fx, fy, fx + (cx - fx) * reach, fy + (cy - 0.03 - fy) * reach, node.hot && child.hot ? EMBER : MOSS, 0.002);
              }
            }
          }
          var shown = age >= 0 ? node.sum : node.was;
          if (!shown) return;
          // its digits spin, then settle from the left
          var text = '';
          for (var k = 0; k < 8; k++) text += age >= 0 && age < 0.1 + 0.07 * k ? HEX[Math.floor(Math.random() * 16)] : shown[k];
          var size = level === 3 ? 0.062 : 0.034;
          v.text(text, cx, cy, size, node.hot && age >= 0 ? HOT : GREEN, 0.5, level === 3 ? 0.0034 : 0.0024);
          if (!level) v.text(FILES[i], cx, cy - 0.075, 0.021, node.hot ? EMBER : GREY, 0.5, 0.002);
        });
      });
      if (t > nodes[3][0].born) v.text('ROOT', 0, y(3) + 0.12, 0.03, GREY, 0.5);
      v.text(said, 0, -0.86, 0.036, done ? HOT : GREEN, 0.5);
    },
  });
})();
