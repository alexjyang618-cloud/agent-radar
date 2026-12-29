import { describe, expect, it } from 'vitest';
import type { ProjectRef, RadarEvent } from '../src/core/events';
import { TUNING, buildHistory, flightAt, worldAt } from '../src/core/world';

// Made-up data. No real sessions are used anywhere in the tests.
const harbour: ProjectRef = { key: 'p-harbour', name: 'harbour-lights' };
const T0 = Date.UTC(2026, 0, 15, 9, 0, 0);
const s = (seconds: number) => T0 + seconds * 1000;

const base = (flight: string, seconds: number) => ({ t: s(seconds), flight, source: 'demo' as const });

function open(flight: string, seconds: number, extra: Partial<Extract<RadarEvent, { kind: 'open' }>> = {}): RadarEvent {
  return { ...base(flight, seconds), kind: 'open', project: harbour, ...extra };
}
function prompt(flight: string, seconds: number): RadarEvent {
  return { ...base(flight, seconds), kind: 'prompt', origin: 'human' };
}
function work(flight: string, seconds: number, id: string, area = 'src', spawns = false): RadarEvent {
  return {
    ...base(flight, seconds),
    kind: 'work',
    id,
    tool: spawns ? 'Agent' : 'Read',
    place: { kind: 'project', project: harbour, area },
    spawns,
  };
}
function workEnd(flight: string, seconds: number, id: string, ok = true): RadarEvent {
  return { ...base(flight, seconds), kind: 'work-end', id, ok };
}

function viewOf(events: RadarEvent[], flight: string, seconds: number) {
  const h = buildHistory(events);
  const v = flightAt(h, h.flights.get(flight)!, s(seconds));
  if (!v) throw new Error('flight not present');
  return v;
}

