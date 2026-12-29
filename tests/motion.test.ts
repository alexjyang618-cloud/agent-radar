import { describe, expect, it } from 'vitest';
import { assignSites, fieldFor, letteringBox, offSheet, standAt, type SiteMap } from '../src/core/chart/sites';
import type { Place, ProjectRef, RadarEvent } from '../src/core/events';
import { FLY } from '../src/core/motion/path';
import { MOTION, Motion } from '../src/core/motion/plan';
import { buildHistory, applyEvents, createHistory, TUNING, type History } from '../src/core/world';

const T0 = 1_800_000_000_000;
const project: ProjectRef = { key: 'p1', name: 'tide-tables' };
type Body = RadarEvent extends infer E ? (E extends RadarEvent ? Omit<E, 't' | 'flight' | 'source'> : never) : never;
const ev = (s: number, flight: string, body: Body): RadarEvent => ({ t: T0 + s * 1000, flight, source: 'demo', ...body }) as RadarEvent;

const SITES_FIXED: SiteMap = { 'project:p1': 6, web: 40, 'mcp:notes': 45 };
function motionFor(h: History, live = false): Motion {
  const map: SiteMap = { ...SITES_FIXED };
  return new Motion(h, {
    field(id) {
      if (map[id] === undefined) assignSites(map, h.airports.values());
      return fieldFor(id, map[id] ?? 0);
    },
  }, live);
}

let n = 0;
const work = (s: number, flight: string, place: Place): RadarEvent => ev(s, flight, { kind: 'work', id: `w${n++}`, tool: 'Read', place });
const area = (a: string): Place => ({ kind: 'project', project, area: a });

/** Busy flight: many short hops, a crossing, a hold, a landing, a second turn. */
function busy(seed = 1): RadarEvent[] {
  let a = seed;
  const rand = () => ((a = (a * 48271) % 2147483647) / 2147483647);
  const out: RadarEvent[] = [ev(0, 'a', { kind: 'open', project }), ev(1, 'a', { kind: 'prompt', origin: 'human' })];
  let s = 2;
  while (s < 120) {
    const r = rand();
    out.push(work(s, 'a', r < 0.6 ? area(['src', 'tests', 'docs', 'lib'][Math.floor(rand() * 4)]!) : r < 0.75 ? { kind: 'web' } : r < 0.85 ? { kind: 'mcp', server: 'notes' } : { kind: 'here' }));
    s += 0.4 + rand() * 6;
  }
  out.push(ev(122, 'a', { kind: 'hold', reason: 'permission', certainty: 'observed' }));
  out.push(ev(165, 'a', { kind: 'resume' }));
  out.push(work(166, 'a', area('src')));
  out.push(ev(180, 'a', { kind: 'land', outcome: 'done' }));
  out.push(ev(215, 'a', { kind: 'prompt', origin: 'human' }));
  out.push(work(217, 'a', { kind: 'web' }));
  out.push(ev(231, 'a', { kind: 'land', outcome: 'error', fault: 'server' }));
  return out;
}

function family(): RadarEvent[] {
  const out = busy(5).filter((e) => e.t < T0 + 121_000);
  for (let k = 0; k < 30; k++) {
    const f = `a/${k}`;
    out.push(ev(20 + k * 0.05, f, { kind: 'open', project, parent: 'a' }));
    out.push(ev(20.2 + k * 0.05, f, { kind: 'prompt', origin: 'auto' }));
    out.push(work(24 + k * 0.1, f, k % 5 === 0 ? { kind: 'web' } : area(k % 2 ? 'src' : 'docs')));
    out.push(ev(50 + k, f, { kind: 'land', outcome: 'done' }));
  }
  return out.sort((x, y) => x.t - y.t);
}

function checkSmooth(m: Motion, key: string, from: number, to: number): void {
  const dt = 1 / 30;
  let prev = m.poseAt(key, T0 + from * 1000)!;
  for (let s = from + dt; s < to; s += dt) {
    const p = m.poseAt(key, T0 + s * 1000)!;
    const step = Math.hypot(p.x - prev.x, p.y - prev.y);
    expect(step, `jump at ${s.toFixed(2)}s`).toBeLessThanOrEqual((key === 'a' ? FLY.speedMax : FLY.chaseMax * 1.35) * dt);
    if (p.speed > 3 && prev.speed > 3) {
      const d = Math.abs(Math.atan2(Math.sin(p.heading - prev.heading), Math.cos(p.heading - prev.heading)));
      expect(d / dt, `${key} turn at ${s.toFixed(2)}s`).toBeLessThanOrEqual(FLY.turnMax * 1.25);
    }
    expect(Math.abs(p.bank - prev.bank) / dt, `roll at ${s.toFixed(2)}s`).toBeLessThan(3.2);
    prev = p;
  }
}

