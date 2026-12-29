import { describe, expect, it } from 'vitest';
import type { ProjectRef, RadarEvent } from '../src/core/events';
import { buildHistory, flightAt, worldAt } from '../src/core/world';
import { elapsedShort, windowSize } from '../src/core/words';
import { groupFlights } from '../src/ui/board/families';
import { DRUMS, FLAP_MS, GLYPHS, SETTLE_MS, advance, aim, atRest, createCell, distance, fit, printable, shorten, windTo } from '../src/ui/board/flaps';
import { layoutBoard } from '../src/ui/board/layout';
import { flightLog } from '../src/ui/board/log';
import { openCalls } from '../src/ui/board/blocked';
import { keepPlaces, layOut, pageRows, untidy } from '../src/ui/board/slots';
import { quietReason } from '../src/ui/board/quiet';
import { INK, PLACE_HOLD_MS, boardRows, paginate, shortHost, steadyPlaces, type BoardRow, type HeldPlace } from '../src/ui/board/rows';
import { stepSelection, stripItems } from '../src/ui/board/strips';

// Made-up flights only.
const harbour: ProjectRef = { key: 'p-harbour', name: 'harbour-lights' };
const T0 = Date.UTC(2026, 0, 15, 9, 0, 0);
const at = (flight: string, seconds: number) => ({ t: T0 + seconds * 1000, flight, source: 'demo' as const });

function up(flight: string, parent?: string): RadarEvent[] {
  return [
    { ...at(flight, 0), kind: 'open', project: harbour, parent, model: 'claude-opus-5-6' },
    { ...at(flight, 1), kind: 'prompt', origin: 'human' },
    { ...at(flight, 2), kind: 'work', id: `${flight}-w`, tool: 'Read', place: { kind: 'project', project: harbour, area: 'src' } },
  ];
}
const swarm = (parent: string, n: number) => Array.from({ length: n }, (_, i) => up(`${parent}/${i}`, parent)).flat();
const hold = (flight: string, seconds: number, certainty: 'observed' | 'inferred' = 'observed'): RadarEvent => ({
  ...at(flight, seconds),
  kind: 'hold',
  reason: 'permission',
  certainty,
});
const fail = (flight: string, seconds: number): RadarEvent => ({ ...at(flight, seconds), kind: 'land', outcome: 'error', fault: 'server' });
const world = (events: RadarEvent[], seconds = 60) => worldAt(buildHistory(events), T0 + seconds * 1000);

describe('a flap cell', () => {
  it('passes every character in between and lands on time', () => {
    const c = createCell('text');
    aim(c, 'D', INK.bright, 1000);
    const seen: string[] = [];
    for (let t = 1000; !atRest(c); t += 4) {
      advance(c, t);
      if (seen[seen.length - 1] !== c.char) seen.push(c.char);
    }
    expect(seen).toEqual([' ', 'A', 'B', 'C', 'D']);
    const d = createCell('text');
    aim(d, 'D', INK.bright, 0);
    expect(advance(d, FLAP_MS * 3 + SETTLE_MS - 1)).toBeGreaterThan(0.9);
    expect(advance(d, FLAP_MS * 3 + SETTLE_MS)).toBe(-1);
  });

  it('stays still when its value does not change', () => {
    const c = createCell('text');
    aim(c, 'A', INK.bright, 0);
    advance(c, 10_000);
    expect(aim(c, 'A', INK.bright, 10_000)).toBe(false);
    // The same character in a new ink is one flap, not a whole turn.
    expect(aim(c, 'A', INK.amber, 10_000)).toBe(true);
    expect(advance(c, 10_000 + SETTLE_MS)).toBe(-1);
    expect(c.ink).toBe(INK.amber);
  });

  it('only turns forwards when its target changes midway', () => {
    const c = createCell('text');
    aim(c, 'M', INK.bright, 0);
    advance(c, FLAP_MS * 5);
    expect(c.char).toBe('E');
    aim(c, 'C', INK.bright, FLAP_MS * 5);
    advance(c, FLAP_MS * 6);
    expect(c.char).toBe('F');
  });

  it('makes ordinary changes in one flap', () => {
    expect(distance('fuel', '6', '5')).toBe(1);
    expect(distance('clock', '4', '5')).toBe(1);
    expect(distance('age', '4', '5')).toBe(1);
  });

  it('winds close to its target when the board opens', () => {
    const c = createCell('text');
    aim(c, 'Z', INK.bright, 0);
    windTo(c, 10);
    expect(distance('text', c.char, 'Z')).toBe(10);
  });

  it('has every drum character in the atlas', () => {
    for (const drum of Object.values(DRUMS)) for (const char of drum) expect(GLYPHS).toContain(char);
  });

  it('prints only what the drums carry, at an exact width', () => {
    expect(printable('café_au@lait')).toBe('CAFE-AU LAIT');
    expect(fit('packages-long', 8, 'left')).toBe('PACKAGES');
    expect(fit('4m', 6, 'right')).toBe('    4M');
  });
});

