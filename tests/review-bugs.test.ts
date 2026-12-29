// Reproductions from the independent bug review. Each failed before its fix.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ProjectRef, RadarEvent } from '../src/core/events';
import { applyEvents, buildHistory, flightAt, isVisible, worldAt } from '../src/core/world';
import { SynthSession, synthEvents } from '../src/sources/claude-code/synth';
import { flightKey, projectFromCwd } from '../src/sources/claude-code/identity';
import { translateHook } from '../src/sources/hooks/translate';
import { createPreciseMode } from '../src/sources/hooks';
import { Engine } from '../src/engine/engine';
import type { SourceAdapter } from '../src/sources/types';

const T0 = Date.UTC(2026, 0, 15, 9);
const p: ProjectRef = { key: 'p-h', name: 'harbour' };
const q: ProjectRef = { key: 'p-q', name: 'quay' };
type D<T = RadarEvent> = T extends RadarEvent ? Omit<T, 't' | 'flight' | 'source'> : never;
const ev = (f: string, sec: number, d: D): RadarEvent => ({ ...d, t: T0 + sec * 1000, flight: f, source: 'claude-code' }) as RadarEvent;
const at = (evs: RadarEvent[], f: string, sec: number) => { const h = buildHistory(evs); return flightAt(h, h.flights.get(f)!, T0 + sec * 1000)!; };
const id = { flightKey, projectFromCwd: (c: string) => projectFromCwd(c) };
const here = { kind: 'here' } as const;

describe('precise', () => {
  it('1 approved long command is not amber while it runs', () => {
    const s = new SynthSession({ cwd: 'C:\\code\\harbour', start: T0, mode: 'default' });
    s.prompt().wait(1);
    s.bash('npm test', { waitForUser: 5, open: true, seconds: 0 });
    const started = s.now;
    s.wait(300);
    const reader = synthEvents([s], s.now);
    const hook = translateHook({ session_id: s.sessionId, cwd: 'C:\\code\\harbour', hook_event_name: 'PermissionRequest', tool_name: 'Bash' }, started - 5000, id);
    const h = buildHistory([...reader, ...hook].sort((a, b) => a.t - b.t));
    const v = flightAt(h, h.flights.get(s.flight)!, started + 290_000)!;
    expect(v.status).toBe('airborne');
  });
  it('2 hook hold beside a foreground subagent clears on approval', () => {
    const e = [ev('a', 0, { kind: 'open', project: p }), ev('a', 1, { kind: 'prompt', origin: 'human' }),
      ev('a', 2, { kind: 'work', id: 'ag', tool: 'Agent', place: here, spawns: true }), ev('a', 2, { kind: 'work', id: 'b', tool: 'Bash', place: here }),
      ev('a', 3, { kind: 'hold', reason: 'permission', certainty: 'observed' }), ev('a', 10, { kind: 'work-end', id: 'b', ok: true })];
    expect(at(e, 'a', 600).status).toBe('airborne');
  });
  it('8 hook from a subfolder adds no airport', () => {
    const s = new SynthSession({ cwd: 'C:\\code\\harbour', start: T0 }); s.prompt().read('a.ts');
    const hook = translateHook({ session_id: s.sessionId, cwd: 'C:\\code\\harbour\\packages\\web', hook_event_name: 'UserPromptSubmit' }, s.now + 1, id);
    const w = worldAt(buildHistory([...synthEvents([s]), ...hook]), s.now + 10);
    expect(w.airports).toHaveLength(1);
  });
  it('8b hook first sets wrong home for good', () => {
    const s = new SynthSession({ cwd: 'C:\\code\\harbour', start: T0 }); s.prompt().read('a.ts');
    const hook = translateHook({ session_id: s.sessionId, cwd: 'C:\\code\\harbour\\packages\\web', hook_event_name: 'UserPromptSubmit' }, T0 - 5, id);
    const h = buildHistory([...hook, ...synthEvents([s])]);
    expect(h.flights.get(s.flight)!.project.name).toBe('harbour');
  });
  it('10 hold in a killed session ends some day', () => {
    const s = new SynthSession({ cwd: 'C:\\code\\harbour', start: T0, mode: 'default' }); s.prompt();
    const sub = s.subagent({ description: 'x' }); sub.bash('npm test', { open: true });
    const hook = translateHook({ session_id: s.sessionId, agent_id: sub.agentId, cwd: 'C:\\code\\harbour', hook_event_name: 'PermissionRequest', tool_name: 'Bash' }, sub.now + 500, id);
    const later = sub.now + 5 * 86400_000;
    const h = buildHistory([...synthEvents([s], later), ...hook].sort((a, b) => a.t - b.t));
    const v = flightAt(h, h.flights.get(sub.flight)!, later)!;
    expect(v.status === 'holding' && isVisible(v, later)).toBe(false);
  });
  it('7 following the port advice works', async () => {
    fs.mkdirSync('tmp/pp', { recursive: true });
    const root = fs.mkdtempSync(path.resolve('tmp/pp/x-'));
    fs.mkdirSync(path.join(root, 'c')); 
    const m = createPreciseMode({ dataDir: path.join(root, 'd'), claudeDir: path.join(root, 'c'), identity: id });
    await m.controls.install(); await m.adapter.stop();
    const port = JSON.parse(fs.readFileSync(path.join(root, 'd', 'precise.json'), 'utf8')).port as number;
    const thief = http.createServer(); await new Promise<void>((r) => thief.listen(port, '127.0.0.1', r));
    await m.adapter.start({ emit() {}, status() {} }, { since: 0 });
    const a = await m.controls.state(); console.log('7a', a.message);
    await m.controls.uninstall(); const b = await m.controls.install(); console.log('7b', b.message);
    const port2 = JSON.parse(fs.readFileSync(path.join(root, 'd', 'precise.json'), 'utf8')).port as number;
    await m.adapter.stop(); await new Promise((r) => thief.close(r));
    expect(port2).not.toBe(port);
  });
});

