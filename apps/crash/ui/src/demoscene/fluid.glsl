// STABLE FLUIDS, by Scrypt Kiddies: Jos Stam's method (SIGGRAPH 1999) for a fluid that can't blow up, on the GPU the
// way Mark Harris laid it out in GPU Gems (2004). Every frame, on a grid half the page's size: the velocity carries
// itself along (traced backward, so any time step holds), the jets and the pointer push, the small whirls are put
// back (vorticity confinement: Fedkiw, Stam and Jensen, 2001), and thirty rounds of Jacobi find the pressure that
// takes the divergence out. Ink at the screen's full resolution rides the result; the fluid has no viscosity but
// what the arithmetic gives it. Drag to stir.
//
// buffer A: half, coarse             velocity (xy), and its curl (z)
// buffer B: half, coarse             its divergence (x), and where the pointer was (yz, w if it was down)
// buffer C: half, coarse, 30 steps   pressure
// buffer D:                          ink

const float JETS = 4.0;
const float CONFINE = 6.0;

// A jet: where it stands (in screen heights from the middle), where it aims and what it pours
void jet(float i, float t, float aspect, out vec2 at, out vec2 aim, out vec3 ink) {
  float a = 6.2831853 * i / JETS + 0.11 * t;
  at = vec2(0.36 * aspect * 0.8 * cos(a), 0.36 * sin(a));
  float b = a + 3.14159 + 0.8 * sin(0.53 * t + i * 2.1);
  aim = vec2(cos(b), sin(b));
  // four inks that mix well: vermilion, azure, gold and viridian, each drifting a little toward the next
  vec3 inks[4] = vec3[4](vec3(1.0, 0.16, 0.05), vec3(0.04, 0.32, 1.0), vec3(1.0, 0.62, 0.08), vec3(0.03, 0.75, 0.5));
  float k = i + 0.5 + 0.5 * sin(0.07 * t + i);
  ink = mix(inks[int(k) % 4], inks[(int(k) + 1) % 4], fract(k));
}

// How much of a jet reaches a place, and how hard it's on (they breathe, out of step)
float pour(vec2 p, vec2 at, float i, float t) {
  vec2 d = p - at;
  return exp(-dot(d, d) / 0.0006) * (0.55 + 0.45 * sin(0.9 * t + i * 1.7));
}

// The velocity with its divergence taken out, in grid cells a second
vec2 flow(vec2 uv) {
  vec2 px = 1.0 / vec2(textureSize(iBufferC, 0));
  vec2 grad = 0.5 * vec2(
    texture(iBufferC, uv + vec2(px.x, 0.0)).x - texture(iBufferC, uv - vec2(px.x, 0.0)).x,
    texture(iBufferC, uv + vec2(0.0, px.y)).x - texture(iBufferC, uv - vec2(0.0, px.y)).x);
  return texture(iBufferA, uv).xy - grad;
}

void mainA(out vec4 o, in vec2 fc) {
  vec2 res = iResolution.xy, px = 1.0 / res, uv = fc * px;
  float dt = min(iTimeDelta, 1.0 / 30.0);
  if (dt == 0.0) { o = texture(iBufferA, uv); return; }

  // advection: what's here now is what was upstream a moment ago
  vec2 v = flow(uv - dt * flow(uv) * px);

  // confinement: push around every whirl, the way it already turns
  float w = texture(iBufferA, uv).z;
  vec2 n = vec2(
    abs(texture(iBufferA, uv + vec2(px.x, 0.0)).z) - abs(texture(iBufferA, uv - vec2(px.x, 0.0)).z),
    abs(texture(iBufferA, uv + vec2(0.0, px.y)).z) - abs(texture(iBufferA, uv - vec2(0.0, px.y)).z));
  n /= length(n) + 1e-4;
  v += CONFINE * dt * w * vec2(n.y, -n.x);

  vec2 p = (fc - 0.5 * res) / res.y;
  for (float i = 0.0; i < JETS; i++) {
    vec2 at, aim; vec3 ink;
    jet(i, iTime, res.x / res.y, at, aim, ink);
    v = mix(v, aim * 0.75 * res.y, min(1.0, pour(p, at, i, iTime)));
  }
  // the pointer drags the fluid with it
  vec4 was = texture(iBufferB, vec2(0.5));
  if (iMouse.z > 0.0 && was.w > 0.5) {
    vec2 d = fc - iMouse.xy;
    v += (iMouse.xy - was.yz) / dt * 0.6 * exp(-dot(d, d) / (0.0009 * res.y * res.y));
  }
  // walls
  if (fc.x < 1.5 || fc.y < 1.5 || fc.x > res.x - 1.5 || fc.y > res.y - 1.5) v = vec2(0.0);

  vec2 l = texture(iBufferA, uv - vec2(px.x, 0.0)).xy, r = texture(iBufferA, uv + vec2(px.x, 0.0)).xy;
  vec2 b = texture(iBufferA, uv - vec2(0.0, px.y)).xy, t = texture(iBufferA, uv + vec2(0.0, px.y)).xy;
  o = vec4(v, 0.5 * ((r.y - l.y) - (t.x - b.x)), 1.0);
}

