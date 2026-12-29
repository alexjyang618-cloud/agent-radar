/**
 * Where airports can be. Sites are fixed; which airport gets which is decided
 * once, by a hash of the airport's id, and remembered so it never moves.
 */

import type { Airport, AirportKind } from '../world';
import { hashText } from './noise';

export interface Point {
  x: number;
  y: number;
}

export interface Site extends Point {
  /** `main` holds projects. `spare` is used once those are full. */
  group: 'main' | 'spare' | 'web' | 'disk' | 'isle';
}

const main: Array<[number, number]> = [
  [96, 78], [380, 28], [528, 98], [646, 24], [386, 246], [118, 236], [28, 372], [806, 296],
  [556, 372], [198, 452], [444, 452], [600, 478], [58, 520], [236, 616], [520, 640], [648, 706],
  [388, 616], [76, 768], [440, 836], [332, 748], [200, 884], [534, 890], [262, 18], [480, 312],
];
const spare: Array<[number, number]> = [
  [262, 118], [470, 180], [688, 330], [330, 372], [130, 340], [110, 420], [316, 542], [560, 716],
  [160, 706], [2, 620], [398, 700], [-4, 160], [450, 70], [30, 860], [456, 586], [674, 110],
];
const isle: Array<[number, number]> = [
  [1268, 262], [1398, 178], [1522, 292], [1262, 640], [1408, 706], [1534, 588], [1296, 862], [1458, 878],
];

export const SITES: readonly Site[] = [
  ...main.map(([x, y]) => ({ x, y, group: 'main' as const })),
  ...spare.map(([x, y]) => ({ x, y, group: 'spare' as const })),
  { x: 1400, y: 452, group: 'web' },
  { x: 1190, y: 452, group: 'disk' },
  ...isle.map(([x, y]) => ({ x, y, group: 'isle' as const })),
];

/** Small strips with no name. A diverted flight comes down at the nearest. */
export const ALTERNATES: readonly Point[] = [
  { x: 878, y: 284 }, { x: 696, y: 512 }, { x: 706, y: 96 }, { x: 806, y: 846 }, { x: 150, y: 916 }, { x: 306, y: 684 },
  { x: 316, y: 206 }, { x: 60, y: 178 }, { x: 566, y: 868 }, { x: 1350, y: 468 }, { x: 1374, y: 172 },
  { x: 24, y: 462 },
];

/** Airport id to site number. Numbers past the end mean a shared site. */
export type SiteMap = Record<string, number>;

const GROUPS: Record<AirportKind, Array<Site['group']>> = {
  project: ['main', 'spare'],
  mcp: ['isle'],
  web: ['web'],
  disk: ['disk'],
};

/**
 * Give every airport without a site one, in first-seen order. Existing entries
 * are never changed. Returns true if anything was added.
 */
export function assignSites(map: SiteMap, airports: Iterable<Airport>): boolean {
  const fresh = [...airports].filter((a) => map[a.id] === undefined);
  if (fresh.length === 0) return false;
  fresh.sort((a, b) => a.firstSeen - b.firstSeen || (a.id < b.id ? -1 : 1));
  const used = new Set(Object.values(map));
  for (const a of fresh) {
    const h = hashText(a.id);
    let chosen = -1;
    let last: number[] = [];
    for (const group of GROUPS[a.kind]) {
      const open = SITES.flatMap((s, i) => (s.group === group ? [i] : []));
      last = last.concat(open);
      for (let k = 0; k < open.length && chosen < 0; k++) {
        const i = open[(h + k) % open.length]!;
        if (!used.has(i)) chosen = i;
      }
      if (chosen >= 0) break;
    }
    if (chosen < 0) {
      // Every site is taken: stand beside another airport rather than on it.
      const base = last[h % last.length]!;
      let lap = 1;
      while (used.has(base + lap * SITES.length)) lap++;
      chosen = base + lap * SITES.length;
    }
    used.add(chosen);
    map[a.id] = chosen;
  }
  return true;
}

export function sitePoint(index: number): Point {
  const s = SITES[index % SITES.length]!;
  const lap = Math.floor(index / SITES.length);
  if (lap === 0) return { x: s.x, y: s.y };
  const a = lap * 2.4;
  const r = 30 + 9 * lap;
  return { x: s.x + Math.cos(a) * r, y: s.y + Math.sin(a) * r };
}

// ------------------------------------------------------------ the airfield --

/** Everything about an airfield that has a place: runway, stands, waypoints. */
export interface Field extends Point {
  /** Runway heading, radians. Aircraft land and depart along it. */
  runway: number;
  /** 1 when the code and name are printed to the right of the symbol, -1 to the left. */
  side: 1 | -1;
}

