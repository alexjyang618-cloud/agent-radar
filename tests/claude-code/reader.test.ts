import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { RadarEvent, SourceStatus } from '../../src/core/events';
import { buildHistory, flightAt, worldAt } from '../../src/core/world';
import { createClaudeCodeAdapter } from '../../src/sources/claude-code';
import { Breather, LineTail, parseLine } from '../../src/sources/claude-code/lines';
import { SynthSession, synthEvents, synthText, writeSynth } from '../../src/sources/claude-code/synth';
import type { SourceAdapter } from '../../src/sources/types';

const CWD = 'C:\\code\\harbour-lights';
const scratch: string[] = [];
const running: SourceAdapter[] = [];

function folder(): string {
  fs.mkdirSync('tmp', { recursive: true });
  const dir = fs.mkdtempSync(path.join('tmp', 'reader-'));
  scratch.push(dir);
  return path.resolve(dir);
}

async function run(claudeDir: string, since = 0) {
  const events: RadarEvent[] = [];
  const statuses: SourceStatus[] = [];
  let batches = 0;
  const adapter = createClaudeCodeAdapter({ claudeDir });
  running.push(adapter);
  await adapter.start({ emit: (e) => (batches++, void events.push(...e)), status: (s) => void statuses.push(s) }, { since });
  return { adapter, events, statuses, batches: () => batches };
}

async function until(check: () => boolean, ms = 2_000): Promise<number> {
  const from = Date.now();
  while (!check()) {
    if (Date.now() - from > ms) throw new Error(`not within ${ms} ms`);
    await new Promise((r) => setTimeout(r, 10));
  }
  return Date.now() - from;
}

const pathOf = (dir: string, s: SynthSession) => path.join(dir, 'projects', s.files()[0]!.path);

afterEach(async () => {
  await Promise.all(running.splice(0).map((a) => a.stop()));
  // Fails on Windows if the reader left a handle open.
  for (const dir of scratch.splice(0)) fs.rmSync(dir, { recursive: true });
});

describe('backfill', () => {
  it('delivers one sorted batch that builds the right flights', async () => {
    const dir = folder();
    const start = Date.now() - 600_000;
    const a = new SynthSession({ name: 'a', start, cwd: CWD, entrypoint: 't3-code' }).prompt();
    const kid = a.subagent({ description: 'Look', background: true });
    kid.read('src/a.ts', { seconds: 30 }).handback();
    a.edit('src/b.ts').ask(0, { open: true });
    const b = new SynthSession({ name: 'b', start: start + 5000, cwd: 'C:\\code\\tide-tables' }).prompt().fetch('https://example.com/x').end();
    await writeSynth(dir, [a, b]);

    const r = await run(dir);
    expect(r.batches()).toBe(1);
    expect(r.statuses).toEqual([{ id: 'claude-code', state: 'ok' }]);
    expect(r.events.every((e, i) => i === 0 || r.events[i - 1]!.t <= e.t)).toBe(true);
    expect(r.events).toEqual(synthEvents([a, b]));

    const h = buildHistory(r.events);
    expect(flightAt(h, h.flights.get(a.flight)!, a.now)).toMatchObject({ status: 'holding', hold: { reason: 'question' }, via: 't3-code' });
    expect(flightAt(h, h.flights.get(b.flight)!, b.now)).toMatchObject({ status: 'parked', outcome: 'done' });
    expect(h.flights.get(kid.flight)!.parent).toBe(a.flight);
    expect(worldAt(h, Date.now()).airports.map((x) => x.name).sort()).toEqual(['Web', 'harbour-lights', 'tide-tables']);
  });

  it('leaves out files older than `since`, but keeps the parent of a recent subagent', async () => {
    const dir = folder();
    const old = new SynthSession({ name: 'old', start: 1_000_000, cwd: CWD }).prompt().end();
    const parent = new SynthSession({ name: 'parent', start: 1_000_000, cwd: CWD }).prompt();
    const kid = parent.subagent({ description: 'x', background: true });
    kid.end();
    await writeSynth(dir, [old, parent]);
    const past = new Date(Date.now() - 3 * 86_400_000);
    for (const s of [old, parent]) fs.utimesSync(pathOf(dir, s), past, past);
    const { events } = await run(dir, Date.now() - 86_400_000);
    expect(new Set(events.map((e) => e.flight))).toEqual(new Set([parent.flight, kid.flight]));
  });

  it('survives broken files and ignores everything that is not a session', async () => {
    const dir = folder();
    const s = new SynthSession({ start: Date.now() - 1000, cwd: CWD }).prompt().read('a.ts');
    await writeSynth(dir, [s]);
    const file = pathOf(dir, s);
    fs.appendFileSync(file, `not json\n{"type":"user",\n\n\u0000\u0001\n${'x'.repeat(3_000_000)}\n`);
    fs.appendFileSync(file, synthText(new SynthSession({ start: Date.now(), cwd: CWD }).prompt().lines).slice(0, 40));
    fs.mkdirSync(path.join(path.dirname(file), 'memory'));
    fs.writeFileSync(path.join(path.dirname(file), 'memory', 'notes.jsonl'), '{}');
    fs.writeFileSync(path.join(path.dirname(file), 'other.jsonl'), synthText(s.lines));
    const { events } = await run(dir);
    expect(events.filter((e) => e.kind === 'work')).toHaveLength(1);
  });
});

