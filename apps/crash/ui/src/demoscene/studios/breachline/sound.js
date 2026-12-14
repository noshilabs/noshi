// breachline/sound.js — every sound in the game, made on the spot with WebAudio from noise and a few oscillators;
// there are no recordings. Nothing starts until the player's first click or key, as browsers require. Sounds in the
// world are quieter with distance and placed left or right of the listener; everything passes through a short
// hangar reverb (noise dying away, used as an impulse) and a compressor. Under it all run the room's low tone and the
// drones' hum, which swells as they come near.

(function () {
  'use strict';
  var BL = window.BL, ctx = null, master = null, send = null, noise = null, hum = null, muted = false, VOL = 0.7;
  var L = { x: 0, y: 0, z: 0, rx: 1, rz: 0 };
  // a sound is its volume, its reverb send, then layers: noise ('n') through a filter swept from one frequency to
  // another, or an oscillator ('t') swept the same way, as [kind, delay, length, filter or wave, from, to, Q, peak, attack]
  var BANK = {
    shot: [1, 0.5, ['n', 0, 0.06, 'highpass', 3200, 1600, 0.7, 0.55], ['n', 0, 0.24, 'lowpass', 2600, 220, 0.9, 0.7], ['t', 0, 0.13, 'sine', 150, 44, 0, 1], ['t', 0, 0.025, 'square', 1900, 700, 0, 0.05]],
    dry: [0.6, 0.1, ['t', 0, 0.02, 'square', 2400, 1800, 0, 0.08], ['n', 0, 0.03, 'bandpass', 3000, 2600, 5, 0.25]],
    magOut: [0.7, 0.15, ['n', 0, 0.05, 'bandpass', 1800, 1200, 6, 0.5], ['t', 0.02, 0.06, 'triangle', 420, 260, 0, 0.18]],
    magIn: [0.7, 0.15, ['n', 0, 0.035, 'bandpass', 2400, 2000, 8, 0.6], ['n', 0.07, 0.05, 'bandpass', 1600, 1300, 6, 0.55], ['t', 0.07, 0.08, 'triangle', 300, 180, 0, 0.25]],
    bolt: [0.7, 0.15, ['n', 0, 0.04, 'bandpass', 2800, 2200, 4, 0.5], ['n', 0.09, 0.06, 'bandpass', 2000, 1500, 4, 0.6], ['t', 0.09, 0.05, 'square', 900, 400, 0, 0.06]],
    step: [0.25, 0.08, ['n', 0, 0.09, 'lowpass', 520, 120, 1, 0.8], ['t', 0, 0.05, 'sine', 120, 70, 0, 0.3]],
    land: [0.5, 0.15, ['n', 0, 0.16, 'lowpass', 700, 90, 1, 0.8], ['t', 0, 0.1, 'sine', 95, 45, 0, 0.6]],
    jump: [0.15, 0.05, ['n', 0, 0.08, 'lowpass', 900, 300, 1, 0.6]],
    zap: [0.6, 0.4, ['t', 0, 0.2, 'sawtooth', 1400, 160, 0, 0.22], ['t', 0, 0.12, 'sine', 2200, 600, 0, 0.2], ['n', 0, 0.1, 'bandpass', 4000, 1500, 2, 0.2]],
    charge: [0.3, 0.3, ['t', 0, 0.8, 'sine', 260, 1500, 0, 0.22, 0.65], ['t', 0, 0.8, 'triangle', 131, 760, 0, 0.08, 0.65]],
    whiz: [0.7, 0.1, ['n', 0, 0.26, 'bandpass', 900, 3600, 5, 0.6, 0.09], ['t', 0, 0.24, 'sine', 640, 300, 0, 0.08, 0.06]],
    boltHit: [0.55, 0.4, ['n', 0, 0.18, 'lowpass', 2400, 300, 1, 0.7], ['t', 0, 0.12, 'sine', 200, 60, 0, 0.3]],
    ric: [0.35, 0.3, ['n', 0, 0.04, 'bandpass', 5000, 3000, 6, 0.5]],
    ping: [0.35, 0.3, ['n', 0, 0.04, 'bandpass', 5000, 3000, 6, 0.5], ['t', 0, 0.14, 'sine', 3400, 1700, 0, 0.07]],
    hit: [0.4, 0, ['t', 0, 0.04, 'sine', 2100, 1900, 0, 0.25], ['n', 0, 0.02, 'highpass', 6000, 5000, 1, 0.1]],
    kill: [0.45, 0.1, ['t', 0, 0.06, 'sine', 1500, 1450, 0, 0.25], ['t', 0.06, 0.12, 'sine', 2250, 2200, 0, 0.25]],
    boom: [1.1, 0.6, ['n', 0, 1.4, 'lowpass', 4200, 100, 0.8, 1, 0.005], ['t', 0, 0.9, 'sine', 82, 26, 0, 1], ['n', 0.06, 0.5, 'bandpass', 1300, 300, 1, 0.4],
      ['n', 0.14, 0.04, 'bandpass', 3200, 2400, 3, 0.25], ['n', 0.29, 0.04, 'bandpass', 2800, 2200, 3, 0.2], ['n', 0.47, 0.05, 'bandpass', 3000, 2000, 3, 0.15]],
    hurt: [0.8, 0.2, ['n', 0, 0.25, 'lowpass', 1200, 200, 1, 0.8], ['t', 0, 0.18, 'sine', 110, 45, 0, 0.6]],
    down: [0.6, 0.5, ['t', 0, 1.6, 'sine', 220, 40, 0, 0.5], ['n', 0, 1.6, 'lowpass', 900, 60, 1, 0.6]],
    wave: [0.4, 0.6, ['t', 0, 2.6, 'triangle', 55, 55, 0, 0.4, 1], ['t', 0, 2.6, 'triangle', 82.6, 82.4, 0, 0.3, 1], ['t', 0, 2.6, 'sawtooth', 110.3, 110, 0, 0.06, 1.2]],
  };

  function init() {
    if (ctx) { if (ctx.state !== 'running') ctx.resume(); return; }
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try { ctx = new AC(); } catch (e) { ctx = null; return; }
    var comp = ctx.createDynamicsCompressor(), sr = ctx.sampleRate, i;
    comp.threshold.value = -16; comp.knee.value = 10; comp.ratio.value = 5; comp.attack.value = 0.002; comp.release.value = 0.2;
    master = ctx.createGain(); master.gain.value = muted ? 0 : VOL; master.connect(comp); comp.connect(ctx.destination);
    noise = ctx.createBuffer(1, sr * 2, sr);
    var d = noise.getChannelData(0);
    for (i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // the hangar: 2.4 seconds of noise dying away
    var n = Math.floor(sr * 2.4), ir = ctx.createBuffer(2, n, sr), verb = ctx.createConvolver(), wet = ctx.createGain();
    for (var c = 0; c < 2; c++) { var ch = ir.getChannelData(c); for (i = 0; i < n; i++) ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3.2) * Math.min(1, i / 200); }
    verb.buffer = ir; wet.gain.value = 0.3; send = ctx.createGain();
    send.connect(verb); verb.connect(wet); wet.connect(master);
    // the room's tone, and the hum: two detuned saws and an octave, through a filter the rotors' beat wobbles
    var room = src(), rf = filter('lowpass', 160, 1), rg = gain(0.06);
    room.connect(rf); rf.connect(rg); rg.connect(master); room.start();
    var g = gain(0), f = filter('lowpass', 520, 4), a = osc('sawtooth', 74), b = osc('sawtooth', 74.8), o = osc('sine', 148), og = gain(0.6), lfo = osc('sine', 5.5), lg = gain(120);
    lfo.connect(lg); lg.connect(f.frequency); a.connect(f); b.connect(f); o.connect(og); og.connect(f); f.connect(g);
    var p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (p) { g.connect(p); p.connect(master); } else g.connect(master);
    [a, b, o, lfo].forEach(function (x) { x.start(); });
    hum = { g: g, p: p, a: a, b: b };
  }
  function gain(v) { var g = ctx.createGain(); g.gain.value = v; return g; }
  function filter(type, f, q) { var x = ctx.createBiquadFilter(); x.type = type; x.frequency.value = f; x.Q.value = q; return x; }
  function osc(type, f) { var o = ctx.createOscillator(); o.type = type; o.frequency.value = f; return o; }
  function src() { var s = ctx.createBufferSource(); s.buffer = noise; s.loop = true; return s; }

  /** A way into the mix for one sound at pos (at the listener, if none): its gain node. */
  function voice(pos, vol, wet) {
    var g = gain(vol), d = 0, pan = 0, out = g;
    if (pos) {
      var dx = pos.x - L.x, dy = pos.y - L.y, dz = pos.z - L.z;
      d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      g.gain.value = vol / (1 + d * d * 0.01);
      pan = (dx * L.rx + dz * L.rz) / (d + 0.5);
    }
    if (ctx.createStereoPanner) { out = ctx.createStereoPanner(); out.pan.value = Math.max(-1, Math.min(1, pan * 0.85)); g.connect(out); }
    var s = gain(wet + Math.min(0.5, d * 0.02));
    out.connect(master); out.connect(s); s.connect(send);
    return g;
  }
  function layer(dest, t, l, r) {
    t += l[1];
    var g = ctx.createGain(), end = t + l[2], s, freq;
    if (l[0] === 'n') { s = src(); var f = filter(l[3], l[4] * r, l[6]); s.connect(f); f.connect(g); freq = f.frequency; s.start(t, Math.random() * 1.8); }
    else { s = osc(l[3], l[4] * r); s.connect(g); freq = s.frequency; s.start(t); }
    freq.setValueAtTime(l[4] * r, t); freq.exponentialRampToValueAtTime(Math.max(20, l[5] * r), end);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(l[7], t + (l[8] || 0.002)); g.gain.exponentialRampToValueAtTime(0.0001, end);
    g.connect(dest);
    s.stop(end + 0.05);
  }

  BL.sound = {
    init: init,
    /** Plays a sound from the bank, at pos if given, its volume times `scale`. */
    play: function (name, pos, scale) {
      if (!ctx) return;
      var s = BANK[name], v = voice(pos, s[0] * (scale || 1), s[1]), t = ctx.currentTime, r = name === 'shot' ? 0.94 + Math.random() * 0.12 : 1;
      for (var i = 2; i < s.length; i++) layer(v, t, s[i], r);
    },
    /** Mutes or unmutes; true if now muted. */
    toggle: function () { muted = !muted; if (master) master.gain.setTargetAtTime(muted ? 0 : VOL, ctx.currentTime, 0.02); return muted; },
    pause: function (on) { if (ctx) { if (on) ctx.suspend(); else ctx.resume(); } },
    /** Where the listener is and which way is right. */
    listen: function (pos, right) { L.x = pos.x; L.y = pos.y; L.z = pos.z; L.rx = right.x; L.rz = right.z; },
    /** The drones' hum: level 0–1, pan −1–1, pitch as a ratio. */
    hum: function (level, pan, pitch) {
      if (!hum) return;
      var t = ctx.currentTime;
      hum.g.gain.setTargetAtTime(level * 0.14, t, 0.15);
      if (hum.p) hum.p.pan.setTargetAtTime(pan * 0.7, t, 0.15);
      hum.a.frequency.setTargetAtTime(74 * pitch, t, 0.3); hum.b.frequency.setTargetAtTime(74.8 * pitch, t, 0.3);
    },
  };
})();
