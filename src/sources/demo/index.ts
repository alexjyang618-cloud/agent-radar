/**
 * PLACEHOLDER traffic so the interface has something to draw while the real
 * demo day is being written. It emits RadarEvents directly.
 *
 * The real demo day replaces this file. It must be a scripted, believable day
 * that goes through the same pipeline as live data. Keep the export name.
 */

import type { Place, ProjectRef, RadarEvent } from '../../core/events';
import type { SourceAdapter, SourceSink, SourceStartOptions } from '../types';

const PROJECTS: ProjectRef[] = [
  { key: 'demo-1', name: 'harbour-lights' },
  { key: 'demo-2', name: 'tide-tables' },
  { key: 'demo-3', name: 'kestrel-api' },
];
const AREAS = ['src', 'tests', 'docs', 'scripts', 'packages'];
const MODELS = ['claude-fable-5-2', 'claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Build a few minutes of scripted events starting at `start`. */
function script(start: number): RadarEvent[] {
  const rand = mulberry32(7);
  const out: RadarEvent[] = [];
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)]!;
  let idCounter = 0;

  const fly = (flight: string, project: ProjectRef, from: number, seconds: number, used0: number) => {
    let t = from;
    let used = used0;
    while (t < from + seconds * 1000) {
      const roll = rand();
      const place: Place =
        roll < 0.72
          ? { kind: 'project', project, area: pick(AREAS) }
          : roll < 0.86
            ? { kind: 'web', host: 'example.com' }
            : roll < 0.94
              ? { kind: 'mcp', server: pick(['notes', 'tracker']) }
              : { kind: 'here' };
      const id = `w${idCounter++}`;
      const tool = place.kind === 'web' ? 'WebFetch' : place.kind === 'mcp' ? place.server : pick(['Read', 'Edit', 'Grep', 'Bash']);
      out.push({ t, flight, source: 'demo', kind: 'work', id, tool, place });
      const dur = 1500 + rand() * 7000;
      out.push({ t: t + dur, flight, source: 'demo', kind: 'work-end', id, ok: rand() > 0.08 });
      used += 1500 + rand() * 4000;
      out.push({ t: t + dur, flight, source: 'demo', kind: 'fuel', used, window: 200_000, windowGuess: true });
      t += dur + 500 + rand() * 4000;
    }
    return t;
  };

  PROJECTS.forEach((project, i) => {
    const flight = `demo-main-${i}`;
    const t0 = start + i * 9000;
    out.push({ t: t0, flight, source: 'demo', kind: 'open', project, model: MODELS[i % MODELS.length], via: 'cli', title: 'Placeholder flight' });
    out.push({ t: t0 + 1000, flight, source: 'demo', kind: 'prompt', origin: 'human' });
    const end = fly(flight, project, t0 + 2000, 150 + i * 30, 30_000 + i * 40_000);
    if (i === 1) {
      out.push({ t: end, flight, source: 'demo', kind: 'hold', reason: 'permission', certainty: 'observed' });
    } else if (i === 2) {
      out.push({ t: end, flight, source: 'demo', kind: 'land', outcome: 'error', fault: 'server' });
    } else {
      out.push({ t: end, flight, source: 'demo', kind: 'land', outcome: 'done' });
    }
  });

  // A small swarm from the first flight.
  const parent = 'demo-main-0';
  const launch = start + 30_000;
  for (let k = 0; k < 6; k++) {
    const flight = `${parent}/sub-${k}`;
    const spawnId = `spawn-${k}`;
    const t0 = launch + k * 700;
    out.push({ t: t0, flight: parent, source: 'demo', kind: 'work', id: spawnId, tool: 'Agent', place: { kind: 'here' }, spawns: true });
    out.push({ t: t0 + 200, flight, source: 'demo', kind: 'open', project: PROJECTS[0]!, parent, spawnId, model: 'claude-opus-5-6', agentType: 'general-purpose' });
    out.push({ t: t0 + 300, flight, source: 'demo', kind: 'prompt', origin: 'auto' });
    const end = fly(flight, PROJECTS[0]!, t0 + 800, 40 + k * 9, 8000);
    out.push({ t: end, flight, source: 'demo', kind: 'land', outcome: 'done' });
    out.push({ t: end, flight, source: 'demo', kind: 'close' });
    out.push({ t: end + 100, flight: parent, source: 'demo', kind: 'work-end', id: spawnId, ok: true });
  }

  const scene = process.env['RADAR_SCENE'] ?? '';
  if (scene) out.push(...extra(scene, start, fly));
  return out.sort((a, b) => a.t - b.t);
}

