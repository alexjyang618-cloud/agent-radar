import { describe, expect, it } from 'vitest';
import type { RadarEvent, RadarEventKind } from '../../src/core/events';
import { buildHistory, flightAt, worldAt } from '../../src/core/world';
import { SynthSession, synthEvents, type SynthOptions } from '../../src/sources/claude-code/synth';
import { mayBeReadOnly, mcpNames } from '../../src/sources/claude-code/tools';
import { RULES, assumedWindow, cleanTitle, faultOf } from '../../src/sources/claude-code/translate';

// Every session here is invented.
const T0 = Date.UTC(2026, 0, 15, 9, 0, 0);
const CWD = 'C:\\code\\harbour-lights';
const session = (options: Partial<SynthOptions> = {}) => new SynthSession({ start: T0, cwd: CWD, ...options });
const of = <K extends RadarEventKind>(events: RadarEvent[], kind: K) =>
  events.filter((e): e is Extract<RadarEvent, { kind: K }> => e.kind === kind);
const stateAt = (events: RadarEvent[], flight: string, t: number) => {
  const h = buildHistory(events);
  return flightAt(h, h.flights.get(flight)!, t);
};

describe('opening a flight', () => {
  it('reports project, model, entrypoint and title, and again when they change', () => {
    const s = session({ entrypoint: 't3-code' }).prompt().say().title('Fix the lamp').say().title('Lamp work', true).title('Ignored').say();
    const opens = of(synthEvents([s]), 'open');
    expect(opens[0]).toMatchObject({ flight: s.sessionId, via: 't3-code', project: { name: 'harbour-lights' } });
    expect(opens.map((e) => e.title)).toEqual([undefined, undefined, 'Fix the lamp', 'Lamp work']);
    expect(opens[1]!.model).toBe('claude-opus-5-6');
  });
  it.each([['cli', 'cli'], ['claude-desktop', 'desktop'], ['sdk-ts', 'sdk'], ['t3-code', 't3-code']] as const)('maps entrypoint %s', (entrypoint, via) => {
    expect(of(synthEvents([session({ entrypoint }).prompt()]), 'open')[0]!.via).toBe(via);
  });
  it('trims titles and takes paths out of them', () => {
    expect([...cleanTitle('x'.repeat(200))!].length).toBe(RULES.titleChars);
    expect(cleanTitle('Fix  C:\\Users\\sam\\code\\lamp.ts\nnow')).toBe('Fix lamp.ts now');
    expect(cleanTitle('Read /home/sam/x.txt and/or w/o that')).toBe('Read x.txt and/or w/o that');
    expect(cleanTitle('   ')).toBeUndefined();
  });
  it('keeps its home when the session changes folder', () => {
    const s = session().prompt().read('a.ts');
    s.options.cwd = `${CWD}\\packages\\web`;
    s.read('b.ts').raw({ type: 'relocated', relocatedCwd: `${CWD}\\packages`, sessionId: s.sessionId });
    expect(new Set(of(synthEvents([s]), 'open').map((e) => e.project.key)).size).toBe(1);
  });
  it('reports a move to another repository', () => {
    const s = session().prompt().raw({ type: 'relocated', relocatedCwd: 'C:\\code\\tide-tables' }).say();
    expect(of(synthEvents([s]), 'open').at(-1)!.project.name).toBe('tide-tables');
  });
});

describe('prompts', () => {
  it('tells a person from an automatic turn', () => {
    const s = session().prompt('a').end().prompt('b', 'sdk').end().prompt('c', 'task_notification').end().prompt('d', 'peer').end();
    expect(of(synthEvents([s]), 'prompt').map((e) => e.origin)).toEqual(['human', 'auto', 'auto', 'auto']);
  });
  const line = (content: unknown, extra = {}) => {
    const s = session();
    s.raw({ type: 'user', message: { content }, timestamp: new Date(T0).toISOString(), cwd: CWD, sessionId: s.sessionId, ...extra });
    return of(synthEvents([s]), 'prompt').map((e) => e.origin);
  };
  it('understands older lines without an origin', () => {
    expect(line('Hello')).toEqual(['human']);
    expect(line([{ type: 'image' }])).toEqual(['human']);
    expect(line('<task-notification>x</task-notification>')).toEqual(['auto']);
  });
  it('ignores local command output, meta lines and compaction summaries', () => {
    expect(line('<command-name>/model</command-name>')).toEqual([]);
    expect(line('<local-command-stdout>ok</local-command-stdout>')).toEqual([]);
    expect(line('note', { isMeta: true })).toEqual([]);
    expect(line('summary', { isCompactSummary: true, turnOrigin: 'human' })).toEqual([]);
    expect(line([{ type: 'tool_result', tool_use_id: 'x' }], { turnOrigin: 'human' })).toEqual([]);
  });
});

