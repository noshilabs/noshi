// SEVEN WONDERS, by the Antipater Society: the seven wonders of the ancient world as a book of plates, cut the way
// scratchboard is, white lines out of black. Each wonder is a raymarched model by night. The light on a surface
// decides how many sets of lines cross it (the courses of its stone, then two diagonals), an edge gets a line of its
// own, a plate draws itself in and out, and its caption sits under it.

const float PLATE = 11.0;   // seconds a plate
int S;                      // which wonder

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}
float box(vec3 p, vec3 b) { vec3 q = abs(p) - b; return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0); }
float cyl(vec3 p, float r, float h) {
  vec2 d = abs(vec2(length(p.xz), p.y)) - vec2(r, h);
  return min(max(d.x, d.y), 0.0) + length(max(d, 0.0));
}
float cap(vec3 p, vec3 a, vec3 b, float r) {
  vec3 pa = p - a, ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)) - r;
}
// A square pyramid on the ground: its base 2b wide, h high
float pyramid(vec3 p, float b, float h) {
  vec2 n = normalize(vec2(h, b));
  return max(max(abs(p.x), abs(p.z)) * n.x + p.y * n.y - b * n.x, -p.y);
}

// I. Khufu's, Khafre's and Menkaure's
float giza(vec3 p) {
  float d = pyramid(p, 2.6, 3.3);
  d = min(d, pyramid(p - vec3(-5.6, 0.0, -3.4), 2.45, 3.1));
  return min(d, pyramid(p - vec3(-10.4, 0.0, -6.6), 1.2, 1.5));
}

// II. Terraces, and what grows on each
float gardens(vec3 p) {
  float d = 1e9;
  for (int i = 0; i < 4; i++) {
    float f = float(i);
    vec3 b = vec3(3.8 - f * 0.85, 0.55, 2.7 - f * 0.6);
    vec3 q = p - vec3(0.0, 0.55 + f * 1.1, 0.0);
    d = min(d, box(q, b));
    vec3 g = q - vec3(0.0, 0.55, 0.0);
    vec3 t = vec3(mod(g.x, 0.62) - 0.31, g.y - 0.1, mod(g.z, 0.62) - 0.31);
    float leaf = length(t) - 0.15 - 0.12 * hash(floor(g.xz / 0.62) + f);
    d = min(d, max(leaf, box(g, vec3(b.x, 1.0, b.z))));
  }
  return d;
}

// III. The god on his throne, Victory in one hand and the sceptre in the other, between the temple's columns
float zeus(vec3 p) {
  float d = box(p - vec3(0.0, 0.25, 0.0), vec3(2.0, 0.25, 1.8));
  d = min(d, box(p - vec3(0.0, 1.1, -0.1), vec3(1.0, 0.6, 0.85)));
  d = min(d, box(p - vec3(0.0, 2.9, -0.85), vec3(1.0, 1.5, 0.1)));
  vec3 s = vec3(abs(p.x), p.y, p.z);
  float b = cap(p, vec3(0.0, 1.9, -0.25), vec3(0.0, 3.3, -0.35), 0.5);
  b = smin(b, length(p - vec3(0.0, 4.15, -0.3)) - 0.4, 0.15);
  b = smin(b, cap(s, vec3(0.3, 1.9, -0.2), vec3(0.32, 1.9, 0.95), 0.27), 0.12);
  b = smin(b, cap(s, vec3(0.32, 1.9, 0.95), vec3(0.32, 0.6, 1.05), 0.21), 0.1);
  b = smin(b, cap(p, vec3(0.6, 3.2, -0.3), vec3(1.05, 2.5, 0.1), 0.19), 0.1);
  b = smin(b, cap(p, vec3(1.05, 2.5, 0.1), vec3(1.15, 2.6, 0.85), 0.16), 0.08);
  b = min(b, length(p - vec3(1.15, 2.95, 0.9)) - 0.2);
  b = smin(b, cap(p, vec3(-0.6, 3.2, -0.3), vec3(-1.15, 2.7, 0.1), 0.19), 0.1);
  b = smin(b, cap(p, vec3(-1.15, 2.7, 0.1), vec3(-1.2, 3.3, 0.5), 0.16), 0.08);
  b = min(b, cap(p, vec3(-1.2, 0.5, 0.55), vec3(-1.2, 4.9, 0.5), 0.05));
  d = min(d, b);
  vec3 c = vec3(abs(p.x) - 3.3, p.y, p.z);
  c.z -= 1.7 * clamp(round(c.z / 1.7), -2.0, 2.0);
  return min(d, cyl(c - vec3(0.0, 2.9, 0.0), 0.34, 2.9));
}

