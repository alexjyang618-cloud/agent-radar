/**
 * The invented coast. The large shapes are drawn by hand as rough polygons;
 * noise then breaks them into something that looks surveyed. All of it comes
 * from one seed and is the same on every launch.
 */

import { contour, loopArea, sample, simplify, type Grid, type Loop } from './contour';
import { fbm, hash2, noise } from './noise';
import { ALTERNATES, SITES } from './sites';

const SEED = 4127;

/** The part of the world the camera frames. Land and sea continue past it. */
export const CHART = { width: 1600, height: 1000 } as const;
/** How far the drawn world extends. */
export const EXTENT = { x0: -1000, y0: -460, x1: 2280, y1: 1460 } as const;

// ------------------------------------------------------------ hand shapes --

const MAINLAND: ReadonlyArray<readonly [number, number]> = [
  [-1500, -900], [560, -900], [585, -420], [640, -260], [612, -130], [668, -40], [690, 60], [742, 118],
  [700, 168], [610, 172], [548, 196], [520, 238], [566, 282], [660, 286], [752, 262], [838, 240],
  [908, 262], [922, 300], [862, 330], [770, 346], [694, 372], [656, 408], [676, 452], [722, 486],
  [716, 530], [640, 548], [545, 540], [450, 520], [352, 512], [448, 548], [540, 578], [632, 602],
  [712, 640], [752, 700], [728, 766], [662, 796], [604, 778], [572, 806], [606, 858], [596, 918],
  [536, 950], [452, 936], [392, 898], [318, 902], [262, 946], [176, 964], [92, 930], [10, 948],
  [-90, 1010], [-240, 1030], [-420, 1110], [-1500, 1180],
];

/** Ellipses: centre, half length, half width, tilt in degrees. */
const ISLANDS: ReadonlyArray<readonly [number, number, number, number, number]> = [
  // Near the mainland.
  [978, 318, 24, 12, 25], [1012, 352, 10, 6, 40], [820, 838, 40, 22, -30], [872, 880, 13, 8, -20], [790, 430, 13, 8, 60],
  // One rock in the crossing.
  [1075, 596, 8, 5, 10],
  // The archipelago, strung along two arcs.
  [1400, 452, 92, 58, -24], [1268, 262, 50, 26, -38], [1398, 178, 58, 28, -12], [1522, 292, 30, 48, 14],
  [1262, 640, 52, 30, 34], [1408, 706, 58, 32, 20], [1534, 588, 30, 46, -18], [1296, 862, 50, 27, -20],
  [1458, 878, 44, 34, 30], [1190, 452, 30, 19, 50],
  // Skerries between them.
  [1330, 334, 11, 7, 0], [1318, 552, 12, 8, 30], [1480, 380, 10, 14, 0], [1462, 588, 9, 7, 0], [1352, 780, 14, 8, -40],
  [1528, 760, 12, 9, 20], [1234, 356, 8, 11, 0], [1500, 140, 12, 7, 30], [1176, 742, 9, 6, 0],
  [1720, 420, 40, 60, 20], [1780, 760, 60, 34, -30], [1690, 90, 46, 28, 10],
];

const LAKES: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [236, 352, 58, 17, -34],
  [92, 640, 30, 12, 20],
];

/** Shallow banks out at sea. */
const BANKS: ReadonlyArray<readonly [number, number, number, number]> = [
  [1040, 604, 92, 34], [980, 150, 110, 30], [940, 700, 80, 26], [1130, 900, 100, 28],
];

const RIVERS: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  [[428, 524], [384, 512], [318, 498], [286, 462], [262, 420], [250, 372]],
  [[318, 498], [262, 520], [204, 516], [150, 548], [108, 632]],
  [[528, 236], [470, 214], [430, 170], [414, 110], [372, 60], [350, -20], [300, -120]],
  [[584, 800], [520, 780], [470, 736], [404, 724], [352, 690]],
  [[-40, 990], [-30, 900], [20, 830], [14, 760], [-30, 700]],
];

const RIDGES: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  [[180, -60], [214, 70], [268, 178], [318, 292], [366, 398]],
  [[160, 700], [206, 780], [290, 806]],
  [[-160, 180], [-60, 330], [-90, 500]],
];

// ---------------------------------------------------------------- fields --