describe('work', () => {
  it('places each kind of tool', () => {
    const s = session().prompt()
      .read('src/lamp.ts').write('docs/a.md').grep('x', 'tests').bash('npm test')
      .fetch('https://user:pw@docs.example.com/secret?token=1').search('tides')
      .mcp('claude_ai_Notes', 'find_page').read('D:\\elsewhere\\x.txt').call('Skill', { skill: 'x' }).end();
    const events = synthEvents([s]);
    expect(of(events, 'work').map((e) => [e.tool, e.place.kind])).toEqual([
      ['Read', 'project'], ['Write', 'project'], ['Grep', 'project'], ['Bash', 'here'], ['WebFetch', 'web'],
      ['WebSearch', 'web'], ['Notes', 'mcp'], ['Read', 'disk'], ['Skill', 'here'],
    ]);
    expect(of(events, 'work')[4]!.place).toEqual({ kind: 'web', host: 'docs.example.com' });
    expect(of(events, 'work-end').every((e) => e.ok)).toBe(true);
    // Nothing private leaves the reader.
    const text = JSON.stringify(events);
    for (const s2 of ['npm test', 'token', 'secret', 'tides', 'C:', 'D:', 'code\\\\', 'made']) expect(text).not.toContain(s2);
  });
  it('marks failures and refusals differently', () => {
    const s = session().prompt().bash('x', { ok: false }).bash('y', { denied: 'policy' }).edit('a.ts', { denied: 'user' });
    const ends = of(synthEvents([s]), 'work-end');
    expect(ends.map((e) => [e.ok, e.denied ?? false])).toEqual([[false, false], [false, true], [false, true]]);
  });
  it('sends one work event per call whether the start or the call is read first', () => {
    const a = session().prompt().edit('src/a.ts');
    const b = session().prompt().edit('src/a.ts');
    const i = b.lines.findIndex((l) => l.data['type'] === 'call-started');
    const [start] = b.lines.splice(i, 1);
    b.lines.splice(i - 1, 0, start!);
    for (const s of [a, b]) {
      const events = synthEvents([s]);
      expect(of(events, 'work')).toHaveLength(1);
      expect(of(events, 'work-end')).toHaveLength(1);
    }
  });
  it('names MCP servers readably', () => {
    const id = '0f1e2d3c-1111-4222-8333-444455556666';
    expect(mcpNames(`mcp__${id}__notion-fetch`)).toEqual({ server: 'Notion', tool: 'notion-fetch' });
    expect(mcpNames(`mcp__${id}__list_events`).server).toBe('Connector 0f1e');
    expect(mcpNames(`mcp__${id}__get-thing`).server).toBe('Connector 0f1e');
    expect(mcpNames('mcp__claude-in-chrome__navigate')).toEqual({ server: 'claude-in-chrome', tool: 'navigate' });
    expect(mcpNames('mcp__odd').server).toBe('odd');
  });
});

describe('fuel', () => {
  it('counts a response once however many lines repeat it', () => {
    const s = session({ context: 10_000 }).prompt().read('a.ts', { tokens: 1000 }).read('b.ts', { tokens: 1000 });
    const fuel = of(synthEvents([s]), 'fuel');
    expect(fuel.map((e) => e.used)).toEqual([11_000, 12_000]);
    expect(fuel.every((e) => e.windowGuess && e.window === 1_000_000)).toBe(true);
  });
  it('assumes a window by model and corrects a wrong one', () => {
    expect(assumedWindow('claude-haiku-5-5', 1)).toBe(200_000);
    expect(assumedWindow('claude-fable-5-2', 1)).toBe(1_000_000);
    expect(assumedWindow('claude-sonnet-4-5-20250929', 1)).toBe(200_000);
    expect(assumedWindow('claude-3-5-sonnet-20241022', 1)).toBe(200_000);
    expect(assumedWindow('claude-haiku-5-5', 250_000)).toBe(1_000_000);
  });
  it('reports compaction', () => {
    const s = session({ context: 150_000 }).prompt().compact(20_000);
    expect(of(synthEvents([s]), 'refuel')[0]).toMatchObject({ before: 150_000, after: 20_000 });
  });
});

