/** Contour lines from a grid of heights, as closed loops. */

export interface Grid {
  x0: number;
  y0: number;
  step: number;
  w: number;
  h: number;
  v: Float32Array;
}

/** A closed loop as flat x, y pairs. */
export type Loop = Float32Array;

export function sample(g: Grid, x: number, y: number): number {
  const gx = Math.min(g.w - 1.001, Math.max(0, (x - g.x0) / g.step));
  const gy = Math.min(g.h - 1.001, Math.max(0, (y - g.y0) / g.step));
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const fx = gx - ix;
  const fy = gy - iy;
  const i = iy * g.w + ix;
  const a = g.v[i]!;
  const b = g.v[i + 1]!;
  const c = g.v[i + g.w]!;
  const d = g.v[i + g.w + 1]!;
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/**
 * Marching squares. Every segment runs from an edge where the outline leaves
 * the high side to one where it re-enters, so each edge has exactly one way
 * out and the loops can be followed without searching.
 */
export function contour(g: Grid, level: number): Loop[] {
  const { w, h, v } = g;
  const next = new Int32Array(w * h * 2).fill(-1);
  // Horizontal edge from (x, y) is 2*(y*w+x); vertical edge is that plus one.
  for (let y = 0; y < h - 1; y++) {
    for (let x = 0; x < w - 1; x++) {
      const i = y * w + x;
      const tl = v[i]! >= level;
      const tr = v[i + 1]! >= level;
      const br = v[i + w + 1]! >= level;
      const bl = v[i + w]! >= level;
      if (tl === tr && tr === br && br === bl) continue;
      const T = 2 * i;
      const L = T + 1;
      const R = 2 * (i + 1) + 1;
      const B = 2 * (i + w);
      if (tl === br && tr === bl) {
        const mid = (v[i]! + v[i + 1]! + v[i + w]! + v[i + w + 1]!) / 4 >= level;
        if (tl) {
          next[T] = mid ? R : L;
          next[B] = mid ? L : R;
        } else {
          next[R] = mid ? B : T;
          next[L] = mid ? T : B;
        }
        continue;
      }
      let from = -1;
      let to = -1;
      if (tl !== tr) tl ? (from = T) : (to = T);
      if (tr !== br) tr ? (from = R) : (to = R);
      if (br !== bl) br ? (from = B) : (to = B);
      if (bl !== tl) bl ? (from = L) : (to = L);
      next[from] = to;
    }
  }

  const loops: Loop[] = [];
  for (let start = 0; start < next.length; start++) {
    if (next[start]! < 0) continue;
    const pts: number[] = [];
    let e = start;
    while (e >= 0 && next[e]! >= 0) {
      const i = e >> 1;
      const j = e & 1 ? i + w : i + 1;
      const f = Math.min(1, Math.max(0, (level - v[i]!) / (v[j]! - v[i]!)));
      const x = i % w;
      const y = (i - x) / w;
      pts.push(g.x0 + (x + (e & 1 ? 0 : f)) * g.step, g.y0 + (y + (e & 1 ? f : 0)) * g.step);
      const n = next[e]!;
      next[e] = -1;
      e = n;
    }
    if (pts.length >= 8) loops.push(Float32Array.from(pts));
  }
  return loops;
}

export function loopArea(p: Loop): number {
  let a = 0;
  const n = p.length;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    a += p[i]! * p[j + 1]! - p[j]! * p[i + 1]!;
  }
  return Math.abs(a) / 2;
}

/** Douglas-Peucker on a closed loop. */
export function simplify(p: Loop, tolerance: number): Loop {
  const n = p.length / 2;
  if (n < 6) return p;
  const keep = new Uint8Array(n);
  const half = n >> 1;
  keep[0] = keep[half] = keep[n - 1] = 1;
  const stack: Array<[number, number]> = [
    [0, half],
    [half, n - 1],
  ];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const ax = p[a * 2]!;
    const ay = p[a * 2 + 1]!;
    const dx = p[b * 2]! - ax;
    const dy = p[b * 2 + 1]! - ay;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    let worst = tolerance;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((p[i * 2]! - ax) * dy - (p[i * 2 + 1]! - ay) * dx) / len;
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (at >= 0) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(p[i * 2]!, p[i * 2 + 1]!);
  return Float32Array.from(out);
}