function polygonDistance(px: number, py: number, poly: ReadonlyArray<readonly [number, number]>): number {
  let best = Infinity;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[i]!;
    const [bx, by] = poly[j]!;
    const ex = bx - ax;
    const ey = by - ay;
    const wx = px - ax;
    const wy = py - ay;
    const f = Math.min(1, Math.max(0, (wx * ex + wy * ey) / (ex * ex + ey * ey)));
    const dx = wx - ex * f;
    const dy = wy - ey * f;
    best = Math.min(best, dx * dx + dy * dy);
    if (ay > py !== by > py && px < ((bx - ax) * (py - ay)) / (by - ay) + ax) inside = !inside;
  }
  const d = Math.sqrt(best);
  return inside ? d : -d;
}

const DEG = Math.PI / 180;

function ellipse(px: number, py: number, e: readonly [number, number, number, number, number]): number {
  const c = Math.cos(e[4] * DEG);
  const s = Math.sin(e[4] * DEG);
  const dx = px - e[0];
  const dy = py - e[1];
  const u = (dx * c + dy * s) / e[2];
  const v = (-dx * s + dy * c) / e[3];
  const r = Math.sqrt(u * u + v * v);
  // Near enough to a distance for tinting the shallows.
  return (1 - r) * (r > 1 ? Math.sqrt((dx * dx + dy * dy) / (r * r)) : e[3]);
}

function lineDistance(px: number, py: number, line: ReadonlyArray<readonly [number, number]>): number {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = line[i - 1]!;
    const [bx, by] = line[i]!;
    const ex = bx - ax;
    const ey = by - ay;
    const f = Math.min(1, Math.max(0, ((px - ax) * ex + (py - ay) * ey) / (ex * ex + ey * ey)));
    const dx = px - ax - ex * f;
    const dy = py - ay - ey * f;
    best = Math.min(best, dx * dx + dy * dy);
  }
  return Math.sqrt(best);
}

function makeGrid(step: number, value: (x: number, y: number) => number, edge: number): Grid {
  const w = Math.floor((EXTENT.x1 - EXTENT.x0) / step) + 1;
  const h = Math.floor((EXTENT.y1 - EXTENT.y0) / step) + 1;
  const v = new Float32Array(w * h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      // A low rim closes every loop at the edge of the drawn world.
      const rim = i === 0 || j === 0 || i === w - 1 || j === h - 1;
      v[j * w + i] = rim ? edge : value(EXTENT.x0 + i * step, EXTENT.y0 + j * step);
    }
  }
  return { x0: EXTENT.x0, y0: EXTENT.y0, step, w, h, v };
}

// ------------------------------------------------------------- the result --

export interface Sounding {
  x: number;
  y: number;
  depth: number;
  /** 0 is kept longest when zooming out. */
  rank: number;
}

/** One level of detail of the drawn shapes. */
export interface Shapes {
  coast: Loop[];
  shallow: Loop[];
  middle: Loop[];
  deep: Loop[];
  upland: Loop[];
}

export interface Geography {
  /** Coarse to fine; `tolerance` is the largest error in chart units. */
  levels: Array<{ tolerance: number; shapes: Shapes }>;
  rivers: Float32Array[];
  /** Short downhill strokes: x0, y0, x1, y1, repeating. */
  hachures: Float32Array;
  soundings: Sounding[];
  peaks: Array<{ x: number; y: number; height: number }>;
  /** Above zero on land. Roughly the distance to the coast in chart units. */
  landAt(x: number, y: number): number;
}

let built: Geography | null = null;

export function geography(): Geography {
  return (built ??= build());
}

