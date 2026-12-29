// From the second independent review. Each case failed before its fix.
import { describe, expect, it } from 'vitest';
import type { ProjectRef, RadarEvent } from '../src/core/events';
import { TUNING, buildHistory, flightAt } from '../src/core/world';
import { cleanTitle } from '../src/sources/claude-code/translate';
import { projectFromCwd } from '../src/sources/claude-code/identity';

const T0 = Date.UTC(2026, 0, 15, 9);
const p: ProjectRef = { key: 'p-h', name: 'harbour' };
type D<T = RadarEvent> = T extends RadarEvent ? Omit<T, 't' | 'flight' | 'source'> : never;
const ev = (f: string, sec: number, d: D): RadarEvent => ({ ...d, t: T0 + sec * 1000, flight: f, source: 'claude-code' }) as RadarEvent;
const statusAt = (events: RadarEvent[], f: string, sec: number) => {
  const h = buildHistory(events);
  return flightAt(h, h.flights.get(f)!, T0 + sec * 1000)!.status;
};
const here = { kind: 'here' } as const;
const hookHold: D = { kind: 'hold', reason: 'permission', certainty: 'observed' };

describe('holds reported by hooks', () => {
  it('a session ending ends a wait on its subagent', () => {
    const events: RadarEvent[] = [
      ev('a', 0, { kind: 'open', project: p }),
      ev('a', 1, { kind: 'prompt', origin: 'human' }),
      ev('a/s', 2, { kind: 'open', project: p, parent: 'a' }),
      ev('a/s', 2, { kind: 'prompt', origin: 'auto' }),
      ev('a/s', 3, { kind: 'work', id: 'w', tool: 'Bash', place: here }),
      ev('a/s', 4, hookHold),
      ev('a', 10, { kind: 'close' }),
    ];
    expect(statusAt(events, 'a/s', 5)).toBe('holding');
    expect(statusAt(events, 'a/s', 11)).toBe('parked');
    expect(statusAt(events, 'a', 11)).toBe('parked');
  });

  it('a hold stamped just after the session closed is not shown', () => {
    const events: RadarEvent[] = [
      ev('a', 0, { kind: 'open', project: p }),
      ev('a', 1, { kind: 'prompt', origin: 'human' }),
      ev('a', 3, { kind: 'work', id: 'w', tool: 'Bash', place: here }),
      ev('a', 3, { kind: 'land', outcome: 'interrupted' }),
      ev('a', 3, { kind: 'close' }),
      ev('a', 3.2, hookHold),
    ];
    expect(statusAt(events, 'a', 60)).toBe('parked');
    // A new prompt reopens it, and then it can wait again.
    const again = [...events, ev('a', 100, { kind: 'prompt', origin: 'human' }), ev('a', 101, hookHold)];
    expect(statusAt(again, 'a', 102)).toBe('holding');
  });

  it('another call starting beside the blocked one does not clear the wait', () => {
    const events: RadarEvent[] = [
      ev('a', 0, { kind: 'open', project: p }),
      ev('a', 1, { kind: 'prompt', origin: 'human' }),
      ev('a', 2, { kind: 'work', id: 'A', tool: 'Bash', place: here }),
      ev('a', 2, { kind: 'work', id: 'B', tool: 'Edit', place: here }),
      ev('a', 2.1, hookHold),
      ev('a', 2.2, { kind: 'resume', id: 'B' }),
      ev('a', 60, { kind: 'resume', id: 'A' }),
    ];
    expect(statusAt(events, 'a', 30)).toBe('holding');
    expect(statusAt(events, 'a', 61)).toBe('airborne');
  });

  it('a call left over from before the current prompt does not keep a wait alive', () => {
    const events: RadarEvent[] = [
      ev('a', 0, { kind: 'open', project: p }),
      ev('a', 1, { kind: 'prompt', origin: 'human' }),
      ev('a', 2, { kind: 'work', id: 'old', tool: 'Bash', place: here }),
      ev('a', 50, { kind: 'prompt', origin: 'human' }),
      ev('a', 51, { kind: 'work', id: 'new', tool: 'Bash', place: here }),
      ev('a', 51.1, hookHold),
      ev('a', 70, { kind: 'resume', id: 'new' }),
    ];
    expect(statusAt(events, 'a', 60)).toBe('holding');
    expect(statusAt(events, 'a', 71)).toBe('airborne');
  });

  it("a subagent's permission prompt does not also hold its parent", () => {
    const events: RadarEvent[] = [
      ev('a', 0, { kind: 'open', project: p }),
      ev('a', 1, { kind: 'prompt', origin: 'human' }),
      ev('a', 2, { kind: 'work', id: 'spawn', tool: 'Agent', place: here, spawns: true }),
      ev('a/s', 2, { kind: 'open', project: p, parent: 'a', spawnId: 'spawn' }),
      ev('a/s', 2, { kind: 'prompt', origin: 'auto' }),
      ev('a/s', 3, { kind: 'work', id: 'w', tool: 'Bash', place: here }),
      ev('a/s', 4, hookHold),
      // Claude Code's later notification names no subagent, so it lands on the parent.
      ev('a', 10, hookHold),
    ];
    expect(statusAt(events, 'a/s', 20)).toBe('holding');
    expect(statusAt(events, 'a', 20)).toBe('airborne');
  });

  it('an abandoned wait on a subagent stops speaking for its parent', () => {
    const events: RadarEvent[] = [
      ev('a', 0, { kind: 'open', project: p }),
      ev('a', 1, { kind: 'prompt', origin: 'human' }),
      ev('a/s', 2, { kind: 'open', project: p, parent: 'a' }),
      ev('a/s', 2, { kind: 'prompt', origin: 'auto' }),
      ev('a/s', 4, hookHold),
    ];
    const later = (TUNING.holdAbandonedMs + TUNING.lostAfterBusyMs) / 1000 + 600;
    expect(statusAt(events, 'a/s', later)).toBe('lost');
    expect(statusAt(events, 'a', later)).toBe('lost');
    // While the wait is live, the parent is not lost.
    expect(statusAt(events, 'a', 3600)).toBe('airborne');
  });
});