describe('flight states', () => {
  it('is parked until the first prompt, then airborne', () => {
    const events = [open('a', 0), prompt('a', 10), work('a', 12, 'w1')];
    expect(viewOf(events, 'a', 5).status).toBe('parked');
    expect(viewOf(events, 'a', 5).neverDeparted).toBe(true);
    expect(viewOf(events, 'a', 11).status).toBe('airborne');
    expect(viewOf(events, 'a', 11).neverDeparted).toBe(false);
    expect(viewOf(events, 'a', 11).departedAt).toBe(s(10));
  });

  it('does not exist before it is opened', () => {
    const h = buildHistory([open('a', 10)]);
    expect(flightAt(h, h.flights.get('a')!, s(9))).toBeNull();
  });

  it('ignores events for a flight that was never opened', () => {
    const h = buildHistory([prompt('ghost', 1), work('ghost', 2, 'w')]);
    expect(h.flights.size).toBe(0);
  });

  it('flies to where the agent is working', () => {
    const events = [open('a', 0), prompt('a', 1), work('a', 2, 'w1', 'src'), workEnd('a', 3, 'w1'), work('a', 4, 'w2', 'tests')];
    expect(viewOf(events, 'a', 2.5).place).toMatchObject({ kind: 'project', area: 'src' });
    expect(viewOf(events, 'a', 5).place).toMatchObject({ kind: 'project', area: 'tests' });
    expect(viewOf(events, 'a', 2.5).running.map((r) => r.tool)).toEqual(['Read']);
    expect(viewOf(events, 'a', 3.5).running).toEqual([]);
  });

  it('holds when waiting on the user and resumes when answered', () => {
    const events: RadarEvent[] = [
      open('a', 0),
      prompt('a', 1),
      work('a', 2, 'w1'),
      { ...base('a', 8), kind: 'hold', reason: 'permission', certainty: 'observed', id: 'w1' },
      workEnd('a', 40, 'w1'),
    ];
    const held = viewOf(events, 'a', 20);
    expect(held.status).toBe('holding');
    expect(held.needsYou).toBe(true);
    expect(held.hold).toEqual({ reason: 'permission', certainty: 'observed' });
    expect(held.statusSince).toBe(s(8));
    expect(viewOf(events, 'a', 41).status).toBe('airborne');
  });

  it('keeps holding when an unrelated tool result arrives', () => {
    const events: RadarEvent[] = [
      open('a', 0),
      prompt('a', 1),
      work('a', 2, 'w1'),
      work('a', 2, 'w2'),
      { ...base('a', 8), kind: 'hold', reason: 'permission', certainty: 'observed', id: 'w1' },
      workEnd('a', 9, 'w2'),
    ];
    expect(viewOf(events, 'a', 10).status).toBe('holding');
  });

  it('marks an inferred hold as a guess', () => {
    const events: RadarEvent[] = [
      open('a', 0),
      prompt('a', 1),
      { ...base('a', 8), kind: 'hold', reason: 'permission', certainty: 'inferred' },
      { ...base('a', 30), kind: 'resume' },
    ];
    expect(viewOf(events, 'a', 10).hold?.certainty).toBe('inferred');
    expect(viewOf(events, 'a', 31).status).toBe('airborne');
  });

  it('lands when the turn ends and departs again on the next prompt', () => {
    const events: RadarEvent[] = [
      open('a', 0),
      prompt('a', 1),
      work('a', 2, 'w1'),
      { ...base('a', 30), kind: 'land', outcome: 'done' },
      prompt('a', 90),
    ];
    const landed = viewOf(events, 'a', 31);
    expect(landed.status).toBe('parked');
    expect(landed.outcome).toBe('done');
    expect(landed.running).toEqual([]);
    expect(landed.place).toEqual({ kind: 'here' });
    expect(viewOf(events, 'a', 91).status).toBe('airborne');
  });

  it('does not relaunch a parked flight on a late tool result', () => {
    const events: RadarEvent[] = [
      open('a', 0),
      prompt('a', 1),
      work('a', 2, 'w1'),
      { ...base('a', 30), kind: 'land', outcome: 'done' },
      workEnd('a', 31, 'w1'),
    ];
    expect(viewOf(events, 'a', 32).status).toBe('parked');
  });

  it('diverts when the turn ends in an error', () => {
    const events: RadarEvent[] = [
      open('a', 0),
      prompt('a', 1),
      { ...base('a', 30), kind: 'land', outcome: 'error', fault: 'server' },
    ];
    const v = viewOf(events, 'a', 31);
    expect(v.status).toBe('diverted');
    expect(v.fault).toBe('server');
  });

  it('loses contact after silence, sooner when no tool is running', () => {
    const quiet = [open('a', 0), prompt('a', 1)];
    const justUnder = (TUNING.lostAfterQuietMs - 2000) / 1000;
    const justOver = (TUNING.lostAfterQuietMs + 2000) / 1000;
    expect(viewOf(quiet, 'a', justUnder).status).toBe('airborne');
    const lost = viewOf(quiet, 'a', justOver);
    expect(lost.status).toBe('lost');
    expect(lost.statusSince).toBe(s(1) + TUNING.lostAfterQuietMs);

    const busy = [open('a', 0), prompt('a', 1), work('a', 2, 'build')];
    expect(viewOf(busy, 'a', justOver).status).toBe('airborne');
    expect(viewOf(busy, 'a', (TUNING.lostAfterBusyMs + 5000) / 1000).status).toBe('lost');
  });

  it('regains contact when the flight is heard again', () => {
    const quietSeconds = TUNING.lostAfterQuietMs / 1000;
    const events: RadarEvent[] = [open('a', 0), prompt('a', 1), { ...base('a', quietSeconds + 60), kind: 'pulse' }];
    expect(viewOf(events, 'a', quietSeconds + 30).status).toBe('lost');
    expect(viewOf(events, 'a', quietSeconds + 61).status).toBe('airborne');
  });

  it('a parent waiting on live subagents is not lost', () => {
    const late = TUNING.lostAfterBusyMs / 1000 + 120;
    const events: RadarEvent[] = [
      open('a', 0),
      prompt('a', 1),
      work('a', 2, 'spawn1', 'src', true),
      open('a/1', 3, { parent: 'a', spawnId: 'spawn1' }),
      prompt('a/1', 3),
      work('a/1', late - 5, 'c1'),
    ];
    const v = viewOf(events, 'a', late);
    expect(v.status).toBe('airborne');
    expect(v.activeChildren).toBe(1);
  });

  it('flags turbulence after repeated failures and clears it later', () => {
    const events: RadarEvent[] = [open('a', 0), prompt('a', 1)];
    for (let i = 0; i < 3; i++) {
      events.push(work('a', 10 + i * 5, `w${i}`), workEnd('a', 11 + i * 5, `w${i}`, false));
    }
    events.push(work('a', 200, 'again'));
    expect(viewOf(events, 'a', 15).turbulence).toBe(false);
    expect(viewOf(events, 'a', 22).turbulence).toBe(true);
    expect(viewOf(events, 'a', 22 + TUNING.turbulenceWindowMs / 1000).turbulence).toBe(false);
  });

  it('does not count a refused call as a failure', () => {
    const events: RadarEvent[] = [open('a', 0), prompt('a', 1)];
    for (let i = 0; i < 4; i++) {
      events.push(work('a', 10 + i, `w${i}`), { ...base('a', 10.5 + i), kind: 'work-end', id: `w${i}`, ok: false, denied: true });
    }
    expect(viewOf(events, 'a', 15).turbulence).toBe(false);
  });

  it('reads fuel as context remaining and says when the window is assumed', () => {
    const events: RadarEvent[] = [
      open('a', 0),
      prompt('a', 1),
      { ...base('a', 5), kind: 'fuel', used: 50_000, window: 200_000, windowGuess: true },
      { ...base('a', 9), kind: 'fuel', used: 150_000, window: 200_000, windowGuess: true },
    ];
    expect(viewOf(events, 'a', 2).fuel).toBeUndefined();
    expect(viewOf(events, 'a', 6).fuel).toMatchObject({ remaining: 0.75, windowGuess: true });
    expect(viewOf(events, 'a', 10).fuel?.remaining).toBeCloseTo(0.25);
  });

  it('shows refuelling briefly after a compaction', () => {
    const events: RadarEvent[] = [
      open('a', 0),
      prompt('a', 1),
      { ...base('a', 10), kind: 'refuel', before: 180_000, after: 30_000 },
    ];
    expect(viewOf(events, 'a', 11).refuelling).toBe(true);
    expect(viewOf(events, 'a', 11 + TUNING.refuelShowMs / 1000).refuelling).toBe(false);
  });
});

