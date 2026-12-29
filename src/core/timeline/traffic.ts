/**
 * Traffic over time, in buckets, for the line work above the axis. Counts come
 * from flight segments (a few per flight), never from raw events, so a day of
 * 400,000 events costs about the same as a day of 4,000.
 */

import { TUNING, type History } from '../world';
import { flightSegments } from './segments';

export interface TrafficProfile {
  from: number;
  bucketMs: number;
  /** Most flights in the air at once in each bucket, holding included. */
  air: Uint16Array;
  /** Most flights holding at once in each bucket. */
  hold: Uint16Array;
  /** Moments a flight diverted, in time order. */
  diversions: number[];
  /** Highest value in `air`. */
  peak: number;
}

export function trafficProfile(h: History, from: number, bucketMs: number, buckets: number): TrafficProfile {
  const to = from + bucketMs * buckets;
  const air = new Uint16Array(buckets);
  const hold = new Uint16Array(buckets);
  const diversions: number[] = [];
  const airEdges: number[] = [];
  const holdEdges: number[] = [];

  for (const rec of h.flights.values()) {
    if (rec.openedAt >= to) continue;
    // Airborne and holding join into one stretch in the air, so a hold
    // beginning is not counted as one flight leaving and another arriving.
    let upFrom = NaN;
    let upTo = NaN;
    for (const s of flightSegments(h, rec)) {
      if (s.from >= to) break;
      if (s.status === 'diverted' && s.from >= from) diversions.push(s.from);
      if (s.to <= from) continue;
      if (s.status === 'holding') addEdges(holdEdges, s.from, s.to);
      if (s.status !== 'airborne' && s.status !== 'holding') continue;
      if (s.from === upTo) {
        upTo = s.to;
      } else {
        if (!Number.isNaN(upFrom)) addEdges(airEdges, upFrom, upTo);
        upFrom = s.from;
        upTo = s.to;
      }
    }
    if (!Number.isNaN(upFrom)) addEdges(airEdges, upFrom, upTo);
  }

  sweep(airEdges, from, bucketMs, air);
  sweep(holdEdges, from, bucketMs, hold);
  let peak = 0;
  for (const n of air) if (n > peak) peak = n;
  diversions.sort((a, b) => a - b);
  return { from, bucketMs, air, hold, diversions, peak };
}

/** Edges are packed as t*2 (leaving) or t*2+1 (arriving) so one numeric sort puts leavers first. */
function addEdges(edges: number[], from: number, to: number): void {
  edges.push(Math.floor(from) * 2 + 1);
  if (to !== Infinity) edges.push(Math.floor(to) * 2);
}

function sweep(edges: number[], from: number, bucketMs: number, out: Uint16Array): void {
  const sorted = Float64Array.from(edges).sort();
  let level = 0;
  let i = 0;
  while (i < sorted.length && Math.floor(sorted[i]! / 2) <= from) level += sorted[i++]! % 2 === 1 ? 1 : -1;
  for (let b = 0; b < out.length; b++) {
    const end = from + (b + 1) * bucketMs;
    let most = level;
    while (i < sorted.length && Math.floor(sorted[i]! / 2) < end) {
      level += sorted[i++]! % 2 === 1 ? 1 : -1;
      if (level > most) most = level;
    }
    out[b] = most;
  }
}

export interface Stretch {
  from: number;
  to: number;
}

/** Ground stops as stretches, ending where `groundStopAt` says they end. */
export function groundStopStretches(h: History, from: number, to: number): Stretch[] {
  const out: Stretch[] = [];
  h.groundStops.forEach((g, i) => {
    const next = h.groundStops[i + 1]?.t0 ?? Infinity;
    const end = Math.min(g.t1 ?? Infinity, g.until ?? g.t0 + TUNING.groundStopMaxMs, next);
    if (end > g.t0 && end > from && g.t0 < to) out.push({ from: g.t0, to: end });
  });
  return out;
}

export interface DayTraffic {
  flights: number;
  /** When the first flight of the stretch was in the air. */
  first: number | null;
}

/** How many flights were in the air at some point in a stretch, and when the first one was. */
export function flightsBetween(h: History, from: number, to: number): DayTraffic {
  let flights = 0;
  let first: number | null = null;
  for (const rec of h.flights.values()) {
    if (rec.openedAt >= to) continue;
    const up = flightSegments(h, rec).find(
      (s) => (s.status === 'airborne' || s.status === 'holding') && s.to > from && s.from < to,
    );
    if (!up) continue;
    flights++;
    const t = Math.max(up.from, from);
    if (first === null || t < first) first = t;
  }
  return { flights, first };
}
