/**
 * PLACEHOLDER history behind the placeholder traffic, so there is a day to
 * scrub back through while the real demo day is being written. Invented data.
 * Each day is seeded by its date, so opening an earlier day twice shows the
 * same flights. Every fourth day is empty.
 */

import type { Place, ProjectRef, RadarEvent } from '../../core/events';

const MINUTE = 60_000;
const AREAS = ['src', 'tests', 'docs', 'scripts'];
const MODELS = ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'];

function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function backfill(since: number, until: number, projects: readonly ProjectRef[]): RadarEvent[] {
  const out: RadarEvent[] = [];
  const midnight = new Date(since);
  midnight.setHours(0, 0, 0, 0);
  while (midnight.getTime() < until) {
    const start = midnight.getTime();
    const index = Math.round(start / 86_400_000);
    if (index % 4 !== 0 || until - start < 30 * 60 * MINUTE) day(start, index, projects, out);
    midnight.setDate(midnight.getDate() + 1);
  }
  return out.filter((e) => e.t >= since && e.t < until).sort((a, b) => a.t - b.t);
}

function day(start: number, seed: number, projects: readonly ProjectRef[], out: RadarEvent[]): void {
  const r = random(seed * 7919);
  for (let n = 0; n < 34; n++) {
    // Busy in the morning and afternoon, quiet at night.
    const hour = n < 26 ? 8 + r() * 11 : r() * 24;
    const flight = `demo-past-${seed}-${n}`;
    const project = projects[Math.floor(r() * projects.length)]!;
    let t = start + hour * 60 * MINUTE;
    const base = { flight, source: 'demo' as const };
    out.push({ ...base, t, kind: 'open', project, model: MODELS[n % MODELS.length], via: 'cli' });
    const turns = 1 + Math.floor(r() * 4);
    for (let turn = 0; turn < turns; turn++) {
      out.push({ ...base, t: (t += 2000), kind: 'prompt', origin: 'human' });
      const end = t + (4 + r() * 28) * MINUTE;
      let id = '';
      for (let k = 0; t < end; k++) {
        id = `${turn}-${k}`;
        const roll = r();
        const place: Place =
          roll < 0.8
            ? { kind: 'project', project, area: AREAS[Math.floor(r() * AREAS.length)] }
            : roll < 0.92
              ? { kind: 'web', host: 'example.com' }
              : { kind: 'mcp', server: 'notes' };
        out.push({ ...base, t, kind: 'work', id, tool: roll < 0.8 ? 'Edit' : 'WebFetch', place });
        out.push({ ...base, t: t + 6000, kind: 'work-end', id, ok: r() > 0.06 });
        if (k % 4 === 3) out.push({ ...base, t: t + 6000, kind: 'fuel', used: 20_000 + k * 900, window: 200_000, windowGuess: true });
        t += 8000 + r() * 40_000;
      }
      if (r() < 0.45) {
        out.push({ ...base, t, kind: 'work', id: `${turn}-q`, tool: 'Bash', place: { kind: 'here' } });
        out.push({ ...base, t: t + 1000, kind: 'hold', reason: 'permission', certainty: 'observed', id: `${turn}-q` });
        t += (1 + r() * 16) * MINUTE;
        out.push({ ...base, t, kind: 'work-end', id: `${turn}-q`, ok: true });
        t += 40_000;
        out.push({ ...base, t, kind: 'pulse' });
      }
      if (n === 9 && turn === 0) {
        out.push({ ...base, t, kind: 'fault', fault: 'rate_limit', until: t + 22 * MINUTE });
      }
      const bad = r() < 0.12;
      out.push({ ...base, t, kind: 'land', outcome: bad ? 'error' : 'done', fault: bad ? 'server' : undefined });
      t += (3 + r() * 25) * MINUTE;
    }
  }
}