function build(): Geography {
  // The hand shapes vary slowly, so a coarse grid of them is enough.
  const mass = makeGrid(
    8,
    (x, y) => {
      let f = polygonDistance(x, y, MAINLAND);
      for (const e of ISLANDS) f = Math.max(f, ellipse(x, y, e));
      return f;
    },
    -400,
  );

  const land = makeGrid(
    3.2,
    (x, y) => {
      // Bend the hand shapes first, then fray their edges.
      const wx = x + noise(x / 64, y / 64, SEED + 1) * 20 + noise(x / 24, y / 24, SEED + 3) * 9;
      const wy = y + noise(x / 64, y / 64, SEED + 2) * 20 + noise(x / 24, y / 24, SEED + 4) * 9;
      let f = sample(mass, wx, wy);
      if (f > -60 && f < 60) f += fbm(x, y, 40, 5, SEED + 9) * 13 * (0.55 + 0.45 * noise(x / 150, y / 150, SEED + 11));
      if (f > -30 && f < 30) f += noise(x / 11, y / 11, SEED + 13) * 3.6 + noise(x / 5.5, y / 5.5, SEED + 14) * 2;
      for (const l of LAKES) f = Math.min(f, -ellipse(wx, wy, l) + fbm(x, y, 18, 2, SEED + 5) * 3);
      return f;
    },
    -400,
  );

  const sea = makeGrid(
    6.4,
    (x, y) => {
      const f = sample(land, x, y);
      if (f > 0) return f;
      let d = f / (0.62 + 0.42 * (fbm(x, y, 210, 3, SEED + 21) + 1));
      for (const b of BANKS) {
        const r = Math.sqrt((x - b[0]) ** 2 + ((y - b[1]) * 1.5) ** 2) / b[2];
        if (r < 2) d += b[3] * 2.4 * Math.max(0, 1 - r / 2) ** 2;
      }
      return Math.min(-0.5, d + fbm(x, y, 60, 2, SEED + 25) * 8);
    },
    -400,
  );

  const relief = makeGrid(
    6.4,
    (x, y) => {
      let r = 0;
      for (const ridge of RIDGES) r = Math.max(r, 1 - lineDistance(x, y, ridge) / 98);
      if (r <= 0) return 0;
      const inland = Math.min(1, Math.max(0, sample(land, x, y) / 46));
      return r * inland * (0.8 + 0.55 * fbm(x, y, 74, 3, SEED + 31));
    },
    0,
  );

  const tidy = (loops: Loop[], least: number) => loops.filter((l) => loopArea(l) > least);
  const coast = tidy(contour(land, 0), 110);
  const shallow = tidy(contour(sea, -15), 160);
  const middle = tidy(contour(sea, -52), 700);
  const deep = tidy(contour(sea, -118), 3000);
  const upland = tidy(contour(relief, 0.3), 500);

  const levels = [1.1, 0.5, 0.2].map((tolerance) => {
    const cut = (l: Loop[]) => l.map((p) => simplify(p, tolerance));
    return {
      tolerance,
      shapes: { coast: cut(coast), shallow: cut(shallow), middle: cut(middle), deep: cut(deep), upland: cut(upland) },
    };
  });

  return {
    levels,
    rivers: RIVERS.map(river),
    hachures: hachures(relief),
    soundings: soundings(sea, land),
    peaks: peaks(relief),
    landAt: (x, y) => sample(land, x, y),
  };
}

/** A smooth curve through the hand points, with small meanders. */
function river(line: ReadonlyArray<readonly [number, number]>, index: number): Float32Array {
  const out: number[] = [];
  const at = (i: number) => line[Math.min(line.length - 1, Math.max(0, i))]!;
  for (let i = 0; i < line.length - 1; i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let k = 0; k < 26; k++) {
      const f = k / 26;
      const spline = (p0: number, p1: number, p2: number, p3: number) =>
        p1 + 0.5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)));
      const x = spline(a[0], b[0], c[0], d[0]);
      const y = spline(a[1], b[1], c[1], d[1]);
      out.push(x + noise(x / 13, y / 13, SEED + 40 + index) * 4.5, y + noise(x / 13, y / 13, SEED + 60 + index) * 4.5);
    }
  }
  const end = line[line.length - 1]!;
  out.push(end[0], end[1]);
  return Float32Array.from(out);
}

function nearSite(x: number, y: number, r: number): boolean {
  for (const s of SITES) if ((s.x - x) ** 2 + (s.y - y) ** 2 < r * r) return true;
  for (const s of ALTERNATES) if ((s.x - x) ** 2 + (s.y - y) ** 2 < 400) return true;
  return false;
}

