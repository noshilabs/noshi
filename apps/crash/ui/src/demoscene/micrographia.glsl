// MICROGRAPHIA, by the Hooke Circle: a rhinoceros beetle on the stub of a scanning electron microscope, the
// instrument of the late 1960s. Nothing here is lit: as in a micrograph, a surface is bright where it turns away
// from the beam, so every edge glows and every pit goes dark. The eyes have their facets, the wing cases their
// ridges, the shins their spines; the picture carries the scan's noise and its slow bright line, and the bar along
// the bottom measures what's in focus.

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
float cap(vec3 p, vec3 a, vec3 b, float r) {
  vec3 pa = p - a, ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)) - r;
}
float ell(vec3 p, vec3 r) {
  float k = length(p / r);
  return k * (k - 1.0) / length(p / (r * r));
}
// Bumps on a lattice of triangles: an eye's facets
float facets(vec2 p) { return (cos(p.x) + cos(p.x * 0.5 + p.y * 0.866) + cos(p.x * 0.5 - p.y * 0.866)) / 3.0; }

// The beetle, its head towards +z; m is 1 on it and 0 on the stub
float map(vec3 p, out float m) {
  vec3 s = vec3(abs(p.x), p.y, p.z);
  // the wing cases, ridged along their length, a seam between them
  float d = ell(p - vec3(0.0, 0.58, -0.55), vec3(0.64, 0.44, 0.98));
  d += 0.005 * cos(s.x * 70.0) * smoothstep(0.35, 0.6, p.y);
  d += 0.02 * (1.0 - smoothstep(0.0, 0.025, s.x)) * step(0.58, p.y);
  // the shield behind the head, and its prong
  d = smin(d, ell(p - vec3(0.0, 0.58, 0.52), vec3(0.52, 0.38, 0.36)), 0.03);
  d = smin(d, cap(p, vec3(0.0, 0.88, 0.55), vec3(0.0, 1.04, 0.86), 0.05), 0.08);
  // the head and the horn, up and back over it
  d = smin(d, ell(p - vec3(0.0, 0.5, 0.98), vec3(0.3, 0.24, 0.26)), 0.05);
  float horn = cap(p, vec3(0.0, 0.6, 1.1), vec3(0.0, 1.05, 1.42), 0.075);
  horn = smin(horn, cap(p, vec3(0.0, 1.05, 1.42), vec3(0.0, 1.38, 1.3), 0.05), 0.08);
  horn = smin(horn, cap(p, vec3(0.0, 1.38, 1.3), vec3(0.0, 1.5, 1.08), 0.03), 0.05);
  d = smin(d, horn, 0.08);
  // the eyes
  vec3 e = s - vec3(0.27, 0.52, 1.04);
  vec3 en = normalize(e);
  d = min(d, length(e) - 0.115 - 0.006 * facets(vec2(atan(en.z, en.x), asin(en.y)) * 46.0));
  // the mouth's feelers, and the antennae with their clubs
  d = smin(d, cap(s, vec3(0.1, 0.4, 1.2), vec3(0.17, 0.37, 1.36), 0.035), 0.03);
  d = min(d, cap(s, vec3(0.16, 0.5, 1.18), vec3(0.42, 0.6, 1.42), 0.018));
  d = min(d, cap(s, vec3(0.42, 0.6, 1.42), vec3(0.58, 0.56, 1.62), 0.018));
  d = min(d, ell(s - vec3(0.62, 0.56, 1.68), vec3(0.05, 0.03, 0.08)));
  // three pairs of legs: thigh, a shin with spines, and the foot
  for (int i = 0; i < 3; i++) {
    float f = float(i);
    float z = 0.62 - f * 0.55, reach = (1.0 - f) * 0.42;
    vec3 knee = vec3(0.92, 0.72, z + reach * 0.6);
    vec3 foot = vec3(1.22, 0.03, z + reach * 1.3);
    float leg = cap(s, vec3(0.36, 0.38, z), knee, 0.065);
    leg = smin(leg, cap(s, knee, foot, 0.04 + 0.014 * max(sin(s.y * 55.0), 0.0)), 0.03);
    d = min(d, min(leg, cap(s, foot, vec3(1.46, 0.03, z + reach * 1.7), 0.022)));
  }
  // the stub it's mounted on
  vec2 c = abs(vec2(length(p.xz), p.y + 0.15)) - vec2(2.4, 0.15);
  float stub = min(max(c.x, c.y), 0.0) + length(max(c, 0.0));
  m = d < stub ? 1.0 : 0.0;
  return min(d, stub);
}