describe('waiting on the user', () => {
  it('holds for a question and a plan from the moment they are asked', () => {
    const s = session().prompt().ask(60).plan(30).plan(5, false).end();
    const events = synthEvents([s]);
    expect(of(events, 'hold').map((e) => [e.reason, e.certainty])).toEqual([['question', 'observed'], ['plan', 'observed'], ['plan', 'observed']]);
    const asked = of(events, 'hold')[0]!.t;
    expect(stateAt(events, s.flight, asked + 59_000)?.status).toBe('holding');
    expect(stateAt(events, s.flight, asked + 60_300)?.status).toBe('airborne');
  });

  const waiting = (options: Partial<SynthOptions> = {}) => session({ mode: 'default', ...options }).prompt();

  it('says a gated call is likely waiting once it has been silent long enough', () => {
    const s = waiting().edit('a.ts', { waitForUser: 90 });
    const called = s.lines.at(-2)!.t - 90_000;
    expect(of(synthEvents([s], called + RULES.likelyWaitMs), 'hold')).toEqual([]);
    const live = synthEvents([s], called + 60_000);
    expect(of(live, 'hold')).toMatchObject([{ t: called + RULES.likelyWaitMs, reason: 'permission', certainty: 'inferred' }]);
    expect(stateAt(live, s.flight, called + 60_000)).toMatchObject({ status: 'holding', hold: { certainty: 'inferred' } });
  });

  it('turns the guess into a fact once the answer proves it', () => {
    const s = waiting().edit('a.ts', { waitForUser: 90, seconds: 5 }).say();
    const called = s.lines.at(-3)!.t - 90_000;
    const events = synthEvents([s]);
    for (const after of [2_000, 60_000]) {
      expect(stateAt(events, s.flight, called + after)).toMatchObject({ status: 'holding', hold: { reason: 'permission', certainty: 'observed' } });
    }
    expect(stateAt(events, s.flight, called + 91_000)?.status).toBe('airborne');
  });

  it('records a short wait after the fact', () => {
    const s = waiting().bash('npm run deploy', { waitForUser: 8, seconds: 30 });
    const events = synthEvents([s]);
    expect(of(events, 'hold')).toMatchObject([{ certainty: 'observed' }]);
    expect(of(events, 'resume')[0]!.t - of(events, 'hold')[0]!.t).toBe(8_000);
  });

  it('does not claim to know when an older version leaves the start out', () => {
    const s = waiting({ version: '2.1.300' }).edit('a.ts', { waitForUser: 50 });
    s.lines.splice(s.lines.findIndex((l) => l.data['type'] === 'call-started'), 1);
    expect(of(synthEvents([s]), 'hold').map((e) => e.certainty)).toEqual(['inferred']);
  });

  const silent = (s: SynthSession) => of(synthEvents([s], s.now + 10 * 60_000), 'hold');
  /** A call with no start and no result. */
  const stuck = (s: SynthSession, name: string, input: Record<string, unknown>) => {
    s.call(name, input, { open: true });
    if (s.lines.at(-1)!.data['type'] === 'call-started') s.lines.pop();
    return s;
  };

  it('guesses only when silence means something', () => {
    expect(silent(stuck(waiting(), 'Write', { file_path: 'a' }))).toHaveLength(1);
    expect(silent(stuck(waiting(), 'Bash', { command: 'npm install' }))).toHaveLength(1);
    // Read-only commands never write a start.
    expect(silent(stuck(waiting(), 'Bash', { command: 'git log | head' }))).toEqual([]);
    expect(silent(stuck(waiting(), 'Read', { file_path: 'a' }))).toEqual([]);
    expect(silent(stuck(waiting(), 'mcp__notes__find', {}))).toEqual([]);
    // Modes that do not ask, and versions that do not write starts.
    expect(silent(stuck(session({ mode: 'auto' }).prompt(), 'Write', { file_path: 'a' }))).toEqual([]);
    expect(silent(stuck(session({ mode: 'bypassPermissions' }).prompt(), 'Write', { file_path: 'a' }))).toEqual([]);
    expect(silent(stuck(waiting({ mode: 'acceptEdits' }), 'Write', { file_path: 'a' }))).toEqual([]);
    expect(silent(stuck(waiting({ version: '2.1.347' }), 'Write', { file_path: 'a' }))).toEqual([]);
  });
  it('does not guess while the call is running or queued behind another', () => {
    expect(silent(waiting().bash('npm test', { open: true }))).toEqual([]);
    const s = waiting().bash('npm test', { open: true });
    expect(silent(stuck(s, 'Write', { file_path: 'a' }))).toEqual([]);
  });
  it('gives up on a wait nobody will answer', () => {
    const s = stuck(waiting(), 'Write', { file_path: 'a' });
    const events = synthEvents([s], s.now + 13 * 3_600_000);
    expect(of(events, 'land').map((e) => e.outcome)).toEqual(['interrupted']);
  });
  it('ends a wait when the process exits', () => {
    const s = session().prompt().ask(0, { open: true }).exit();
    s.lines.splice(-2, 0);
    const events = synthEvents([s]);
    expect(stateAt(events, s.flight, s.now)?.status).toBe('parked');
  });
  it('recognises commands that only look', () => {
    for (const c of ['ls -la', 'cd x && git status', 'cat a | grep b | wc -l', 'Get-ChildItem | Select-Object Name']) expect(mayBeReadOnly(c)).toBe(true);
    for (const c of ['npm test', 'ls && rm x', 'git push', 'FOO=1 node a.js', 'git log; git commit -m x']) expect(mayBeReadOnly(c)).toBe(false);
  });
});

