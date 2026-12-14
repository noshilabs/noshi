// crash-ui — Mina Sato's kitchen: the four packs of low-poly food she sells on the demo network, made in code. On the
// network every file is an inscription and a pack is a collection, a parent with its models as children; each model
// here is a real GLB (model/gltf-binary, glTF 2.0) that any viewer opens, and lowpoly.js is the one that sites use.
//
// The models are built from a small kit of faceted shapes (a lathe, which makes cylinders, cones, spheres, bowls and
// rings; an extrusion of a flat outline; a tube swept along a path; a chamfered box; an icosphere; a slab), moved,
// bent and jittered by a seeded random number, so the same code always makes the same bytes. Shading is flat: every
// triangle has its own three vertices and its own normal, and its colour is in the vertices (COLOR_0). One mesh per
// model, about one unit across, centred on the origin and sitting on y = 0.

export interface FoodItem { file: string; title: string; glb: () => Uint8Array }
export interface FoodPack { id: string; title: string; blurb: string; items: FoodItem[] }

type V = [number, number, number];
type P2 = [number, number];
type Rng = () => number;
/** A colour (0xRRGGBB, sRGB) for each band of a lathe, extrusion or tube: band k, segment j around. */
type Paint = number | ((k: number, j: number) => number);

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const plus = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V, s: number): V => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V): V => mul(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1));

