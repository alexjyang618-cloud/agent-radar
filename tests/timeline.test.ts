import { describe, expect, it } from 'vitest';
import type { ProjectRef, RadarEvent } from '../src/core/events';
import { clampCamera, clipRange, frameTime, smoothSeries, unionCamera } from '../src/core/timeline/clip';
import { DAY, SPANS, dayStart, recentDays, ticksFor } from '../src/core/timeline/ruler';
import { flightMoments, flightSegments } from '../src/core/timeline/segments';
import { flightsBetween, groundStopStretches, trafficProfile } from '../src/core/timeline/traffic';
import { follow, rangeOf, withSpan } from '../src/core/timeline/window';
import { buildHistory, flightAt, groundStopAt, type History } from '../src/core/world';
import { backfill } from '../src/sources/demo/backfill';

// Made-up data only.
const project: ProjectRef = { key: 'p', name: 'harbour-lights' };
const T0 = new Date(2026, 0, 15, 9, 0, 0).getTime();
const MIN = 60_000;
const base = (flight: string, min: number) => ({ t: T0 + min * MIN, flight, source: 'demo' as const });
const open = (f: string, m: number, extra = {}): RadarEvent => ({ ...base(f, m), kind: 'open', project, ...extra });
const prompt = (f: string, m: number): RadarEvent => ({ ...base(f, m), kind: 'prompt', origin: 'human' });
const pulse = (f: string, m: number): RadarEvent => ({ ...base(f, m), kind: 'pulse' });
const hold = (f: string, m: number): RadarEvent => ({ ...base(f, m), kind: 'hold', reason: 'question', certainty: 'observed' });
const resume = (f: string, m: number): RadarEvent => ({ ...base(f, m), kind: 'resume' });
const land = (f: string, m: number, outcome: 'done' | 'error' = 'done'): RadarEvent => ({ ...base(f, m), kind: 'land', outcome });
const work = (f: string, m: number, id: string): RadarEvent => ({ ...base(f, m), kind: 'work', id, tool: 'Bash', place: { kind: 'here' } });

function random(seed: number): () => number {
  let a = seed;
  return () => ((a = (Math.imul(a, 1103515245) + 12345) >>> 0) / 4294967296);
}

/** Random flights with subagents, long silences and unfinished tools. */
function messy(seed: number): RadarEvent[] {
  const r = random(seed);
  const out: RadarEvent[] = [];
  for (let n = 0; n < 12; n++) {
    const f = `f${n}`;
    let m = r() * 100;
    out.push(open(f, m, n % 3 === 2 ? { parent: `f${n - 1}` } : {}));
    for (let k = 0; k < 25; k++) {
      m += r() < 0.2 ? r() * 45 : r() * 3;
      const roll = r();
      if (roll < 0.2) out.push(prompt(f, m));
      else if (roll < 0.5) out.push(work(f, m, `w${k}`));
      else if (roll < 0.65) out.push({ ...base(f, m), kind: 'work-end', id: `w${k - 1}`, ok: true });
      else if (roll < 0.75) out.push(hold(f, m));
      else if (roll < 0.82) out.push(resume(f, m));
      else if (roll < 0.92) out.push(land(f, m, r() < 0.4 ? 'error' : 'done'));
      else out.push(pulse(f, m));
    }
  }
  return out.sort((a, b) => a.t - b.t);
}

const inAir = (h: History, t: number) =>
  [...h.flights.values()].filter((rec) => ['airborne', 'holding'].includes(flightAt(h, rec, t)?.status ?? '')).length;

describe('flight segments', () => {
  it('always agree with flightAt, including lost contact', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const h = buildHistory(messy(seed));
      const r = random(seed * 31);
      for (const rec of h.flights.values()) {
        const segments = flightSegments(h, rec);
        for (let i = 0; i < 200; i++) {
          const t = rec.openedAt + r() * (h.t1 - rec.openedAt + 90 * MIN);
          const seg = segments.find((s) => s.from <= t && t < s.to);
          expect(seg?.status, `${rec.key} seed ${seed}`).toBe(flightAt(h, rec, t)?.status);
        }
      }
    }
  });

  it('are recomputed when a flight gains events', () => {
    const h = buildHistory([open('a', 0), prompt('a', 1)]);
    const rec = h.flights.get('a')!;
    expect(flightSegments(h, rec).at(-1)!.status).toBe('lost');
    const h2 = buildHistory([open('a', 0), prompt('a', 1), land('a', 2)]);
    expect(flightSegments(h2, h2.flights.get('a')!).at(-1)!.status).toBe('parked');
  });

  it('lists the moments worth jumping to, once each', () => {
    const h = buildHistory([
      open('a', 0), prompt('a', 1), prompt('a', 2), hold('a', 3), resume('a', 5), land('a', 6), prompt('a', 9), land('a', 10, 'error'),
    ]);
    expect(flightMoments(h.flights.get('a')!).map((m) => m.kind)).toEqual(['departed', 'holding', 'landed', 'departed', 'diverted']);
  });
});