describe('world', () => {
  it('3 a sure home is kept; only a provisional one is replaced', () => {
    // Decided: a flight's home is where the session started. See events.ts.
    const sure = at([ev('a', 0, { kind: 'open', project: p }), ev('a', 1, { kind: 'prompt', origin: 'human' }), ev('a', 5, { kind: 'open', project: q })], 'a', 10);
    expect(sure.home).toBe('project:p-h');
    const provisional = at([ev('a', 0, { kind: 'open', project: p, provisional: true }), ev('a', 5, { kind: 'open', project: q })], 'a', 10);
    expect(provisional.home).toBe('project:p-q');
  });
  it('6 second rate limit more than an hour later', () => {
    const e = [ev('a', 0, { kind: 'open', project: p }), ev('a', 1, { kind: 'prompt', origin: 'human' }), ev('a', 2, { kind: 'fault', fault: 'rate_limit' }), ev('a', 2, { kind: 'land', outcome: 'error', fault: 'rate_limit' }),
      ev('a', 7200, { kind: 'prompt', origin: 'human' }), ev('a', 7201, { kind: 'fault', fault: 'rate_limit' }), ev('a', 7201, { kind: 'land', outcome: 'error', fault: 'rate_limit' })];
    expect(worldAt(buildHistory(e), T0 + 7210_000).groundStop).not.toBeNull();
  });
  it('6b limited again after the stated reset', () => {
    const e = [ev('a', 0, { kind: 'open', project: p }), ev('a', 2, { kind: 'fault', fault: 'rate_limit', until: T0 + 600_000 }), ev('a', 700, { kind: 'fault', fault: 'rate_limit' })];
    expect(worldAt(buildHistory(e), T0 + 710_000).groundStop).not.toBeNull();
  });
  it('9 second question keeps holding', () => {
    const e = [ev('a', 0, { kind: 'open', project: p }), ev('a', 1, { kind: 'prompt', origin: 'human' }),
      ev('a', 2, { kind: 'work', id: '1', tool: 'AskUserQuestion', place: here }), ev('a', 2, { kind: 'hold', id: '1', reason: 'question', certainty: 'observed' }),
      ev('a', 2, { kind: 'work', id: '2', tool: 'AskUserQuestion', place: here }), ev('a', 2, { kind: 'hold', id: '2', reason: 'question', certainty: 'observed' }),
      ev('a', 30, { kind: 'work-end', id: '1', ok: true })];
    expect(at(e, 'a', 60).status).toBe('holding');
  });
  it('12 parent of a holding subagent is not lost', () => {
    const e = [ev('a', 0, { kind: 'open', project: p }), ev('a', 1, { kind: 'prompt', origin: 'human' }), ev('a', 2, { kind: 'work', id: 'g', tool: 'Agent', place: here, spawns: true }),
      ev('b', 3, { kind: 'open', project: p, parent: 'a' }), ev('b', 3, { kind: 'prompt', origin: 'auto' }), ev('b', 5, { kind: 'hold', reason: 'permission', certainty: 'observed' })];
    expect(at(e, 'a', 1500).status).toBe('airborne');
  });
  it('12b grandparent of a busy subagent is not lost', () => {
    const e = [ev('a', 0, { kind: 'open', project: p }), ev('a', 1, { kind: 'prompt', origin: 'human' }), ev('a', 2, { kind: 'work', id: 'g', tool: 'Agent', place: here, spawns: true }),
      ev('b', 3, { kind: 'open', project: p, parent: 'a' }), ev('b', 3, { kind: 'prompt', origin: 'auto' }), ev('b', 4, { kind: 'work', id: 'h', tool: 'Agent', place: here, spawns: true }),
      ev('c', 5, { kind: 'open', project: p, parent: 'b' })];
    for (let i = 6; i < 1500; i += 20) e.push(ev('c', i, { kind: 'pulse' }));
    expect([at(e, 'a', 1490).status, at(e, 'b', 1490).status]).toEqual(['airborne', 'airborne']);
  });
});