/** A random number from a name: mulberry32, seeded by a hash of the text. */
function seeded(text: string): Rng {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  let s = h >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const within = (r: Rng, a: number, b: number): number => a + (b - a) * r();

/** A colour a little lighter (f > 0) or darker (f < 0). */
function shade(rgb: number, f: number): number {
  const c = (s: number) => Math.max(0, Math.min(255, Math.round(((rgb >> s) & 255) * (1 + f))));
  return (c(16) << 16) | (c(8) << 8) | c(0);
}

// ---------------------------------------------------------------------------------------------------------------
// A part: points, and triangles between them with a colour each. Points are shared while a part is being shaped, so
// a jitter keeps it whole; they're split into faces only when the model is baked.

interface Hit { p: V; n: V; rgb: number }

class Part {
  v: V[] = [];
  f: number[] = [];
  c: number[] = [];

  pt(p: V): number {
    this.v.push(p);
    return this.v.length - 1;
  }

  /** A triangle; with a hint, it's turned to face that way. */
  tri(a: number, b: number, c: number, rgb: number, hint?: V): void {
    if (a === b || b === c || a === c) return;
    if (hint) {
      const A = this.v[a]!, n = cross(sub(this.v[b]!, A), sub(this.v[c]!, A));
      if (dot(n, hint) < 0) [b, c] = [c, b];
    }
    this.f.push(a, b, c);
    this.c.push(rgb);
  }

  quad(a: number, b: number, c: number, d: number, rgb: number, hint?: V): void {
    this.tri(a, b, c, rgb, hint);
    this.tri(a, c, d, rgb, hint);
  }

  /** Skins rings of points in order, as a lathe does: each ring the same length, a pole being one point repeated. */
  bands(rings: number[][], paint: Paint, closed = false, wrap = true): this {
    const K = closed ? rings.length : rings.length - 1;
    for (let k = 0; k < K; k++) {
      const A = rings[k]!, B = rings[(k + 1) % rings.length]!, n = A.length, m = wrap ? n : n - 1;
      for (let j = 0; j < m; j++) {
        const j2 = (j + 1) % n, rgb = typeof paint === 'number' ? paint : paint(k, j);
        this.tri(A[j]!, A[j2]!, B[j2]!, rgb);
        this.tri(A[j]!, B[j2]!, B[j]!, rgb);
      }
    }
    return this;
  }

  map(fn: (p: V) => V): this {
    this.v = this.v.map(fn);
    return this;
  }

  move(x: number, y: number, z: number): this {
    return this.map((p) => [p[0] + x, p[1] + y, p[2] + z]);
  }

  /** Scales it; a mirror turns the triangles over too, so they still face out. */
  size(x: number, y = x, z = x): this {
    this.map((p) => [p[0] * x, p[1] * y, p[2] * z]);
    if (x * y * z < 0)
      for (let i = 0; i < this.f.length; i += 3) [this.f[i + 1], this.f[i + 2]] = [this.f[i + 2]!, this.f[i + 1]!];
    return this;
  }

  /** Turns it about an axis through the origin, in degrees. */
  turn(axis: 'x' | 'y' | 'z', deg: number): this {
    const c = Math.cos(deg * DEG), s = Math.sin(deg * DEG);
    return this.map(([x, y, z]): V =>
      axis === 'x' ? [x, y * c - z * s, y * s + z * c] : axis === 'y' ? [x * c + z * s, y, -x * s + z * c] : [x * c - y * s, x * s + y * c, z],
    );
  }

  /** Puts its own x and y axes along X and Y (made square to each other) at o. */
  orient(o: V, X: V, Y: V): this {
    const y = unit(Y), x = unit(sub(X, mul(y, dot(X, y)))), z = cross(x, y);
    return this.map((p) => plus(o, plus(mul(x, p[0]), plus(mul(y, p[1]), mul(z, p[2])))));
  }

  /** Stands it on a surface: its y along the normal, spun about it, sunk a little in. */
  stick(at: Hit, spin: number, sink = 0): this {
    const n = at.n, ref: V = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const t1 = unit(cross(ref, n)), t2 = cross(n, t1);
    return this.orient(sub(at.p, mul(n, sink)), plus(mul(t1, Math.cos(spin * DEG)), mul(t2, Math.sin(spin * DEG))), n);
  }

  /** Moves each point a little at random (only those `where` says), keeping shared points together. */
  jitter(amount: number, r: Rng, w: V = [1, 1, 1], where?: (p: V) => boolean): this {
    this.v = this.v.map((p) => (where && !where(p) ? p : [p[0] + (r() * 2 - 1) * amount * w[0], p[1] + (r() * 2 - 1) * amount * w[1], p[2] + (r() * 2 - 1) * amount * w[2]]));
    return this;
  }

  /** Recolours faces by their centre and normal. */
  paint(fn: (c: V, n: V, rgb: number) => number): this {
    for (let i = 0; i < this.c.length; i++) {
      const a = this.v[this.f[i * 3]!]!, b = this.v[this.f[i * 3 + 1]!]!, c = this.v[this.f[i * 3 + 2]!]!;
      this.c[i] = fn(mul(plus(a, plus(b, c)), 1 / 3), unit(cross(sub(b, a), sub(c, a))), this.c[i]!);
    }
    return this;
  }

  add(...parts: Part[]): this {
    for (const p of parts) {
      const o = this.v.length;
      this.v.push(...p.v);
      for (const i of p.f) this.f.push(i + o);
      this.c.push(...p.c);
    }
    return this;
  }

  /** The nearest face a ray meets (Möller and Trumbore's test), with its outward normal and colour. */
  hit(o: V, d: V): Hit | null {
    let best = Infinity, n: V = [0, 1, 0], rgb = 0;
    for (let f = 0; f < this.f.length; f += 3) {
      const a = this.v[this.f[f]!]!, e1 = sub(this.v[this.f[f + 1]!]!, a), e2 = sub(this.v[this.f[f + 2]!]!, a);
      const pv = cross(d, e2), det = dot(e1, pv);
      if (Math.abs(det) < 1e-12) continue;
      const tv = sub(o, a), u = dot(tv, pv) / det;
      if (u < 0 || u > 1) continue;
      const q = cross(tv, e1), w = dot(d, q) / det;
      if (w < 0 || u + w > 1) continue;
      const t = dot(e2, q) / det;
      if (t > 1e-6 && t < best) [best, n, rgb] = [t, unit(cross(e1, e2)), this.c[f / 3]!];
    }
    return best < Infinity ? { p: plus(o, mul(d, best)), n, rgb } : null;
  }

  top(): number {
    return Math.max(...this.v.map((p) => p[1]));
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The kit.

/** A flat outline's signed area (x right, z up); a lathe's rings come out negative, and so must every ring here. */
function area(poly: P2[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!, b = poly[(i + 1) % poly.length]!;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

function circle(n: number, r: number, phase = 0): P2[] {
  const out: P2[] = [];
  for (let i = 0; i < n; i++) out.push([r * Math.cos(phase + (TAU * i) / n), r * Math.sin(phase + (TAU * i) / n)]);
  return out;
}

/** An outline moved in by d at every edge (out, if d is negative), its corners mitred. */
function inset(poly: P2[], d: number): P2[] {
  if (d === 0) return poly;
  const s = Math.sign(area(poly)), n = poly.length;
  const inward = (a: P2, b: P2): P2 => {
    const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
    return [(-dz / l) * s, (dx / l) * s];
  };
  return poly.map((p, i) => {
    const n1 = inward(poly[(i + n - 1) % n]!, p), n2 = inward(p, poly[(i + 1) % n]!);
    const k = d / Math.max(0.3, 1 + n1[0] * n2[0] + n1[1] * n2[1]);
    return [p[0] + (n1[0] + n2[0]) * k, p[1] + (n1[1] + n2[1]) * k];
  });
}

/** What's left of an outline on the side of a line where a*x + b*z + c >= 0 (Sutherland and Hodgman). */
function cut(poly: P2[], a: number, b: number, c: number): P2[] {
  const out: P2[] = [], f = (p: P2) => a * p[0] + b * p[1] + c;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!, q = poly[(i + 1) % poly.length]!, fp = f(p), fq = f(q);
    if (fp >= 0) out.push(p);
    if (fp >= 0 !== fq >= 0) {
      const t = fp / (fp - fq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out;
}

/** Turned on a lathe: a profile of [radius, height] points, bottom to top up the outside (and down the inside, for a
 *  cup), taken round the y axis in `seg` facets. A radius of 0 is a pole. A sweep under 360 degrees leaves it open. */
function lathe(profile: P2[], seg: number, paint: Paint, o: { sweep?: number; start?: number; closed?: boolean } = {}): Part {
  const p = new Part(), sweep = o.sweep ?? 360, start = o.start ?? 0, full = sweep >= 360, cols = full ? seg : seg + 1;
  const rings = profile.map(([r, y]) => {
    if (r <= 1e-9) return new Array<number>(cols).fill(p.pt([0, y, 0]));
    const ring: number[] = [];
    for (let j = 0; j < cols; j++) {
      const t = (start + (sweep * j) / seg) * DEG;
      ring.push(p.pt([r * Math.sin(t), y, r * Math.cos(t)]));
    }
    return ring;
  });
  return p.bands(rings, paint, o.closed ?? false, full);
}

/** A ball: a lathe of a half circle, pole to pole. */
function ball(r: number, seg: number, rings: number, rgb: number): Part {
  const profile: P2[] = [];
  for (let k = 0; k <= rings; k++) profile.push([r * Math.sin((Math.PI * k) / rings), -r * Math.cos((Math.PI * k) / rings)]);
  return lathe(profile, seg, rgb);
}

/** A ring (a torus): a lathe of a closed circle. */
function ring(R: number, r: number, seg: number, around: number, paint: Paint, sweep = 360, start = 0): Part {
  const profile: P2[] = [];
  for (let a = 0; a < around; a++) {
    const t = -Math.PI / 2 + (TAU * a) / around;
    profile.push([R + r * Math.cos(t), r * Math.sin(t)]);
  }
  return lathe(profile, seg, paint, { closed: true, sweep, start });
}

/** An outline in the ground plane (x, z) raised through a profile of [inset, height] rings, with flat caps; the
 *  bands count from the bottom cap (0) up to the top cap. A ring inset at the same height is a ring on the cap. */
function extrude(poly: P2[], profile: P2[], paint: Paint, caps: 'both' | 'top' = 'both'): Part {
  const p = new Part(), outline = area(poly) > 0 ? poly.slice().reverse() : poly;
  const cx = outline.reduce((s, q) => s + q[0], 0) / outline.length, cz = outline.reduce((s, q) => s + q[1], 0) / outline.length;
  const rings = profile.map(([d, y]) => inset(outline, d).map(([x, z]) => p.pt([x, y, z])));
  const pole = (y: number) => new Array<number>(outline.length).fill(p.pt([cx, y, cz]));
  if (caps === 'both') rings.unshift(pole(profile[0]![1]));
  rings.push(pole(profile[profile.length - 1]![1]));
  return p.bands(rings, paint);
}

/** A tube swept along a path: at each point, a cross-section in (side, up) that may change along the way. With
 *  caps, band 0 is the start cap. */
function sweep(path: V[], section: (i: number, t: number) => P2[], paint: Paint, o: { up?: V; caps?: boolean } = {}): Part {
  const p = new Part(), up = o.up ?? [0, 1, 0], n = path.length, rings: number[][] = [];
  const mid = Math.floor(n / 2), flip = area(section(mid, mid / (n - 1))) > 0;
  const ends: V[] = [];
  for (let i = 0; i < n; i++) {
    const c = path[i]!, T = unit(sub(path[Math.min(n - 1, i + 1)]!, path[Math.max(0, i - 1)]!));
    let N = cross(T, up);
    if (Math.hypot(...N) < 1e-6) N = cross(T, [1, 0, 0]);
    N = unit(N);
    const B = cross(N, T);
    let sec = section(i, i / (n - 1));
    if (flip) sec = sec.slice().reverse();
    const pts = sec.map(([u, v]) => plus(c, plus(mul(N, u), mul(B, v))));
    rings.push(pts.map((q) => p.pt(q)));
    if (i === 0 || i === n - 1) ends.push(mul(pts.reduce((s, q) => plus(s, q), [0, 0, 0] as V), 1 / pts.length));
  }
  if (o.caps) {
    rings.unshift(new Array<number>(rings[0]!.length).fill(p.pt(ends[0]!)));
    rings.push(new Array<number>(rings[0]!.length).fill(p.pt(ends[1]!)));
  }
  return p.bands(rings, paint);
}

/** A box, centred, its edges chamfered by ch: six faces, twelve bevels and eight corners. */
function box(w: number, h: number, d: number, ch: number, paint: number | ((n: V) => number)): Part {
  const p = new Part(), X = w / 2, Y = h / 2, Z = d / 2, idx = new Map<string, number>();
  const col = (n: V) => (typeof paint === 'number' ? paint : paint(n));
  const at = (sx: number, sy: number, sz: number, face: 'x' | 'y' | 'z') => {
    const key = `${sx}${sy}${sz}${face}`;
    let i = idx.get(key);
    if (i === undefined) {
      i = p.pt([sx * (face === 'x' ? X : X - ch), sy * (face === 'y' ? Y : Y - ch), sz * (face === 'z' ? Z : Z - ch)]);
      idx.set(key, i);
    }
    return i;
  };
  const S = [-1, 1];
  for (const s of S) {
    p.quad(at(s, -1, -1, 'x'), at(s, 1, -1, 'x'), at(s, 1, 1, 'x'), at(s, -1, 1, 'x'), col([s, 0, 0]), [s, 0, 0]);
    p.quad(at(-1, s, -1, 'y'), at(1, s, -1, 'y'), at(1, s, 1, 'y'), at(-1, s, 1, 'y'), col([0, s, 0]), [0, s, 0]);
    p.quad(at(-1, -1, s, 'z'), at(1, -1, s, 'z'), at(1, 1, s, 'z'), at(-1, 1, s, 'z'), col([0, 0, s]), [0, 0, s]);
  }
  if (ch > 0)
    for (const a of S)
      for (const b of S) {
        p.quad(at(a, b, -1, 'x'), at(a, b, 1, 'x'), at(a, b, 1, 'y'), at(a, b, -1, 'y'), col(unit([a, b, 0])), [a, b, 0]);
        p.quad(at(a, -1, b, 'x'), at(a, 1, b, 'x'), at(a, 1, b, 'z'), at(a, -1, b, 'z'), col(unit([a, 0, b])), [a, 0, b]);
        p.quad(at(-1, a, b, 'y'), at(1, a, b, 'y'), at(1, a, b, 'z'), at(-1, a, b, 'z'), col(unit([0, a, b])), [0, a, b]);
        for (const c of S) p.tri(at(a, b, c, 'x'), at(a, b, c, 'y'), at(a, b, c, 'z'), col(unit([a, b, c])), [a, b, c]);
      }
  return p;
}

/** An icosphere: the twenty faces of an icosahedron, each cut in four `detail` times and pushed out to the ball. */
function ico(r: number, detail: number, rgb: number): Part {
  const g = (1 + Math.sqrt(5)) / 2;
  let v: V[] = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]];
  let f = [0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1];
  v = v.map(unit);
  for (let d = 0; d < detail; d++) {
    const mid = new Map<string, number>(), next: number[] = [];
    const m = (a: number, b: number) => {
      const key = a < b ? `${a}.${b}` : `${b}.${a}`;
      let i = mid.get(key);
      if (i === undefined) {
        i = v.push(unit(plus(v[a]!, v[b]!))) - 1;
        mid.set(key, i);
      }
      return i;
    };
    for (let i = 0; i < f.length; i += 3) {
      const a = f[i]!, b = f[i + 1]!, c = f[i + 2]!, ab = m(a, b), bc = m(b, c), ca = m(c, a);
      next.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca);
    }
    f = next;
  }
  const p = new Part();
  p.v = v.map((q) => mul(q, r));
  for (let i = 0; i < f.length; i += 3) {
    const a = f[i]!, b = f[i + 1]!, c = f[i + 2]!;
    p.tri(a, b, c, rgb, plus(p.v[a]!, plus(p.v[b]!, p.v[c]!)));
  }
  return p;
}

/** A slab: a surface of nu by nv cells, top(u, v) for u and v in 0..1, given a thickness straight down and walls. */
function slab(nu: number, nv: number, top: (u: number, v: number) => V, thick: number, paint: (i: number, j: number, side: 'top' | 'edge' | 'bottom') => number): Part {
  const p = new Part(), T: number[][] = [], B: number[][] = [];
  for (let i = 0; i <= nu; i++) {
    T.push([]);
    B.push([]);
    for (let j = 0; j <= nv; j++) {
      const q = top(i / nu, j / nv);
      T[i]!.push(p.pt(q));
      B[i]!.push(p.pt([q[0], q[1] - thick, q[2]]));
    }
  }
  const at = (G: number[][], i: number, j: number) => G[i]![j]!;
  for (let i = 0; i < nu; i++)
    for (let j = 0; j < nv; j++) {
      p.quad(at(T, i, j), at(T, i + 1, j), at(T, i + 1, j + 1), at(T, i, j + 1), paint(i, j, 'top'), [0, 1, 0]);
      p.quad(at(B, i, j), at(B, i + 1, j), at(B, i + 1, j + 1), at(B, i, j + 1), paint(i, j, 'bottom'), [0, -1, 0]);
    }
  // The walls go round the edge; each faces out from the slab's middle.
  const c = top(0.5, 0.5), loop: [number, number, number, number][] = [];
  for (let i = 0; i < nu; i++) loop.push([i, 0, i + 1, 0], [i, nv, i + 1, nv]);
  for (let j = 0; j < nv; j++) loop.push([0, j, 0, j + 1], [nu, j, nu, j + 1]);
  for (const [i1, j1, i2, j2] of loop) {
    const m = mul(plus(p.v[at(T, i1, j1)]!, p.v[at(T, i2, j2)]!), 0.5), out = sub(m, c);
    p.quad(at(T, i1, j1), at(T, i2, j2), at(B, i2, j2), at(B, i1, j1), paint(Math.min(i1, nu - 1), Math.min(j1, nv - 1), 'edge'), [out[0], 0, out[2]]);
  }
  return p;
}

/** Scales each point out from the y axis by fn(angle round it, height). */
const radial = (fn: (t: number, y: number) => number) => (p: V): V => {
  const s = fn(Math.atan2(p[0], p[2]), p[1]);
  return [p[0] * s, p[1], p[2] * s];
};

/** Half of a lathe, cut through its axis: the skin swept 180 degrees (x >= 0), and the flat cut face in the plane x = 0,
 *  facing -x, raised through `face` rings (inset, 0) as an extrusion's cap is. */
function halved(profile: P2[], seg: number, skin: number, face: P2[], paint: Paint): Part {
  const down = profile.map(([r, y]): P2 => [r, -y]), up = profile.filter(([r]) => r > 0).reverse().map(([r, y]): P2 => [-r, -y]);
  return lathe(profile, seg, skin, { sweep: 180 }).add(extrude([...down, ...up], face, paint, 'top').orient([0, 0, 0], [0, 0, 1], [-1, 0, 0]));
}

/** A leaf: a pointed oval along +x from the origin, folded a little at its rib, one half a shade darker. */
function leaf(len: number, wid: number, rgb: number): Part {
  const pts: P2[] = [], n = 7;
  for (let i = 0; i <= n; i++) pts.push([len * (i / n), wid * Math.sin((Math.PI * i) / n) * (1 - 0.25 * (i / n))]);
  for (let i = n - 1; i >= 1; i--) pts.push([len * (i / n), -wid * Math.sin((Math.PI * i) / n) * (1 - 0.25 * (i / n))]);
  return extrude(pts, [[0, 0], [0, len * 0.06]], rgb)
    .map(([x, y, z]) => [x, y + Math.abs(z) * 0.45 - 0.35 * len * (x / len) ** 2, z])
    .paint((c, _n, k) => (c[2] < 0 ? shade(k, -0.12) : k));
}

// ---------------------------------------------------------------------------------------------------------------
// Breakfast.

function friedEgg(r: Rng): Part {
  const WHITE = 0xfbf7ee, LACE = 0xe2b46c, FRILL = 0xf4e2bd, YOLK = 0xf9ad2a;
  const white = lathe([[0, 0], [0.48, 0], [0.52, 0.022], [0.5, 0.05], [0.4, 0.068], [0.24, 0.08], [0, 0.085]], 22, (k) => (k === 1 ? LACE : k === 2 ? FRILL : WHITE))
    .map(radial((t) => 1 + 0.08 * Math.sin(3 * t + 0.6) + 0.05 * Math.sin(5 * t + 2.1)))
    .jitter(0.008, r, [0.5, 1, 0.5], (p) => p[1] > 0.01);
  const yolk = ball(0.165, 14, 8, YOLK).size(1, 0.7, 1).move(0.07, 0.085, -0.04);
  return white.add(yolk);
}

function pancakes(r: Rng): Part {
  const BROWN = 0xc9813a, EDGE = 0xe0a85e, CREAM = 0xf4d79c, SYRUP = 0xb5561c, BUTTER = 0xffe48a;
  const m = new Part();
  let ox = 0, oz = 0;
  for (let i = 0; i < 4; i++) {
    const phase = within(r, 0, TAU);
    ox = within(r, -0.025, 0.025);
    oz = within(r, -0.025, 0.025);
    m.add(
      lathe([[0, 0], [0.4, 0], [0.44, 0.02], [0.455, 0.05], [0.44, 0.075], [0.4, 0.088], [0, 0.092]], 20, (k) => (k === 0 || k === 5 ? BROWN : k === 1 || k === 4 ? EDGE : CREAM))
        .map(radial((t) => 1 + 0.025 * Math.sin(2 * t + phase)))
        .move(ox, i * 0.082, oz),
    );
  }
  const y = 3 * 0.082 + 0.09;
  const pool = lathe([[0, 0], [0.32, 0], [0.335, 0.012], [0.31, 0.024], [0.15, 0.03], [0, 0.031]], 30, SYRUP)
    .map(radial((t) => 1 + 0.36 * Math.max(0, Math.cos(3 * (t - 0.4))) ** 4 + 0.04 * Math.sin(7 * t)))
    .move(ox, y - 0.014, oz);
  m.add(pool);
  for (let k = 0; k < 3; k++) {
    const t = 0.4 + (k * TAU) / 3, drop = 0.05 + 0.025 * k;
    m.add(ball(0.034, 8, 6, SYRUP).size(1, 1 + drop * 14, 0.75).move(0, -drop * 0.5, 0.452).turn('y', t / DEG).move(ox, y - 0.02, oz));
  }
  m.add(box(0.17, 0.065, 0.17, 0.018, BUTTER).turn('y', 22).move(ox, y + 0.045, oz));
  return m;
}

function coffee(): Part {
  const CUP = 0xe07a5f, GLAZE = 0xf5ede0, COFFEE = 0x6b3a22, CREMA = 0xb07a4a, FOAM = 0xf0dcc0;
  const cup = lathe(
    [[0, 0.03], [0.18, 0.03], [0.2, 0.05], [0.23, 0.1], [0.27, 0.2], [0.3, 0.32], [0.315, 0.42], [0.305, 0.44], [0.29, 0.435], [0.28, 0.4], [0.272, 0.37], [0.16, 0.37], [0.09, 0.372], [0, 0.374]],
    18,
    (k) => (k <= 5 ? CUP : k <= 9 ? GLAZE : k === 10 ? COFFEE : k === 11 ? CREMA : FOAM),
  );
  const handle = ring(0.095, 0.03, 10, 8, CUP, 230, 90 - 115).size(1, 1.25, 1).turn('x', 90).move(0.3, 0.24, 0);
  const saucer = lathe([[0, 0], [0.2, 0], [0.23, 0.018], [0.4, 0.03], [0.48, 0.055], [0.47, 0.068], [0.4, 0.05], [0.24, 0.04], [0, 0.04]], 22, (k) => (k === 4 ? CUP : GLAZE));
  return saucer.add(cup, handle);
}

function toast(r: Rng): Part {
  const CRUST = 0xb9692f, CRUMB = 0xedb869, BUTTER = 0xffe38a, MELT = 0xf7d072;
  const half: P2[] = [[0, -0.46], [0.3, -0.46], [0.37, -0.43], [0.4, -0.36], [0.4, 0.08], [0.44, 0.16], [0.47, 0.26], [0.45, 0.37], [0.39, 0.45], [0.29, 0.5], [0.16, 0.51], [0.05, 0.49]];
  const outline = [...half, [0, 0.48] as P2, ...half.slice(1).reverse().map(([x, z]): P2 => [-x, z])].map(([x, z]): P2 => [x, -z]);
  const bread = extrude(outline, [[0.03, 0], [0, 0.03], [0, 0.1], [0.025, 0.125], [0.06, 0.13], [0.16, 0.132]], (k) => (k <= 4 ? CRUST : CRUMB)).jitter(0.004, r, [0, 1, 0], (p) => p[1] > 0.13);
  const melt = lathe([[0, 0], [0.16, 0], [0.17, 0.006], [0, 0.008]], 16, MELT).map(radial((t) => 1 + 0.12 * Math.sin(3 * t) + 0.06 * Math.sin(5 * t + 1))).move(0.02, 0.13, 0.03);
  const butter = box(0.2, 0.06, 0.18, 0.016, BUTTER).turn('y', 18).move(0.02, 0.165, 0.03);
  return bread.add(melt, butter);
}

function croissant(): Part {
  const GOLD = 0xd98b3a, LIGHT = 0xeaae5c, TIP = 0xc07330, SEAM = 0xa9602a, LOBES = 5, n = 31;
  const path: V[] = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1), a = (-80 + 160 * t) * DEG;
    path.push([0.42 * Math.sin(a), -0.03 * (2 * t - 1) ** 2, 0.42 * Math.cos(a)]);
  }
  const fat = (t: number) => {
    const env = Math.sin(Math.PI * t) ** 0.8, pinch = 0.74 + 0.26 * Math.abs(Math.sin(Math.PI * LOBES * t)) ** 0.6;
    return 0.21 * env * pinch * (0.8 + 0.2 * Math.sin(Math.PI * t));
  };
  return sweep(path, (_i, t) => circle(10, fat(t)).map(([u, v]): P2 => [u, v * 0.8]), (k) => {
    const t = ((k + 0.5) / (n - 1)) * LOBES, lobe = Math.floor(t), f = t - lobe;
    return f < 0.16 || f > 0.84 ? SEAM : lobe === 0 || lobe === LOBES - 1 ? TIP : lobe % 2 ? LIGHT : GOLD;
  }).map(([x, y, z]) => [x, y < -0.07 ? -0.07 + (y + 0.07) * 0.25 : y, z]);
}

function bacon(): Part {
  const MEAT = 0xc8503f, DEEP = 0xa33a2d, FAT = 0xf6d5b8;
  const rows = [FAT, MEAT, DEEP, FAT, MEAT, MEAT, FAT];
  return slab(30, rows.length, (u, v) => {
    const x = -0.5 + u, w = 0.13 + 0.012 * Math.sin(u * 11);
    return [x, 0.05 + 0.045 * Math.sin(u * TAU * 1.6 + v * 0.9), (-1 + 2 * v) * w + 0.03 * Math.sin(u * 5)];
  }, 0.032, (i, j, side) => {
    const rgb = rows[j]!;
    return side === 'bottom' ? shade(rgb, -0.1) : i === 0 || i === 29 ? shade(rgb, -0.12) : rgb;
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Street food.

function burger(r: Rng): Part {
  const BUN = 0xe39a47, CRUMB = 0xf4d9a6, SEED = 0xfff3d6, PATTY = 0x75402a, CHEESE = 0xffc23c, TOMATO = 0xe5483e, LETTUCE = 0x7cc25b;
  const m = new Part();
  m.add(lathe([[0, 0], [0.4, 0], [0.45, 0.035], [0.465, 0.09], [0.44, 0.115], [0, 0.115]], 18, (k) => (k >= 3 ? CRUMB : BUN)));
  m.add(lathe([[0, 0], [0.48, 0], [0.48, 0.02], [0, 0.02]], 32, LETTUCE)
    .map(radial((t) => 1 + 0.06 * Math.sin(11 * t)))
    .map(([x, y, z]) => [x, y + (Math.hypot(x, z) > 0.4 ? 0.03 * Math.sin(11 * Math.atan2(x, z) + 1.5) : 0), z])
    .move(0, 0.11, 0));
  m.add(lathe([[0, 0], [0.43, 0], [0.465, 0.03], [0.47, 0.08], [0.44, 0.11], [0, 0.115]], 18, (k) => (k === 4 ? shade(PATTY, -0.15) : PATTY)).jitter(0.012, r).move(0, 0.13, 0));
  m.add(slab(8, 8, (u, v) => {
    const x = -0.36 + 0.72 * u, z = -0.36 + 0.72 * v, d = Math.hypot(x, z);
    return [x, -5 * Math.max(0, d - 0.37) ** 2, z];
  }, 0.025, (_i, _j, side) => (side === 'top' ? CHEESE : shade(CHEESE, -0.08))).turn('y', 45).move(0, 0.265, 0));
  m.add(lathe([[0, 0], [0.38, 0], [0.4, 0.02], [0.38, 0.04], [0.24, 0.045], [0, 0.045]], 16, (k) => (k >= 4 ? 0xf06a55 : TOMATO)).move(0.02, 0.265, -0.01));
  const top = lathe([[0, 0], [0.44, 0], [0.48, 0.04], [0.47, 0.12], [0.42, 0.2], [0.32, 0.27], [0.17, 0.31], [0, 0.32]], 18, (k) => (k === 0 ? CRUMB : k >= 5 ? shade(BUN, -0.05) : BUN)).move(0, 0.31, 0);
  m.add(top);
  for (let i = 0; i < 15; i++) {
    const a = within(r, 0, TAU), d = 0.07 + 0.3 * Math.sqrt(r());
    const at = top.hit([d * Math.sin(a), 2, d * Math.cos(a)], [0, -1, 0]);
    if (at) m.add(ico(1, 0, SEED).size(0.034, 0.014, 0.019).stick(at, within(r, 0, 360), 0.004));
  }
  return m;
}

function taco(r: Rng): Part {
  const SHELL = 0xf1c24f, TOAST = 0xe2ad45, BEEF = 0x8a4a2a, LETTUCE = 0x8ccb4e, TOMATO = 0xe4473b, CHEESE = 0xffb52e;
  const R = 0.5, rho = 0.13, th = 0.035, NU = 18, NV = 14, arc = (rho * Math.PI) / 2;
  const fold = (x: number, s: number, rad: number): V => {
    const a = Math.abs(s), sg = Math.sign(s);
    let y: number, z: number;
    if (a <= arc) [y, z] = [rho - rad * Math.cos(a / rho), sg * rad * Math.sin(a / rho)];
    else [y, z] = [rho + (a - arc), sg * rad];
    return [x, y, z + sg * Math.max(0, y - rho) * 0.3];
  };
  const p = new Part(), O: number[][] = [], I: number[][] = [];
  for (let i = 0; i <= NU; i++) {
    const x = -R * Math.cos((Math.PI * i) / NU), L = Math.sqrt(Math.max(0, R * R - x * x));
    O.push([]);
    I.push([]);
    for (let j = 0; j <= NV; j++) {
      const s = L * (-1 + (2 * j) / NV);
      O[i]!.push(p.pt(fold(x, s, rho)));
      I[i]!.push(p.pt(fold(x, s, rho - th)));
    }
  }
  const g = (G: number[][], i: number, j: number) => G[i]![j]!;
  const centre = (a: number, b: number, c: number): V => mul(plus(p.v[a]!, plus(p.v[b]!, p.v[c]!)), 1 / 3);
  for (let i = 0; i < NU; i++)
    for (let j = 0; j < NV; j++) {
      const c = centre(g(O, i, j), g(O, i + 1, j), g(O, i + 1, j + 1)), out: V = [0, c[1] < rho ? c[1] - rho : 0, c[2]];
      p.tri(g(O, i, j), g(O, i + 1, j), g(O, i + 1, j + 1), r() < 0.08 ? TOAST : SHELL, out);
      p.tri(g(O, i, j), g(O, i + 1, j + 1), g(O, i, j + 1), r() < 0.08 ? TOAST : SHELL, out);
      p.quad(g(I, i, j), g(I, i + 1, j), g(I, i + 1, j + 1), g(I, i, j + 1), shade(SHELL, -0.05), mul(out, -1));
    }
  for (let i = 0; i < NU; i++)
    for (const j of [0, NV]) {
      const c = centre(g(O, i, j), g(O, i + 1, j), g(I, i, j));
      p.quad(g(O, i, j), g(O, i + 1, j), g(I, i + 1, j), g(I, i, j), SHELL, [c[0], c[1], 0]);
    }
  // The filling, heaped to the rim: beef at the bottom, then lettuce, tomato and cheese on top.
  const rim = (x: number) => fold(x, Math.sqrt(R * R - x * x), rho)[1];
  const room = (y: number) => rho - th + Math.max(0, y - rho) * 0.3 - 0.035;
  for (let k = 0; k < 26; k++) {
    const x = within(r, -0.34, 0.34), y = Math.max(0.1, rim(x) - within(r, 0.03, 0.14));
    p.add(ico(within(r, 0.05, 0.075), 0, BEEF).jitter(0.014, r).move(x, y, within(r, -1, 1) * room(y) * 0.8));
  }
  for (let k = 0; k < 14; k++) {
    const x = within(r, -0.33, 0.33), y = rim(x) + within(r, -0.03, 0.02);
    p.add(ico(1, 0, LETTUCE).size(0.085, 0.022, 0.055).jitter(0.008, r).turn('x', within(r, -50, 50)).turn('y', within(r, 0, 360)).move(x, y, within(r, -1, 1) * room(y) * 0.9));
  }
  for (let k = 0; k < 7; k++) {
    const x = within(r, -0.28, 0.28), y = rim(x) + within(r, -0.01, 0.02);
    p.add(box(0.065, 0.06, 0.065, 0.012, TOMATO).turn('x', within(r, 0, 90)).turn('y', within(r, 0, 90)).move(x, y, within(r, -0.6, 0.6) * room(y)));
  }
  for (let k = 0; k < 10; k++) {
    const x = within(r, -0.3, 0.3), y = rim(x) + within(r, 0.0, 0.035);
    p.add(box(0.12, 0.016, 0.016, 0, CHEESE).turn('z', within(r, -20, 20)).turn('y', within(r, 0, 180)).move(x, y, within(r, -0.6, 0.6) * room(y)));
  }
  return p;
}

function pizza(r: Rng): Part {
  const BAKED = 0xd99a4b, DOUGH = 0xf0cf8c, CHEESE = 0xffcf4d, MELT = 0xfbb93e, CRUST = 0xdf9b48, PEP = 0xc9412f, BASIL = 0x4f9a3f;
  const pts: P2[] = [[0, 0.52]];
  for (let i = 0; i <= 8; i++) {
    const a = (-21 + (42 * i) / 8) * DEG;
    pts.push([0.95 * Math.sin(a), 0.52 - 0.95 * Math.cos(a)]);
  }
  const base = extrude(pts, [[0.012, 0], [0, 0.015], [0, 0.04], [0.012, 0.055], [0.045, 0.057], [0.085, 0.059]], (k) => [BAKED, DOUGH, DOUGH, MELT, CHEESE, CHEESE, CHEESE][k]!)
    .jitter(0.005, r, [0, 1, 0], (p) => p[1] > 0.05);
  const path: V[] = [];
  for (let i = 0; i <= 10; i++) {
    const a = (-22 + (44 * i) / 10) * DEG;
    path.push([0.9 * Math.sin(a), 0.055, 0.52 - 0.9 * Math.cos(a)]);
  }
  const crust = sweep(path, (_i, t) => circle(9, 0.075 * (0.85 + 0.15 * Math.sin(Math.PI * t))).map(([u, v]): P2 => [u, v * 0.8]), CRUST, { caps: true });
  const m = base.add(crust);
  for (const [x, z] of [[0.02, -0.18], [-0.13, 0.02], [0.13, -0.02], [0.0, 0.21]] as P2[])
    m.add(lathe([[0, 0], [0.082, 0], [0.088, 0.012], [0.078, 0.022], [0, 0.025]], 12, (k) => (k >= 3 ? shade(PEP, -0.08) : PEP)).turn('y', within(r, 0, 360)).move(x, 0.05, z));
  m.add(leaf(0.16, 0.06, BASIL).turn('y', 70).move(-0.04, 0.066, -0.06), leaf(0.14, 0.05, BASIL).turn('y', -150).move(0.1, 0.066, 0.12));
  return m;
}

function hotDog(): Part {
  const BUN = 0xe6a257, CRUMB = 0xf7dfb2, SAUSAGE = 0xc9543a, MUSTARD = 0xf5c22b;
  const along = (x0: number, x1: number, n: number, y: number, z = 0): V[] => Array.from({ length: n }, (_, i) => [x0 + ((x1 - x0) * i) / (n - 1), y, z]);
  const half = (side: number) => {
    const beta = -35 * DEG, sec: P2[] = [];
    for (let i = 0; i <= 8; i++) {
      const a = beta - Math.PI / 2 + (Math.PI * i) / 8;
      sec.push([0.155 * Math.cos(a), 0.135 * Math.sin(a)]);
    }
    return sweep(along(-0.46, 0.46, 13, 0.13), (_i, t) => {
      const s = Math.max(0.05, Math.sqrt(1 - Math.abs(2 * t - 1) ** 5));
      return sec.map(([u, v]): P2 => [side * (0.085 + u * s), v * s]);
    }, (k, j) => (k === 0 || k === 13 ? BUN : j === 8 ? CRUMB : BUN), { caps: true });
  };
  const sausage = sweep(along(-0.53, 0.53, 15, 0.17), (_i, t) => circle(10, 0.085 * Math.max(0.1, Math.sqrt(1 - Math.abs(2 * t - 1) ** 7))), SAUSAGE, { caps: true });
  const zig: V[] = [];
  for (let i = 0; i <= 14; i++) {
    const z = (i % 2 ? 1 : -1) * 0.045;
    zig.push([-0.38 + (0.76 * i) / 14, 0.17 + Math.sqrt(0.085 ** 2 - z * z) + 0.008, z]);
  }
  const mustard = sweep(zig, () => circle(6, 0.017), MUSTARD, { caps: true });
  return half(1).add(half(-1), sausage, mustard);
}

function fries(r: Rng): Part {
  const RED = 0xe0453a, INSIDE = 0xb8352d, STRIPE = 0xfff1d6, FRY = 0xf8cb4e, END = 0xe2a23a;
  const carton = lathe([[0, 0], [0.24, 0], [0.25, 0.012], [0.2635, 0.1], [0.274, 0.17], [0.33, 0.55], [0.32, 0.56], [0.31, 0.55], [0.235, 0.05], [0, 0.05]], 16, (k) => (k === 3 ? STRIPE : k >= 6 ? INSIDE : RED))
    .map((p) => {
      const t = Math.atan2(p[0], p[2]), k = 0.86 / Math.max(Math.abs(Math.cos(t)), Math.abs(Math.sin(t)));
      const y = p[1] > 0.3 ? p[1] - 0.11 * Math.max(0, Math.cos(2 * t)) * ((p[1] - 0.3) / 0.26) : p[1];
      return [p[0] * k, y, p[2] * k];
    });
  const m = new Part().add(carton), out = new Part();
  for (let gx = 0; gx < 4; gx++)
    for (let gz = 0; gz < 4; gz++) {
      const x = -0.135 + gx * 0.09 + within(r, -0.015, 0.015), z = -0.135 + gz * 0.09 + within(r, -0.015, 0.015);
      const len = within(r, 0.55, 0.78) - (gz === 3 ? 0.08 : 0);
      out.add(box(0.058, len, 0.058, 0.008, (n) => (Math.abs(n[1]) > 0.9 ? END : FRY))
        .move(0, len / 2, 0)
        .turn('x', z * 38 + within(r, -4, 4))
        .turn('z', -x * 38 + within(r, -4, 4))
        .move(x, 0.05, z));
    }
  return m.add(out);
}

function donut(r: Rng): Part {
  const DOUGH = 0xdf9f5a, PALE = 0xf3d19a, GLAZE = 0xf48fb1, SPRINKLES = [0xffffff, 0xffd54a, 0x63c5ea];
  // Round the tube, band 0 starts underneath; bands 3 to 8 are the top, and the glaze runs down into band 2 here and there.
  const drip = (j: number) => Math.sin((j / 22) * TAU * 4 + 0.3) + 0.6 * Math.sin((j / 22) * TAU * 7) > 0.2;
  const torus = ring(0.3, 0.17, 22, 12, (k, j) => (k >= 3 && k <= 8 ? GLAZE : k === 2 ? (drip(j) ? GLAZE : PALE) : k === 1 && drip(j) ? PALE : DOUGH))
    .size(1, 0.88, 1)
    .move(0, 0.15, 0);
  const m = new Part().add(torus);
  for (let i = 0, made = 0; i < 200 && made < 34; i++) {
    const a = within(r, 0, TAU), d = within(r, 0.17, 0.45);
    const at = torus.hit([d * Math.sin(a), 2, d * Math.cos(a)], [0, -1, 0]);
    if (!at || at.rgb !== GLAZE || at.n[1] < 0.35) continue;
    m.add(box(0.06, 0.017, 0.017, 0, SPRINKLES[made % 3]!).stick(at, within(r, 0, 360), -0.006));
    made++;
  }
  return m;
}

// ---------------------------------------------------------------------------------------------------------------
// Sushi bar.

function maki(r: Rng): Part {
  const NORI = 0x2a4536, RICE = 0xf7f4ec, SALMON = 0xf4895f, CUCUMBER = 0x7fbf5a;
  const piece = (rice: Rng) =>
    lathe([[0, 0], [0.125, 0], [0.34, 0], [0.38, 0.025], [0.38, 0.36], [0.37, 0.385], [0.355, 0.39], [0.33, 0.395], [0.24, 0.402], [0.13, 0.406], [0, 0.41]], 14, NORI)
      .jitter(0.012, rice, [0.6, 1, 0.6], (p) => p[1] > 0.39 && Math.hypot(p[0], p[2]) < 0.34 && Math.hypot(p[0], p[2]) > 0.14)
      .paint((c, n, k) => {
        const d = Math.hypot(c[0], c[2]);
        if (n[1] < 0.6 && n[1] > -0.6) return k;
        if (d > 0.35) return k;
        if (d > 0.125) return RICE;
        return c[0] + c[2] * 0.4 > 0.02 ? CUCUMBER : SALMON;
      });
  return piece(r).turn('y', 40).move(-0.3, 0, 0.14).add(piece(r).turn('y', 200).turn('x', 90).turn('y', -25).move(0.3, 0.38, -0.18));
}

function nigiri(r: Rng): Part {
  const RICE = 0xf8f6ef, SALMON = 0xf7834f, FAT = 0xffd2bd, SIDE = 0xef7a48;
  const rice = ball(1, 12, 7, RICE).size(0.38, 0.2, 0.21).map(([x, y, z]) => [x, Math.max(y, -0.13), z]).jitter(0.018, r).move(0, 0.13, 0);
  const fish = slab(21, 5, (u, v) => {
    const w = 0.25 * (1 - 0.35 * (2 * u - 1) ** 4), z = (-1 + 2 * v) * w, x = -0.48 + 0.96 * u + z * 0.7;
    return [x, 0.34 - 0.9 * Math.max(0, Math.abs(x) - 0.12) ** 1.7 - 0.5 * z * z, z];
  }, 0.06, (i, _j, side) => (side !== 'top' ? SIDE : i % 3 === 1 ? FAT : SALMON));
  return rice.add(fish);
}

function onigiri(r: Rng): Part {
  const RICE = 0xfbf8f1, NORI = 0x24392f;
  const outline: P2[] = [];
  for (let k = 0; k < 3; k++) {
    const c = (90 + 120 * k) * DEG;
    for (let i = 0; i <= 4; i++) {
      const a = c - 60 * DEG + (120 * DEG * i) / 4;
      outline.push([0.27 * Math.cos(c) + 0.2 * Math.cos(a), -(0.27 * Math.sin(c) + 0.2 * Math.sin(a))]);
    }
  }
  const depth: P2[] = [[0.19, -0.178], [0.13, -0.176], [0.08, -0.168], [0.03, -0.15], [0, -0.115], [0, 0.115], [0.03, 0.15], [0.08, 0.168], [0.13, 0.176], [0.19, 0.178]];
  const rice = extrude(outline, depth, RICE).jitter(0.003, r);
  const low = Math.max(...outline.map((p) => p[1]));
  const sheet = cut(cut(cut(outline, 1, 0, 0.17), -1, 0, 0.17), 0, 1, -(low - 0.33));
  const nori = extrude(sheet, depth.filter(([d]) => d < 0.1).map(([d, y]): P2 => [d - 0.018, y * 1.1]), NORI);
  return rice.add(nori).turn('x', 90);
}

function dumpling(): Part {
  const DOUGH = 0xf2dcae, FOLD = 0xdcbf86, CRISP = 0xd4914a, n = 29, PLEATS = 7;
  const path: V[] = [];
  for (let i = 0; i < n; i++) {
    const a = (-68 + (136 * i) / (n - 1)) * DEG;
    path.push([0.4 * Math.sin(a), 0, 0.4 * Math.cos(a) - 0.25]);
  }
  // Its cross-section, from the middle of the flat bottom round one side, up to a thin crest and down the other:
  // the crest is the pleated seam, scalloped as it goes. Points 7 to 9 are the crest.
  const side: P2[] = [[0, 0], [-0.13, 0.005], [-0.23, 0.045], [-0.27, 0.12], [-0.245, 0.2], [-0.17, 0.26], [-0.07, 0.295]];
  const crest = (t: number): P2[] => {
    const h = 0.33 + 0.035 * Math.abs(Math.sin(t * Math.PI * PLEATS)), w = 0.012 * Math.sin(t * Math.PI * PLEATS * 2);
    return [[-0.022 + w, h], [0.022 + w, h]];
  };
  return sweep(path, (_i, t) => {
    const env = Math.sin(Math.PI * t) ** 0.45, mirror = side.slice(1).reverse().map(([u, v]): P2 => [-u, v]);
    return [...side, ...crest(t), ...mirror].map(([u, v]): P2 => [u * Math.max(0.12, env), v * Math.max(0.12, env)]);
  }, (k, j) => (j >= 6 && j <= 8 ? (Math.floor((k / (n - 1)) * PLEATS * 2) % 2 ? FOLD : DOUGH) : DOUGH), { caps: true })
    .paint((c, nn, k) => (c[1] < 0.035 && nn[1] < 0.3 ? CRISP : k));
}

function ramen(r: Rng): Part {
  const BOWL = 0xd2473b, GLAZE = 0xf8f1e4, BROTH = 0xe0a35a, NOODLE = 0xf6d57e, WHITE = 0xfbf7ee, YOLK = 0xf59a2b;
  const PORK = 0xe8ad95, SEAR = 0xb8643e, NORI = 0x263a2e, PINK = 0xf08daa, ONION = 0x7dbb4b, WOOD = 0xc9955c;
  const level = 0.33;
  const bowl = lathe(
    [[0, 0.02], [0.17, 0.02], [0.19, 0], [0.22, 0], [0.22, 0.04], [0.32, 0.09], [0.44, 0.2], [0.51, 0.36], [0.52, 0.4], [0.5, 0.415], [0.48, 0.39], [0.46, level], [0.3, level], [0, level]],
    22,
    (k) => (k <= 3 ? shade(BOWL, -0.1) : k <= 7 ? BOWL : k <= 10 ? GLAZE : BROTH),
  ).paint((c, n, k) => (k === BOWL && n[1] < 0.8 && c[1] > 0.3 && c[1] < 0.34 ? WHITE : k));
  const m = new Part().add(bowl);
  for (let s = 0; s < 6; s++) {
    const path: V[] = [], z0 = -0.2 + s * 0.08;
    for (let i = 0; i <= 12; i++) {
      const x = -0.3 + (0.6 * i) / 12;
      path.push([x, level + 0.005, z0 + 0.035 * Math.sin(x * 22 + s * 2)]);
    }
    m.add(sweep(path, () => circle(5, 0.02), NOODLE, { caps: true }));
  }
  const egg = halved([[0, 0], [0.06, 0.012], [0.095, 0.05], [0.105, 0.1], [0.095, 0.15], [0.065, 0.19], [0, 0.21]], 8, WHITE, [[0, 0], [0.03, 0], [0.05, 0]], (k) => (k === 0 ? WHITE : YOLK));
  m.add(egg.size(1.35).turn('z', -90).turn('y', 20).turn('x', 28).move(-0.2, level + 0.04, 0.13));
  for (const [x, z, a] of [[0.04, -0.22, 0], [0.19, -0.12, 40]] as V[])
    m.add(lathe([[0, 0], [0.12, 0], [0.125, 0.018], [0.115, 0.035], [0.07, 0.037], [0, 0.038]], 12, (k) => (k <= 2 ? SEAR : k === 3 ? shade(SEAR, 0.2) : PORK)).turn('x', -22).turn('y', a).move(x, level + 0.03, z));
  m.add(box(0.26, 0.3, 0.012, 0, NORI).turn('x', -18).move(-0.12, level + 0.1, -0.3));
  m.add(lathe([[0, 0], [0.075, 0], [0.075, 0.022], [0.05, 0.024], [0.03, 0.024], [0, 0.024]], 16, (k) => (k === 3 ? PINK : WHITE)).map(radial((t) => 1 + 0.08 * Math.sin(8 * t))).move(0.06, level + 0.005, 0.22));
  for (let i = 0; i < 9; i++) m.add(ring(0.02, 0.008, 6, 4, ONION).move(within(r, -0.1, 0.12), level + 0.03, within(r, -0.05, 0.24)));
  for (const dx of [-0.03, 0.03]) m.add(box(0.024, 0.024, 1.0, 0.006, WOOD).turn('y', 18 + dx * 100).move(0.33 + dx, 0.43, 0.02));
  return m;
}

function teaCup(): Part {
  const GLAZE = 0x9fc7b0, DEEP = 0x6e9f88, CLAY = 0xc9a27e, TEA = 0xb9cf6e, INSIDE = 0xdcebdc, SLAT = [0xcfa26a, 0xbe8f58];
  const profile: P2[] = [[0, 0.055], [0.15, 0.055], [0.16, 0.035], [0.2, 0.035], [0.215, 0.07], [0.24, 0.1]];
  for (let i = 1; i <= 8; i++) profile.push([0.24 + 0.035 * (i / 8) + (i % 2 ? 0.006 : 0), 0.1 + 0.42 * (i / 8)]);
  profile.push([0.265, 0.535], [0.25, 0.525], [0.245, 0.46], [0, 0.46]);
  const cup = lathe(profile, 16, (k) => (k <= 3 ? CLAY : k <= 6 ? DEEP : k <= 13 ? GLAZE : k <= 15 ? INSIDE : TEA));
  const mat = new Part();
  for (let i = 0; i < 6; i++) mat.add(box(0.1, 0.035, 0.62, 0.01, SLAT[i % 2]!).move(-0.25 + i * 0.1, 0.0175, 0));
  return mat.add(cup);
}

// ---------------------------------------------------------------------------------------------------------------
// Fruit stand.

function apple(r: Rng): Part {
  const RED = 0xde3b34, BLUSH = 0xee6a3e, DIMPLE = 0xb92c2a, STEM = 0x6b4325, LEAF = 0x5bae45;
  const body = lathe([[0, 0.06], [0.08, 0.03], [0.2, 0.01], [0.33, 0.06], [0.42, 0.16], [0.46, 0.3], [0.44, 0.44], [0.36, 0.56], [0.24, 0.61], [0.12, 0.6], [0.05, 0.55], [0, 0.52]], 14, (k) => (k >= 9 ? DIMPLE : RED))
    .map(radial((t, y) => 1 + 0.035 * Math.cos(5 * t) * (1 - y)))
    .jitter(0.008, r)
    .paint((_c, n, k) => (k === RED && n[0] * 0.6 + n[2] * 0.5 + n[1] * 0.4 > 0.55 && r() < 0.5 ? BLUSH : k));
  const stem = sweep([[0, 0.5, 0], [0.005, 0.6, 0], [0.03, 0.68, 0.01], [0.06, 0.73, 0.015]], (_i, t) => circle(6, 0.022 - 0.006 * t), STEM, { caps: true, up: [0, 0, 1] });
  return body.add(stem, leaf(0.26, 0.09, LEAF).turn('z', 30).turn('y', -30).move(0.03, 0.64, 0.01));
}

function cherries(): Part {
  const RED = 0xc21f36, DARK = 0x9c1a2d, STEM = 0x6f8e3a, LEAF = 0x5faf4a;
  const cherry = (s: number) => lathe([[0, 0], [0.08, 0.01], [0.14, 0.05], [0.17, 0.12], [0.165, 0.2], [0.13, 0.26], [0.06, 0.285], [0.02, 0.27], [0, 0.26]], 14, (k) => (k <= 1 ? DARK : RED)).size(s);
  const m = cherry(1).move(-0.16, 0, 0.06).add(cherry(0.9).move(0.15, 0, -0.04));
  const top: V = [0.03, 0.82, -0.06];
  for (const [x, y, z, bend] of [[-0.16, 0.26, 0.06, -0.1], [0.15, 0.235, -0.04, 0.12]] as [number, number, number, number][]) {
    const path: V[] = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10, a: V = [x, y, z], c: V = [x + bend, (y + top[1]) * 0.55, (z + top[2]) / 2];
      path.push(plus(plus(mul(a, (1 - t) ** 2), mul(c, 2 * t * (1 - t))), mul(top, t * t)));
    }
    m.add(sweep(path, () => circle(6, 0.014), STEM, { caps: true, up: [0, 0, 1] }));
  }
  return m.add(leaf(0.3, 0.1, LEAF).turn('z', 18).turn('y', 30).move(top[0], top[1] - 0.01, top[2]));
}

function watermelon(r: Rng): Part {
  const FLESH = 0xf0525a, PALE = 0xf4767a, WHITE = 0xe6f2c4, LIGHT = 0x8cc36a, RIND = 0x3e8c3f, SEED = 0x2a2320;
  const R = 0.62, half = 0.09, A: V = [0, R, 0], radii = [0, 0.16, 0.32, 0.47, 0.52, 0.555, R], seg = 9;
  const colour = (i: number) => (i <= 0 ? PALE : i <= 2 ? FLESH : i === 3 ? WHITE : i === 4 ? LIGHT : RIND);
  const p = new Part(), F: number[][] = [], B: number[][] = [];
  const at = (rr: number, j: number): V => {
    const a = (-35 + (70 * j) / seg) * DEG;
    return [A[0] + rr * Math.sin(a), A[1] - rr * Math.cos(a), 0];
  };
  radii.forEach((rr) => {
    const f: number[] = [], b: number[] = [];
    if (rr === 0) {
      const fi = p.pt([0, R, half]), bi = p.pt([0, R, -half]);
      for (let j = 0; j <= seg; j++) f.push(fi), b.push(bi);
    } else
      for (let j = 0; j <= seg; j++) {
        const q = at(rr, j);
        f.push(p.pt([q[0], q[1], half]));
        b.push(p.pt([q[0], q[1], -half]));
      }
    F.push(f);
    B.push(b);
  });
  const L = radii.length - 1;
  for (let i = 0; i < L; i++) {
    for (let j = 0; j < seg; j++) {
      p.quad(F[i]![j]!, F[i]![j + 1]!, F[i + 1]![j + 1]!, F[i + 1]![j]!, colour(i), [0, 0, 1]);
      p.quad(B[i]![j]!, B[i]![j + 1]!, B[i + 1]![j + 1]!, B[i + 1]![j]!, colour(i), [0, 0, -1]);
    }
    for (const j of [0, seg]) {
      const a = (-35 + (70 * j) / seg) * DEG, out: V = j === 0 ? [-Math.cos(a), -Math.sin(a), 0] : [Math.cos(a), Math.sin(a), 0];
      p.quad(F[i]![j]!, F[i + 1]![j]!, B[i + 1]![j]!, B[i]![j]!, colour(i), out);
    }
  }
  for (let j = 0; j < seg; j++) {
    const a = (-35 + (70 * (j + 0.5)) / seg) * DEG;
    p.quad(F[L]![j]!, F[L]![j + 1]!, B[L]![j + 1]!, B[L]![j]!, j % 3 === 1 ? shade(RIND, -0.15) : RIND, [Math.sin(a), -Math.cos(a), 0]);
  }
  for (const z of [half, -half])
    for (const [rr, a] of [[0.26, -16], [0.26, 0], [0.26, 16], [0.38, -24], [0.38, -8], [0.38, 8], [0.38, 24]] as P2[]) {
      const q = at(rr, ((a + within(r, -2, 2) + 35) / 70) * seg), d = unit(sub(A, q));
      p.add(ico(1, 0, SEED).size(0.016, 0.028, 0.008).orient([q[0], q[1], z], [d[1], -d[0], 0], d));
    }
  return p;
}

function avocado(r: Rng): Part {
  const SKIN = 0x3f5a26, EDGE = 0x2f4720, GREEN = 0x9cc04e, YELLOW = 0xcfdb72, PALE = 0xe6e59a, STONE = 0x7a4a2a;
  const profile: P2[] = [[0, 0], [0.15, 0.01], [0.27, 0.07], [0.33, 0.18], [0.33, 0.29], [0.28, 0.4], [0.21, 0.49], [0.165, 0.58], [0.14, 0.65], [0.1, 0.71], [0.04, 0.74], [0, 0.745]];
  const half = halved(profile, 9, SKIN, [[0, 0], [0.018, 0], [0.065, 0], [0.12, 0]], (k) => [EDGE, GREEN, YELLOW, PALE][k]!)
    .jitter(0.01, r, [1, 0.6, 0.5], (p) => p[0] > 0.1);
  return half.add(ball(0.125, 12, 8, STONE).move(0, 0.22, 0)).turn('z', -90);
}

function strawberry(r: Rng): Part {
  const RED = 0xe8333f, SEED = 0xfce38a, GREEN = 0x4e9f3d, STEM = 0x5c8e35;
  const body = lathe([[0, 0], [0.07, 0.04], [0.17, 0.13], [0.26, 0.26], [0.3, 0.4], [0.285, 0.52], [0.2, 0.6], [0.08, 0.63], [0, 0.62]], 12, RED)
    .map(radial((t, y) => 1 + 0.04 * Math.sin(3 * t) * y))
    .jitter(0.008, r);
  const m = new Part().add(body);
  for (const [y, n] of [[0.1, 6], [0.19, 8], [0.28, 9], [0.37, 10], [0.46, 10], [0.54, 8]] as P2[])
    for (let k = 0; k < n; k++) {
      const a = ((k + (y * 10) % 2 * 0.5) / n) * TAU + within(r, -0.1, 0.1), d: V = [Math.sin(a), 0, Math.cos(a)];
      const at = body.hit(plus([0, y, 0], mul(d, 1)), mul(d, -1));
      if (at) m.add(ball(1, 4, 3, SEED).size(0.016, 0.009, 0.024).orient(at.p, [0, 1, 0], at.n));
    }
  const star: P2[] = [];
  for (let k = 0; k < 12; k++) star.push([(k % 2 ? 0.075 : 0.25) * Math.sin((k * TAU) / 12), (k % 2 ? 0.075 : 0.25) * Math.cos((k * TAU) / 12)]);
  m.add(extrude(star, [[0, 0], [0, 0.022]], GREEN).map(([x, y, z]) => [x, y - 0.5 * (x * x + z * z), z]).turn('y', 12).move(0, 0.615, 0));
  m.add(sweep([[0, 0.62, 0], [0.01, 0.68, 0], [0.03, 0.72, 0.005]], () => circle(6, 0.024), STEM, { caps: true, up: [0, 0, 1] }));
  return m.turn('z', 12);
}

function lemon(r: Rng): Part {
  const YELLOW = 0xf6cf3b, TIP = 0xe3b52a, PITH = 0xfff4d6, FLESH = [0xfbe27a, 0xf6d256], LEAF = 0x5aa845;
  const whole = lathe([[0, -0.5], [0.04, -0.47], [0.075, -0.44], [0.16, -0.38], [0.26, -0.24], [0.3, -0.08], [0.3, 0.08], [0.26, 0.24], [0.16, 0.38], [0.075, 0.44], [0.04, 0.47], [0, 0.5]], 14, (k) => (k <= 1 || k >= 9 ? TIP : YELLOW))
    .jitter(0.007, r)
    .turn('z', 90)
    .turn('y', 20)
    .move(0, 0.3, -0.15);
  const halfLemon = lathe([[0, -0.47], [0.04, -0.44], [0.16, -0.36], [0.26, -0.22], [0.3, -0.06], [0.305, 0], [0.285, 0], [0.265, 0], [0.05, 0.006], [0, 0.008]], 14, (k, j) => (k <= 1 ? TIP : k <= 5 ? YELLOW : k === 6 ? PITH : k === 7 ? FLESH[j % 2]! : PITH))
    .jitter(0.006, r, [1, 1, 1], (p) => p[1] < -0.02)
    .size(0.85)
    .turn('x', 62)
    .turn('y', -25)
    .move(0.22, 0.25, 0.25);
  return whole.add(halfLemon, leaf(0.22, 0.075, LEAF).turn('z', 25).turn('y', 165).move(-0.45, 0.32, 0.01));
}

// ---------------------------------------------------------------------------------------------------------------
// Baking: the parts into one mesh, centred and a unit across, then into the bytes of a GLB.

const linear = (c: number) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

function bake(name: string, part: Part, r: Rng): Uint8Array {
  const lo: V = [Infinity, Infinity, Infinity], hi: V = [-Infinity, -Infinity, -Infinity];
  for (const p of part.v) for (let a = 0; a < 3; a++) [lo[a], hi[a]] = [Math.min(lo[a]!, p[a]!), Math.max(hi[a]!, p[a]!)];
  const s = 1 / Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]), o: V = [(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2];
  const P: number[] = [], N: number[] = [], C: number[] = [];
  for (let i = 0; i < part.c.length; i++) {
    const [a, b, c] = [0, 1, 2].map((k) => mul(sub(part.v[part.f[i * 3 + k]!]!, o), s)) as [V, V, V];
    const n = cross(sub(b, a), sub(c, a)), l = Math.hypot(...n);
    if (l < 1e-9) continue;
    // A touch of difference between faces of one colour, as if each were cut by hand.
    const rgb = shade(part.c[i]!, (r() * 2 - 1) * 0.025), col = [linear((rgb >> 16) & 255), linear((rgb >> 8) & 255), linear(rgb & 255)];
    for (const q of [a, b, c]) P.push(...q), N.push(n[0] / l, n[1] / l, n[2] / l), C.push(...col);
  }
  return glb(name, new Float32Array(P), new Float32Array(N), new Float32Array(C));
}

/** A GLB: a 12-byte header, a JSON chunk (padded with spaces) and a binary chunk with the three attributes. */
function glb(name: string, pos: Float32Array, nor: Float32Array, col: Float32Array): Uint8Array {
  const count = pos.length / 3, min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i++) [min[i % 3], max[i % 3]] = [Math.min(min[i % 3]!, pos[i]!), Math.max(max[i % 3]!, pos[i]!)];
  let offset = 0;
  const views = [pos, nor, col].map((a) => {
    const v = { buffer: 0, byteOffset: offset, byteLength: a.byteLength, target: 34962 };
    offset += a.byteLength;
    return v;
  });
  const gltf = {
    asset: { version: '2.0', generator: 'Mina Sato, kitchen.ts (noshi)' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name }],
    meshes: [{ name, primitives: [{ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 }, material: 0, mode: 4 }] }],
    materials: [{ name: 'flat', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.8 } }],
    accessors: [
      { bufferView: 0, componentType: 5126, count, type: 'VEC3', min, max },
      { bufferView: 1, componentType: 5126, count, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count, type: 'VEC3' },
    ],
    bufferViews: views,
    buffers: [{ byteLength: offset }],
  };
  let text = JSON.stringify(gltf);
  while (text.length % 4) text += ' ';
  const json = new TextEncoder().encode(text), total = 12 + 8 + json.length + 8 + offset;
  const out = new Uint8Array(total), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, json.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(json, 20);
  const bin = 20 + json.length;
  dv.setUint32(bin, offset, true);
  dv.setUint32(bin + 4, 0x004e4942, true);
  let at = bin + 8;
  for (const a of [pos, nor, col]) {
    out.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), at);
    at += a.byteLength;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The packs.