describe('landing', () => {
  it('lands once when a turn finishes', () => {
    for (const entrypoint of ['cli', 'claude-desktop'] as const) {
      const events = synthEvents([session({ entrypoint }).prompt().say().end()]);
      expect(of(events, 'land')).toMatchObject([{ outcome: 'done' }]);
    }
  });
  it('waits for the text of a response that ends on a thinking line', () => {
    const s = session().prompt().end();
    const final = s.lines.find((l) => l.data['type'] === 'assistant')!;
    const message = final.data['message'] as Record<string, unknown>;
    s.lines.splice(s.lines.indexOf(final), 0, {
      t: final.t - 9_000,
      data: { ...final.data, uuid: 'other', timestamp: new Date(final.t - 9_000).toISOString(), message: { ...message, content: [{ type: 'thinking' }] } },
    });
    expect(of(synthEvents([s]), 'land').map((e) => e.t)).toEqual([final.t]);
  });
  it('goes back up when a stop hook sends it on', () => {
    const s = session().prompt().end().wait(1).edit('a.ts').end();
    const events = synthEvents([s]);
    expect(of(events, 'land')).toHaveLength(2);
    expect(of(events, 'prompt')).toHaveLength(1);
  });
  it('lands as interrupted', () => {
    const events = synthEvents([session().prompt().bash('npm test', { open: true }).wait(3).interrupt()]);
    expect(of(events, 'land')).toMatchObject([{ outcome: 'interrupted' }]);
  });
  it('diverts on an API error that ends the turn', () => {
    const s = session().prompt().apiError('overloaded_error');
    expect(of(synthEvents([s]), 'land')).toMatchObject([{ outcome: 'error', fault: 'overloaded' }]);
    expect(stateAt(synthEvents([s]), s.flight, s.now)?.status).toBe('diverted');
  });
  it('reports a retried error without landing', () => {
    const events = synthEvents([session().prompt().apiRetry(529).apiRetry(429)]);
    expect(of(events, 'fault').map((e) => e.fault)).toEqual(['overloaded', 'rate_limit']);
    expect(of(events, 'land')).toEqual([]);
  });
  it('starts a ground stop on a rate limit, with a reset time only if one is given', () => {
    const reset = T0 + 3_600_000;
    const s = session().prompt().rateLimit(reset);
    expect(worldAt(buildHistory(synthEvents([s])), s.now + 1000).groundStop).toMatchObject({ until: reset, certainty: 'observed' });
    expect(of(synthEvents([session().prompt().rateLimit()]), 'fault')[0]).not.toHaveProperty('until');
  });
  it('sorts errors into types', () => {
    expect(faultOf(429, undefined)).toBe('rate_limit');
    expect(faultOf(503, undefined)).toBe('server');
    expect(faultOf(undefined, 'authentication_failed')).toBe('auth');
    expect(faultOf(undefined, undefined)).toBe('other');
  });
});

