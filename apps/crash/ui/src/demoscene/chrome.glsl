// CHROME & COPPER, by Block Party: the Amiga's copper bars and metaballs, raymarched. Six chrome blobs melt into
// each other over a scrolling checkerboard; everything reflects everything (three bounces), the floor takes soft
// shadows, the sky is raster bars, and a sine scroller runs along the bottom.

float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

vec3 ball(int i, float t) {
  float f = float(i);
  return vec3(1.7 * sin(t * 0.7 + f * 1.9), 1.25 + 0.8 * sin(t * 1.1 + f * 2.7), 1.7 * cos(t * 0.9 + f * 1.3));
}

float blobs(vec3 p, float t) {
  float d = 1e9;
  for (int i = 0; i < 6; i++) d = smin(d, length(p - ball(i, t)) - 0.55 - 0.1 * sin(t * 2.0 + float(i)), 0.75);
  return d;
}

float map(vec3 p, float t, out float m) {
  float b = blobs(p, t);
  m = b < p.y ? 1.0 : 0.0;
  return min(b, p.y);
}

vec3 normalAt(vec3 p, float t) {
  float m;
  vec2 e = vec2(0.0012, 0.0);
  return normalize(vec3(
    map(p + e.xyy, t, m) - map(p - e.xyy, t, m),
    map(p + e.yxy, t, m) - map(p - e.yxy, t, m),
    map(p + e.yyx, t, m) - map(p - e.yyx, t, m)));
}

// The copper list: seven bars riding sines over a deep violet
vec3 copper(float y, float t) {
  vec3 c = mix(vec3(0.10, 0.02, 0.22), vec3(0.01, 0.0, 0.05), y);
  for (int i = 0; i < 9; i++) {
    float f = float(i);
    float cy = 0.55 + 0.38 * sin(t * 0.9 + f * 0.7);
    float b = max(0.0, 1.0 - abs(y - cy) / 0.03);
    vec3 hue = 0.5 + 0.5 * cos(6.2831 * (f / 9.0 + vec3(0.0, 0.33, 0.67)));
    c += hue * b * b * 1.3;
  }
  return c;
}

const vec3 SUN = vec3(0.35, 0.55, -0.76);

vec3 sky(vec3 rd, float t) {
  return copper(rd.y * 0.5 + 0.5, t) + vec3(1.0, 0.8, 0.55) * pow(max(dot(rd, normalize(SUN)), 0.0), 80.0) * 3.0;
}

float march(vec3 ro, vec3 rd, float t, out float m) {
  float d = 0.0;
  m = 0.0;
  for (int i = 0; i < 180; i++) {
    float h = map(ro + rd * d, t, m);
    if (h < 0.0006 * d || d > 70.0) break;
    d += h;
  }
  return d;
}

float shadow(vec3 ro, vec3 rd, float t) {
  float r = 1.0, d = 0.04;
  for (int i = 0; i < 56; i++) {
    float h = blobs(ro + rd * d, t);
    r = min(r, 10.0 * h / d);
    d += clamp(h, 0.02, 0.35);
    if (h < 0.0005 || d > 14.0) break;
  }
  return clamp(r, 0.0, 1.0);
}

vec3 checker(vec3 p, float t) {
  vec2 q = p.xz * 0.9 + vec2(0.0, t * 1.6);
  float c = mod(floor(q.x) + floor(q.y), 2.0);
  return mix(vec3(0.04, 0.02, 0.16), vec3(0.95, 0.2, 0.75), c);
}

void mainImage(out vec4 o, in vec2 fc) {
  float t = iTime;
  vec2 uv = (2.0 * fc - iResolution.xy) / iResolution.y;
  vec3 ro = vec3(5.8 * sin(t * 0.21), 2.3 + 0.5 * sin(t * 0.33), 5.8 * cos(t * 0.21));
  vec3 ww = normalize(vec3(0.0, 1.1, 0.0) - ro);
  vec3 uu = normalize(cross(ww, vec3(0.0, 1.0, 0.0)));
  vec3 vv = cross(uu, ww);
  vec3 rd = normalize(uv.x * uu + uv.y * vv + 1.7 * ww);
  vec3 L = normalize(SUN);

  vec3 col = vec3(0.0), k = vec3(1.0);
  for (int b = 0; b < 3; b++) {
    float m;
    float d = march(ro, rd, t, m);
    if (d > 70.0) { col += k * sky(rd, t); break; }
    vec3 p = ro + rd * d;
    vec3 n = normalAt(p, t);
    if (m > 0.5) {
      float fres = 0.55 + 0.45 * pow(1.0 - max(dot(n, -rd), 0.0), 5.0);
      col += k * 0.10 * vec3(0.55, 0.6, 1.0) * (0.5 + 0.5 * n.y);
      col += k * pow(max(dot(reflect(rd, n), L), 0.0), 60.0) * 2.5;
      k *= vec3(0.98, 0.93, 0.88) * fres;
    } else {
      float lit = max(dot(n, L), 0.0) * shadow(p + n * 0.01, L, t);
      float fog = 1.0 - exp(-0.0022 * d * d);
      col += k * mix(checker(p, t) * (0.18 + 0.95 * lit), sky(rd, t), fog);
      k *= 0.28 * (1.0 - fog);
    }
    ro = p + n * 0.012;
    rd = reflect(rd, n);
  }

  // the sine scroller, in its own band near the bottom, every letter its own hue
  float y = fc.y / iResolution.y;
  float x = fc.x / iResolution.y;
  float base = 0.07 + 0.035 * sin(x * 4.0 + t * 3.2);
  float band = (y - base) / 0.11;
  if (band > 0.0 && band < 1.0) {
    vec2 tuv = vec2((x / 0.11 + t * 4.5) * iChannel0Size.y / iChannel0Size.x, 1.0 - band);
    float a = texture(iChannel0, tuv).r;
    float s = texture(iChannel0, tuv + vec2(-0.004 * iChannel0Size.y / iChannel0Size.x * 3.0, 0.04)).r;
    vec3 hue = 0.55 + 0.45 * cos(6.2831 * (x * 0.4 - t * 0.3 + vec3(0.0, 0.33, 0.67)));
    col = mix(col, vec3(0.0), s * 0.8);
    col = mix(col, hue * 1.6 * (0.75 + 0.5 * (1.0 - band)), a);
  }
  o = vec4(col, 1.0);
}