describe('motion', () => {
  it('is continuous with a bounded turn rate', () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) checkSmooth(motionFor(buildHistory(busy(seed))), 'a', 0, 260);
  });

  it('starts and ends on its stand', () => {
    const h = buildHistory(busy());
    const m = motionFor(h);
    const s = standAt(fieldFor('project:p1', 6), 0);
    for (const at of [0.1, 211]) {
      const p = m.poseAt('a', T0 + at * 1000)!;
      expect(Math.hypot(p.x - s.x, p.y - s.y)).toBeLessThan(0.05);
      expect(p.still).toBe(true);
    }
  });

  it('never revises the past when later events arrive', () => {
    const events = busy(9);
    const whole = motionFor(buildHistory(events));
    const h = createHistory();
    const live = motionFor(h);
    let i = 0;
    for (let s = 1; s < 250; s += 0.31) {
      const t = T0 + s * 1000;
      const from = i;
      // Events turn up as much as a second after they happened.
      while (i < events.length && events[i]!.t <= t - 900) i++;
      applyEvents(h, events.slice(from, i));
      const a = live.poseAt('a', t);
      const b = whole.poseAt('a', t);
      expect(a).toEqual(b);
    }
  });

  it.each([2, 3, 5, 7, 11])('never takes back what was shown, however late an event arrives (%i)', (seed) => {
    const events = [...busy(seed), ...family().filter((e) => e.flight !== 'a')].sort((x, y) => x.t - y.t);
    let r = seed;
    const rand = () => ((r = (r * 48271) % 2147483647) / 2147483647);
    // Up to 14 seconds late, a few at a time and out of order.
    const arriving = events.map((e) => ({ e, at: e.t + (rand() < 0.4 ? rand() * 14_000 : rand() * 1500) })).sort((x, y) => x.at - y.at);
    const h = createHistory();
    const m = motionFor(h, true);
    const shown: Array<{ key: string; t: number; pose: ReturnType<Motion['poseAt']> }> = [];
    const prev = new Map<string, { x: number; y: number; aboard: boolean }>();
    let i = 0;
    const dt = 1 / 20;
    for (let s = 0; s < 150; s += dt) {
      const t = T0 + s * 1000;
      const from = i;
      while (i < arriving.length && arriving[i]!.at <= t) i++;
      if (i > from) applyEvents(h, arriving.slice(from, i).map((x) => x.e));
      m.frame(t);
      for (const key of h.order) {
        const pose = m.poseAt(key, t);
        if (!pose) continue;
        const was = prev.get(key);
        const limit = key === 'a' ? FLY.speedMax * 1.05 : 320;
        if (was && !(was.aboard && pose.aboard)) expect(Math.hypot(pose.x - was.x, pose.y - was.y), `${key} at ${s.toFixed(2)}`).toBeLessThanOrEqual(limit * dt);
        prev.set(key, pose);
        if (Math.floor(s / dt) % 40 === 0) shown.push({ key, t, pose });
      }
    }
    for (const x of shown) expect(m.poseAt(x.key, x.t)).toEqual(x.pose);
  });

  it('shows a flight that turns up late leaving its stand, not in mid-air', () => {
    const h = createHistory();
    const m = motionFor(h, true);
    applyEvents(h, [ev(0, 'b', { kind: 'open', project })]);
    m.frame(T0 + 10_000);
    applyEvents(h, [ev(1, 'a', { kind: 'open', project }), work(2, 'a', { kind: 'web' })]);
    m.frame(T0 + 10_016);
    const stand = standAt(fieldFor('project:p1', 6), 1);
    const p = m.poseAt('a', T0 + 10_016)!;
    expect(Math.hypot(p.x - stand.x, p.y - stand.y)).toBeLessThan(0.5);
    expect(m.since('a')).toBe(T0 + 10_000);
  });

  it('flies on from where it was drawn when an event is up to 15 seconds late', () => {
    for (const late of [2, 3, 5, 10, 15]) for (let phase = 0; phase < 24; phase++) {
      const at = 40 + phase * 0.7;
      const h = buildHistory([ev(0, 'a', { kind: 'open', project }), work(1, 'a', area('src'))]);
      const m = motionFor(h, true);
      const news = work(at, 'a', { kind: 'web' });
      const dt = 1 / 60;
      let was: { x: number; y: number; heading: number } | null = null;
      let told = false;
      for (let s = at + late - 1; s < at + late + 25; s += dt) {
        const t = T0 + s * 1000;
        if (!told && s >= at + late) {
          applyEvents(h, [news]);
          told = true;
        }
        m.frame(t);
        const p = m.poseAt('a', t)!;
        if (was) {
          expect(Math.hypot(p.x - was.x, p.y - was.y), `${late}s late, phase ${phase}`).toBeLessThanOrEqual(FLY.speedMax * dt * 1.001);
          expect(Math.abs(Math.atan2(Math.sin(p.heading - was.heading), Math.cos(p.heading - was.heading))) / dt).toBeLessThanOrEqual(FLY.turnMax * 1.25);
        }
        was = p;
      }
      expect(m.legAt('a', T0 + (at + late + 25) * 1000)!.to).toBe('web');
    }
  });

  it('gives replay and export the same path whenever they were asked', () => {
    const events = family();
    const h = createHistory();
    const m = motionFor(h);
    let i = 0;
    const arriving = events.map((e, k) => ({ e, at: e.t + ((k * 7919) % 12) * 1000 })).sort((x, y) => x.at - y.at);
    for (let s = 1; s < 140; s += 1.7) {
      const from = i;
      while (i < arriving.length && arriving[i]!.at <= T0 + s * 1000) i++;
      applyEvents(h, arriving.slice(from, i).map((x) => x.e));
      for (const key of h.order) m.poseAt(key, T0 + s * 1000);
    }
    applyEvents(h, arriving.slice(i).map((x) => x.e));
    const whole = motionFor(h);
    for (let s = 5; s < 130; s += 3.3) for (const key of ['a', 'a/0', 'a/3', 'a/17']) expect(m.poseAt(key, T0 + s * 1000)).toEqual(whole.poseAt(key, T0 + s * 1000));
  });

  it('gets a subagent back to a parent that is flying away', () => {
    // The child is over the sea and the parent sets off the other way.
    const h = buildHistory([
      ev(0, 'a', { kind: 'open', project }),
      work(1, 'a', area('src')),
      ev(8, 'a/1', { kind: 'open', project, parent: 'a' }),
      ev(8.2, 'a/1', { kind: 'prompt', origin: 'auto' }),
      work(12, 'a/1', { kind: 'web' }),
      ev(45, 'a/1', { kind: 'land', outcome: 'done' }),
      work(12, 'a', { kind: 'mcp', server: 'notes' }),
      work(44, 'a', area('src')),
      work(55, 'a', { kind: 'web' }),
    ].sort((x, y) => x.t - y.t));
    const m = motionFor(h);
    checkSmooth(m, 'a/1', 9.5, 45);
    const p = m.poseAt('a/1', T0 + 45_000 + TUNING.returnedVisibleMs - 1000)!;
    expect(p.aboard).toBe(true);
  });

  it('keeps holds and waiting aircraft off airport names', () => {
    const h = buildHistory(Array.from({ length: 6 }, (_, k) => [
      ev(k, `f${k}`, { kind: 'open', project }),
      work(k + 1, `f${k}`, k % 2 ? { kind: 'here' } : area('src')),
      ...(k > 3 ? [ev(30, `f${k}`, { kind: 'hold', reason: 'question', certainty: 'observed' } as const)] : []),
    ]).flat().sort((x, y) => x.t - y.t));
    const m = motionFor(h);
    const b = letteringBox(fieldFor('project:p1', 6));
    for (let k = 0; k < 6; k++) for (let s = 45; s < 75; s += 0.5) {
      const p = m.poseAt(`f${k}`, T0 + s * 1000)!;
      expect(p.x > b.x0 && p.x < b.x1 && p.y > b.y0 && p.y < b.y1, `f${k} at ${s}`).toBe(false);
    }
  });

  it('holds with the whole racetrack and its inner ring on the sheet', () => {
    // The edge fields, holding at many moments of the pattern.
    for (const site of [1, 3, 6, 12, 18, 20, 21, 22]) for (let at = 12; at < 34; at += 2) {
      const h = buildHistory([ev(0, 'a', { kind: 'open', project }), work(1, 'a', at % 4 ? area('src') : { kind: 'here' }), ev(at, 'a', { kind: 'hold', reason: 'plan', certainty: 'observed' })]);
      const m = new Motion(h, { field: (id) => fieldFor(id, id === 'project:p1' ? site : 40) });
      const track = m.racetrackAt('a', T0 + (at + 20) * 1000)!;
      for (let i = 0; i < track.outline.length; i += 2) {
        const p = { x: track.outline[i]!, y: track.outline[i + 1]! };
        expect(offSheet(p, 42), `site ${site} at ${at}s: ${p.x.toFixed(0)},${p.y.toFixed(0)}`).toBe(0);
      }
    }
  });

  it('spaces out aircraft that share a place', () => {
    const m = motionFor(buildHistory(family().filter((e) => e.kind !== 'land')));
    // Long enough after they set out for all to have settled into their berths.
    const at = T0 + 60_000;
    const poses = Array.from({ length: 30 }, (_, k) => m.poseAt(`a/${k}`, at)!);
    const place = (k: number) => (k % 5 === 0 ? 'web' : k % 2 ? 'src' : 'docs');
    let least = Infinity;
    for (let i = 0; i < 30; i++) for (let j = 0; j < i; j++) if (place(i) === place(j)) least = Math.min(least, Math.hypot(poses[i]!.x - poses[j]!.x, poses[i]!.y - poses[j]!.y));
    expect(least).toBeGreaterThan(8);
  });

  it('gives the same answer in any order of asking', () => {
    const h = buildHistory(family());
    const a = motionFor(h);
    const b = motionFor(h);
    const times = Array.from({ length: 60 }, (_, k) => T0 + 15_000 + k * 1500);
    const forward = times.map((t) => a.poseAt('a/3', t));
    const backward = [...times].reverse().map((t) => b.poseAt('a/3', t)).reverse();
    expect(backward).toEqual(forward);
  });

  it('flies a racetrack while holding', () => {
    const m = motionFor(buildHistory(busy()));
    const t = T0 + 140_000;
    const track = m.racetrackAt('a', t)!;
    const lap = (46 * 2 + Math.PI * 2 * 17) / FLY.speed;
    const p = m.poseAt('a', t)!;
    const q = m.poseAt('a', t + lap * 1000)!;
    expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeLessThan(0.1);
    const half = m.poseAt('a', t + lap * 500)!;
    expect(Math.abs(Math.cos(half.heading - p.heading) + 1)).toBeLessThan(0.02);
    expect(Math.hypot(p.x - track.x, p.y - track.y)).toBeLessThan(45);
  });

  it('launches a subagent from its parent and brings it back', () => {
    const m = motionFor(buildHistory(family()));
    for (const k of [0, 1, 7, 15, 29]) {
      const key = `a/${k}`;
      const up = T0 + (20.2 + k * 0.05) * 1000 + MOTION.reactMs;
      const parent = m.poseAt('a', up)!;
      const child = m.poseAt(key, up)!;
      expect(Math.hypot(parent.x - child.x, parent.y - child.y)).toBeLessThan(1e-6);
      const done = T0 + (50 + k) * 1000 + MOTION.reactMs + MOTION.rejoinMs + 9000;
      const p2 = m.poseAt('a', done)!;
      const c2 = m.poseAt(key, done)!;
      expect(c2.aboard, `${key} ${Math.hypot(p2.x - c2.x, p2.y - c2.y)}`).toBe(true);
      expect(Math.hypot(p2.x - c2.x, p2.y - c2.y)).toBeLessThan(1e-6);
      checkSmooth(m, key, 21.45 + k * 0.05, 95);
    }
  });

  it('spreads a swarm out', () => {
    const m = motionFor(buildHistory(family()));
    const at = T0 + 25_500;
    const poses = Array.from({ length: 30 }, (_, k) => m.poseAt(`a/${k}`, at)!);
    let close = 0;
    for (let i = 0; i < 30; i++) for (let j = 0; j < i; j++) if (Math.hypot(poses[i]!.x - poses[j]!.x, poses[i]!.y - poses[j]!.y) < 6) close++;
    expect(close).toBeLessThan(30);
  });

  it('crosses the sea in ten to twenty seconds or so', () => {
    const h = buildHistory([ev(0, 'a', { kind: 'open', project }), work(1, 'a', { kind: 'web' })]);
    const m = motionFor(h);
    const web = fieldFor('web', 40);
    let s = 7;
    while (s < 60) {
      const p = m.poseAt('a', T0 + s * 1000)!;
      if (Math.hypot(p.x - web.x, p.y - web.y) < 105) break;
      s += 0.1;
    }
    expect(s - 7).toBeGreaterThan(9);
    expect(s - 7).toBeLessThan(22);
  });

  it('stops where it was lost and carries on when heard again', () => {
    const quiet = TUNING.lostAfterQuietMs / 1000;
    const h = buildHistory([
      ev(0, 'a', { kind: 'open', project }),
      work(1, 'a', area('src')),
      ev(2, 'a', { kind: 'work-end', id: `w${n - 1}`, ok: true }),
      ev(quiet + 100, 'a', { kind: 'pulse' }),
    ]);
    const m = motionFor(h);
    const p = m.poseAt('a', T0 + (quiet + 10) * 1000)!;
    const q = m.poseAt('a', T0 + (quiet + 60) * 1000)!;
    expect(q.x).toBeCloseTo(p.x, 6);
    expect(q.still).toBe(true);
    expect(m.poseAt('a', T0 + (quiet + 110) * 1000)!.speed).toBeGreaterThan(5);
    checkSmooth(m, 'a', quiet - 5, quiet + 130);
  });
});
