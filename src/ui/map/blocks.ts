/**
 * Where each data block sits around its aircraft.
 *
 * Blocks keep the side they have until something is in the way, then move to
 * a clear one and stay there. That needs memory, and a frame may not depend on
 * the frame before it. So the layout is worked out at fixed half-second marks
 * of flight time, each from the one before, starting from a fixed earlier
 * mark. The same instant always has the same layout, however it is reached.
 */

import type { Point } from '../../core/chart';

export const MARK_MS = 500;
/** The chain of marks restarts this often, after running in over the same span. */
const CHAIN = 8;

export interface BlockItem {
  key: string;
  /** Aircraft centre in CSS px, relative to the chart origin. */
  x: number;
  y: number;
  /** Clear space needed around the aircraft. */
  r: number;
  w: number;
  h: number;
  /** A single letter: it stays close to its aircraft or is left out. */
  near: boolean;
  /** Placed in this order, highest first. Lower ones give way, or are left out. */
  rank: number;
  /** Which side to try before the others, 0..7. */
  prefer: number;
}

export interface Scene {
  items: BlockItem[];
  /** Fixed things to stay off: airport codes and symbols. */
  fixed: ReadonlyArray<{ x: number; y: number; w: number; h: number }>;
  /** Water names: better not covered, but never worth covering anything else for. */
  soft: ReadonlyArray<{ x: number; y: number; w: number; h: number }>;
  /** The edge of the sheet. */
  sheet: { x0: number; y0: number; x1: number; y1: number };
}

/** Eight sides, then the same eight further out, twice. */
const SIDES: ReadonlyArray<readonly [number, number]> = [
  [0.78, -0.78], [0.78, 0.78], [-0.78, -0.78], [-0.78, 0.78], [1, 0], [-1, 0], [0, -1], [0, 1],
];
const SPOTS = SIDES.length * 3;

/** The side that points most nearly along (dx, dy). */
export function sideTowards(dx: number, dy: number): number {
  let best = 0;
  let most = -Infinity;
  SIDES.forEach(([x, y], i) => {
    // Corners read better than straight above or below, so they win a near tie.
    const v = ((x * dx + y * dy) / Math.sqrt(x * x + y * y)) * (x === 0 ? 0.92 : 1);
    if (v > most) {
      most = v;
      best = i;
    }
  });
  return best;
}

/**
 * Top left of a block on its way from one spot to another, relative to the
 * aircraft. It goes round the aircraft, never across it: the direction turns
 * the short way, and the distance is always enough to clear the circle `r`.
 */
export function swing(a: Point, b: Point, mix: number, r: number, w: number, h: number): Point {
  if (mix <= 0 || (a.x === b.x && a.y === b.y)) return mix <= 0 ? a : b;
  if (mix >= 1) return b;
  const hw = w / 2;
  const hh = h / 2;
  const clear = (angle: number): number => Math.min((hw + r) / Math.max(1e-6, Math.abs(Math.cos(angle))), (hh + r) / Math.max(1e-6, Math.abs(Math.sin(angle))));
  const ax = a.x + hw;
  const ay = a.y + hh;
  const bx = b.x + hw;
  const by = b.y + hh;
  const from = Math.atan2(ay, ax);
  const to = Math.atan2(by, bx);
  const turn = Math.atan2(Math.sin(to - from), Math.cos(to - from));
  const spareA = Math.sqrt(ax * ax + ay * ay) - clear(from);
  const spareB = Math.sqrt(bx * bx + by * by) - clear(to);
  const angle = from + turn * mix;
  const d = clear(angle) + spareA + (spareB - spareA) * mix;
  return { x: Math.cos(angle) * d - hw, y: Math.sin(angle) * d - hh };
}

/** Top left of the block for a spot, relative to the aircraft. */
export function spotOffset(spot: number, r: number, w: number, h: number, near = false): Point {
  const [sx, sy] = SIDES[Math.max(0, spot) % SIDES.length]!;
  const reach = near ? r * 0.8 + 1 : r + [6, 24, 46][Math.floor(Math.max(0, spot) / SIDES.length)]!;
  const x = sx * reach + (sx > 0 ? 0 : sx < 0 ? -w : -w / 2);
  const y = sy * reach + (sy === 0 ? -h / 2 : sy > 0 ? (sx === 0 ? 0 : -h * 0.25) : sx === 0 ? -h : -h * 0.75);
  return { x, y };
}

function overlap(ax: number, ay: number, aw: number, ah: number, bx: number, by: number, bw: number, bh: number): number {
  const w = Math.min(ax + aw, bx + bw) - Math.max(ax, bx);
  const h = Math.min(ay + ah, by + bh) - Math.max(ay, by);
  return w > 0 && h > 0 ? w * h : 0;
}

/** Spot given to a block with nowhere clear to go. */
const NOWHERE = -1;
export const crowded = (spot: number | undefined): boolean => spot === NOWHERE;

type Layout = Map<string, number>;