describe('traffic', () => {
  it('counts flights in the air, with holds and diversions', () => {
    const h = buildHistory(
      [open('a', 0), open('b', 0), prompt('a', 1), prompt('b', 2), hold('a', 3), land('b', 4, 'error'), resume('a', 5), land('a', 6)].sort(
        (x, y) => x.t - y.t,
      ),
    );
    const p = trafficProfile(h, T0, MIN, 8);
    expect([...p.air]).toEqual([0, 1, 2, 2, 2, 1, 1, 0]);
    expect([...p.hold]).toEqual([0, 0, 0, 1, 1, 1, 0, 0]);
    expect(p.diversions).toEqual([T0 + 4 * MIN]);
    expect(p.peak).toBe(2);
  });

  it('matches the world at any instant when buckets are fine', () => {
    const h = buildHistory(messy(5));
    const n = 4000;
    const bucket = (h.t1 - h.t0) / n;
    const p = trafficProfile(h, h.t0, bucket, n);
    for (let i = 0; i < n; i += 37) {
      expect(p.air[i]!).toBeGreaterThanOrEqual(inAir(h, h.t0 + (i + 0.5) * bucket));
    }
    const exact = Array.from({ length: n }, (_, i) => inAir(h, h.t0 + (i + 0.5) * bucket));
    expect(p.air.filter((v, i) => v !== exact[i]).length).toBeLessThan(n * 0.1);
  });

  it('does not count one flight after another as two at once', () => {
    const h = buildHistory([open('a', 0), open('b', 0), prompt('a', 1), land('a', 2), prompt('b', 3), land('b', 4)]);
    expect(trafficProfile(h, T0, 60 * MIN, 1).peak).toBe(1);
  });

  it('ends ground stops when the world does', () => {
    const h = buildHistory([open('a', 0), { ...base('a', 1), kind: 'fault', fault: 'rate_limit' }]);
    const [stop] = groundStopStretches(h, T0, T0 + DAY);
    expect(groundStopAt(h, stop!.to - 1)).not.toBeNull();
    expect(groundStopAt(h, stop!.to + 1)).toBeNull();
  });

  it('stays quick on a very large day', () => {
    const events: RadarEvent[] = [];
    for (let f = 0; f < 400; f++) {
      events.push(open(`f${f}`, f), prompt(`f${f}`, f));
      for (let k = 0; k < 1000; k++) events.push(pulse(`f${f}`, f + k * 0.3));
    }
    const h = buildHistory(events);
    const first = performance.now();
    trafficProfile(h, T0, 90_000, 960);
    const cold = performance.now() - first;
    const second = performance.now();
    trafficProfile(h, T0, 90_000, 960);
    const warm = performance.now() - second;
    console.log(`traffic for ${events.length} events: ${cold.toFixed(1)} ms cold, ${warm.toFixed(1)} ms warm`);
    expect(cold).toBeLessThan(500);
    expect(warm).toBeLessThan(50);
  });

  it('finds the first flight of a day, and says when there were none', () => {
    const h = buildHistory([open('a', 0), prompt('a', 30), land('a', 40)]);
    expect(flightsBetween(h, dayStart(T0), dayStart(T0, 1))).toEqual({ flights: 1, first: T0 + 30 * MIN });
    expect(flightsBetween(h, dayStart(T0, 1), dayStart(T0, 2))).toEqual({ flights: 0, first: null });
  });
});