// IV. Nine fluted columns by five around the cella, a gable at each end
float artemis(vec3 p) {
  float d = box(p - vec3(0.0, 0.15, 0.0), vec3(5.4, 0.15, 3.2));
  d = min(d, box(p - vec3(0.0, 0.45, 0.0), vec3(5.1, 0.15, 2.9)));
  vec3 c = p - vec3(0.0, 0.6, 0.0);
  c.xz -= clamp(round(c.xz), vec2(-4.0, -2.0), vec2(4.0, 2.0));
  d = min(d, cyl(c - vec3(0.0, 1.5, 0.0), 0.2 + 0.012 * cos(atan(c.z, c.x) * 16.0), 1.5));
  d = min(d, box(p - vec3(0.0, 2.1, 0.0), vec3(3.4, 1.5, 1.4)));
  d = min(d, box(p - vec3(0.0, 3.8, 0.0), vec3(4.5, 0.2, 2.5)));
  vec2 n = normalize(vec2(1.0, 2.5));
  float roof = max(abs(p.z) * n.x + (p.y - 4.0) * n.y - 2.5 * n.x, abs(p.x) - 4.5);
  return min(d, max(roof, 4.0 - p.y));
}

// V. A podium, a colonnade, a pyramid of steps and the chariot on top
float mausoleum(vec3 p) {
  float d = box(p - vec3(0.0, 1.3, 0.0), vec3(2.3, 1.3, 1.9));
  vec3 c = p - vec3(0.0, 2.6, 0.0);
  c.xz -= 0.7 * clamp(round(c.xz / 0.7), vec2(-3.0, -2.0), vec2(3.0, 2.0));
  d = min(d, cyl(c - vec3(0.0, 0.9, 0.0), 0.14, 0.9));
  d = min(d, box(p - vec3(0.0, 3.5, 0.0), vec3(1.7, 0.9, 1.0)));
  d = min(d, box(p - vec3(0.0, 4.55, 0.0), vec3(2.35, 0.15, 1.65)));
  for (int i = 0; i < 8; i++) {
    float f = float(i);
    d = min(d, box(p - vec3(0.0, 4.8 + f * 0.2, 0.0), vec3(2.2 - f * 0.26, 0.1, 1.5 - f * 0.17)));
  }
  return min(d, box(p - vec3(0.0, 6.55, 0.0), vec3(0.3, 0.25, 0.2)));
}

// VI. The sun god over the harbour, a torch held up, rays for a crown
float colossus(vec3 p) {
  float d = box(p - vec3(0.0, 0.7, 0.0), vec3(1.0, 0.7, 1.0));
  vec3 s = vec3(abs(p.x), p.y, p.z);
  float b = cap(s, vec3(0.3, 1.5, 0.0), vec3(0.26, 3.3, 0.0), 0.24);
  b = smin(b, cap(p, vec3(0.0, 3.3, 0.0), vec3(0.0, 4.7, 0.0), 0.45), 0.15);
  b = smin(b, length(p - vec3(0.0, 5.45, 0.0)) - 0.36, 0.12);
  b = smin(b, cap(p, vec3(0.55, 4.7, 0.0), vec3(1.0, 5.4, 0.1), 0.18), 0.1);
  b = smin(b, cap(p, vec3(1.0, 5.4, 0.1), vec3(1.05, 6.3, 0.15), 0.15), 0.08);
  b = min(b, cap(p, vec3(1.05, 6.3, 0.15), vec3(1.05, 6.75, 0.15), 0.1));
  b = min(b, length(p - vec3(1.05, 6.95, 0.15)) - 0.19);
  b = smin(b, cap(p, vec3(-0.55, 4.7, 0.0), vec3(-0.8, 3.8, 0.15), 0.18), 0.1);
  b = smin(b, cap(p, vec3(-0.8, 3.8, 0.15), vec3(-0.72, 3.0, 0.3), 0.15), 0.08);
  for (int i = 0; i < 7; i++) {
    float a = (float(i) - 3.0) * 0.42;
    vec3 r = vec3(sin(a), cos(a), 0.0);
    b = min(b, cap(p, vec3(0.0, 5.45, 0.0) + r * 0.36, vec3(0.0, 5.45, 0.0) + r * 0.72, 0.03));
  }
  d = min(d, b);
  return min(d, box(vec3(abs(p.x) - 4.6, p.y - 0.15, p.z - 1.0), vec3(1.6, 0.25, 0.7)));
}

