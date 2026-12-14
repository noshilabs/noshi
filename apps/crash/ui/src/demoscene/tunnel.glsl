// HYPERTUNNEL, by Mempool Massive: the tunnel effect, flown for real. A raymarched tube swings through space with a
// plasma XOR texture wrapped on its walls, and neon rings every few metres glow through the fog. No scroller: nothing
// stands between you and the far end.

vec2 path(float z) { return vec2(2.4 * sin(z * 0.13), 1.6 * cos(z * 0.11)); }

float ringDist(vec3 p) {
  float z = mod(p.z, 6.0) - 3.0;
  vec2 q = p.xy - path(p.z);
  return length(vec2(length(q) - 1.75, z)) - 0.04;
}

float tube(vec3 p) {
  vec2 q = p.xy - path(p.z);
  float a = atan(q.y, q.x);
  return 2.0 - length(q) + 0.08 * sin(a * 6.0 + p.z * 0.9) * sin(p.z * 0.5);
}

vec3 wall(vec3 p, float t) {
  vec2 q = p.xy - path(p.z);
  float a = atan(q.y, q.x) / 6.2831 + 0.5;
  vec2 tc = vec2(a * 256.0, p.z * 24.0);
  ivec2 c = ivec2(floor(tc));
  float x = float((c.x ^ c.y) & 255) / 255.0;
  float plasma = sin(p.z * 0.4 + t) + sin(a * 18.8 + t * 1.3) + sin((p.z + a * 30.0) * 0.3);
  float tiles = float(((c.x >> 4) ^ (c.y >> 4)) & 1);
  vec3 col = 0.5 + 0.5 * cos(6.2831 * (x * 0.35 + plasma * 0.12 + vec3(0.0, 0.35, 0.7)));
  return col * (0.55 + 0.45 * tiles);
}

void mainImage(out vec4 o, in vec2 fc) {
  float t = iTime;
  vec2 uv = (2.0 * fc - iResolution.xy) / iResolution.y;
  float z = t * 7.0;
  vec3 ro = vec3(path(z), z);
  vec3 ta = vec3(path(z + 3.0), z + 3.0);
  vec3 ww = normalize(ta - ro);
  float roll = 0.35 * sin(t * 0.4);
  vec3 uu = normalize(cross(ww, vec3(sin(roll), cos(roll), 0.0)));
  vec3 vv = cross(uu, ww);
  vec3 rd = normalize(uv.x * uu + uv.y * vv + 1.3 * ww);

  float d = 0.0;
  vec3 glow = vec3(0.0);
  for (int i = 0; i < 140; i++) {
    vec3 p = ro + rd * d;
    float h = tube(p);
    float r = ringDist(p);
    vec3 hue = 0.5 + 0.5 * cos(6.2831 * (floor(p.z / 6.0) * 0.17 + vec3(0.0, 0.33, 0.67)));
    glow += hue * 0.012 / (0.02 + r * r * 6.0);
    float s = min(h, max(r, 0.02));
    if (h < 0.001 * d || d > 80.0) break;
    d += s * 0.8;
  }
  vec3 p = ro + rd * d;
  vec2 e = vec2(0.002, 0.0);
  vec3 n = normalize(vec3(tube(p + e.xyy) - tube(p - e.xyy), tube(p + e.yxy) - tube(p - e.yxy), tube(p + e.yyx) - tube(p - e.yyx)));
  vec3 col = wall(p, t) * (0.35 + 0.65 * max(dot(n, -rd), 0.0));
  col += pow(max(dot(reflect(rd, n), -rd), 0.0), 24.0) * 0.6;
  float fog = 1.0 - exp(-0.0016 * d * d);
  col = mix(col, vec3(0.02, 0.0, 0.05), fog);
  col += glow;

  o = vec4(col, 1.0);
}
