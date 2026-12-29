/**
 * A flight's whole life as a short list of stretches, each with one status.
 *
 * `flightAt` answers for one instant. The timeline needs every instant at
 * once, so this walks the same rules (including "lost contact", which is
 * worked out from silence) and must always agree with it. The tests compare
 * the two at random times.
 */

import { TUNING, type FlightRecord, type FlightStatus, type History } from '../world';

export interface Segment {
  from: number;
  /** Exclusive. Infinity for the last stretch. */
  to: number;
  status: FlightStatus;
}

interface CacheEntry {
  stamp: number;
  segments: Segment[];
}

const cache = new WeakMap<FlightRecord, CacheEntry>();

/** Every event a flight or its subagents produce is "heard", so this count moves whenever anything changes. */
function stampOf(h: History, rec: FlightRecord): number {
  let n = rec.heard.length;
  for (const key of rec.children) n += h.flights.get(key)?.heard.length ?? 0;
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

function build(h: History, rec: FlightRecord): Segment[] {
  const silences = silencesOf(h, rec);
  const out: Segment[] = [];
  const push = (from: number, to: number, status: FlightStatus) => {
    if (to <= from) return;
    const last = out[out.length - 1];
    if (last && last.status === status && last.to === from) last.to = to;
    else out.push({ from, to, status });
  };

  let s = 0;
  for (let i = 0; i < rec.status.length; i++) {
    const entry = rec.status[i]!;
    const from = Math.max(entry.t, rec.openedAt);
    const to = rec.status[i + 1]?.t ?? Infinity;
    if (entry.status !== 'airborne') {
      push(from, to, entry.status);
      continue;
    }
    let at = from;
    while (s < silences.length && silences[s]!.to <= from) s++;
    for (let k = s; k < silences.length && silences[k]!.from < to; k++) {
      const gap = silences[k]!;
      push(at, Math.max(at, gap.from), 'airborne');
      push(Math.max(at, gap.from), Math.min(to, gap.to), 'lost');
      at = Math.min(to, gap.to);
    }
    push(at, to, 'airborne');
  }
  return out;
}

/** Stretches quiet enough to count as lost contact, if the flight was airborne at the time. */
function silencesOf(h: History, rec: FlightRecord): Array<{ from: number; to: number }> {
  const out: Array<{ from: number; to: number }> = [];
  const { heard } = rec;
  for (let i = 0; i < heard.length; i++) {
    const start = heard[i]!;
    const next = heard[i + 1] ?? Infinity;
    if (next - start <= TUNING.lostAfterQuietMs) continue;
    const busyUntil = runningUntil(rec, start);
    let at = start;
    // Subagents speak for a parent that is waiting on them.
    for (const t of childrenHeard(h, rec, start, next)) {
      close(at, t);
      at = t;
    }
    close(at, next);

    function close(from: number, to: number): void {
      const lostFrom = Math.min(
        from + TUNING.lostAfterBusyMs,
        Math.max(from + TUNING.lostAfterQuietMs, busyUntil),
      );
      if (lostFrom < to) out.push({ from: lostFrom, to });
    }
  }
  return out;
}

/** The longest a tool already running at `t` can still count as running, or 0. */
function runningUntil(rec: FlightRecord, t: number): number {
  const horizon = TUNING.lostAfterBusyMs * 3;
  let until = 0;
  for (let i = rec.work.length - 1; i >= 0; i--) {
    const w = rec.work[i]!;
    if (w.t0 > t) continue;
    if (t - w.t0 > horizon) break;
    if (w.t1 === undefined || w.t1 > t) until = Math.max(until, w.t0 + horizon);
  }
  return until;
}

function childrenHeard(h: History, rec: FlightRecord, from: number, to: number): number[] {
  const out: number[] = [];
  for (const key of rec.children) {
    const child = h.flights.get(key);
    if (!child) continue;
    for (let i = firstAfter(child.heard, from); i < child.heard.length && child.heard[i]! < to; i++) {
      out.push(child.heard[i]!);
    }
  }
  return out.sort((a, b) => a - b);
}

function firstAfter(list: readonly number[], t: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid]! <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// --------------------------------------------------------------- moments ----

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