describe('subagents', () => {
  it('opens under its parent and closes when it hands back', () => {
    const s = session().prompt();
    const c = s.subagent({ description: 'Find the tide data', agentType: 'Explore', model: 'claude-haiku-5-5' });
    c.read('src/a.ts').handback();
    s.end();
    const events = synthEvents([s]);
    const launch = of(events, 'work').find((e) => e.spawns)!;
    expect(of(events, 'open').find((e) => e.flight === c.flight)).toMatchObject({
      parent: s.flight, spawnId: launch.id, agentType: 'Explore', title: 'Find the tide data',
    });
    expect(of(events, 'close').map((e) => e.flight)).toEqual([c.flight]);
    expect(of(events, 'work-end').find((e) => e.id === launch.id)).toMatchObject({ ok: true });
    const h = buildHistory(events);
    expect(h.flights.get(c.flight)).toMatchObject({ parent: s.flight, depth: 1 });
    expect(flightAt(h, h.flights.get(c.flight)!, c.now + 10)?.returned).toBe(true);
  });
  it('keeps a background subagent flying after the call returns', () => {
    const s = session().prompt();
    const c = s.subagent({ description: 'Long job', background: true });
    c.read('a.ts', { seconds: 100 }).end();
    s.end();
    const events = synthEvents([s]);
    expect(stateAt(events, c.flight, s.now + 1000)?.status).toBe('airborne');
    expect(stateAt(events, s.flight, s.now + 1000)?.status).toBe('parked');
  });
  it('attaches a nested subagent to the one that launched it', () => {
    const s = session().prompt();
    const c = s.subagent({ description: 'Outer' });
    const d = c.subagent({ description: 'Inner' });
    d.read('a.ts').end();
    c.end();
    s.end();
    const h = buildHistory(synthEvents([s]));
    expect(h.flights.get(d.flight)).toMatchObject({ parent: c.flight, depth: 2 });
  });
  it('shares the parent airport from a worktree or a subfolder', () => {
    const s = session().prompt();
    s.subagent({ description: 'a', background: true, cwd: `${CWD}\\.claude\\worktrees\\agent-1` }).end();
    s.subagent({ description: 'b', background: true, cwd: `${CWD}\\src\\ui` }).end();
    expect(new Set(of(synthEvents([s]), 'open').map((e) => e.project.key)).size).toBe(1);
  });
});

describe('forked sessions', () => {
  it('does not replay lines copied from another session', () => {
    const a = session({ name: 'a' }).prompt().read('a.ts').end();
    const b = session({ name: 'b', start: a.now + 60_000 });
    const copied = a.lines.map((l) => ({ t: l.t, data: { ...l.data } }));
    const restamped = a.lines.map((l) => ({ t: l.t, data: { ...l.data, sessionId: b.sessionId } }));
    b.lines.unshift(...copied, ...restamped);
    b.prompt().end();
    const events = synthEvents([a, b]);
    expect(of(events, 'prompt').map((e) => e.flight)).toEqual([a.flight, b.flight]);
    expect(of(events, 'work')).toHaveLength(1);
  });
});

describe('made-up fleets', () => {
  it('launches from one response and collects results in the order they came home', () => {
    const s = session().prompt();
    const [slow, quick] = s.subagents([{ description: 'Slow' }, { description: 'Quick' }], 0.5);
    slow!.wait(60).end();
    quick!.wait(10).end();
    s.collect().end();
    const events = synthEvents([s]);
    const launches = of(events, 'work').filter((e) => e.spawns);
    expect(launches).toHaveLength(2);
    expect(of(events, 'work-end').filter((e) => e.flight === s.flight).map((e) => e.id)).toEqual([launches[1]!.id, launches[0]!.id]);
    expect(of(events, 'close').map((e) => e.flight)).toEqual([quick!.flight, slow!.flight]);
    // One response is one fuel reading, however many calls it made.
    expect(of(events, 'fuel').filter((e) => e.flight === s.flight)).toHaveLength(2);
  });

  it('opens a flight without a turn for a slash command', () => {
    const events = synthEvents([session().slash('/clear')]);
    expect(events.map((e) => e.kind)).toEqual(['open']);
  });
});

describe('odd input', () => {
  it('skips what it does not know without throwing', () => {
    const s = session().prompt();
    const stamp = { timestamp: new Date(T0 + 1000).toISOString(), cwd: CWD, sessionId: s.sessionId };
    for (const data of [
      { type: 'brand-new-type', x: 1 }, { type: 'assistant' }, { type: 'assistant', ...stamp }, { type: 'assistant', message: null, ...stamp },
      { type: 'assistant', message: { content: [null, 3, { type: 'tool_use' }, { type: 'odd' }], usage: { input_tokens: 'x' } }, ...stamp },
      { type: 'user', message: { content: 7 }, ...stamp }, { type: 'user', message: { content: [{ type: 'tool_result' }] }, ...stamp },
      { type: 'system', subtype: 'who-knows', ...stamp }, { type: 'user', timestamp: 'yesterday', message: { content: 'x' } },
      { type: 'call-started' }, { type: 'ai-title', aiTitle: 5 }, { type: 'relocated' }, { type: 'permission-mode' },
    ]) s.raw(data as Record<string, unknown>);
    s.wait(5).read('a.ts').end();
    const events = synthEvents([s]);
    expect(of(events, 'work')).toHaveLength(1);
    expect(of(events, 'land')).toHaveLength(1);
  });
});