describe('titles and project names keep personal text out', () => {
  it('drops home folders written in other ways', () => {
    for (const path of ['/c/Users/sam', '/cygdrive/c/Users/sam', '\\\\wsl$\\Ubuntu\\home\\sam', 'C:\\Documents and Settings\\sam']) {
      expect(cleanTitle(`Tidy ${path}`), path).toBe('Tidy');
    }
    expect(cleanTitle('Fix /c/Users/sam/code/lamp.ts')).toBe('Fix lamp.ts');
  });

  it('drops things shaped like credentials and addresses', () => {
    // Made up, and assembled here so that no scanner mistakes them for real keys.
    const cases = [
      `Rotate ${'sk'}-${'ant'}-abc123def456ghi789`,
      `Use ${'gh'}${'p_'}abcdefghijklmnop1234`,
      'Call with Bearer abc.def.ghi',
      'Set password=hunter2 for the job',
      'Mail sam@example.com about it',
      'Fetch https://sam:pw@example.com/p?token=abc',
    ];
    for (const title of cases) {
      const clean = cleanTitle(title) ?? '';
      for (const secret of ['sk-ant', 'ghp_', 'abc.def', 'hunter2', 'sam@', 'pw@', 'token=']) {
        expect(clean, title).not.toContain(secret);
      }
    }
    expect(cleanTitle('Fetch https://sam:pw@example.com/p?token=abc')).toBe('Fetch example.com');
  });

  it('never names an airport after a home folder', () => {
    for (const cwd of ['C:\\Users\\sam', '/home/sam', '/cygdrive/c/Users/sam', 'C:\\Documents and Settings\\sam', '\\\\srv\\home\\sam']) {
      expect(projectFromCwd(cwd).name, cwd).not.toBe('sam');
    }
  });
});
