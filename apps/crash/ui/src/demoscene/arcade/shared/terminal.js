// terminal.js — the page a Z-machine story is played on: a status bar, what the story prints, and a line to type on.
// One inscription, named by every story's tree, as the interpreter is (jszm.js, by zzo38, in the public domain). The
// story file is the page's <link id="story">: a data: address when the page is shown from files kept apart, an
// ordinary one on a mirror. The interpreter is a generator that stops only where this page tells it to, at each
// line the story wants typed. SAVE and RESTORE keep one position, in memory, until the page is closed.

(function () {
  'use strict';
  var out = document.getElementById('out'), box = document.getElementById('say');
  var place = document.getElementById('place'), tally = document.getElementById('tally');

  function story() {
    var href = document.getElementById('story').getAttribute('href');
    if (href.slice(0, 5) !== 'data:') return fetch(href).then(function (r) { return r.arrayBuffer(); }).then(function (b) { return new Uint8Array(b); });
    var text = atob(href.slice(href.indexOf(',') + 1)), bytes = new Uint8Array(text.length);
    for (var i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
    return Promise.resolve(bytes);
  }

  story().then(function (bytes) {
    var game = new JSZM(bytes), waiting = '', kept = null;
    function show() {
      if (waiting) out.append(waiting);
      waiting = '';
      out.scrollTop = out.scrollHeight;
    }
    game.print = function* (text) { waiting += text; };
    game.read = function* () { show(); return yield 'line'; };
    game.updateStatusLine = function* (text, a, b) {
      place.textContent = text;
      tally.textContent = game.statusType ? 'Time: ' + a + ':' + (b < 10 ? '0' : '') + b : 'Score: ' + a + '    Moves: ' + b;
    };
    game.save = function* (state) { kept = new Uint8Array(state); return true; };
    game.restore = function* () { return kept; };

    var run = game.run(), at = run.next();
    function settle() {
      show();
      if (!at.done) return;
      box.disabled = true;
      out.append('\n[The story has ended. Open the page again to start over.]\n');
    }
    settle();
    // Return sends the line. It isn't a form: a page shown in a sandbox may not submit one.
    box.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' || at.done) return;
      e.preventDefault();
      var typed = document.createElement('b');
      typed.textContent = box.value + '\n';
      out.append(typed);
      at = run.next(box.value);
      box.value = '';
      settle();
    });
    document.addEventListener('click', function (e) { if (!e.target.closest('a, aside')) box.focus(); });
    box.focus();
  }, function () {
    out.textContent = 'The story file could not be read.';
  });
})();
