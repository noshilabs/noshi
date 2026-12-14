// A HISTORY OF THE INTERNET, by Host Table: twelve dates, plotted the way the ARPANET's own maps were, white on
// black. Four computers in 1969, then every node hangs off an earlier one near it; in 2004 they fall into a few
// walled circles; under them the chains start (Litecoin's blocks four to Bitcoin's one), files go into the blocks,
// and in 2026 the nodes leave the walls and stand in rings.

const float ERA = 6.5;   // seconds a date
const int N = 60;
const float COUNT[12] = float[12](4.0, 9.0, 15.0, 24.0, 34.0, 46.0, 60.0, 60.0, 60.0, 60.0, 60.0, 60.0);
float px, walls, rings;

float hash(float n) { return fract(sin(n * 127.1) * 43758.5453); }
float seg(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0));
}
// Ink within w of something d away
float ink(float d, float w) { return 1.0 - smoothstep(w - px, w + px, d); }

// Where a node first stands: UCLA, SRI, UCSB and Utah where they are, the rest wherever
vec2 home(int i) {
  if (i == 0) return vec2(-1.12, -0.2);
  if (i == 1) return vec2(-1.3, 0.3);
  if (i == 2) return vec2(-1.27, 0.02);
  if (i == 3) return vec2(-0.62, 0.26);
  float f = float(i);
  return vec2((hash(f) - 0.5) * 2.9, (hash(f + 71.0) - 0.4) * 1.0);
}
// The node it was wired to: of three earlier ones, the nearest
int parent(int i) {
  if (i < 3) return 0;
  if (i == 3) return 1;
  vec2 h = home(i);
  int best = 0;
  float near = 1e9;
  for (int k = 0; k < 3; k++) {
    int j = int(hash(float(i) * 3.7 + float(k)) * float(i));
    float d = distance(h, home(j));
    if (d < near) { near = d; best = j; }
  }
  return best;
}
vec2 wall(int i) {
  int k = i - (i / 5) * 5;
  return vec2(-1.1 + 0.55 * float(k), k - (k / 2) * 2 == 0 ? 0.3 : -0.08);
}
vec2 ring(int i) {
  int r = i - (i / 6) * 6;
  vec2 c = vec2(-1.05 + 1.05 * float(r - (r / 3) * 3), r < 3 ? 0.36 : -0.14);
  float a = 6.2831 * float(i / 6) / 10.0 + iTime * 0.15 * (r - (r / 2) * 2 == 0 ? 1.0 : -1.0);
  return c + 0.21 * vec2(cos(a), sin(a));
}
vec2 pos(int i) {
  float f = float(i);
  vec2 inside = 0.17 * sqrt(hash(f + 9.0)) * vec2(cos(f * 2.4 + iTime * 0.3), sin(f * 2.4 + iTime * 0.3));
  return mix(mix(home(i), wall(i) + inside, walls), ring(i), rings);
}

// A chain along y: squares `size` big and `gap` apart, linked, `rate` new ones a second; marked ones hold a file
float chain(vec2 p, float y, float size, float gap, float rate, float files) {
  float x = p.x + iTime * rate * gap;
  vec2 q = vec2(mod(x, gap) - gap * 0.5, p.y - y);
  float d = abs(max(abs(q.x), abs(q.y)) - size);
  if (abs(q.x) > size) d = min(d, abs(q.y));
  float c = ink(d, 0.0015);
  if (hash(floor(x / gap) + y * 31.0) > 0.45) c = max(c, files * ink(max(abs(q.x), abs(q.y) * 0.75), size * 0.45));
  return c * step(p.x, 1.42) * smoothstep(-1.62, -1.2, p.x);
}

void mainImage(out vec4 o, in vec2 fc) {
  vec2 un = fc / iResolution.xy;
  vec2 uv = (2.0 * fc - iResolution.xy) / iResolution.y;
  px = 2.0 / iResolution.y;
  float ep = mod(iTime / ERA, 12.0);
  int era = int(ep);
  float f = fract(ep);
  walls = smoothstep(7.0, 7.7, ep) * (1.0 - smoothstep(11.0, 11.7, ep));
  rings = smoothstep(11.0, 11.8, ep);
  float n = mix(COUNT[max(era - 1, 0)], COUNT[era], smoothstep(0.0, 0.5, f));

  // a grid of dots under everything
  float I = 0.16 * ink(length(mod(uv, 0.15) - 0.075), 0.003);

  for (int i = 0; i < N; i++) {
    float alive = clamp(n - float(i), 0.0, 1.0);
    if (alive <= 0.0) break;
    vec2 a = pos(i);
    I = max(I, alive * ink(abs(length(uv - a) - 0.017), 0.003));
    if (i == 0 && rings <= 0.0) continue;
    // its line: to the node it hangs off, then to the middle of its wall, then to the next in its ring
    int after = i + 6 < N ? i + 6 : i + 6 - N;
    vec2 b = rings >= 1.0 ? ring(after) : walls >= 1.0 ? wall(i) : mix(mix(pos(parent(i)), wall(i), walls), ring(after), rings);
    I = max(I, alive * 0.5 * ink(seg(uv, a, b), 0.0013));
    // and what's travelling along it
    I = max(I, alive * ink(length(uv - mix(a, b, fract(iTime * 0.35 + hash(float(i) + 3.0)))), 0.006));
  }
  // 1969's fourth line, SRI to UCSB
  I = max(I, 0.5 * (1.0 - walls) * (1.0 - rings) * ink(seg(uv, pos(1), pos(2)), 0.0013));
  // the walls
  for (int k = 0; k < 5; k++) I = max(I, walls * ink(abs(length(uv - wall(k)) - 0.215), 0.004));

  // the chains, and the files in Litecoin's blocks
  float lh = 0.03, lw = lh * iLabelAspect * iResolution.y / iResolution.x;
  float btc = smoothstep(8.0, 8.3, ep), ltc = smoothstep(9.0, 9.3, ep);
  I = max(I, btc * chain(uv, -0.5, 0.045, 0.16, 0.25, 0.0));
  I = max(I, btc * 0.6 * iLabel(13, vec2((un.x - 0.03) / lw, (un.y - 0.275) / lh)));
  I = max(I, ltc * chain(uv, -0.7, 0.03, 0.1, 1.0, smoothstep(10.0, 10.3, ep)));
  I = max(I, ltc * 0.6 * iLabel(14, vec2((un.x - 0.03) / lw, (un.y - 0.18) / lh)));

  // the title, and the date typed out under everything
  I = max(I, 0.6 * iLabel(12, vec2((un.x - 0.03) / lw, (un.y - 0.94) / lh)));
  float ch = 0.05, cw = ch * iLabelAspect * iResolution.y / iResolution.x;
  vec2 q = vec2((un.x - 0.03) / cw, (un.y - 0.035) / ch);
  I = max(I, iLabel(era, q) * step(q.x, f * 3.0) * (1.0 - smoothstep(0.93, 1.0, f)));

  I *= smoothstep(0.0, 0.25, ep) * (1.0 - smoothstep(11.85, 12.0, ep));
  o = vec4(vec3(I) * vec3(0.92, 0.97, 1.0), 1.0);
}