function item(file: string, title: string, make: (r: Rng) => Part): FoodItem {
  let bytes: Uint8Array | undefined;
  return {
    file,
    title,
    glb: () => (bytes ??= bake(title, make(seeded(file)), seeded(file + '/faces'))),
  };
}

export const PACKS: FoodPack[] = [
  {
    id: 'breakfast',
    title: 'Breakfast',
    blurb: 'Six things for a café in your game.',
    items: [
      item('fried-egg.glb', 'Fried Egg', friedEgg),
      item('pancakes.glb', 'Pancake Stack', pancakes),
      item('coffee.glb', 'Coffee Cup', coffee),
      item('toast.glb', 'Toast', toast),
      item('croissant.glb', 'Croissant', croissant),
      item('bacon.glb', 'Bacon', bacon),
    ],
  },
  {
    id: 'street-food',
    title: 'Street Food',
    blurb: 'Six things to sell from a cart on the corner.',
    items: [
      item('burger.glb', 'Burger', burger),
      item('taco.glb', 'Taco', taco),
      item('pizza-slice.glb', 'Pizza Slice', pizza),
      item('hot-dog.glb', 'Hot Dog', hotDog),
      item('fries.glb', 'Fries', fries),
      item('donut.glb', 'Glazed Donut', donut),
    ],
  },
  {
    id: 'sushi-bar',
    title: 'Sushi Bar',
    blurb: 'Six small plates for the counter of a sushi bar.',
    items: [
      item('maki.glb', 'Maki Roll', maki),
      item('salmon-nigiri.glb', 'Salmon Nigiri', nigiri),
      item('onigiri.glb', 'Onigiri', onigiri),
      item('dumpling.glb', 'Dumpling', dumpling),
      item('ramen.glb', 'Ramen', ramen),
      item('tea-cup.glb', 'Tea Cup', teaCup),
    ],
  },
  {
    id: 'fruit-stand',
    title: 'Fruit Stand',
    blurb: 'Six pieces of fruit for a market stall.',
    items: [
      item('apple.glb', 'Apple', apple),
      item('cherries.glb', 'Cherries', cherries),
      item('watermelon.glb', 'Watermelon Slice', watermelon),
      item('avocado.glb', 'Avocado', avocado),
      item('strawberry.glb', 'Strawberry', strawberry),
      item('lemon.glb', 'Lemon', lemon),
    ],
  },
];
