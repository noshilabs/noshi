// THE CORNELL BOX, by Coinbase Maturity: the room Cornell's Program of Computer Graphics built, measured and
// photographed so that a renderer could be checked against the real thing, path traced. The numbers are theirs: the
// camera at (278, 273, -800) with a 0.035 lens over a 0.025 film, the light a 130 by 105 opening in the ceiling, and
// the two blocks, 165 and 330 high, where their corners were measured. Every surface is matte, as their page says to
// assume. Two things are simplified, and say so: the room is taken as square-cornered (556 by 548.8 by 559.2; the
// real one is a few units out of true), and each color is three numbers, the usual reduction of the spectra they
// publish. This is the later box, red and green with blocks. The one in the 1984 paper (Goral, Torrance, Greenberg
// and Battaile) had a blue wall and nothing inside it.
//
// Each frame every dot follows two more paths of light, up to five bounces each, aiming once at the lamp from every
// place it lands, and the picture is the average of all of them so far: grainy at first, then clean. Drag to look
// from somewhere else, and it starts again.
//
// buffer A: coarse, exact   the light gathered so far (rgb), and how many paths (a)
// buffer B: 2x2, exact      where the pointer was when they were gathered

const vec3 ROOM = vec3(556.0, 548.8, 559.2);
const vec3 WHITE = vec3(0.725, 0.71, 0.68), RED = vec3(0.63, 0.065, 0.05), GREEN = vec3(0.14, 0.45, 0.091);
const vec3 LAMP = vec3(17.0, 12.0, 4.0);
const vec2 LAMP_LOW = vec2(213.0, 227.0), LAMP_HIGH = vec2(343.0, 332.0);
const float PI = 3.14159265;

uint seed;
float rnd() {
  seed = seed * 747796405u + 2891336453u;
  uint w = ((seed >> ((seed >> 28u) + 4u)) ^ seed) * 277803737u;
  return float((w >> 22u) ^ w) / 4294967296.0;
}

// A block: its top's four corners (x and z) and its height. Where a ray goes in, if it does.
float block(vec3 ro, vec3 rd, vec2 c[4], float high, out vec3 n) {
  float near = -1e9, far = 1e9;
  vec2 mid = 0.25 * (c[0] + c[1] + c[2] + c[3]);
  n = vec3(0.0);
  for (int i = 0; i < 6; i++) {
    vec3 out_;
    float at;
    if (i < 4) {
      vec2 e = c[(i + 1) % 4] - c[i], side = normalize(vec2(e.y, -e.x));
      if (dot(side, c[i] - mid) < 0.0) side = -side;
      out_ = vec3(side.x, 0.0, side.y);
      at = dot(side, c[i]);
    } else {
      out_ = vec3(0.0, i == 4 ? 1.0 : -1.0, 0.0);
      at = i == 4 ? high : 0.0;
    }
    float along = dot(rd, out_), off = dot(ro, out_) - at;
    if (abs(along) < 1e-7) { if (off > 0.0) return -1.0; continue; }
    float t = -off / along;
    if (along < 0.0) { if (t > near) { near = t; n = out_; } }
    else far = min(far, t);
  }
  return near < far && near > 0.0 ? near : -1.0;
}

const vec2 SHORT[4] = vec2[4](vec2(130.0, 65.0), vec2(82.0, 225.0), vec2(240.0, 272.0), vec2(290.0, 114.0));
const vec2 TALL[4] = vec2[4](vec2(423.0, 247.0), vec2(265.0, 296.0), vec2(314.0, 456.0), vec2(472.0, 406.0));

// What a ray inside the room meets first: how far, which way the surface faces, and what it is
// (0 white, 1 red, 2 green, 3 the lamp, -1 out through the open front)
float meet(vec3 ro, vec3 rd, out vec3 n, out int what) {
  vec3 far = (mix(vec3(0.0), ROOM, step(0.0, rd)) - ro) / rd;
  float t;
  if (far.x < far.y && far.x < far.z) { t = far.x; n = vec3(-sign(rd.x), 0.0, 0.0); what = rd.x > 0.0 ? 1 : 2; }
  else if (far.y < far.z) {
    t = far.y; n = vec3(0.0, -sign(rd.y), 0.0); what = 0;
    vec2 q = ro.xz + rd.xz * t;
    if (rd.y > 0.0 && all(greaterThan(q, LAMP_LOW)) && all(lessThan(q, LAMP_HIGH))) what = 3;
  } else { t = far.z; n = vec3(0.0, 0.0, -1.0); what = rd.z > 0.0 ? 0 : -1; }
  vec3 m;
  float b = block(ro, rd, SHORT, 165.0, m);
  if (b > 0.0 && b < t) { t = b; n = m; what = 0; }
  b = block(ro, rd, TALL, 330.0, m);
  if (b > 0.0 && b < t) { t = b; n = m; what = 0; }
  return t;
}