/** Strokes running downhill from the high contours, longer where it is steeper. */
function hachures(relief: Grid): Float32Array {
  const out: number[] = [];
  const levels: Array<[number, number]> = [
    [0.34, 5.6],
    [0.45, 5.2],
    [0.56, 4.8],
    [0.67, 4.4],
    [0.78, 4],
  ];
  for (const [level, spacing] of levels) {
    for (const loop of contour(relief, level)) {
      if (loopArea(loop) < 240) continue;
      let carry = 0;
      for (let i = 0; i < loop.length; i += 2) {
        const j = (i + 2) % loop.length;
        const ax = loop[i]!;
        const ay = loop[i + 1]!;
        const dx = loop[j]! - ax;
        const dy = loop[j + 1]! - ay;
        const len = Math.sqrt(dx * dx + dy * dy);
        for (carry += len; carry > spacing; carry -= spacing) {
          const f = Math.max(0, 1 - carry / (len || 1));
          const x = ax + dx * f;
          const y = ay + dy * f;
          const gx = sample(relief, x + 5, y) - sample(relief, x - 5, y);
          const gy = sample(relief, x, y + 5) - sample(relief, x, y - 5);
          const g = Math.sqrt(gx * gx + gy * gy);
          if (g < 0.03 || nearSite(x, y, 40)) continue;
          const reach = Math.min(9.5, 2.5 + g * 36) * (0.75 + 0.5 * hash2(Math.round(x * 4), Math.round(y * 4), SEED));
          out.push(x, y, x - (gx / g) * reach, y - (gy / g) * reach);
        }
      }
    }
  }
  return Float32Array.from(out);
}

/**
 * Depths, scattered as a survey leaves them: taken in random order, each kept
 * only if it is far enough from those already there. The first rank is the
 * sparsest and shows from afar; the others fill in as you zoom. Deep water was
 * sounded less often.
 */
function soundings(sea: Grid, land: Grid): Sounding[] {
  const cell = 40;
  const all: Array<Sounding & { order: number; room: number }> = [];
  for (let j = 0; EXTENT.y0 + j * cell < EXTENT.y1; j++) {
    for (let i = 0; EXTENT.x0 + i * cell < EXTENT.x1; i++) {
      const x = EXTENT.x0 + (i + hash2(i, j, SEED + 71)) * cell;
      const y = EXTENT.y0 + (j + hash2(i, j, SEED + 72)) * cell;
      if (sample(land, x, y) > -9) continue;
      const v = -sample(sea, x, y);
      // Fathoms: gentle on the shelf, falling away past it.
      const depth = Math.max(2, Math.round(v * 0.55 + Math.max(0, v - 60) * 1.4));
      const room = (0.75 + 0.75 * hash2(i, j, SEED + 74)) * (depth > 200 ? 1.55 : depth > 100 ? 1.2 : 1);
      all.push({ x, y, depth, rank: 0, order: hash2(i, j, SEED + 73), room });
    }
  }
  all.sort((a, b) => a.order - b.order);
  const out: Sounding[] = [];
  [170, 96, 66, 46].forEach((apart, rank) => {
    for (const s of all) {
      const d = (apart * s.room) ** 2;
      if (out.some((o) => (o.x - s.x) ** 2 + (o.y - s.y) ** 2 < d)) continue;
      out.push({ x: s.x, y: s.y, depth: s.depth, rank });
    }
  });
  return out;
}

function peaks(relief: Grid): Geography['peaks'] {
  const found: Geography['peaks'] = [];
  for (let j = 2; j < relief.h - 2; j++) {
    for (let i = 2; i < relief.w - 2; i++) {
      const v = relief.v[j * relief.w + i]!;
      if (v < 0.72) continue;
      const x = relief.x0 + i * relief.step;
      const y = relief.y0 + j * relief.step;
      if (nearSite(x, y, 52)) continue;
      found.push({ x, y, height: Math.round(v * 1980) });
    }
  }
  found.sort((a, b) => b.height - a.height);
  const out: Geography['peaks'] = [];
  for (const p of found) {
    if (out.every((q) => (q.x - p.x) ** 2 + (q.y - p.y) ** 2 > 82 ** 2)) out.push(p);
  }
  return out;
}

// -------------------------------------------------------------- position --

/** The chart's own latitude and longitude. An empty patch of ocean on the real earth. */
export const GRID = {
  lonAt: (x: number) => -36 + x / 128,
  latAt: (y: number) => 52 - y / 200,
  xOf: (lon: number) => (lon + 36) * 128,
  yOf: (lat: number) => (52 - lat) * 200,
  /** Chart units in one nautical mile. */
  mile: 200 / 60,
} as const;
