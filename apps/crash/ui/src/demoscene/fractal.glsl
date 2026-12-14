// FRACTAL PARTY, by Halving Crew: a power-8 Mandelbulb, the heaviest thing here. Every pixel walks up to 220 steps
// with ten iterations of the formula at each; its colors come from an orbit trap run through a cycling VGA-style
// palette, with ambient occlusion from the walk, a soft shadow, and a glow where rays pass close. No scroller: the
// fractal is the show.

float bulb(vec3 p, out vec4 trap) {
  vec3 w = p;
  float m = dot(w, w);
  float dz = 1.0;
  trap = vec4(abs(w), m);
  for (int i = 0; i < 10; i++) {
    float r = sqrt(m);
    float th = 8.0 * acos(clamp(w.y / r, -1.0, 1.0));
    float ph = 8.0 * atan(w.x, w.z);
    dz = 8.0 * pow(r, 7.0) * dz + 1.0;
    float r8 = pow(r, 8.0);
    w = p + r8 * vec3(sin(th) * sin(ph), cos(th), sin(th) * cos(ph));
    trap = min(trap, vec4(abs(w), m));
    m = dot(w, w);
    if (m > 256.0) break;
  }
  return 0.25 * log(m) * sqrt(m) / dz;
}

float de(vec3 p) { vec4 t; return bulb(p, t); }

vec3 palette(float x, float t) {
  return 0.5 + 0.5 * cos(6.2831 * (x + t * 0.08 + vec3(0.0, 0.1, 0.2)) * vec3(1.0, 1.0, 1.0) + vec3(0.0, 0.6, 1.2));
}

void mainImage(out vec4 o, in vec2 fc) {
  float t = iTime;
  vec2 uv = (2.0 * fc - iResolution.xy) / iResolution.y;
  float a = t * 0.15;
  vec3 ro = vec3(2.3 * sin(a), 0.6 + 0.5 * sin(t * 0.21), 2.3 * cos(a));
  vec3 ww = normalize(-ro);
  vec3 uu = normalize(cross(ww, vec3(0.0, 1.0, 0.0)));
  vec3 vv = cross(uu, ww);
  vec3 rd = normalize(uv.x * uu + uv.y * vv + 1.8 * ww);

  float d = 0.0, closest = 1e9;
  int steps = 0;
  vec4 trap;
  bool hit = false;
  for (int i = 0; i < 220; i++) {
    float h = bulb(ro + rd * d, trap);
    closest = min(closest, h);
    steps = i;
    if (h < 0.0004 * d) { hit = true; break; }
    d += h;
    if (d > 6.0) break;
  }

  vec3 col = vec3(0.01, 0.0, 0.03) + vec3(0.2, 0.05, 0.4) * (1.0 - length(uv) * 0.4);
  if (hit) {
    vec3 p = ro + rd * d;
    vec2 e = vec2(0.0005, 0.0);
    vec3 n = normalize(vec3(de(p + e.xyy) - de(p - e.xyy), de(p + e.yxy) - de(p - e.yxy), de(p + e.yyx) - de(p - e.yyx)));
    vec4 tr;
    bulb(p, tr);
    vec3 base = palette(tr.w * 0.6 + tr.x * 0.4, t);
    base = mix(base, palette(tr.y + 0.5, t), clamp(tr.z * 2.0, 0.0, 1.0) * 0.5);
    float ao = 1.0 - float(steps) / 220.0;
    vec3 L = normalize(vec3(0.6, 0.8, -0.4));
    float sh = 1.0, s = 0.01;
    for (int i = 0; i < 24; i++) {
      float h = de(p + n * 0.002 + L * s);
      sh = min(sh, 12.0 * h / s);
      s += clamp(h, 0.005, 0.1);
      if (h < 0.0002 || s > 2.0) break;
    }
    sh = clamp(sh, 0.0, 1.0);
    float dif = max(dot(n, L), 0.0) * sh;
    float rim = pow(1.0 - max(dot(n, -rd), 0.0), 3.0);
    col = base * (0.12 + 1.1 * dif) * (0.4 + 0.6 * ao * ao) + rim * palette(0.7, t) * 0.5;
    col += pow(max(dot(reflect(rd, n), L), 0.0), 32.0) * sh * 0.8;
  }
  col += palette(0.3, t) * 0.04 / (0.002 + closest * 8.0) * 0.05;
  o = vec4(col, 1.0);
}