// Whether anything stands between a place and the lamp: only the blocks can
bool lit(vec3 ro, vec3 rd, float far) {
  vec3 m;
  float b = block(ro, rd, SHORT, 165.0, m);
  if (b > 0.0 && b < far) return false;
  b = block(ro, rd, TALL, 330.0, m);
  return !(b > 0.0 && b < far);
}

vec3 path(vec3 ro, vec3 rd) {
  vec3 sum = vec3(0.0), left = vec3(1.0), n;
  int what;
  for (int bounce = 0; bounce < 5; bounce++) {
    float t = meet(ro, rd, n, what);
    if (what < 0) break;
    // the lamp counts when it's looked at; its light on everything else is gathered below
    if (what == 3) { if (bounce == 0) sum += left * LAMP; break; }
    vec3 p = ro + rd * t + n * 0.02, color = what == 1 ? RED : what == 2 ? GREEN : WHITE;
    vec3 to = vec3(mix(LAMP_LOW.x, LAMP_HIGH.x, rnd()), ROOM.y - 0.05, mix(LAMP_LOW.y, LAMP_HIGH.y, rnd())) - p;
    float far = length(to);
    to /= far;
    float facing = dot(n, to);
    if (facing > 0.0 && to.y > 0.0 && lit(p, to, far)) {
      sum += left * color / PI * LAMP * facing * to.y * (LAMP_HIGH.x - LAMP_LOW.x) * (LAMP_HIGH.y - LAMP_LOW.y) / (far * far);
    }
    left *= color;
    // onward, more often the way the surface faces (Lambert's cosine)
    float a = 2.0 * PI * rnd(), r = sqrt(rnd());
    vec3 u = normalize(cross(abs(n.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), n)), v = cross(n, u);
    rd = normalize(r * cos(a) * u + r * sin(a) * v + sqrt(1.0 - r * r) * n);
    ro = p;
  }
  return sum;
}

void mainA(out vec4 o, in vec2 fc) {
  vec4 so = texelFetch(iBufferA, ivec2(fc), 0);
  if (texelFetch(iBufferB, ivec2(0), 0).xy != iMouse.xy) so = vec4(0.0);
  if (iTimeDelta == 0.0) { o = so; return; }
  seed = (uint(fc.x) * 1973u + uint(fc.y) * 9277u + uint(iFrame) * 26699u) | 1u;
  rnd();
  // the eye, where Cornell's camera stood until it's dragged: then it goes round the middle of the room
  vec2 drag = iMouse.xy == vec2(0.0) ? vec2(0.0) : (iMouse.xy / iResolution.xy - 0.5) * vec2(1.5, 0.5);
  vec3 middle = vec3(278.0, 273.0, 279.6);
  vec3 eye = middle + 1079.6 * vec3(sin(drag.x) * cos(drag.y), sin(drag.y), -cos(drag.x) * cos(drag.y));
  vec3 ww = normalize(middle - eye), uu = normalize(cross(vec3(0.0, 1.0, 0.0), ww)), vv = cross(ww, uu);
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 2; i++) {
    vec2 uv = (2.0 * (fc + vec2(rnd(), rnd()) - 0.5) - iResolution.xy) / iResolution.y;
    // 0.035 of lens to 0.0125 of film either side; x runs to the left, as in their data
    vec3 rd = normalize(-uv.x * uu + uv.y * vv + 2.8 * ww);
    // into the room through its open front, or not at all
    float t = -eye.z / rd.z;
    vec3 door = eye + rd * t;
    if (t > 0.0 && door.x > 0.0 && door.x < ROOM.x && door.y > 0.0 && door.y < ROOM.y) sum += path(door, rd);
  }
  o = so + vec4(sum, 2.0);
}

void mainB(out vec4 o, in vec2 fc) { o = vec4(iMouse.xy, 0.0, 1.0); }

void mainImage(out vec4 o, in vec2 fc) {
  vec4 so = texture(iBufferA, fc / iResolution.xy);
  vec3 col = pow(so.rgb / max(so.a, 1.0) * 1.9, vec3(1.0 / 2.2));
  // the tone curve of the last pass, undone ahead of it
  col = min(col, 1.0);
  o = vec4(col / (1.0 - 0.25 * col), 1.0);
}
