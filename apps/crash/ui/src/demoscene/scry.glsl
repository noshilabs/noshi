// THE BLACK MIRROR, by the Order of the Glass: an obsidian mirror, a candle under it, and smoke moving in the glass.
// Every twelve seconds something forms in the smoke, holds, and goes: an eye, the star in its circle, and the
// squared circle the alchemists drew for the stone. The rim is lit by the one flame, and the flame shows again low
// in the glass.

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float sum = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { sum += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; }
  return sum;
}
float seg(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}

// The three figures: how far p is from their lines
float eye(vec2 p) {
  float lid = max(abs(length(vec2(p.x, abs(p.y) + 0.28)) - 0.46), abs(p.x) - 0.365);
  return min(lid, min(abs(length(p) - 0.13), length(p) - 0.05));
}
float star(vec2 p) {
  float d = abs(length(p) - 0.36);
  for (int i = 0; i < 5; i++) {
    float a = 1.5708 + 1.25664 * float(i), b = a + 2.51327;
    d = min(d, seg(p, 0.36 * vec2(cos(a), sin(a)), 0.36 * vec2(cos(b), sin(b))));
  }
  return d;
}
float stone(vec2 p) {
  p.y += 0.03;
  vec2 q = abs(p);
  float d = min(abs(length(p) - 0.12), abs(max(q.x, q.y) - 0.12));
  d = min(d, seg(p, vec2(-0.2585, -0.12), vec2(0.2585, -0.12)));
  d = min(d, seg(vec2(q.x, p.y), vec2(0.2585, -0.12), vec2(0.0, 0.328)));
  return min(d, abs(length(p - vec2(0.0, 0.0293)) - 0.2985));
}

void mainImage(out vec4 o, in vec2 fc) {
  vec2 uv = (2.0 * fc - iResolution.xy) / iResolution.y;
  float t = iTime;
  const float R = 0.62;
  vec2 p = uv - vec2(0.0, 0.14);
  vec2 w = uv - vec2(0.0, -0.74);
  float r = length(p);
  float flick = 0.86 + 0.09 * sin(t * 11.0) * sin(t * 7.3) + 0.1 * (noise(vec2(t * 6.0, 3.0)) - 0.5);
  vec3 col = vec3(0.0);

  if (r < R) {
    // the glass: smoke, folded through itself, rising
    vec2 q = p * 1.6;
    vec2 fold = vec2(fbm(q * 1.3 + vec2(0.0, -t * 0.12)), fbm(q * 1.3 + vec2(5.2, 1.3 - t * 0.1)));
    float smoke = smoothstep(0.3, 0.85, fbm(q * 1.8 + 1.7 * fold + vec2(0.0, -t * 0.07)));
    // what forms in it: unsteady as it comes and goes, still when it's whole
    float turn = t / 12.0, f = fract(turn);
    int which = int(mod(floor(turn), 3.0));
    float whole = smoothstep(0.1, 0.42, f) * (1.0 - smoothstep(0.68, 0.95, f));
    vec2 g = p + 0.07 * (fold - 0.5) * (2.2 - 1.7 * whole);
    float d = which == 0 ? eye(g) : which == 1 ? star(g) : stone(g);
    float figure = whole * (0.8 * exp(-max(d, 0.0) * 30.0) + 0.7 * (1.0 - smoothstep(0.0, 0.011, d)));
    float I = 0.035 + 0.3 * smoke * (1.0 - 0.6 * smoothstep(0.0, R, r)) + figure * (0.45 + 0.55 * smoke);
    col = I * vec3(0.6, 0.74, 0.92);
    // the flame again, low in the glass
    vec2 m = (p - vec2(0.0, -0.45)) * vec2(9.0, 3.2);
    col += vec3(1.0, 0.6, 0.25) * 0.45 * flick * exp(-dot(m, m));
    col *= 0.25 + 0.75 * (1.0 - smoothstep(R - 0.2, R, r));
  }
  // the rim: a turned band, notched all the way round, bright where it faces the candle
  float band = smoothstep(R - 0.004, R + 0.004, r) * (1.0 - smoothstep(R + 0.066, R + 0.074, r));
  float notch = smoothstep(0.3, 0.42, abs(fract(atan(p.y, p.x) / 6.2832 * 72.0) - 0.5));
  float facing = pow(max(dot(p / max(r, 1e-4), vec2(0.0, -1.0)), 0.0), 2.0);
  col += band * vec3(1.0, 0.72, 0.38) * flick * (0.07 + 0.8 * facing) * (0.55 + 0.45 * sin((r - R) / 0.07 * 3.1416)) * (0.5 + 0.5 * notch);

  // the candle, its flame leaning as it burns, and the light round it
  float lean = 0.02 * sin(t * 5.0 + w.y * 9.0) * smoothstep(0.0, 0.14, w.y);
  vec2 h = vec2((w.x - lean) / 0.042, (w.y - 0.02) / 0.115);
  float tear = length(vec2(h.x * (1.0 + 1.3 * max(h.y, 0.0)), h.y));
  col += (1.0 - smoothstep(0.7, 1.0, tear)) * mix(vec3(1.0, 0.95, 0.75), vec3(1.0, 0.5, 0.1), smoothstep(0.15, 1.0, tear)) * 1.2 * flick;
  col += vec3(1.0, 0.5, 0.18) * 0.2 * flick / (1.0 + 24.0 * dot(w, w));
  float stick = (1.0 - smoothstep(0.034, 0.039, abs(w.x))) * (1.0 - smoothstep(-0.09, -0.08, w.y));
  col += stick * vec3(0.55, 0.45, 0.32) * flick * (0.18 + 0.82 * exp((w.y + 0.085) * 8.0));

  o = vec4(col, 1.0);
}