/**
 * How much of the chart an airport's lettering may need, in chart units at the
 * whole-chart zoom. Traffic, stands and waypoints are planned around it.
 */
export const LETTERING = { from: 8, to: 150, half: 28 } as const;

const inLettering = (from: Point, side: number, p: Point): boolean => {
  const dx = (p.x - from.x) * side;
  return dx > 0 && dx < LETTERING.to && Math.abs(p.y - from.y) < LETTERING.half;
};

/** Names run right unless that would cross another field or the edge of the sheet. */
const SIDES: ReadonlyArray<1 | -1> = SITES.map((s) => {
  if (s.x > 1430) return -1;
  const blocked = (side: number) => SITES.filter((o) => o !== s && o.group !== 'spare' && inLettering(s, side, o)).length;
  return blocked(1) > blocked(-1) && s.x > 380 ? -1 : 1;
});

/** The ground a field keeps clear for its symbol and lettering. */
export function letteringBox(f: Field): { x0: number; y0: number; x1: number; y1: number } {
  return f.side === 1
    ? { x0: f.x - 14, x1: f.x + LETTERING.to, y0: f.y - LETTERING.half, y1: f.y + LETTERING.half }
    : { x0: f.x - LETTERING.to, x1: f.x + 14, y0: f.y - LETTERING.half, y1: f.y + LETTERING.half };
}

export function fieldFor(id: string, index: number): Field {
  const p = sitePoint(index);
  const side = SIDES[index % SITES.length]!;
  // Ten degree steps, as runways are numbered, all near enough north to south
  // that the apron is on the far side of the field from its name.
  const step = hashText(`${id}#runway`) % 8;
  return { ...p, side, runway: side * ((55 + step * 10) * Math.PI) / 180 };
}

/** A direction from the field, in radians, measured from the side the name is on. */
function away(f: Field, degrees: number): Point {
  const a = (degrees * Math.PI) / 180;
  return { x: Math.cos(a) * f.side, y: Math.sin(a) };
}

const STAND_ORDER = [2, 3, 1, 4, 0, 5];
/** Distance from the runway to the first row of stands. */
export const APRON = 19;

/** A stand. Aircraft sit wingtip to wingtip with their noses to the runway. */
export interface Stand extends Point {
  heading: number;
  /** Position in the runway's own terms: to its right, and along it. */
  offset: number;
  along: number;
}

export function standAt(f: Field, slot: number): Stand {
  const along = (STAND_ORDER[slot % 6]! - 2.5) * 16;
  const offset = APRON + (Math.floor(slot / 6) % 3) * 16;
  const c = Math.cos(f.runway);
  const s = Math.sin(f.runway);
  return { x: f.x + c * along - s * offset, y: f.y + s * along + c * offset, heading: f.runway - Math.PI / 2, offset, along };
}

/** Round the far side of the field from its name, spread out from the first. */
const RING: ReadonlyArray<readonly [number, number]> = [
  [130, 72], [-130, 72], [80, 74], [-80, 74], [156, 100], [-156, 100], [105, 100], [-105, 100],
];

/** Waypoint `i` (in first-seen order) of an airport. */
export function waypointAt(id: string, f: Field, i: number): Point {
  const [angle, reach] = RING[i % 8]!;
  const lap = Math.floor(i / 8);
  const h = hashText(`${id}#${i}`);
  const d = away(f, angle + (h % 9) - 4 + lap * 11);
  const r = reach + ((h >>> 4) % 9) - 4 + lap * 46;
  return { x: f.x + d.x * r, y: f.y + d.y * r };
}

/**
 * Where flights with nowhere in particular to be keep station: separate small
 * circles in an arc round the far side of the field, so that each has its own
 * air and its data block has room outside it.
 */
export const STATIONS: ReadonlyArray<readonly [number, number]> = [
  [180, 78], [128, 88], [-128, 88], [84, 98], [-84, 98], [154, 140], [-154, 140], [106, 146], [-106, 146], [180, 146],
];

export function stationAt(f: Field, i: number): Point {
  const [angle, reach] = STATIONS[i % STATIONS.length]!;
  const d = away(f, angle);
  const r = reach + Math.floor(i / STATIONS.length) * 24;
  return { x: f.x + d.x * r, y: f.y + d.y * r };
}

/** Outward from the field through a point. */
export function outward(f: Field, p: Point): Point {
  const dx = p.x - f.x;
  const dy = p.y - f.y;
  const d = Math.sqrt(dx * dx + dy * dy);
  return d < 1 ? { x: -f.side, y: 0 } : { x: dx / d, y: dy / d };
}