// VII. A square tower, then eight sides, then round, and the fire under its roof
float pharos(vec3 p) {
  float d = (length((p - vec3(0.3, -0.1, 0.2)) / vec3(4.2, 0.55, 3.4)) - 1.0) * 0.5;
  d = min(d, box(p - vec3(0.0, 0.5, 0.0), vec3(1.8, 0.2, 1.8)));
  d = min(d, box(p - vec3(0.0, 2.75, 0.0), vec3(1.05 - 0.05 * p.y, 2.05, 1.05 - 0.05 * p.y)));
  d = min(d, box(p - vec3(0.0, 4.9, 0.0), vec3(1.0, 0.1, 1.0)));
  vec2 o = abs(p.xz);
  d = min(d, max(max(max(o.x, o.y), (o.x + o.y) * 0.7071) - 0.6, abs(p.y - 6.0) - 1.0));
  d = min(d, cyl(p - vec3(0.0, 7.6, 0.0), 0.36, 0.6));
  d = min(d, cyl(vec3(abs(p.x) - 0.25, p.y - 8.5, abs(p.z) - 0.25), 0.04, 0.3));
  return min(d, pyramid(p - vec3(0.0, 8.8, 0.0), 0.42, 0.5));
}

// Everything: m is 0 on the ground, 1 on the wonder, 2 on the sea
float map(vec3 p, out float m) {
  float g = S >= 5 ? p.y - 0.04 * sin(p.x * 2.1 + iTime * 0.8) * sin(p.z * 1.7 - iTime * 0.6)
    : S == 0 ? p.y - 0.3 * noise(p.xz * 0.35) + 0.12 : p.y;
  float d = S == 0 ? giza(p) : S == 1 ? gardens(p) : S == 2 ? zeus(p) : S == 3 ? artemis(p)
    : S == 4 ? mausoleum(p) : S == 5 ? colossus(p) : pharos(p);
  m = d < g ? 1.0 : S >= 5 ? 2.0 : 0.0;
  return min(d, g);
}

vec3 normalAt(vec3 p) {
  float m;
  vec2 e = vec2(0.002, -0.002);
  return normalize(e.xyy * map(p + e.xyy, m) + e.yyx * map(p + e.yyx, m) + e.yxy * map(p + e.yxy, m) + e.xxx * map(p + e.xxx, m));
}

float shadow(vec3 ro, vec3 rd) {
  float r = 1.0, d = 0.05, m;
  for (int i = 0; i < 48; i++) {
    float h = map(ro + rd * d, m);
    r = min(r, 9.0 * h / d);
    d += clamp(h, 0.03, 0.5);
    if (h < 0.001 || d > 22.0) break;
  }
  return clamp(r, 0.0, 1.0);
}

// Lines along a coordinate, wider the more light there is; too fine to draw, they're their own grey
float hatch(float c, float tone) {
  float w = fwidth(c) * 1.5;
  float l = abs(fract(c) - 0.5) * 2.0;
  return mix(1.0 - smoothstep(tone - w, tone + w, l), clamp(tone, 0.0, 1.0), smoothstep(0.35, 1.0, w));
}

const float HEIGHT[7] = float[7](1.5, 2.3, 2.7, 2.5, 3.3, 3.7, 4.6);
const float AWAY[7] = float[7](13.5, 12.5, 11.0, 14.0, 12.5, 13.5, 16.0);
const float FROM[7] = float[7](0.45, 0.6, 0.3, 0.75, 0.65, 0.35, 0.6);