describe('following', () => {
  it('delivers appended lines, new sessions and new subagents within two seconds', async () => {
    const dir = folder();
    const s = new SynthSession({ start: Date.now(), cwd: CWD }).prompt();
    await writeSynth(dir, [s]);
    const { events } = await run(dir);
    expect(events.some((e) => e.kind === 'prompt')).toBe(true);

    let from = s.lines.length;
    s.read('src/a.ts');
    fs.appendFileSync(pathOf(dir, s), synthText(s.lines.slice(from)));
    expect(await until(() => events.some((e) => e.kind === 'work-end'))).toBeLessThan(2000);

    const other = new SynthSession({ name: 'other', start: Date.now(), cwd: CWD }).prompt();
    await writeSynth(dir, [other]);
    await until(() => events.some((e) => e.flight === other.flight));

    from = s.lines.length;
    const kid = s.subagent({ description: 'Look' });
    fs.appendFileSync(pathOf(dir, s), synthText(s.lines.slice(from)));
    // The meta file arrives after the first lines, as it can in real life.
    const kidPath = pathOf(dir, kid);
    fs.mkdirSync(path.dirname(kidPath), { recursive: true });
    fs.writeFileSync(kidPath, synthText(kid.lines));
    await new Promise((r) => setTimeout(r, 200));
    fs.writeFileSync(kidPath.replace(/\.jsonl$/, '.meta.json'), JSON.stringify(kid.meta));
    await until(() => events.some((e) => e.flight === kid.flight));
    expect(events.find((e) => e.kind === 'open' && e.flight === kid.flight)).toMatchObject({ parent: s.flight, spawnId: s.lastCall });
  });

  it('waits for the rest of a half-written line', async () => {
    const dir = folder();
    const s = new SynthSession({ start: Date.now(), cwd: CWD }).prompt('Olá, luz');
    await writeSynth(dir, [s]);
    const { events } = await run(dir);
    const from = s.lines.length;
    s.read('src/lâmpada.ts');
    const bytes = Buffer.from(synthText(s.lines.slice(from)));
    const cut = bytes.indexOf(Buffer.from('â')) + 1; // inside the character
    fs.appendFileSync(pathOf(dir, s), bytes.subarray(0, cut));
    await new Promise((r) => setTimeout(r, 300));
    expect(events.some((e) => e.kind === 'work')).toBe(false);
    fs.appendFileSync(pathOf(dir, s), bytes.subarray(cut));
    await until(() => events.some((e) => e.kind === 'work-end'));
    expect(events.find((e) => e.kind === 'work')).toMatchObject({ place: { file: 'src/lâmpada.ts' } });
  });

  it('does not repeat itself when a file is rewritten or removed', async () => {
    const dir = folder();
    const s = new SynthSession({ start: Date.now(), cwd: CWD }).prompt().read('a.ts').read('b.ts');
    await writeSynth(dir, [s]);
    const { events } = await run(dir);
    fs.writeFileSync(pathOf(dir, s), synthText(s.lines.slice(0, 5)));
    await new Promise((r) => setTimeout(r, 250));
    const from = s.lines.length;
    s.read('c.ts');
    fs.appendFileSync(pathOf(dir, s), synthText(s.lines.slice(from)));
    await until(() => events.filter((e) => e.kind === 'work').length === 3);
    expect(events.filter((e) => e.kind === 'prompt')).toHaveLength(1);
    fs.rmSync(pathOf(dir, s));
    await new Promise((r) => setTimeout(r, 100));
  });

  it('starts before Claude Code has ever run and picks it up later', async () => {
    const dir = folder();
    const { events, statuses } = await run(dir);
    expect(statuses[0]).toMatchObject({ state: 'empty' });
    const s = new SynthSession({ start: Date.now(), cwd: CWD }).prompt();
    await writeSynth(dir, [s]);
    await until(() => events.some((e) => e.kind === 'prompt'), 2_500);
    expect(statuses.at(-1)).toMatchObject({ state: 'ok' });
  });

  it('is silent after stop, which is safe to call twice', async () => {
    const dir = folder();
    const s = new SynthSession({ start: Date.now(), cwd: CWD }).prompt();
    await writeSynth(dir, [s]);
    const { adapter, events } = await run(dir);
    await adapter.stop();
    await adapter.stop();
    const n = events.length;
    fs.appendFileSync(pathOf(dir, s), synthText(s.read('a.ts').lines.slice(-2)));
    await new Promise((r) => setTimeout(r, 900));
    expect(events).toHaveLength(n);
  });
});

describe('lines', () => {
  it('skips unneeded types by their first key only', () => {
    expect(parseLine(Buffer.from('{"type":"api-request-blob","message":{}}'))).toBeUndefined();
    expect(parseLine(Buffer.from('{"parentUuid":null,"isSidechain":false,"attachment":{},"type":"attachment"}'))).toBeUndefined();
    // Text that looks like another type does not fool it.
    expect(parseLine(Buffer.from('{"parentUuid":"a","type":"user","message":{"content":"{\\"type\\":\\"attachment\\"}"}}'))).toBeDefined();
    expect(parseLine(Buffer.from('{"zzz":1,"type":"user"}\r'))).toEqual({ zzz: 1, type: 'user' });
    expect(parseLine(Buffer.from('[1]'))).toBeUndefined();
  });
  it('joins a line that spans several chunks', async () => {
    const file = path.join(folder(), 'big.txt');
    fs.writeFileSync(file, `{"type":"user","a":"${'é'.repeat(1_500_000)}"}\n{"type":"user","a":"b"}\n`);
    const seen: number[] = [];
    const tail = new LineTail(file);
    await tail.read((o) => void seen.push(String(o['a']).length), new Breather(), () => false);
    await tail.read((o) => void seen.push(String(o['a']).length), new Breather(), () => false);
    expect(seen).toEqual([1_500_000, 1]);
  });
});