void mainB(out vec4 o, in vec2 fc) {
  vec2 px = 1.0 / iResolution.xy, uv = fc * px;
  float l = texture(iBufferA, uv - vec2(px.x, 0.0)).x, r = texture(iBufferA, uv + vec2(px.x, 0.0)).x;
  float b = texture(iBufferA, uv - vec2(0.0, px.y)).y, t = texture(iBufferA, uv + vec2(0.0, px.y)).y;
  o = vec4(0.5 * (r - l + t - b), iMouse.xy, iMouse.z > 0.0 ? 1.0 : 0.0);
}

// One round of Jacobi on the Poisson equation: the pressure whose gradient cancels the divergence
void mainC(out vec4 o, in vec2 fc) {
  vec2 px = 1.0 / iResolution.xy, uv = fc * px;
  float sum = texture(iBufferC, uv - vec2(px.x, 0.0)).x + texture(iBufferC, uv + vec2(px.x, 0.0)).x +
    texture(iBufferC, uv - vec2(0.0, px.y)).x + texture(iBufferC, uv + vec2(0.0, px.y)).x;
  o = vec4((sum - texture(iBufferB, uv).x) * 0.25, 0.0, 0.0, 1.0);
}

void mainD(out vec4 o, in vec2 fc) {
  vec2 res = iResolution.xy, uv = fc / res;
  float dt = min(iTimeDelta, 1.0 / 30.0);
  if (dt == 0.0) { o = texture(iBufferD, uv); return; }
  vec3 ink = texture(iBufferD, uv - dt * flow(uv) / vec2(textureSize(iBufferA, 0))).rgb * exp(-0.45 * dt);

  vec2 p = (fc - 0.5 * res) / res.y;
  for (float i = 0.0; i < JETS; i++) {
    vec2 at, aim; vec3 hue;
    jet(i, iTime, res.x / res.y, at, aim, hue);
    ink = mix(ink, hue * 1.5, min(1.0, pour(p, at, i, iTime)));
  }
  if (iMouse.z > 0.0) {
    vec2 d = fc - iMouse.xy;
    ink += vec3(1.0, 0.95, 0.85) * 6.0 * dt * exp(-dot(d, d) / (0.0006 * res.y * res.y));
  }
  o = vec4(ink, 1.0);
}

void mainImage(out vec4 o, in vec2 fc) {
  vec2 res = iResolution.xy, px = 1.0 / res, uv = fc * px;
  vec3 ink = texture(iBufferD, uv).rgb;
  // lit from the upper left, as if the ink stood a little above the page
  float l = dot(texture(iBufferD, uv - vec2(px.x, 0.0)).rgb, vec3(0.34)), r = dot(texture(iBufferD, uv + vec2(px.x, 0.0)).rgb, vec3(0.34));
  float b = dot(texture(iBufferD, uv - vec2(0.0, px.y)).rgb, vec3(0.34)), t = dot(texture(iBufferD, uv + vec2(0.0, px.y)).rgb, vec3(0.34));
  vec3 n = normalize(vec3((l - r) * res.y * 0.004, (b - t) * res.y * 0.004, 1.0));
  float lit = 0.6 + 0.65 * dot(n, normalize(vec3(-0.5, 0.6, 0.62)));
  float shine = pow(max(dot(n, normalize(vec3(-0.35, 0.45, 0.82))), 0.0), 60.0);
  vec3 col = ink * lit + shine * 0.35 * smoothstep(0.02, 0.3, dot(ink, vec3(0.34)));
  // the tone curve of the last pass, undone ahead of it
  col = col / max(1.0 - 0.25 * col, 0.2);
  o = vec4(col, 1.0);
}