describe('board rows', () => {
  it('puts holding first, then failed, in their own inks', () => {
    const w = world([...up('a'), ...up('b'), ...up('c'), fail('b', 10), hold('c', 20, 'inferred')]);
    const { urgent, rest } = boardRows(w);
    expect(urgent.map((r) => r.flight)).toEqual(['c', 'b']);
    expect(urgent[0]).toMatchObject({ ink: INK.amber, cells: { status: '~HOLDING', remarks: 'LIKELY PERMISSION' } });
    expect(urgent[1]).toMatchObject({ ink: INK.red, cells: { status: 'DIVERTED', remarks: 'SERVER ERROR' } });
    expect(rest.map((r) => r.flight)).toEqual(['a']);
  });

  it('lists a few subagents and folds a swarm into one line', () => {
    expect(boardRows(world([...up('a'), ...swarm('a', 3)])).rest).toHaveLength(4);
    const { rest } = boardRows(world([...up('a'), ...swarm('a', 30)]));
    expect(rest).toHaveLength(2);
    expect(rest[1]).toMatchObject({ flight: 'a', cells: { remarks: '30 SUBAGENTS', waypoint: 'src' } });
  });

  it('lifts a waiting subagent out of its swarm', () => {
    const { urgent, rest } = boardRows(world([...up('a'), ...swarm('a', 30), hold('a/4', 20)]));
    expect(urgent.map((r) => r.flight)).toEqual(['a/4']);
    expect(rest[1]!.cells.remarks).toBe('29 SUBAGENTS');
  });
});

describe('pages', () => {
  const row = (id: string, block = id): BoardRow => ({ id, flight: id, block, cells: {} as BoardRow['cells'], ink: 0, detailInk: 0, spoken: '' });
  const ids = (pages: BoardRow[][]) => pages.map((p) => p.map((r) => r.id).join(''));

  it('repeats what needs you on every page', () => {
    expect(ids(paginate({ urgent: [row('!')], rest: [...'abcdefg'].map((c) => row(c)) }, 5))).toEqual(['!abcd', '!efg']);
  });
  it('keeps a family on one page', () => {
    expect(ids(paginate({ urgent: [], rest: [row('a'), row('b'), row('c', 'f'), row('d', 'f')] }, 3))).toEqual(['ab', 'cd']);
  });
  it('pages the urgent ones too when they would fill the board', () => {
    expect(ids(paginate({ urgent: [...'abcd'].map((c) => row(c)), rest: [row('e')] }, 3))).toEqual(['abc', 'de']);
  });
  it('always has one page', () => {
    expect(paginate({ urgent: [], rest: [] }, 10)).toEqual([[]]);
  });

  it('holds a destination up for a while, but clears it at once', () => {
    const held = new Map<string, HeldPlace>();
    const place = (to: string) => [{ ...row('a'), cells: { to, waypoint: '' } as BoardRow['cells'] }];
    const shown = (to: string, now: number) => steadyPlaces(place(to), held, now)[0]!.cells.to;
    expect(shown('AAA', 0)).toBe('AAA');
    expect(shown('BBB', 1000)).toBe('AAA');
    expect(shown('BBB', PLACE_HOLD_MS)).toBe('BBB');
    expect(shown('', PLACE_HOLD_MS + 1)).toBe('');
  });
});

