// DETERMINISTIC NONPERIODIC FLOW, by Dust Limit: Edward Lorenz's three equations of 1963, with his numbers (σ = 10,
// r = 28, b = 8/3), followed by 1,048,576 points at once. They leave in a row a thousandth of a unit long, at his
// starting point, (0, 1, 0), and travel as one: out, and then round and round the left eye, a little wider each
// turn, as in his paper. When they cross to the other wing the distance between neighbors starts to double and
// double: the row is drawn out into a thread, the thread is folded over itself hundreds of times, and at last the
// points are everywhere the system can ever be. Every 24 seconds they go back to the start. Each point is one
// element of a 1024 by 1024 buffer, moved by three fourth-order Runge-Kutta steps a frame, and draws the line from
// where it was to where it is, which fades.
//
// buffer A: 1024x1024, exact, 3 steps   where each point is (xyz), and that it's begun (w)
// buffer B: coarse                       what the lines have left on the screen, fading
// trails A onto B

const float SIGMA = 10.0, RHO = 28.0, BETA = 8.0 / 3.0;  // his σ, r and b
const float PACE = 2.0;    // of the system's time to ours
const float AGAIN = 24.0;  // seconds from one start to the next
const float STEPS = 3.0;   // of buffer A, a frame
const float FADE = 2.0;    // seconds a line's light lasts
const float LIGHT = 0.12;  // of one point's line

vec3 lorenz(vec3 p) { return vec3(SIGMA * (p.y - p.x), p.x * (RHO - p.z) - p.y, p.x * p.y - BETA * p.z); }

void mainA(out vec4 o, in vec2 fc) {
  vec4 it = texelFetch(iBufferA, ivec2(fc), 0);
  // its place in the row, from 0 to 1
  float s = (floor(fc.y) * iResolution.x + floor(fc.x)) / (iResolution.x * iResolution.y);
  // a page that's just opened starts as one dot, and so does every 24th second; a picture taken at any other time
  // starts from a row long enough to be a thread by the time it's taken
  bool again = mod(iTime, AGAIN) < iTimeDelta;
  if (again || (it.w == 0.0 && iTime < 1.0)) { o = vec4((s - 0.5) * 0.001, 1.0, 0.0, 1.0); return; }
  if (it.w == 0.0) { o = vec4((s - 0.5) * vec3(16.0, 16.0, 6.0) + vec3(0.0, 1.0, 22.0), 1.0); return; }
  vec3 p = it.xyz;
  float h = PACE * min(iTimeDelta, 1.0 / 30.0) / STEPS;
  vec3 a = lorenz(p), b = lorenz(p + 0.5 * h * a), c = lorenz(p + 0.5 * h * b), d = lorenz(p + h * c);
  o = vec4(p + h * (a + 2.0 * b + 2.0 * c + d) / 6.0, 1.0);
}

// The camera goes round the z axis, which is up; what comes back is across, up and how far off
vec3 seen(vec3 p) {
  float a = 0.07 * iTime + 0.45;
  vec3 eye = vec3(74.0 * sin(a), -74.0 * cos(a), 36.0), to = normalize(vec3(0.0, 0.0, 24.5) - eye);
  vec3 across = normalize(cross(to, vec3(0.0, 0.0, 1.0))), up = cross(across, to);
  p -= eye;
  return vec3(dot(p, across), dot(p, up), dot(p, to));
}

void mainPoint(in vec4 it, in vec2 id, out vec4 at, out float size, out vec3 color) {
  at = vec4(4.0, 4.0, 0.0, 1.0);
  size = 1.0;
  color = vec3(0.0);
  // nothing is drawn from the old places to the start
  if (mod(iTime, AGAIN) <= iTimeDelta) return;
  // Its neighbor in the row. While neighbors share a dot only one in 2, 4, 8 … is drawn, that many times as bright:
  // the picture is the same, and a million lines aren't laid on one spot.
  ivec2 wide = textureSize(iBufferA, 0);
  int i = int(id.y) * wide.x + int(id.x), j = min(i + 1, wide.x * wide.y - 1);
  vec3 q = seen(texelFetch(iBufferA, ivec2(id), 0).xyz), n = seen(texelFetch(iBufferA, ivec2(j % wide.x, j / wide.x), 0).xyz);
  float apart = length(n.xy / n.z - q.xy / q.z) * 1.5 * iResolution.y;
  float skip = exp2(clamp(ceil(log2(0.6 / max(apart, 1e-6))), 0.0, 20.0));
  if (i % int(skip) != 0) return;

  q = seen(it.xyz);
  at = vec4(q.x * 3.0 * iResolution.y / iResolution.x, q.y * 3.0, 0.0, q.z);
  // the left wing in one color and the right in another, whiter where the points run fast
  vec3 wing = mix(vec3(0.06, 0.5, 1.0), vec3(1.0, 0.42, 0.07), smoothstep(-6.0, 6.0, it.x));
  float fast = length(lorenz(it.xyz)) / 160.0;
  // what a line leaves each frame adds up to the same light whatever the frame rate, and a small picture, where
  // the same light falls on fewer dots, gets less from each
  float each = min(LIGHT * pow(skip, 0.75), 500.0) * iTimeDelta / (FADE * STEPS) * min(1.5, pow(iResolution.y / 800.0, 1.5));
  color = mix(wing, vec3(1.0, 0.95, 0.9), clamp(fast - 0.5, 0.0, 0.55)) * each * (0.6 + 0.4 * fast);
}

void mainB(out vec4 o, in vec2 fc) {
  o = texture(iBufferB, fc / iResolution.xy) * exp(-iTimeDelta / FADE);
  // the last flight is wiped quicker than it would fade
  if (mod(iTime, AGAIN) < 1.0) o *= exp(-iTimeDelta / 0.25);
}

void mainImage(out vec4 o, in vec2 fc) {
  vec2 uv = (2.0 * fc - iResolution.xy) / iResolution.y;
  vec3 col = vec3(0.004, 0.006, 0.014) * (1.4 - 0.5 * dot(uv, uv));
  // the two points the wings turn about, where the system would stand still: (±6√2, ±6√2, 27)
  float c = sqrt(BETA * (RHO - 1.0));
  for (float s = -1.0; s <= 1.0; s += 2.0) {
    vec3 q = seen(vec3(s * c, s * c, RHO - 1.0));
    float d = length(uv - q.xy * 3.0 / q.z);
    col += vec3(0.5, 0.55, 0.6) * (smoothstep(0.004, 0.0, abs(d - 0.012)) * 0.5);
  }
  col += texture(iBufferB, fc / iResolution.xy).rgb;
  o = vec4(col, 1.0);
}
