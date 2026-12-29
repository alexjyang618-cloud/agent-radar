import { describe, expect, it } from 'vitest';
import type { RadarEvent } from '../src/core/events';
import { pruneFlights } from '../src/engine/engine';

const project = { key: 'p', name: 'harbour-lights' };
const NOW = 1_800_000_000_000;
const minutes = (m: number) => NOW - m * 60_000;

function flight(key: string, endedMinutesAgo: number, events: number, parent?: string): RadarEvent[] {
  const out: RadarEvent[] = [{ t: minutes(endedMinutesAgo + 5), flight: key, source: 'demo', kind: 'open', project, parent }];
  for (let i = 1; i < events; i++) {
    out.push({ t: minutes(endedMinutesAgo + 5) + (i * 5 * 60_000) / events, flight: key, source: 'demo', kind: 'pulse' });
  }
  return out;
}

describe('bounding memory', () => {
  it('lets whole flights go, oldest first, and never half a flight', () => {
    const events = [...flight('old', 600, 100), ...flight('mid', 120, 100), ...flight('new', 30, 100)].sort((a, b) => a.t - b.t);
    const kept = pruneFlights(events, 220, NOW);
    const flights = new Set(kept.map((e) => e.flight));
    expect([...flights].sort()).toEqual(['mid', 'new']);
    expect(kept.filter((e) => e.flight === 'mid')).toHaveLength(100);
    expect(kept.find((e) => e.flight === 'new')?.kind).toBe('open');
  });

  it('keeps a flight that is still being heard from, however large', () => {
    const events = [...flight('old', 600, 50), ...flight('busy', 0, 500)].sort((a, b) => a.t - b.t);
    const kept = pruneFlights(events, 100, NOW);
    expect(new Set(kept.map((e) => e.flight))).toEqual(new Set(['busy']));
  });

  it('keeps a parent whose subagent is still working, and drops a family together', () => {
    const events = [
      ...flight('lead', 300, 50),
      ...flight('lead/a', 1, 50, 'lead'),
      ...flight('gone', 500, 50),
      ...flight('gone/a', 480, 50, 'gone'),
    ].sort((a, b) => a.t - b.t);
    const kept = pruneFlights(events, 10, NOW);
    expect(new Set(kept.map((e) => e.flight))).toEqual(new Set(['lead', 'lead/a']));
  });

  it('returns the same list when nothing can go', () => {
    const events = flight('busy', 0, 20);
    expect(pruneFlights(events, 5, NOW)).toBe(events);
  });
});