describe('rows that keep their place', () => {
  const row = (id: string, block = id): BoardRow => ({ id, flight: id, block, cells: {} as BoardRow['cells'], ink: 0, detailInk: 0, spoken: '' });
  const set = (urgent: string, rest: string) => ({ urgent: [...urgent].map((c) => row(c)), rest: [...rest].map((c) => row(c)) });
  const show = (plan: ReturnType<typeof layOut>, rows: ReturnType<typeof set>) =>
    plan.pages.map((_, i) => pageRows(plan, i, rows).map((r) => r?.id ?? '_').join(''));

  it('leaves a blank where a flight left, and moves nothing else', () => {
    const plan = layOut(set('', 'abcd'), 6);
    expect(show(keepPlaces(plan, set('', 'acd')), set('', 'acd'))).toEqual(['a_cd']);
  });
  it('ignores a change of order until the next page turn', () => {
    const plan = layOut(set('', 'abcd'), 6);
    expect(show(keepPlaces(plan, set('', 'cdab')), set('', 'cdab'))).toEqual(['abcd']);
    expect(show(layOut(set('', 'cdab'), 6), set('', 'cdab'))).toEqual(['cdab']);
  });
  it('puts a new flight in a blank row, then after the last', () => {
    const gap = keepPlaces(layOut(set('', 'abc'), 6), set('', 'ac'));
    expect(show(keepPlaces(gap, set('', 'acxy')), set('', 'acxy'))).toEqual(['axcy']);
  });
  it('adds a page when there is no room', () => {
    const plan = keepPlaces(layOut(set('!', 'ab'), 3), set('!', 'abc'));
    expect(show(plan, set('!', 'abc'))[0]).toBe('!ab');
    expect(plan.pages).toHaveLength(2);
  });
  it('moves at once for a flight that needs the top, and closes up', () => {
    const plan = keepPlaces(layOut(set('', 'abcd'), 6), set('', 'acd'));
    expect(show(keepPlaces(plan, set('d', 'ac')), set('d', 'ac'))).toEqual(['dac']);
  });
  it('knows when a page wants tidying', () => {
    const plan = layOut(set('d', 'abc'), 6);
    expect(untidy(plan, new Set(['d']))).toBe(false);
    expect(untidy(layOut(set('de', 'a'), 6), new Set(['e']))).toBe(true);
    expect(untidy(keepPlaces(plan, set('d', 'ac')), new Set(['d']))).toBe(true);
  });
  it('leaves an answered flight where it is', () => {
    const plan = layOut(set('d', 'abc'), 6);
    expect(show(keepPlaces(plan, set('', 'abcd')), set('', 'abcd'))).toEqual(['dabc']);
  });
});

describe('a held flight', () => {
  const calls = (events: RadarEvent[], seconds: number) => {
    const h = buildHistory(events);
    const rec = h.flights.get('a')!;
    const t = T0 + seconds * 1000;
    const { waiting, running } = openCalls(rec, flightAt(h, rec, t)!, t);
    return [waiting.map((w) => w.id), running.map((w) => w.id)];
  };
  const second: RadarEvent = { ...at('a', 3), kind: 'work', id: 'cmd', tool: 'Bash', place: { kind: 'here' } };
  it('does not call the blocked tool running', () => {
    expect(calls([...up('a'), second, { ...at('a', 5), kind: 'hold', reason: 'permission', certainty: 'observed', id: 'cmd' }], 9)).toEqual([['cmd'], ['a-w']]);
  });
  it('rules out what is known to have started when the source names no call', () => {
    const events: RadarEvent[] = [...up('a'), second, { ...at('a', 4), kind: 'resume', id: 'a-w' }, hold('a', 5)];
    expect(calls(events, 9)).toEqual([['cmd'], ['a-w']]);
  });
  it('has nothing waiting when it is not held', () => {
    expect(calls([...up('a'), second], 9)).toEqual([[], ['a-w', 'cmd']]);
  });
});

describe('board layout', () => {
  it.each([
    [1100, 604, 16],
    [1440, 804, 20],
    [1920, 984, 28],
    [2560, 1344, 40],
  ])('fills a %i by %i stage at %ipx', (w, h, type) => {
    const l = layoutBoard(w, h);
    expect(l.scale.type).toBe(type);
    expect(l.columns).toHaveLength(10);
    expect(l.right).toBe(w - l.scale.margin);
    expect(l.rowsY + l.rows * l.scale.pitch).toBeLessThanOrEqual(h);
    expect(l.rows).toBeGreaterThanOrEqual(14);
    l.columns.forEach((c, i) => i > 0 && expect(c.x).toBeGreaterThan(l.columns[i - 1]!.x + l.columns[i - 1]!.width));
  });
  it('gives up a column before it gives up legible type', () => {
    const l = layoutBoard(960, 504);
    expect(l.scale.type).toBe(16);
    expect(l.columns.some((c) => c.id === 'aircraft')).toBe(false);
  });
});

