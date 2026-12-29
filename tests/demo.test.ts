import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineMessage, RadarEvent } from '../src/core/events';
import { applyEvents, buildHistory, createHistory, worldAt, type FlightView, type WorldView } from '../src/core/world';
import { createDemoAdapter, demoDay, earlierDays } from '../src/sources/demo';
import { BIG_SWARM, OPENING, PROJECT_LIST, QUERY_JOBS } from '../src/sources/demo/cast';
import { DAY_BEGAN, everyTitle } from '../src/sources/demo/traffic';

/** A Wednesday afternoon. */
const LAUNCH = new Date(2026, 0, 14, 15, 0, 0).getTime();
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

const past = demoDay(LAUNCH).take(LAUNCH);

/** The opening as it is seen live: the world after each second, knowing nothing later. */
function watch(seconds: number): { views: WorldView[]; events: RadarEvent[] } {
  const day = demoDay(LAUNCH);
  const history = createHistory();
  const events: RadarEvent[] = [];
  const views: WorldView[] = [];
  for (let s = 0; s <= seconds; s++) {
    const batch = day.take(LAUNCH + s * SECOND);
    for (const e of batch) events.push(e);
    applyEvents(history, batch);
    views.push(worldAt(history, LAUNCH + s * SECOND));
  }
  return { views, events };
}
const live = watch(360);
const at = (s: number) => live.views[s]!;
const find = (s: number, title: string) => at(s).flights.find((f) => f.title === title);
const when = (test: (f: FlightView) => boolean) => live.views.findIndex((v) => v.flights.some(test));

describe('the same day every time', () => {
  it('repeats for the same launch time', () => {
    expect(demoDay(LAUNCH).take(LAUNCH + 5 * MINUTE)).toEqual(demoDay(LAUNCH).take(LAUNCH + 5 * MINUTE));
  });

  it('does not depend on how often it is read', () => {
    const key = (e: RadarEvent) => JSON.stringify(e);
    const once = demoDay(LAUNCH).take(LAUNCH + 360 * SECOND);
    // A likely wait is a guess made while waiting, so reading in one go must still make it.
    expect(live.events.map(key).sort()).toEqual(once.map(key).sort());
  });
});

