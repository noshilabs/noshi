// hollowrelay/audio.js — every sound in the game, made with WebAudio as it is needed: no recordings.
// A rifle round is a crack of band-passed noise over a falling thump; the tracker is a glassy ping with
// a quieter return a beat later, higher as the nearest contact closes; a creature's screech is a sawtooth
// shaken by a fast oscillator through a narrow filter. Under it all the station hums and breathes, and
// during the restart a two-note alarm keeps time. Nothing starts until the first key or click.

(function (HR) {
  var min = Math.min, max = Math.max, random = Math.random;
  var A = HR.audio = { ready: false, muted: false };
  var ctx, out, noise, last = {}, alarmT = 0;

  A.init = function () {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; }
    var comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18; comp.ratio.value = 5;
    out = ctx.createGain(); out.gain.value = A.muted ? 0 : 0.7;
    out.connect(comp); comp.connect(ctx.destination);
    noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    var d = noise.getChannelData(0);
    for (var i = 0; i < d.length; i++) d[i] = random() * 2 - 1;
    hum();
    A.ready = true;
  };
  A.mute = function () {
    A.muted = !A.muted;
    if (out) out.gain.setTargetAtTime(A.muted ? 0 : 0.7, ctx.currentTime, 0.04);
  };
  A.pause = function (on) { if (ctx) { if (on) ctx.suspend(); else ctx.resume(); } };

  function dest(pan) {
    if (!pan || !ctx.createStereoPanner) return out;
    var p = ctx.createStereoPanner();
    p.pan.value = max(-1, min(1, pan));
    p.connect(out);
    return p;
  }
  function env(g, t, a, d, peak) {
    peak = max(peak, 0.0002);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  }
  function nz(t, dur, type, f, q, peak, pan, f2) {
    var s = ctx.createBufferSource(), fl = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noise; fl.type = type; fl.Q.value = q;
    fl.frequency.setValueAtTime(f, t);
    if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t + dur);
    env(g, t, 0.003, dur, peak);
    s.connect(fl); fl.connect(g); g.connect(dest(pan));
    s.start(t, random() * 1.5, dur + 0.05);
  }
  function tone(t, type, f, f2, dur, peak, pan, a) {
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    if (f2 !== f) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
    env(g, t, a || 0.004, dur, peak);
    o.connect(g); g.connect(dest(pan));
    o.start(t); o.stop(t + (a || 0.004) + dur + 0.05);
    return o;
  }
  /** The station: a low mains hum, its octave, and moving air through the ducts that swells and falls. */
  function hum() {
    var t = ctx.currentTime, g = ctx.createGain(), lp = ctx.createBiquadFilter();
    g.gain.value = 0.05; lp.type = 'lowpass'; lp.frequency.value = 220;
    [[47, 'sine', 1], [94.3, 'triangle', 0.3], [141, 'sine', 0.12]].forEach(function (h) {
      var o = ctx.createOscillator(), og = ctx.createGain();
      o.type = h[1]; o.frequency.value = h[0]; og.gain.value = h[2];
      o.connect(og); og.connect(lp); o.start(t);
    });
    lp.connect(g); g.connect(out);
    var s = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), ag = ctx.createGain(), lfo = ctx.createOscillator(), lg = ctx.createGain();
    s.buffer = noise; s.loop = true; bp.type = 'bandpass'; bp.frequency.value = 380; bp.Q.value = 0.6;
    ag.gain.value = 0.035; lfo.frequency.value = 0.07; lg.gain.value = 0.025;
    lfo.connect(lg); lg.connect(ag.gain);
    s.connect(bp); bp.connect(ag); ag.connect(out);
    s.start(t); lfo.start(t);
  }
  function screech(t, pan, v, s) {
    var o = ctx.createOscillator(), m = ctx.createOscillator(), mg = ctx.createGain(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    var base = (1250 + random() * 600) / s, dur = 0.3 + random() * 0.2;
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(base, t);
    o.frequency.exponentialRampToValueAtTime(base * (0.4 + random() * 0.2), t + dur);
    m.frequency.value = 30 + random() * 40; mg.gain.value = base * 0.4;
    m.connect(mg); mg.connect(o.frequency);
    f.type = 'bandpass'; f.frequency.value = 2100 / s; f.Q.value = 2.5;
    env(g, t, 0.02, dur, 0.15 * v);
    o.connect(f); f.connect(g); g.connect(dest(pan));
    o.start(t); m.start(t); o.stop(t + dur + 0.1); m.stop(t + dur + 0.1);
    nz(t, dur * 0.7, 'highpass', 3200, 0.7, 0.07 * v, pan);
  }

  /** Plays the named sound. pan is -1 to 1, v a loudness from distance, a a detail some sounds use. */
  A.play = function (name, pan, v, a) {
    if (!A.ready || A.muted || v < 0.02) return;
    var t = ctx.currentTime, r = random();
    if ({ tink: 0.05, hiss: 0.15, scrape: 0.12, weld: 0.028, hurt: 0.08, die: 0.03, door: 0.1 }[name] > t - (last[name] || 0)) return;
    last[name] = t;
    switch (name) {
      case 'shot':
        nz(t, 0.055, 'bandpass', 1500 + r * 500, 0.8, 0.5 * v, pan);
        nz(t, 0.14, 'lowpass', 800, 0.5, 0.42 * v, pan, 180);
        tone(t, 'sine', 150, 46, 0.1, 0.65 * v, pan);
        tone(t, 'square', 2600, 1400, 0.012, 0.035 * v, pan);
        break;
      case 'turret':
        nz(t, 0.04, 'bandpass', 3200, 1, 0.3 * v, pan);
        tone(t, 'triangle', 320, 120, 0.05, 0.22 * v, pan);
        break;
      case 'ping':
        var f = 520 + 780 * a;
        tone(t, 'sine', f, f, 0.24, 0.11, 0, 0.002);
        tone(t, 'sine', f * 1.5, f * 1.5, 0.08, 0.035, 0, 0.002);
        tone(t + 0.17, 'sine', f * 0.996, f * 0.996, 0.2, 0.03, 0, 0.002);
        break;
      case 'tick': tone(t, 'sine', 230, 210, 0.03, 0.025); break;
      case 'screech': screech(t, pan, v, a || 1); break;
      case 'die':
        nz(t, 0.18, 'lowpass', 1100, 1, 0.35 * v, pan, 240);
        tone(t, 'sawtooth', 340 / (1 + (a || 0)), 70, 0.22, 0.1 * v, pan);
        nz(t + 0.02, 0.05, 'bandpass', 600, 3, 0.2 * v, pan);
        break;
      case 'hurt':
        tone(t, 'sine', 110, 40, 0.25, 0.45 * v, pan);
        nz(t, 0.12, 'lowpass', 500, 0.7, 0.3 * v, pan);
        break;
      case 'radio':
        nz(t, 0.05, 'bandpass', 2400, 2, 0.05, pan);
        tone(t + 0.01, 'square', 1250, 1250, 0.025, 0.02, pan);
        break;
      case 'door':
        nz(t, 0.35, 'bandpass', 300, 1.5, 0.12 * v, pan, 900);
        tone(t + 0.32, 'sine', 90, 60, 0.08, 0.14 * v, pan);
        break;
      case 'grate':
        for (var i = 0; i < 7; i++) nz(t + i * 0.055 + random() * 0.02, 0.035, 'bandpass', 700 + random() * 700, 4, 0.2 * v, pan);
        screech(t + 0.3, pan, v * 0.6, 1.2);
        break;
      case 'spit':
        nz(t, 0.15, 'bandpass', 900, 3, 0.2 * v, pan, 300);
        tone(t, 'sine', 200, 520, 0.1, 0.07 * v, pan);
        break;
      case 'splash': nz(t, 0.25, 'lowpass', 1500, 0.7, 0.2 * v, pan, 300); break;
      case 'hiss': nz(t, 0.3, 'highpass', 5000, 0.5, 0.05 * v, pan); break;
      case 'tink': tone(t, 'sine', 3800 + r * 1400, 3800 + r * 1400, 0.04, 0.02 * v, pan); break;
      case 'vent': nz(t, a ? 1.6 : 0.9, 'highpass', 1800, 0.5, 0.12 * v, pan, 6000); break;
      case 'power':
        tone(t, 'sawtooth', 30, 110, 1.8, 0.08, 0, 0.6);
        nz(t, 1.5, 'lowpass', 200, 0.5, 0.2, 0, 1400);
        break;
      case 'online': [220, 277, 330, 440].forEach(function (h, k) { tone(t + k * 0.12, 'sine', h, h, 1.1, 0.05, 0, 0.05); }); break;
      case 'alarm': tone(t, 'square', 520, 520, 0.6, 0.04); break;
      case 'win': [330, 415, 494].forEach(function (h, k) { tone(t + k * 0.25, 'triangle', h, h, 1.4, 0.06, 0, 0.08); }); break;
      case 'lose': tone(t, 'sine', 220, 50, 1.8, 0.14); nz(t, 1.2, 'lowpass', 600, 0.5, 0.15, 0, 90); break;
      case 'breach':
        nz(t, 0.5, 'lowpass', 900, 0.5, 0.6 * v, pan, 120);
        tone(t, 'sine', 70, 30, 0.5, 0.5 * v, pan);
        tone(t, 'triangle', 540, 500, 0.4, 0.07 * v, pan);
        break;
      case 'scrape': nz(t, 0.2, 'bandpass', 2600 + r * 900, 6, 0.06 * v, pan); break;
      case 'weld': nz(t, 0.03, 'highpass', 4000 + r * 3000, 0.7, 0.04 + r * 0.07, pan); break;
      case 'welded': tone(t, 'sine', 880, 880, 0.15, 0.04, pan); nz(t, 0.3, 'highpass', 3000, 0.5, 0.08, pan, 8000); break;
      case 'deploy': tone(t, 'square', 600, 900, 0.06, 0.03, pan); tone(t + 0.08, 'square', 900, 1200, 0.06, 0.03, pan); break;
      case 'deny': tone(t, 'square', 180, 170, 0.12, 0.04); break;
      case 'chitter':
        for (i = 0; i < 4; i++) nz(t + i * 0.04, 0.025, 'bandpass', 2500 + random() * 1500, 5, 0.04 * v, pan);
        break;
    }
  };
  /** Keeps the alarm going during the restart and the run for the lift. */
  A.update = function (dt, alarm) {
    if (!A.ready || A.muted) return;
    alarmT -= dt;
    if (alarm && alarmT <= 0) {
      alarmT = 1.3;
      var t = ctx.currentTime;
      tone(t, 'square', 620, 620, 0.42, 0.028, -0.2, 0.03);
      tone(t + 0.6, 'square', 466, 466, 0.42, 0.028, 0.2, 0.03);
    }
  };
})(window.HR = window.HR || {});
