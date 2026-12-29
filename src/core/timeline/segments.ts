/**
 * A flight's whole life as a short list of stretches, each with one status.
 *
 * `flightAt` answers for one instant. The timeline needs every instant at
 * once, so this walks the same rules (including "lost contact", which is
 * worked out from silence) and must always agree with it. The tests compare
 * the two at random times.
 */

import { TUNING, flightAt, quietDeadline, type FlightRecord, type FlightStatus, type History } from '../world';

export interface Segment {
  from: number;
  /** Exclusive. Infinity for the last stretch. */
  to: number;
  status: FlightStatus;
  /** A hold that is a guess. Drawn dashed. */
  likely?: boolean;
}

interface CacheEntry {
  stamp: number;
  segments: Segment[];
}

const cache = new WeakMap<FlightRecord, CacheEntry>();

/**
 * Changes whenever anything that could alter this flight's stretches changes:
 * its own events, any subagent's below it, or a ground stop starting or ending.
 */
function stampOf(h: History, rec: FlightRecord): number {
  const last = h.groundStops[h.groundStops.length - 1];
  const stops = h.groundStops.length * 2 + (last?.t1 !== undefined ? 1 : 0) + ((last?.until ?? 0) % 9973) * 8;
  return familySize(h, rec, 0) * 4 + stops + rec.status.length * 1e9;
}

function familySize(h: History, rec: FlightRecord, depth: number): number {
  let n = rec.heard.length;
  if (depth > 6) return n;
  for (const key of rec.children) {
    const child = h.flights.get(key);
    if (child) n += familySize(h, child, depth + 1) + child.status.length;
  }
  return n;
}

export function flightSegments(h: History, rec: FlightRecord): readonly Segment[] {
  const stamp = stampOf(h, rec);
  const hit = cache.get(rec);
  if (hit && hit.stamp === stamp) return hit.segments;
  const segments = build(h, rec);
  cache.set(rec, { stamp, segments });
  return segments;
}

/**
 * Rather than restate the rules, this finds every instant at which the status
 * could change and asks `flightAt` what it is just then. Statuses change at
 * recorded entries, and silence turns into lost contact a fixed time after the
 * last thing that counted as being heard, so the list of instants is short.
 */
function build(h: History, rec: FlightRecord): Segment[] {
  const cuts = new Set<number>();
  for (const entry of rec.status) {
    cuts.add(Math.max(entry.t, rec.openedAt));
    cuts.add(entry.t + TUNING.holdAbandonedMs + 1);
  }

  // Everything that counts as "heard" for this flight, in time order.
  const anchors: number[] = [];
  collectAnchors(h, rec, 0, anchors);
  anchors.sort((a, b) => a - b);

  const horizon = TUNING.lostAfterBusyMs * 3;
  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i]!;
    const next = anchors[i + 1] ?? Infinity;
    // Being heard again after a long quiet is where lost contact ends.
    if (i > 0 && a - anchors[i - 1]! > TUNING.lostAfterQuietMs) cuts.add(a);
    // A short gap cannot hold a silence long enough to matter.
    if (next - a <= TUNING.lostAfterQuietMs) continue;
    // A rate limit pauses the silence clock, so the deadlines come from the same sum the states use.
    cuts.add(quietDeadline(h, a, TUNING.lostAfterQuietMs) + 1);
    cuts.add(quietDeadline(h, a, TUNING.lostAfterBusyMs) + 1);
    cuts.add(a + TUNING.holdAbandonedMs + 1);
    // Inside a long gap the limit also moves when a running tool stops counting.
    for (let k = workStartedBy(rec, next); k >= 0; k--) {
      const w = rec.work[k]!;
      if (a - w.t0 > horizon) break;
      if (w.t1 !== undefined && w.t1 > a && w.t1 < next) cuts.add(w.t1 + 1);
      if (w.t0 + horizon > a && w.t0 + horizon < next) cuts.add(w.t0 + horizon + 1);
    }
  }

  const times = [...cuts].filter((t) => t >= rec.openedAt && Number.isFinite(t)).sort((a, b) => a - b);
  const out: Segment[] = [];
  for (let i = 0; i < times.length; i++) {
    const from = times[i]!;
    const view = flightAt(h, rec, from);
    if (!view) continue;
    const likely = view.status === 'holding' && view.hold?.certainty === 'inferred';
    const last = out[out.length - 1];
    if (last && last.status === view.status && (last.likely === true) === likely) continue;
    if (last) last.to = from;
    out.push(likely ? { from, to: Infinity, status: view.status, likely } : { from, to: Infinity, status: view.status });
  }
  return out;
}

/** Index of the last work item begun by `t`. Work is kept in start order, so a long flight need not be scanned from its end. */
function workStartedBy(rec: FlightRecord, t: number): number {
  let lo = 0;
  let hi = rec.work.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rec.work[mid]!.t0 <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** Times this flight's subagents, at any depth, were heard or changed status; and its own. */
function collectAnchors(h: History, rec: FlightRecord, depth: number, out: number[]): void {
  for (const t of rec.heard) out.push(t);
  if (depth > 0) for (const entry of rec.status) out.push(entry.t);
  if (depth > 6) return;
  for (const key of rec.children) {
    const child = h.flights.get(key);
    if (child) collectAnchors(h, child, depth + 1, out);
  }
}

export type MomentKind = 'departed' | 'holding' | 'landed' | 'diverted';

/** A point worth jumping to in one flight. */
export interface Moment {
  t: number;
  kind: MomentKind;
}

export const MOMENT_WORD: Record<MomentKind, string> = {
  departed: 'departure',
  holding: 'hold',
  landed: 'landing',
  diverted: 'diversion',
};

export function flightMoments(rec: FlightRecord): Moment[] {
  const out: Moment[] = [];
  let before: FlightStatus = 'parked';
  for (const s of rec.status) {
    if (s.status !== before) {
      if (s.status === 'holding') out.push({ t: s.t, kind: 'holding' });
      else if (s.status === 'diverted') out.push({ t: s.t, kind: 'diverted' });
      else if (s.status === 'parked') out.push({ t: s.t, kind: 'landed' });
      else if (before === 'parked' || before === 'diverted') out.push({ t: s.t, kind: 'departed' });
    }
    before = s.status;
  }
  return out;
}