describe('what the events contain', () => {
  const day = demoDay(LAUNCH);
  const all = [...earlierDays(LAUNCH - 3 * 24 * HOUR, LAUNCH), ...day.take(LAUNCH + HOUR)];

  it('is all marked as demo', () => {
    expect(all.every((e) => e.source === 'demo')).toBe(true);
  });

  it('holds no path and no name from outside the cast', () => {
    const projects = new Set(PROJECT_LIST.map((p) => p.name));
    const areas = new Map(PROJECT_LIST.map((p) => [p.name, p.areas as Record<string, readonly string[]>]));
    const hosts = new Set(PROJECT_LIST.flatMap((p) => p.hosts));
    const servers = new Set(PROJECT_LIST.flatMap((p) => p.servers.map((s) => s[0])));
    const titles = new Set([...everyTitle(), ...BIG_SWARM.map((j) => j[0]), ...QUERY_JOBS.map((j) => j[0])]);
    const strange = new Set<string>();
    const allow = (ok: boolean, what: string) => void (ok || strange.add(what));
    for (const e of all) {
      if (/[a-z]:[\\/]|\\\\|"\//i.test(JSON.stringify(e))) strange.add('a path');
      if (e.kind === 'open') {
        allow(projects.has(e.project.name), e.project.name);
        allow(e.title === undefined || titles.has(e.title), `title ${e.title}`);
      } else if (e.kind === 'work') {
        const p = e.place;
        if (p.kind === 'web') allow(p.host === undefined || hosts.has(p.host), `host ${p.host}`);
        else if (p.kind === 'mcp') allow(servers.has(p.server), `server ${p.server}`);
        else if (p.kind === 'project') {
          const files = p.area === undefined ? undefined : areas.get(p.project.name)?.[p.area];
          allow(files !== undefined, `area ${p.area}`);
          allow(p.file === undefined || files?.includes(p.file.slice(p.area!.length + 1)) === true, `file ${p.file}`);
        } else allow(p.kind === 'here', p.kind);
      }
    }
    expect([...strange]).toEqual([]);
  });

  it('uses only reserved example hosts', () => {
    for (const host of PROJECT_LIST.flatMap((p) => p.hosts)) expect(host).toMatch(/\.example\.(?:com|net|org)$/);
  });
});

describe('order', () => {
  it('delivers history sorted, and live events in time order within a flight', () => {
    expect(past.every((e, i) => i === 0 || past[i - 1]!.t <= e.t)).toBe(true);
    const newest = new Map<string, number>();
    for (const e of live.events) {
      // The reader writes a proven wait into the past, for real sessions too.
      if (e.kind === 'hold' || e.kind === 'resume') continue;
      expect(e.t).toBeGreaterThanOrEqual(newest.get(e.flight) ?? 0);
      newest.set(e.flight, e.t);
    }
  });

  it('never delivers an event from the future', () => {
    expect(past[past.length - 1]!.t).toBeLessThanOrEqual(LAUNCH);
  });
});

describe('the hours before launch', () => {
  const h = buildHistory(past);
  const airborne = (hoursAgo: number, minutes: number) => {
    let sum = 0;
    for (let m = 0; m < minutes; m++) sum += worldAt(h, LAUNCH - hoursAgo * HOUR + m * MINUTE).counts.airborne;
    return sum / minutes;
  };

  it('covers several hours with a quiet lunch and a busier afternoon', () => {
    expect(LAUNCH - past[0]!.t).toBeGreaterThan(7 * HOUR);
    const [morning, lunch, afternoon] = [airborne(7, 150), airborne(4.2, 30), airborne(3, 150)];
    expect(lunch).toBeLessThan(morning / 2);
    expect(afternoon).toBeGreaterThan(morning);
  });

  it('already holds waits, a diversion and a ground stop', () => {
    const status = [...h.flights.values()].flatMap((f) => f.status);
    expect(status.filter((s) => s.status === 'holding').length).toBeGreaterThan(3);
    expect(status.some((s) => s.status === 'diverted')).toBe(true);
    expect(h.groundStops.filter((g) => g.t1 !== undefined).length).toBe(2);
  });

  it('has earlier weekdays to open, and empty weekends', () => {
    const h = buildHistory(earlierDays(LAUNCH - 6 * 24 * HOUR, LAUNCH));
    const days = new Set([...h.flights.values()].map((f) => new Date(f.openedAt).getDay()));
    // Launch is a Wednesday. Six days back is Thursday.
    expect([...days].sort()).toEqual([1, 2, 4, 5]);
  });
});

describe('the opening', () => {
  it('starts with a busy sky, one likely hold, one lost and one at the gate', () => {
    const { counts, flights } = at(0);
    expect(counts.airborne).toBeGreaterThanOrEqual(10);
    expect(counts.airborne).toBeLessThanOrEqual(16);
    expect(new Set(flights.map((f) => f.project.name)).size).toBeGreaterThanOrEqual(5);
    expect(flights.filter((f) => f.status === 'holding').map((f) => f.hold)).toEqual([{ reason: 'permission', certainty: 'inferred' }]);
    expect(find(0, OPENING.lost.title)?.status).toBe('lost');
    expect(find(0, OPENING.gate.title)?.neverDeparted).toBe(true);
  });

  it('has traffic over the water at launch', () => {
    const away = at(0).flights.filter((f) => f.status === 'airborne').map((f) => f.place.kind);
    expect(away).toContain('web');
    expect(away).toContain('mcp');
  });

  it('puts up at least 24 subagents of one flight at once, in every size', () => {
    const lead = find(30, OPENING.lead.title)!;
    expect(lead.airframe).toBe('heavy');
    expect(lead.activeChildren).toBeGreaterThanOrEqual(24);
    const subs = at(30).flights.filter((f) => f.parent === lead.key);
    expect(new Set(subs.map((f) => f.airframe))).toEqual(new Set(['wide', 'narrow', 'light']));
    expect(Math.max(...live.views.map((v) => v.flights.length))).toBeLessThanOrEqual(50);
  });

  it('brings the subagents home a few at a time', () => {
    const lead = at(30).flights.find((f) => f.title === OPENING.lead.title)!.key;
    const lands = live.events.filter((e) => e.kind === 'land' && e.flight.startsWith(`${lead}/`)).map((e) => Math.floor((e.t - LAUNCH) / (3 * SECOND)));
    expect(lands).toHaveLength(BIG_SWARM.length);
    for (const slot of new Set(lands)) expect(lands.filter((l) => l === slot).length).toBeLessThanOrEqual(5);
  });

  it('answers the first hold and flies on', () => {
    expect(find(40, OPENING.held.title)?.status).toBe('holding');
    expect(find(62, OPENING.held.title)?.status).toBe('airborne');
    // The next wait has begun by then, so amber never leaves the first minute.
    for (let s = 0; s <= 90; s++) expect(at(s).counts.holding, `at ${s}s`).toBeGreaterThan(0);
  });

  it('asks a question, which is certain', () => {
    expect(find(70, OPENING.question.title)?.hold).toEqual({ reason: 'question', certainty: 'observed' });
    expect(find(140, OPENING.question.title)?.status).toBe('airborne');
  });

  it('has a subagent ask for permission, reported by a hook', () => {
    const s = when((f) => f.depth > 0 && f.status === 'holding');
    expect(s).toBeGreaterThan(30);
    expect(s).toBeLessThan(70);
    expect(at(s).flights.find((f) => f.depth > 0 && f.status === 'holding')?.hold).toEqual({ reason: 'permission', certainty: 'observed' });
  });

  it('gives one subagent turbulence', () => {
    const s = when((f) => f.turbulence && f.depth > 0);
    expect(s).toBeGreaterThan(20);
    expect(s).toBeLessThan(90);
  });

  it('refuels a flight that was visibly low', () => {
    const before = find(45, OPENING.tanker.title)!;
    expect(before.fuel!.remaining).toBeLessThan(0.08);
    expect(before.fuel!.windowGuess).toBe(true);
    const s = when((f) => f.title === OPENING.tanker.title && f.refuelling);
    expect(s).toBeGreaterThan(50);
    expect(find(s + 30, OPENING.tanker.title)!.fuel!.remaining).toBeGreaterThan(0.85);
  });

  it('diverts one flight and lands another', () => {
    expect(find(95, OPENING.diverted.title)).toMatchObject({ status: 'diverted', fault: 'server' });
    expect(when((f) => f.title === OPENING.lands.title && f.status === 'parked' && f.outcome === 'done')).toBeGreaterThan(5);
  });

  it('stops everything for a rate limit, then lets it go', () => {
    const stopped = live.views.flatMap((v, s) => (v.groundStop ? [s] : []));
    expect(stopped[0]).toBeGreaterThanOrEqual(149);
    expect(stopped[0]).toBeLessThan(156);
    expect(stopped.length).toBeGreaterThanOrEqual(40);
    expect(stopped.length).toBeLessThanOrEqual(60);
    // One stop, not a flicker of several.
    expect(stopped[stopped.length - 1]! - stopped[0]!).toBe(stopped.length - 1);
    expect(at(stopped[5]!).flights.filter((f) => f.groundStopped && f.status === 'airborne').length).toBeGreaterThan(8);
  });
});

describe('afterwards', () => {
  it('stays alive and readable for hours without holding on to memory', () => {
    const day = demoDay(LAUNCH);
    const history = createHistory();
    applyEvents(history, day.take(LAUNCH));
    const shown: number[] = [];
    const flying: number[] = [];
    let most = 0;
    for (let m = 1; m <= 180; m++) {
      const t = LAUNCH + m * MINUTE;
      applyEvents(history, day.take(t));
      const w = worldAt(history, t);
      shown.push(w.flights.length);
      flying.push(w.counts.airborne + w.counts.holding);
      const size = day.size();
      most = Math.max(most, size.lines);
      expect(size.families).toBeLessThan(30);
    }
    expect(Math.max(...shown)).toBeLessThanOrEqual(50);
    expect(Math.min(...flying)).toBeGreaterThan(0);
    expect(most).toBeLessThan(15_000);
    // One in the opening, then one every 20 to 30 minutes.
    const stops = history.groundStops.filter((g) => g.t0 > LAUNCH).length;
    expect(stops).toBeGreaterThanOrEqual(6);
    expect(stops).toBeLessThanOrEqual(10);
  });
});

describe('the adapter', () => {
  beforeEach(() => void vi.useFakeTimers({ now: LAUNCH, toFake: ['Date', 'setInterval', 'clearInterval'] }));
  afterEach(() => void vi.useRealTimers());

  it('delivers history once, then events in real time, and keeps its day when replay asks for more', async () => {
    const batches: RadarEvent[][] = [];
    const states: Extract<EngineMessage, { type: 'status' }>['status']['sources'] = [];
    const sink = { emit: (e: RadarEvent[]) => void batches.push(e), status: (s: (typeof states)[number]) => void states.push(s) };
    const since = LAUNCH - 24 * HOUR;
    const first = createDemoAdapter();
    await first.start(sink, { since });
    expect(states).toEqual([{ id: 'demo', state: 'ok' }]);
    expect(batches).toHaveLength(1);
    expect(batches[0]!.every((e, i, all) => i === 0 || all[i - 1]!.t <= e.t)).toBe(true);
    expect(batches[0]!.every((e) => e.t >= since && e.t <= LAUNCH)).toBe(true);

    vi.advanceTimersByTime(20 * SECOND);
    expect(batches.length).toBeGreaterThan(20);
    await first.stop();
    await first.stop();
    const seen = batches.length;
    vi.advanceTimersByTime(5 * SECOND);
    expect(batches).toHaveLength(seen);

    const again: RadarEvent[][] = [];
    const second = createDemoAdapter();
    await second.start({ ...sink, emit: (e) => void again.push(e) }, { since: LAUNCH - 5 * 24 * HOUR });
    await second.stop();
    const flights = new Set(again[0]!.map((e) => e.flight));
    for (const e of batches.flat()) expect(flights.has(e.flight)).toBe(true);
    expect(again[0]!.find((e) => e.kind === 'land')!.t).toBeLessThan(LAUNCH - DAY_BEGAN);
  });
});