describe('precise reports', () => {
  it('a reported window size replaces an assumed one', () => {
    const events: RadarEvent[] = [
      open('a', 0),
      prompt('a', 1),
      { ...base('a', 5), kind: 'fuel', used: 100_000, window: 200_000, windowGuess: true },
      { ...base('a', 6), kind: 'window', window: 1_000_000 },
    ];
    // The report came a moment after the reading; the window did not change in between.
    expect(viewOf(events, 'a', 5.5).fuel).toMatchObject({ window: 1_000_000, windowGuess: false, remaining: 0.9 });
    expect(viewOf(events, 'a', 7).fuel).toMatchObject({ window: 1_000_000, windowGuess: false });
  });

  it('a second report of the same wait does not restart the clock', () => {
    const events: RadarEvent[] = [
      open('a', 0),
      prompt('a', 1),
      { ...base('a', 10), kind: 'hold', reason: 'permission', certainty: 'observed' },
      { ...base('a', 16), kind: 'hold', reason: 'permission', certainty: 'observed' },
    ];
    expect(viewOf(events, 'a', 20).statusSince).toBe(s(10));
  });

  it('a certain report upgrades a guess without restarting the clock', () => {
    const events: RadarEvent[] = [
      open('a', 0),
      prompt('a', 1),
      { ...base('a', 10), kind: 'hold', reason: 'permission', certainty: 'inferred', id: 'w1' },
      { ...base('a', 12), kind: 'hold', reason: 'permission', certainty: 'observed' },
    ];
    const v = viewOf(events, 'a', 20);
    expect(v.hold?.certainty).toBe('observed');
    expect(v.statusSince).toBe(s(10));
  });
});