/** Extra traffic for checking the chart by eye: RADAR_SCENE=states|stop|busy|one. */
function extra(scene: string, start: number, fly: (f: string, p: ProjectRef, from: number, s: number, used: number) => number): RadarEvent[] {
  const out: RadarEvent[] = [];
  const now = start + 45_000;
  const put = (flight: string, t: number, body: object) => out.push({ t, flight, source: 'demo', ...body } as RadarEvent);
  const open = (flight: string, t: number, project: ProjectRef, model: string, parent?: string) => {
    put(flight, t, { kind: 'open', project, model, parent });
    put(flight, t + 100, { kind: 'prompt', origin: 'human' });
  };
  const other = (i: number): ProjectRef => ({ key: `demo-x${i}`, name: ['saltmarsh', 'ferry-times', 'gannet', 'lamp-room', 'pilot-book', 'long-shore', 'mooring', 'slack-water', 'fathom'][i % 9]! });
  const reach = (f: string, t: number, project: ProjectRef, area: string) => {
    put(f, t, { kind: 'work', id: `${f}-${t}`, tool: 'Read', place: { kind: 'project', project, area } });
    put(f, t + 700, { kind: 'work-end', id: `${f}-${t}`, ok: true });
    put(f, t + 700, { kind: 'fuel', used: 90_000, window: 200_000, windowGuess: true });
  };
  if (scene === 'states' || scene === 'stop') {
    open('x-hold', start, other(0), 'claude-fable-5-2');
    reach('x-hold', start + 500, other(0), 'src');
    put('x-hold', now - 22_000, { kind: 'hold', reason: 'question', certainty: 'observed' });
    open('x-likely', start, other(1), 'claude-haiku-5-5');
    reach('x-likely', start + 500, other(1), 'src');
    put('x-likely', now - 20_000, { kind: 'hold', reason: 'permission', certainty: 'inferred' });
    open('x-lost', now - 290_000, other(2), 'claude-sonnet-5-6');
    reach('x-lost', now - 289_000, other(2), 'src');
    reach('x-lost', now - 270_000, other(2), 'tests');
    open('x-down', start, other(3), 'claude-opus-5-6');
    reach('x-down', start + 500, other(3), 'src');
    put('x-down', now - 24_000, { kind: 'land', outcome: 'error', fault: 'server' });
    open('x-rough', start, other(4), 'claude-sonnet-5-6');
    for (let i = 0; i < 14; i++) {
      const t = start + 1000 + i * 9000;
      put('x-rough', t, { kind: 'work', id: `r${i}`, tool: 'Bash', place: { kind: 'project', project: other(4), area: i % 2 ? 'src' : 'tests' } });
      put('x-rough', t + 600, { kind: 'work-end', id: `r${i}`, ok: false });
    }
    put('x-rough', start + 1500, { kind: 'refuel' });
    open('x-tank', start, other(5), 'claude-fable-5-2');
    reach('x-tank', start + 500, other(5), 'docs');
    put('x-tank', now - 2000, { kind: 'refuel' });
    for (let i = 0; i < 4; i++) {
      const f = `x-park${i}`;
      open(f, now - 200_000 + i * 900, other(6), ['claude-fable-5-2', 'claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'][i]!);
      reach(f, now - 198_000 + i * 900, other(6), 'src');
      put(f, now - 150_000, { kind: 'land', outcome: 'done' });
    }
  }
  if (scene === 'stop') {
    // Repeated, because the next fuel reading from any flight ends it.
    for (let i = 0; i < 400; i++) put('x-hold', now + 2000 + i * 100, { kind: 'fault', fault: 'rate_limit', until: now + 3_600_000 });
  }
  if (scene === 'one') {
    // The usual working day: several agents on one project, and every tool server in use.
    const models = ['claude-opus-5-6', 'claude-fable-5-2', 'claude-sonnet-5-6', 'claude-opus-5-6', 'claude-haiku-5-5', 'claude-sonnet-5-6'];
    const places: Array<Array<string | null>> = [['src', 'tests'], [null, 'src'], [null, null], ['src', 'docs'], ['scripts', null], [null, 'tests']];
    models.forEach((model, i) => {
      const f = `x-one${i}`;
      open(f, start + i * 900, other(0), model);
      for (let k = 0; k < 24; k++) {
        const t = start + 1500 + i * 700 + k * 11_000;
        const area = places[i]![(k >> 1) % 2];
        put(f, t, { kind: 'work', id: `${f}-${k}`, tool: area ? 'Read' : 'Bash', place: area ? { kind: 'project', project: other(0), area } : { kind: 'here' } });
        put(f, t + 900, { kind: 'work-end', id: `${f}-${k}`, ok: true });
        put(f, t + 900, { kind: 'fuel', used: 20_000 + i * 21_000 + k * 1500, window: 200_000 });
      }
    });
    const abroad = [{ kind: 'web' }, { kind: 'disk' }, ...['ledger', 'tide-gauge', 'browser', 'notebook', 'mailroom', 'pilot-station'].map((server) => ({ kind: 'mcp', server }))];
    abroad.forEach((place, i) => {
      const f = `x-out${i}`;
      open(f, start + i * 400, other(1 + (i % 3)), models[i % 6]!);
      put(f, start + 1000 + i * 400, { kind: 'work', id: f, tool: 'Read', place });
      for (let k = 1; k < 30; k++) put(f, start + k * 9000, { kind: 'pulse' });
    });
  }
  if (scene === 'busy') {
    for (let i = 0; i < 6; i++) {
      const f = `x-lead${i}`;
      open(f, start + i * 1500, other(i), ['claude-fable-5-2', 'claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'][i % 4]!);
      fly(f, other(i), start + 2000 + i * 1500, 240, 20_000 * i);
    }
    for (let i = 0; i < 48; i++) {
      const lead = i < 30 ? 0 : 1 + (i % 5);
      const f = `x-lead${lead}/s${i}`;
      const t = now + (i < 30 ? 7000 + i * 40 : -20_000 + i * 200);
      open(f, t, other(lead), 'claude-sonnet-5-6', `x-lead${lead}`);
      fly(f, other(lead), t + 2500, 120, 5000);
    }
  }
  return out;
}

export function createDemoAdapter(): SourceAdapter {
  let timer: NodeJS.Timeout | null = null;
  let stopped = false;

  return {
    id: 'demo',
    async start(sink: SourceSink, _options: SourceStartOptions): Promise<void> {
      stopped = false;
      // Start a little in the past so the sky is not empty on launch.
      const queue = script(Date.now() - 45_000);
      const now = Date.now();
      const past = queue.filter((e) => e.t <= now);
      let next = past.length;
      sink.status({ id: 'demo', state: 'ok' });
      sink.emit(past);
      timer = setInterval(() => {
        if (stopped) return;
        const due: RadarEvent[] = [];
        const t = Date.now();
        while (next < queue.length && queue[next]!.t <= t) due.push(queue[next++]!);
        if (due.length) sink.emit(due);
      }, 100);
    },
    async stop(): Promise<void> {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
