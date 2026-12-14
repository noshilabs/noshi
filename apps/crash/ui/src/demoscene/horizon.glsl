// SCHWARZSCHILD, by Light Clients: a black hole that doesn't spin, and what it does to the light around it. Nothing
// here is a picture of one: every dot's ray is walked backward from the eye, a step at a time, and bent at each step
// by the hole (up to 300 steps a ray). Lengths are in Schwarzschild radii, so the horizon is at 1. Light can circle at
// 1.5, the photon sphere, which is why the shadow looks 2.6 across its radius and why the far side of the disk shows
// over the top and under the bottom. The disk is gas on circular orbits, from 3 (the last stable one) out to 12,
// hottest just outside its inner edge. The side coming toward you at up to half the speed of light is brighter and
// bluer and the side going away dimmer and redder (the Doppler shift, to the fourth power), and all of it is reddened
// a little by climbing out. Behind it, stars and a band of them, wherever the bent ray ends up.

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float hash3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }

float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}

float noise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}

// The color of a black body at T kelvin, near enough (Tanner Helland's fit to the Planckian locus)
vec3 glow(float T) {
  float t = clamp(T, 1000.0, 40000.0) / 100.0;
  vec3 c = t <= 66.0
    ? vec3(1.0, 0.39008 * log(t) - 0.63184, t <= 19.0 ? 0.0 : 0.54321 * log(t - 10.0) - 1.19625)
    : vec3(1.29294 * pow(t - 60.0, -0.13320), 1.12989 * pow(t - 60.0, -0.07551), 1.0);
  return clamp(c, 0.0, 1.0);
}

// The sky a ray ends in: stars in three sizes, and a band of them
vec3 sky(vec3 d) {
  vec3 col = vec3(0.0);
  for (float l = 0.0; l < 3.0; l++) {
    vec3 p = d * (38.0 + 34.0 * l), i = floor(p), f = fract(p) - 0.5;
    float h = hash3(i + l * 17.0);
    vec3 off = vec3(hash3(i + 3.1), hash3(i + 7.3), hash3(i + 11.7)) - 0.5;
    float star = smoothstep(0.11, 0.0, length(f - off * 0.6)) * step(0.93, h);
    col += star * glow(3000.0 + 9000.0 * fract(h * 57.3)) * (0.5 + 2.5 * fract(h * 131.7));
  }
  float band = exp(-22.0 * pow(dot(d, normalize(vec3(0.35, 0.9, 0.2))), 2.0));
  float dust = noise3(d * 5.0) * 0.6 + noise3(d * 11.0) * 0.3 + noise3(d * 23.0) * 0.15;
  col += band * dust * dust * vec3(0.38, 0.34, 0.42) * 0.55;
  return col;
}

// The disk where a ray crosses it: its light, and how much of what's behind it gets through
vec4 disk(vec3 at, vec3 ray, float t) {
  float r = length(at.xz);
  if (r < 3.0 || r > 12.0) return vec4(0.0);
  float phi = atan(at.z, at.x);
  // the gas goes round faster the nearer it is (Kepler: the square of the rate falls as the cube of the radius), so
  // any pattern in it is wound tighter and tighter; two patterns take turns, each fading out before it's too tight
  float rate = sqrt(0.5 / (r * r * r)) * 14.0;
  float streaks = 0.0;
  for (float k = 0.0; k < 2.0; k++) {
    float turn = fract(t / 24.0 + 0.5 * k), a = phi - rate * turn * 24.0 + 40.0 * k;
    vec2 q = r * vec2(cos(a), sin(a));
    float n = 0.55 * noise(q * 0.9 + 9.0 * k) + 0.3 * noise(q * 2.3) + 0.15 * noise(q * 5.1);
    streaks += (1.0 - abs(2.0 * turn - 1.0)) * n;
  }
  float rings = 0.6 + 0.4 * noise(vec2(r * 3.7, 0.5));
  // how hot a thin disk is, by radius (Shakura and Sunyaev's profile, 1 at its peak)
  float heat = pow(3.0 / r, 0.75) * pow(1.0 - sqrt(3.0 / r), 0.25) / 0.488;
  // the gas's speed, as someone standing still there would clock it, and the shift it gives the light sent our way
  float beta = sqrt(0.5 / (r - 1.0));
  vec3 going = vec3(-sin(phi), 0.0, cos(phi));
  float doppler = sqrt(1.0 - beta * beta) / (1.0 - beta * dot(going, -normalize(ray)));
  float shift = doppler * sqrt(1.0 - 1.0 / r);
  float edge = smoothstep(3.0, 3.4, r) * smoothstep(12.0, 7.0, r);
  float thick = edge * (0.35 + 0.65 * streaks) * rings;
  vec3 light = glow(4300.0 * heat * shift) * pow(heat, 2.5) * pow(shift, 4.0) * 0.75;
  return vec4(light * (0.3 + 1.4 * streaks * rings), clamp(thick * 1.6, 0.0, 0.97));
}

void mainImage(out vec4 o, in vec2 fc) {
  float t = iTime;
  vec2 uv = (2.0 * fc - iResolution.xy) / iResolution.y;
  // the eye: 22 radii out, a little above the disk, going slowly round and up and down
  float a = 0.045 * t + 0.6, lift = 0.11 + 0.075 * sin(0.13 * t);
  vec3 p = 22.0 * vec3(cos(a) * cos(lift), sin(lift), sin(a) * cos(lift));
  vec3 ww = normalize(-p), uu = normalize(cross(ww, vec3(0.12 * sin(0.07 * t), 1.0, 0.0))), vv = cross(uu, ww);
  vec3 v = normalize(uv.x * uu + uv.y * vv + 2.1 * ww);

  // A ray near a mass M bends as if pulled by -3M h² r / |r|⁵, where h is its angular momentum, which it keeps
  // (the orbit equation u'' + u = 3Mu², in another dress). Here M is a half, so the horizon is at 1.
  vec3 h = cross(p, v);
  float h2 = dot(h, h), through = 1.0;
  vec3 col = vec3(0.0);
  bool out_ = false;
  for (int i = 0; i < 300; i++) {
    float r2 = dot(p, p);
    if (r2 < 1.0) { through = 0.0; break; }
    if (r2 > 700.0 && dot(p, v) > 0.0) { out_ = true; break; }
    float dt = 0.07 * sqrt(r2) * min(1.0, 0.25 + abs(p.y) * 0.5 + abs(sqrt(r2) - 1.5));
    v += -1.5 * h2 * p / (r2 * r2 * sqrt(r2)) * dt;
    vec3 np = p + v * dt;
    if (p.y * np.y < 0.0) {
      vec4 d = disk(mix(p, np, p.y / (p.y - np.y)), v, t);
      col += through * d.rgb * d.a;
      through *= 1.0 - d.a;
      if (through < 0.01) break;
    }
    p = np;
  }
  if (out_ || through > 0.0) col += through * sky(normalize(v)) * (out_ ? 1.0 : 0.0);
  // the tone curve of the last pass, undone ahead of it
  col = min(col, 3.6);
  o = vec4(col / max(1.0 - 0.25 * col, 0.1), 1.0);
}