describe('engine', () => {
  const fake = (log: string[], n: string, slow = 0): SourceAdapter => ({ id: 'claude-code', async start() { log.push('start ' + n); }, async stop() { log.push('stop ' + n); await new Promise((r) => setTimeout(r, slow)); } });
  it('5 fast mode switches leave nothing running', async () => {
    const log: string[] = []; let n = 0;
    const e = new Engine({ dataDir: 'tmp/none', appVersion: '0', initialMode: 'live', adapters: (m) => [fake(log, `${m}${++n}`, 20)] });
    await e.start(); const a = e.setMode('demo'); const b = e.setMode('live'); await Promise.all([a, b]); await e.stop();
    const started = log.filter((x) => x.startsWith('start')).map((x) => x.slice(6)); const stopped = log.filter((x) => x.startsWith('stop')).map((x) => x.slice(5));
    expect(started.filter((x) => !stopped.includes(x))).toEqual([]);
  });
  it('4 the cap keeps a flight that is still flying', async () => {
    let emit!: (e: RadarEvent[]) => void;
    const e = new Engine({ dataDir: 'tmp/none', appVersion: '0', initialMode: 'live', adapters: () => [{ id: 'claude-code', async start(s) { emit = (x) => s.emit(x); }, async stop() {} }] });
    await e.start();
    emit([ev('a', 0, { kind: 'open', project: p }), ev('a', 1, { kind: 'prompt', origin: 'human' })]);
    const many: RadarEvent[] = []; for (let i = 0; i < 400_000; i++) many.push(ev('a', 2 + i / 100, { kind: 'pulse' })); emit(many);
    let got: RadarEvent[] = []; e.subscribe((m) => { if (m.type === 'reset') got = m.events; });
    const w = worldAt(buildHistory(got), T0 + 4002_000); console.log('4: events', got.length, 'flights', w.flights.length);
    expect(w.flights).toHaveLength(1); await e.stop();
  });
});