describe('strips', () => {
  const events = [...up('a'), ...swarm('a', 5), ...up('b')];
  it('folds a swarm and opens it', () => {
    const w = world(events);
    const shut = stripItems(w.flights, new Set());
    expect(shut.map((i) => i.kind).sort()).toEqual(['flight', 'flight', 'swarm']);
    const number = w.flights.find((v) => v.key === 'a')!.flightNumber;
    const open = stripItems(w.flights, new Set([number]));
    expect(open.filter((i) => i.kind === 'flight' && i.nested)).toHaveLength(5);
  });
  it('keeps subagents under a parent that is waiting', () => {
    const items = stripItems(world([...up('a'), ...swarm('a', 2), ...up('b'), hold('a', 20)]).flights, new Set());
    expect(items.map((i) => i.id)).toEqual(['a', 'a/0', 'a/1', 'b']);
  });
  it('steps past swarm lines and stops at the ends', () => {
    const items = stripItems(world(events).flights, new Set());
    const keys = items.flatMap((i) => (i.kind === 'flight' ? [i.id] : []));
    expect(stepSelection(items, null, 1)).toBe(keys[0]);
    expect(stepSelection(items, keys[0]!, 1)).toBe(keys[1]);
    expect(stepSelection(items, keys[1]!, 1)).toBe(keys[1]);
    expect(stepSelection([], null, 1)).toBeNull();
  });
  it('does not reorder families for turbulence', () => {
    const before = groupFlights(world([...up('a'), ...up('b')]).flights).families.map((f) => f.number);
    const failures = ['1', '2', '3'].flatMap((id, i): RadarEvent[] => [
      { ...at('b', 10 + i), kind: 'work', id, tool: 'Bash', place: { kind: 'here' } },
      { ...at('b', 11 + i), kind: 'work-end', id, ok: false },
    ]);
    const w = world([...up('a'), ...up('b'), ...failures]);
    expect(w.flights.some((v) => v.turbulence)).toBe(true);
    expect(groupFlights(w.flights).families.map((f) => f.number)).toEqual(before);
  });
});

describe('small print', () => {
  it('folds repeats in the flight log, newest first', () => {
    const point = (t: number, area: string) => ({ t, tool: 'Read', id: `${t}`, spawns: false, place: { kind: 'project' as const, project: harbour, area } });
    const rec = { track: [point(1, 'src'), point(2, 'src'), point(3, 'docs'), point(4, 'src')] };
    expect(flightLog(rec, 10).map((e) => e.t)).toEqual([4, 3, 1]);
    expect(flightLog(rec, 3).map((e) => e.t)).toEqual([3, 1]);
    expect(flightLog(rec, 10, 2)).toHaveLength(2);
  });
  it('cuts long names where a part ends', () => {
    expect(shorten('read-metrics', 10)).toBe('read');
    expect(shorten('patterns.example', 10)).toBe('patterns');
    expect(shorten('internationalise', 10)).toBe('internatio');
    expect(shorten('src', 10)).toBe('src');
  });
  it('gives window sizes their usual names', () => {
    expect([200_000, 1_000_000, 1_500_000, 128_000].map(windowSize)).toEqual(['200k', '1M', '1.5M', '128k']);
  });
  it('says elapsed time to the minute', () => {
    expect([0, 59_999, 60_000, 3_840_000].map(elapsedShort)).toEqual(['<1m', '<1m', '1m', '1h 04m']);
  });
  it('never cuts a host into another one', () => {
    expect(shortHost('www.example.com')).toBe('example');
    expect(shortHost('web.dev')).toBe('web.dev');
  });
  it('says why the board is empty', () => {
    const status = (state: 'ok' | 'error') => ({ mode: 'live' as const, since: 0, appVersion: '0',
      precise: false,
      loading: false, sources: [{ id: 'claude-code' as const, state, message: state === 'error' ? 'Cannot read.' : undefined }] });
    const s = (connected: boolean, state: 'ok' | 'error', live = true) => ({ connected, status: status(state), isLive: () => live });
    expect(quietReason(s(false, 'ok'), T0).flaps).toBe('CONNECTING');
    expect(quietReason(s(true, 'error'), T0)).toMatchObject({ flaps: 'NO SIGNAL', sentence: 'Cannot read.' });
    expect(quietReason(s(true, 'ok'), T0).flaps).toBe('NO FLIGHTS');
    expect(quietReason(s(true, 'ok', false), T0).sentence).toMatch(/^No flights at \d\d:\d\d\.$/);
  });
});