void mainImage(out vec4 o, in vec2 fc) {
  S = int(mod(floor(iTime / PLATE), 7.0));
  float lt = mod(iTime, PLATE);
  float ink = smoothstep(0.0, 1.6, lt) * (1.0 - smoothstep(PLATE - 1.2, PLATE, lt));
  vec2 un = fc / iResolution.xy;
  vec2 uv = (2.0 * fc - iResolution.xy) / iResolution.y;
  float px = 2.0 / iResolution.y;

  // the plate: a ruled frame, the picture inside it, the caption under
  vec2 e = min(un, 1.0 - un) * iResolution.xy / iResolution.y;
  float frame = min(e.x, min(1.0 - un.y, un.y - 0.1));
  float lh = 0.042, lw = lh * iLabelAspect * iResolution.y / iResolution.x;
  float white = iLabel(S, vec2((un.x - 0.5) / lw + 0.5, (un.y - 0.036) / lh)) * ink;
  white = max(white, 1.0 - smoothstep(0.0, px, abs(frame - 0.028)));
  if (frame < 0.034) { o = vec4(vec3(white), 1.0); return; }

  float a = FROM[S] + (lt / PLATE - 0.5) * 0.5;
  vec3 ta = vec3(0.0, HEIGHT[S], 0.0);
  vec3 ro = vec3(AWAY[S] * sin(a), HEIGHT[S] * 0.45 + 0.9, AWAY[S] * cos(a));
  if (S == 0) ta.x = -3.0;
  vec3 ww = normalize(ta - ro);
  vec3 uu = normalize(cross(ww, vec3(0.0, 1.0, 0.0)));
  vec3 vv = cross(uu, ww);
  vec3 rd = normalize(uv.x * uu + (uv.y - 0.1) * vv + 1.9 * ww);
  vec3 L = normalize(vec3(-0.55, 0.6, 0.58));

  // march, noting a near miss: that's an edge
  float d = 0.0, last = 1e9, edge = 0.0, m = 0.0;
  for (int i = 0; i < 170; i++) {
    float h = map(ro + rd * d, m);
    if (last < 0.0025 * d && h > last + 0.0004) edge = 1.0;
    if (h < 0.0007 * d || d > 90.0) break;
    last = h;
    d += h * 0.9;
  }

  float d1 = (fc.x + fc.y) / iResolution.y * 150.0, d2 = (fc.x - fc.y) / iResolution.y * 150.0;
  // ground and sea are ruled straight across the plate, and the land's height bends the rules
  float tone, first, rule = fc.y / iResolution.y * 170.0;
  if (d > 90.0) {
    // the sky: a glow along the horizon, and stars
    tone = 0.5 * exp(-max(rd.y, 0.0) * 8.0);
    first = rd.y * 230.0;
    vec2 sp = vec2(atan(rd.x, rd.z), rd.y) * 28.0;
    white = max(white, ink * step(0.93, hash(floor(sp))) * (1.0 - smoothstep(0.06, 0.16, length(fract(sp) - 0.5))));
    m = 3.0;
  } else {
    vec3 p = ro + rd * d;
    vec3 n = normalAt(p);
    float lit = max(dot(n, L), 0.0) * shadow(p + n * 0.02, L);
    if (m > 1.5) {
      tone = 0.16 + 0.7 * pow(max(dot(reflect(rd, n), L), 0.0), 12.0);
      first = rule + (0.9 * sin(p.x * 1.3 + p.z * 0.8 + iTime * 0.7) + 0.4 * sin(p.z * 2.3 - iTime)) / (1.0 + 0.004 * d * d);
    } else if (m > 0.5) {
      tone = 0.1 + 0.08 * n.y + 0.85 * lit;
      first = abs(n.y) > 0.8 ? (p.x + p.z) * 6.0 : p.y * 9.0;
    } else {
      tone = 0.07 + 0.4 * lit;
      first = rule + p.y * 7.0;
    }
    tone *= exp(-0.0007 * d * d);
  }

  // the fire on the lighthouse sweeps two beams round; the Colossus's torch only glows
  if (S >= 5) {
    vec3 F = S == 5 ? vec3(1.05, 6.95, 0.15) : vec3(0.0, 8.5, 0.0);
    vec3 w0 = ro - F;
    float along = -dot(w0, rd);
    if (along > 0.0 && along < d) tone += 0.05 / (dot(w0 + rd * along, w0 + rd * along) + 0.04);
    if (S == 6) {
      vec3 B = vec3(cos(iTime * 0.5), 0.0, sin(iTime * 0.5));
      float b = dot(rd, B), dd = dot(rd, w0), ee = dot(B, w0), den = max(1.0 - b * b, 1e-4);
      float tc = (b * ee - dd) / den, sc = (ee - b * dd) / den;
      vec3 gap = w0 + rd * tc - B * sc;
      if (tc > 0.0 && tc < d) tone += 0.6 * exp(-dot(gap, gap) * (6.0 / (1.0 + abs(sc)))) * exp(-abs(sc) * 0.1);
    }
  }

  tone = clamp(tone, 0.0, 1.0) * ink;
  float lines = hatch(first, min(tone * 1.5, 0.84));
  lines = max(lines, hatch(d1, (tone - 0.38) * 1.4));
  lines = max(lines, hatch(d2, (tone - 0.68) * 2.0));
  if (m < 2.5) white = max(white, edge * ink);
  o = vec4(vec3(max(white, lines)), 1.0);
}