describe('ruler', () => {
  it('labels whole local times with room between them, at every span and width', () => {
    for (const span of SPANS) {
      for (const width of [420, 600, 940, 1500]) {
        const ticks = ticksFor(T0, T0 + span.ms, width);
        const labels = ticks.filter((t) => t.label);
        expect(labels.length).toBeGreaterThan(1);
        for (let i = 1; i < labels.length; i++) {
          expect(((labels[i]!.t - labels[i - 1]!.t) / span.ms) * width).toBeGreaterThanOrEqual(72);
        }
        for (const l of labels) if (!l.midnight) expect(l.label).toMatch(/^\d\d:\d\d$/);
      }
    }
  });

  it('names the day at midnight', () => {
    const midnight = dayStart(T0, 1);
    expect(ticksFor(midnight - 6 * 60 * MIN, midnight + 6 * 60 * MIN, 900).find((t) => t.midnight)).toMatchObject({ t: midnight, label: '16 Jan' });
  });

  it('lists recent days as local midnights', () => {
    const days = recentDays(T0, 3);
    expect(days.map((d) => new Date(d).getDate())).toEqual([15, 14, 13]);
    expect(days.every((d) => new Date(d).getHours() === 0)).toBe(true);
  });
});

describe('axis window', () => {
  const now = 1_000_000;
  it('is pinned to now while live, and stands still in replay', () => {
    const live = { span: 1000, end: null };
    expect(rangeOf(live, now)).toEqual({ from: now - 1000, to: now });
    const frozen = follow(live, now - 500, now, false);
    expect(frozen.end).toBe(now);
    expect(follow(frozen, now - 400, now + 9999, false)).toBe(frozen);
    expect(follow(frozen, now, now, true).end).toBeNull();
  });

  it('moves only when the playhead leaves it', () => {
    const v = { span: 1000, end: now };
    expect(follow(v, now + 10, now + 50, false).end).toBe(now + 10);
    expect(follow(v, now - 1010, now, false).end).toBe(now - 10);
  });

  it('puts the playhead in the middle after a jump, unless that would show the future', () => {
    const v = { span: 1000, end: now };
    expect(follow(v, now - 2000, now, false).end).toBe(now - 1500);
    expect(follow({ span: 1000, end: now - 5000 }, now - 100, now, false).end).toBe(now);
  });

  it('keeps the playhead in view when the span changes', () => {
    const t = now - 250;
    for (const span of [100, 5000]) {
      const r = rangeOf(withSpan({ span: 1000, end: now }, span, t, now, false), now);
      expect(r.from).toBeLessThanOrEqual(t);
      expect(r.to).toBeGreaterThanOrEqual(t);
      expect(r.to).toBeLessThanOrEqual(now);
    }
  });
});

describe('clip', () => {
  it('surrounds the moment, without running past now or before history', () => {
    expect(clipRange(500_000, 1, 0, 1_000_000)).toEqual({ from: 492_500, to: 507_500 });
    expect(clipRange(1_000_000, 8, 0, 1_000_000)).toEqual({ from: 880_000, to: 1_000_000 });
    expect(clipRange(1000, 1, 0, 1_000_000).from).toBe(0);
  });

  it('steps time evenly', () => {
    const r = { from: 0, to: 15_000 };
    expect(frameTime(r, 0, 900)).toBe(0);
    expect(frameTime(r, 60, 900)).toBe(1000);
    expect(frameTime(r, 899, 900)).toBeLessThan(15_000);
  });

  it('smooths without drifting or overshooting', () => {
    const jump = [...Array<number>(50).fill(0), ...Array<number>(50).fill(10)];
    const out = smoothSeries(jump, 6);
    expect(out[0]).toBeCloseTo(0);
    expect(out[99]).toBeCloseTo(10);
    for (let i = 1; i < out.length; i++) expect(out[i]!).toBeGreaterThanOrEqual(out[i - 1]! - 1e-9);
  });

  it('frames everything and stays on the chart', () => {
    const a = { x: 100, y: 100, zoom: 2 };
    const b = { x: 300, y: 100, zoom: 2 };
    const u = unionCamera([a, b], 200, 100);
    expect(u.x).toBe(200);
    expect(200 / u.zoom).toBeCloseTo(300);
    const home = { x: 500, y: 250, zoom: 0.2 };
    const c = clampCamera({ x: -900, y: 250, zoom: 0.4 }, home, 200, 100);
    expect(c.x - 100 / c.zoom).toBeCloseTo(home.x - 100 / home.zoom);
  });
});

describe('placeholder history', () => {
  it('is the same every time and has empty days', () => {
    const day = dayStart(T0);
    const a = backfill(day, day + 6 * DAY, [project]);
    expect(backfill(day, day + 6 * DAY, [project])).toEqual(a);
    const h = buildHistory(a);
    const counts = Array.from({ length: 5 }, (_, i) => flightsBetween(h, dayStart(day, i), dayStart(day, i + 1)).flights);
    expect(counts.some((n) => n === 0) && counts.some((n) => n > 10)).toBe(true);
  });
});