describe('callsigns and families', () => {
  it('gives subagents the parent number plus a letter, in launch order', () => {
    const h = buildHistory([
      open('a', 0),
      prompt('a', 1),
      open('a/x', 2, { parent: 'a' }),
      open('a/y', 3, { parent: 'a' }),
      open('a/x/deep', 4, { parent: 'a/x' }),
    ]);
    const parent = h.flights.get('a')!;
    expect(parent.callsign).toMatch(/^RDR \d{3}$/);
    expect(h.flights.get('a/x')!.callsign).toBe(`${parent.callsign}A`);
    expect(h.flights.get('a/y')!.callsign).toBe(`${parent.callsign}B`);
    expect(h.flights.get('a/x/deep')!.callsign).toBe(`${parent.callsign}AA`);
    expect(h.flights.get('a/x/deep')!.depth).toBe(2);
  });

  it('keeps a flight number stable for the same key and unique across keys', () => {
    const one = buildHistory([open('session-1', 0)]);
    const two = buildHistory([open('session-0', 0), open('session-1', 1)]);
    expect(one.flights.get('session-1')!.flightNumber).toBe(two.flights.get('session-1')!.flightNumber);
    const many = buildHistory(Array.from({ length: 300 }, (_, i) => open(`k${i}`, i)));
    const numbers = new Set([...many.flights.values()].map((f) => f.flightNumber));
    expect(numbers.size).toBe(300);
  });

  it('a subagent that finishes has returned and soon leaves the map', () => {
    const events: RadarEvent[] = [
      open('a', 0),
      prompt('a', 1),
      open('a/x', 2, { parent: 'a' }),
      prompt('a/x', 2),
      { ...base('a/x', 20), kind: 'land', outcome: 'done' },
      { ...base('a/x', 20), kind: 'close' },
      work('a', 21, 'w'),
    ];
    const h = buildHistory(events);
    expect(flightAt(h, h.flights.get('a/x')!, s(21))!.returned).toBe(true);
    expect(worldAt(h, s(21)).flights.map((f) => f.key)).toContain('a/x');
    const later = s(21) + TUNING.returnedVisibleMs + 1000;
    expect(worldAt(h, later).flights.map((f) => f.key)).not.toContain('a/x');
  });
});