vec3 normalAt(vec3 p) {
  float m;
  vec2 e = vec2(0.0012, -0.0012);
  return normalize(e.xyy * map(p + e.xyy, m) + e.yyx * map(p + e.yyx, m) + e.yxy * map(p + e.yxy, m) + e.xxx * map(p + e.xxx, m));
}

void mainImage(out vec4 o, in vec2 fc) {
  float t = iTime, tick = floor(t * 30.0);
  vec2 un = fc / iResolution.xy;
  float px = 2.0 / iResolution.y;
  // the scan: every line a hair off
  fc.x += (hash(vec2(floor(fc.y), tick)) - 0.5) * iResolution.y * 0.0012;
  vec2 uv = (2.0 * fc - iResolution.xy) / iResolution.y;

  // round the specimen, in and out: close in, it's face to face and the head fills the frame
  float away = 3.5 + 1.25 * sin(t * 0.17);
  float close = 1.0 - smoothstep(2.4, 3.6, away);
  vec3 ta = mix(vec3(0.0, 0.5, 0.1), vec3(0.0, 0.66, 0.95), close);
  float a = 0.6 + (away - 2.25) * 1.1 + 0.3 * sin(t * 0.07);
  vec3 ro = ta + away * normalize(vec3(sin(a), 0.42 + 0.14 * sin(t * 0.11), cos(a)));
  vec3 ww = normalize(ta - ro);
  vec3 uu = normalize(cross(ww, vec3(0.0, 1.0, 0.0)));
  vec3 vv = cross(uu, ww);
  vec3 rd = normalize(uv.x * uu + (uv.y - 0.06) * vv + 1.9 * ww);

  float d = 0.0, m = 0.0;
  for (int i = 0; i < 150; i++) {
    float h = map(ro + rd * d, m);
    if (h < 0.0006 * d || d > 30.0) break;
    d += h * 0.85;
  }

  float I = 0.015;
  if (d < 30.0) {
    vec3 p = ro + rd * d;
    vec3 n = normalAt(p);
    float mm;
    float pit = clamp(map(p + n * 0.07, mm) / 0.07, 0.0, 1.0) * (0.5 + 0.5 * clamp(map(p + n * 0.25, mm) / 0.25, 0.0, 1.0));
    float turn = 1.0 - abs(dot(n, rd));
    float rough = noise(p.xz * 70.0) + noise(p.xy * 70.0 + 9.0) + noise(p.yz * 70.0 + 17.0);
    if (m > 0.5) {
      I = 0.2 + 0.9 * pow(turn, 1.5) + 0.25 * max(dot(n, normalize(uu * 0.6 + vv * 0.7 - ww * 0.4)), 0.0);
      I *= (0.3 + 0.7 * pit) * (0.84 + 0.12 * rough);
    } else {
      // turned metal: the lathe's rings
      I = (0.13 + 0.4 * pow(turn, 3.0) + 0.02 * sin(length(p.xz) * 110.0)) * (0.3 + 0.7 * pit) * (0.85 + 0.12 * rough);
    }
  }
  I += (hash(fc + tick * 3.1) - 0.5) * 0.085;
  I *= 1.0 + 0.22 * exp(-pow((un.y - (1.0 - fract(t * 0.21))) * 70.0, 2.0));

  // the data bar: the plate, the specimen, and ten millimetres at the distance in focus
  if (un.y < 0.075) {
    float lh = 0.036, lw = lh * iLabelAspect * iResolution.y / iResolution.x;
    float y = (un.y - 0.018) / lh;
    I = iLabel(0, vec2((un.x - 0.02) / lw, y)) + iLabel(1, vec2((un.x - 0.31) / lw, y)) + iLabel(2, vec2((un.x - 0.9) / lw, y));
    float bar = 0.65 * 1.9 / away / 2.0 * iResolution.y / iResolution.x;
    I += step(abs(un.y - 0.037), 0.0025) * step(0.89 - bar, un.x) * step(un.x, 0.89);
    I += 1.0 - smoothstep(0.0, px, abs(un.y - 0.074));
  }
  o = vec4(vec3(I), 1.0);
}
