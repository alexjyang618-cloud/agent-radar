/**
 * PLACEHOLDER traffic so the interface has something to draw while the real
 * demo day is being written. It emits RadarEvents directly.
 *
 * The real demo day replaces this file. It must be a scripted, believable day
 * that goes through the same pipeline as live data. Keep the export name.
 */

import type { Place, ProjectRef, RadarEvent } from '../../core/events';
import type { SourceAdapter, SourceSink, SourceStartOptions } from '../types';
import { backfill } from './backfill';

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

  traffic(out, start, fly);
  return out.sort((a, b) => a.t - b.t);
}

type Fly = (flight: string, project: ProjectRef, from: number, seconds: number, used0: number) => number;

const MORE: ProjectRef[] = [
  { key: 'demo-4', name: 'lantern' },
  { key: 'demo-5', name: 'saltmarsh-web' },
  { key: 'demo-6', name: 'orchard' },
];

/** Enough traffic to show every state. RADAR_DEMO_FLIGHTS adds plain flights on top. */
function traffic(out: RadarEvent[], start: number, fly: Fly): void {
  const base = (flight: string, t: number) => ({ t, flight, source: 'demo' as const });
  const begin = (flight: string, project: ProjectRef, t: number, model: string, title: string) => {
    out.push({ ...base(flight, t), kind: 'open', project, model, via: 't3-code', title });
    out.push({ ...base(flight, t + 500), kind: 'prompt', origin: 'human' });
  };
  const [lantern, saltmarsh, orchard] = [MORE[0]!, MORE[1]!, MORE[2]!];

  begin('demo-question', saltmarsh, start - 900_000, 'claude-opus-5-6', 'Tidy the sign-up form');
  let end = fly('demo-question', saltmarsh, start - 890_000, 200, 60_000);
  out.push({ ...base('demo-question', end + 200_000), kind: 'hold', reason: 'question', certainty: 'observed' });

  begin('demo-likely', orchard, start - 300_000, 'claude-sonnet-5-6', 'Update the seed data');
  end = fly('demo-likely', orchard, start - 290_000, 200, 20_000);
  out.push({ ...base('demo-likely', end), kind: 'hold', reason: 'permission', certainty: 'inferred' });

  begin('demo-lost', lantern, start - 700_000, 'claude-haiku-5-5', 'Rename the config keys');
  fly('demo-lost', lantern, start - 690_000, 120, 20_000);

  begin('demo-failed', lantern, start - 500_000, 'claude-sonnet-5-6', 'Move the logs to one folder');
  end = fly('demo-failed', lantern, start - 490_000, 150, 40_000);
  out.push({ ...base('demo-failed', end), kind: 'land', outcome: 'error', fault: 'overloaded' });

  begin('demo-landed', orchard, start - 400_000, 'claude-opus-5-6', 'Explain the build script');
  end = fly('demo-landed', orchard, start - 390_000, 120, 20_000);
  out.push({ ...base('demo-landed', end), kind: 'land', outcome: 'done' });

  out.push({ ...base('demo-gate', start - 60_000), kind: 'open', project: lantern, via: 'desktop' });

  begin('demo-rough', saltmarsh, start - 5000, 'claude-fable-5-2', 'Fix the flaky date test');
  for (let i = 0; i < 12; i++) {
    const t = start + i * 25_000;
    out.push({ ...base('demo-rough', t), kind: 'work', id: `r${i}`, tool: 'Bash', place: { kind: 'project', project: saltmarsh, area: 'tests', file: 'dates.test.ts' } });
    out.push({ ...base('demo-rough', t + 9000), kind: 'work-end', id: `r${i}`, ok: false });
    out.push({ ...base('demo-rough', t + 9000), kind: 'fuel', used: 120_000 + i * 900, window: 1_000_000, windowGuess: false });
  }

  begin('demo-tanker', lantern, start - 200_000, 'claude-opus-5-6', 'Write the import guide');
  fly('demo-tanker', lantern, start - 190_000, 230, 90_000);
  fly('demo-tanker', lantern, start + 51_000, 700, 30_000);
  out.push({ ...base('demo-tanker', start + 50_000), kind: 'refuel', before: 180_000, after: 30_000 });

  // A swarm of thirty.
  begin('demo-swarm', orchard, start - 100_000, 'claude-fable-5-2', 'Check every page for broken links');
  for (let k = 0; k < 30; k++) {
    const flight = `demo-swarm/${k}`;
    const t = start - 80_000 + k * 400;
    out.push({ ...base('demo-swarm', t), kind: 'work', id: `sw${k}`, tool: 'Agent', place: { kind: 'here' }, spawns: true });
    out.push({ ...base(flight, t + 100), kind: 'open', project: orchard, parent: 'demo-swarm', spawnId: `sw${k}`, model: 'claude-haiku-5-5', agentType: 'Explore' });
    out.push({ ...base(flight, t + 200), kind: 'prompt', origin: 'auto' });
    fly(flight, orchard, t + 300, 600, 5000);
  }

  const extra = Number(process.env.RADAR_DEMO_FLIGHTS ?? '0');
  for (let k = 0; k < extra; k++) {
    const project = [...PROJECTS, ...MORE][k % 6]!;
    begin(`demo-extra-${k}`, project, start - 60_000 + k * 500, MODELS[k % MODELS.length]!, 'Extra traffic');
    fly(`demo-extra-${k}`, project, start - 58_000 + k * 500, 600, 10_000 + k * 1500);
  }

  if (process.env.RADAR_DEMO_STOP) {
    const until = process.env.RADAR_DEMO_STOP === 'known' ? start + 3_600_000 : undefined;
    const hit = start + 44_000;
    // Any later response would end the stop, so there are none.
    for (let i = out.length - 1; i >= 0; i--) if (out[i]!.kind === 'fuel' && out[i]!.t >= hit) out.splice(i, 1);
    out.push({ ...base('demo-tanker', hit), kind: 'fault', fault: 'rate_limit', until });
  }
}

export function createDemoAdapter(): SourceAdapter {
  let timer: NodeJS.Timeout | null = null;
  let stopped = false;

  return {
    id: 'demo',
    async start(sink: SourceSink, options: SourceStartOptions): Promise<void> {
      stopped = false;
      // Start a little in the past so the sky is not empty on launch.
      const queue = process.env.RADAR_DEMO_EMPTY ? [] : script(Date.now() - 45_000);
      const now = Date.now();
      const past = queue.filter((e) => e.t <= now);
      let next = past.length;
      sink.status({ id: 'demo', state: 'ok' });
      sink.emit(backfill(options.since, now - 45_000, PROJECTS));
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