describe('the world', () => {
  it('sorts what needs the user first, then failures, then the rest', () => {
    const events: RadarEvent[] = [
      open('work', 0),
      prompt('work', 1),
      open('hold', 0),
      prompt('hold', 1),
      { ...base('hold', 5), kind: 'hold', reason: 'question', certainty: 'observed' },
      open('fail', 0),
      prompt('fail', 1),
      { ...base('fail', 6), kind: 'land', outcome: 'error' },
      open('done', 0),
      prompt('done', 1),
      { ...base('done', 7), kind: 'land', outcome: 'done' },
      work('work', 9, 'w'),
    ];
    const w = worldAt(buildHistory(events), s(10));
    expect(w.flights.map((f) => f.key)).toEqual(['hold', 'fail', 'work', 'done']);
    expect(w.counts).toEqual({ airborne: 1, holding: 1, diverted: 1, lost: 0, parked: 1 });
  });

  it('drops parked flights after a while but never active ones', () => {
    const events: RadarEvent[] = [
      open('done', 0),
      prompt('done', 1),
      { ...base('done', 7), kind: 'land', outcome: 'done' },
      open('hold', 0),
      prompt('hold', 1),
      { ...base('hold', 5), kind: 'hold', reason: 'permission', certainty: 'observed' },
    ];
    const h = buildHistory(events);
    const later = s(7) + TUNING.parkedVisibleMs + 60_000;
    expect(worldAt(h, later).flights.map((f) => f.key)).toEqual(['hold']);
  });

  it('builds airports with unique codes and waypoints as they are seen', () => {
    const other: ProjectRef = { key: 'p-2', name: 'harbour-ledger' };
    const events: RadarEvent[] = [
      open('a', 0),
      open('b', 1, { project: other }),
      prompt('a', 2),
      work('a', 3, 'w1', 'src'),
      { ...base('a', 4), kind: 'work', id: 'w2', tool: 'WebFetch', place: { kind: 'web', host: 'example.com' } },
      { ...base('a', 5), kind: 'work', id: 'w3', tool: 'notes', place: { kind: 'mcp', server: 'notes' } },
      work('a', 60, 'w4', 'tests'),
    ];
    const h = buildHistory(events);
    const early = worldAt(h, s(4.5));
    const codes = early.airports.map((a) => a.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(early.airports.find((a) => a.kind === 'web')?.code).toBe('WEB');
    expect(early.airports.some((a) => a.kind === 'mcp')).toBe(false);
    const home = (w: ReturnType<typeof worldAt>) => w.airports.find((a) => a.id === 'project:p-harbour')!;
    expect(home(early).areas.map((x) => x.name)).toEqual(['src']);
    expect(home(worldAt(h, s(61))).areas.map((x) => x.name)).toEqual(['src', 'tests']);
    for (const code of codes) expect(code).toMatch(/^[A-Z]{3}$/);
  });

  it('a rate limit is a ground stop until a response gets through', () => {
    const events: RadarEvent[] = [
      open('a', 0),
      prompt('a', 1),
      open('b', 0),
      prompt('b', 1),
      { ...base('a', 10), kind: 'fault', fault: 'rate_limit' },
      { ...base('b', 70), kind: 'fuel', used: 10, window: 100, windowGuess: false },
    ];
    const h = buildHistory(events);
    expect(worldAt(h, s(9)).groundStop).toBeNull();
    const during = worldAt(h, s(30));
    expect(during.groundStop).toEqual({ since: s(10), certainty: 'inferred' });
    expect(during.flights.every((f) => f.groundStopped)).toBe(true);
    expect(worldAt(h, s(71)).groundStop).toBeNull();
  });

  it('a ground stop with a stated reset time ends at that time', () => {
    const events: RadarEvent[] = [
      open('a', 0),
      prompt('a', 1),
      { ...base('a', 10), kind: 'fault', fault: 'rate_limit', until: s(100) },
    ];
    const h = buildHistory(events);
    expect(worldAt(h, s(50)).groundStop).toEqual({ since: s(10), until: s(100), certainty: 'observed' });
    expect(worldAt(h, s(101)).groundStop).toBeNull();
  });

  it('a flight silenced by a rate limit is not lost contact', () => {
    const quiet = TUNING.lostAfterQuietMs / 1000;
    const events: RadarEvent[] = [
      open('a', 0),
      prompt('a', 1),
      open('b', 0),
      prompt('b', 1),
      { ...base('b', 10), kind: 'fault', fault: 'rate_limit' },
      { ...base('b', quiet + 120), kind: 'fuel', used: 10, window: 100, windowGuess: false },
    ];
    // Well past the silence limit, but the whole map is stopped.
    expect(viewOf(events, 'a', quiet + 100).status).toBe('airborne');
    // The stop has lifted; silence is counted from then.
    expect(viewOf(events, 'a', quiet + 130).status).toBe('airborne');
    expect(viewOf(events, 'a', quiet + 120 + quiet + 5).status).toBe('lost');
  });

  it('answers for any past moment from the same history', () => {
    const events: RadarEvent[] = [
      open('a', 0),
      prompt('a', 10),
      { ...base('a', 20), kind: 'hold', reason: 'plan', certainty: 'observed' },
      { ...base('a', 30), kind: 'resume' },
      { ...base('a', 40), kind: 'land', outcome: 'done' },
    ];
    const h = buildHistory(events);
    const statuses = [5, 15, 25, 35, 45].map((sec) => flightAt(h, h.flights.get('a')!, s(sec))!.status);
    expect(statuses).toEqual(['parked', 'airborne', 'holding', 'airborne', 'parked']);
  });

  it('tolerates events arriving slightly out of order', () => {
    const events: RadarEvent[] = [
      open('a', 0),
      prompt('a', 1),
      work('a', 6, 'w2', 'tests'),
      work('a', 3, 'w1', 'src'),
    ];
    expect(viewOf(events, 'a', 4).place).toMatchObject({ area: 'src' });
    expect(viewOf(events, 'a', 7).place).toMatchObject({ area: 'tests' });
  });
});