function settle(before: Layout | null, scene: Scene): Layout {
  const out: Layout = new Map();
  const placed: Array<{ x: number; y: number; w: number; h: number }> = [];
  /** How much of a block already placed this one would print over. */
  const covered = (it: BlockItem, spot: number): number => {
    const o = spotOffset(spot, it.r, it.w, it.h, it.near);
    let sum = 0;
    for (const p of placed) sum += overlap(it.x + o.x, it.y + o.y, it.w, it.h, p.x, p.y, p.w, p.h);
    return sum;
  };
  const order = [...scene.items].sort((a, b) => b.rank - a.rank || (a.key < b.key ? -1 : 1));
  for (const it of order) {
    const cost = (spot: number, pad = 3): number => {
      const o = spotOffset(spot, it.r, it.w, it.h, it.near);
      const x = it.x + o.x - pad;
      const y = it.y + o.y - pad + 1;
      const w = it.w + pad * 2;
      const h = it.h + pad * 2 - 2;
      let sum = 0;
      for (const p of placed) sum += overlap(x, y, w, h, p.x, p.y, p.w, p.h) * 2;
      for (const other of scene.items) {
        if (other !== it) sum += overlap(x, y, w, h, other.x - other.r, other.y - other.r, other.r * 2, other.r * 2);
      }
      for (const f of scene.fixed) sum += overlap(x, y, w, h, f.x, f.y, f.w, f.h) * 1.5;
      for (const f of scene.soft) sum += overlap(x - 2, y - 2, w + 4, h + 4, f.x, f.y, f.w, f.h);
      if (spot >= SIDES.length) {
        // A leader should not run through anything either.
        const lx = Math.min(x + w, Math.max(x, it.x)) - it.x;
        const ly = Math.min(y + h, Math.max(y, it.y)) - it.y;
        for (const f of [0.45, 0.7, 0.95]) {
          const px = it.x + lx * f;
          const py = it.y + ly * f;
          const on = (b: { x: number; y: number; w: number; h: number }) => px > b.x && px < b.x + b.w && py > b.y && py < b.y + b.h;
          for (const b of placed) if (on(b)) sum += 90;
          for (const b of scene.fixed) if (on(b)) sum += 90;
          for (const o of scene.items) if (o !== it && Math.abs(o.x - px) < o.r && Math.abs(o.y - py) < o.r) sum += 90;
        }
      }
      const { x0, y0, x1, y1 } = scene.sheet;
      if (x < x0 || y < y0 || x + w > x1 || y + h > y1) sum += (w * h - overlap(x, y, w, h, x0, y0, x1 - x0, y1 - y0)) * 3;
      return sum;
    };
    const had = before?.get(it.key);
    let spot = had === undefined || had === NOWHERE ? it.prefer : had;
    let least = cost(spot);
    if (least > 0) {
      // Only leave for somewhere clearly better.
      const margin = had === undefined || had === NOWHERE ? 0 : it.rank > 2 ? 4 : 24 + least * 0.2;
      let limit = least - margin;
      const spots = it.near ? SIDES.length : SPOTS;
      for (let k = 0; k < spots; k++) {
        const ring = Math.floor(k / 8);
        const s = ring * 8 + ((it.prefer + k) % 8);
        const v = cost(s) + ring * 40;
        if (v < limit) {
          limit = v;
          least = v;
          spot = s;
        }
      }
    }
    if (least === 0 && !it.near && spot >= SIDES.length) {
      // Come back in close once there is comfortably room.
      for (let k = 0; k < SIDES.length; k++) {
        const s = (it.prefer + k) % SIDES.length;
        if (cost(s, 7) === 0) {
          spot = s;
          break;
        }
      }
    }
    const over = it.near ? least : it.rank > 0 ? 0 : covered(it, spot);
    if (over > (had === NOWHERE ? 4 : 50)) {
      out.set(it.key, NOWHERE);
      continue;
    }
    out.set(it.key, spot);
    const o = spotOffset(spot, it.r, it.w, it.h, it.near);
    placed.push({ x: it.x + o.x, y: it.y + o.y, w: it.w, h: it.h });
  }
  return out;
}

export class BlockLayouts {
  private cache = new Map<number, Layout>();
  private context = '';

  /** Forget everything if what the layouts were worked out for has changed. */
  use(context: string): void {
    if (context === this.context) return;
    this.context = context;
    this.cache.clear();
  }

  private at(mark: number, scene: (mark: number) => Scene): Layout {
    const known = this.cache.get(mark);
    if (known) return known;
    const start = (Math.floor(mark / CHAIN) - 1) * CHAIN;
    // Pick up from the nearest mark already worked out in this same chain.
    let from = mark - 1;
    while (from >= start + CHAIN && !this.cache.has(from)) from--;
    let layout = from >= start + CHAIN ? this.cache.get(from)! : null;
    if (!layout) from = start - 1;
    for (let m = from + 1; m <= mark; m++) {
      layout = settle(layout, scene(m));
      // Marks before the chain proper are only for running in.
      if (m >= start + CHAIN) this.cache.set(m, layout);
    }
    if (this.cache.size > 240) for (const k of [...this.cache.keys()].slice(0, 120)) if (k !== mark && k !== mark - 1) this.cache.delete(k);
    return layout!;
  }

  /** Spots now and at the mark before, with how far to glide between them. */
  spots(t: number, scene: (mark: number) => Scene): { from: Layout; to: Layout; mix: number } {
    const mark = Math.floor(t / MARK_MS);
    const from = this.at(mark - 1, scene);
    const to = this.at(mark, scene);
    const f = t / MARK_MS - mark;
    return { from, to, mix: f * f * (3 - 2 * f) };
  }
}
