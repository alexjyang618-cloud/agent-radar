import { describe, expect, it } from 'vitest';
import type { RadarEvent } from '../src/core/events';
import { placeWords } from '../src/core/words';
import { buildHistory, worldAt } from '../src/core/world';
import type { Canvas2D, ChartRenderer, Frame } from '../src/ui/map/api';
import { clipNaming, createComposer, type ClipSpec } from '../src/ui/replay/export/compose';
import type { Palette } from '../src/ui/replay/palette';

// Every name here is invented, and distinctive enough to search for.
const SECRET = ['quietotter', 'zebrafolder', 'yaktests', 'vaultserver', 'secrethost', 'privatefile', 'hiddentitle', 'mcptool'];
const T0 = Date.UTC(2026, 0, 15, 9, 0, 0);
const project = { key: 'k1', name: 'quietotter' };
const at = (s: number) => ({ t: T0 + s * 1000, flight: 'a', source: 'claude-code' as const });
const events: RadarEvent[] = [
  { ...at(0), kind: 'open', project, title: 'hiddentitle' },
  { ...at(1), kind: 'prompt', origin: 'human' },
  { ...at(2), kind: 'work', id: '1', tool: 'Read', place: { kind: 'project', project, area: 'zebrafolder', file: 'privatefile.ts' } },
  { ...at(4), kind: 'work', id: '2', tool: 'Read', place: { kind: 'project', project, area: 'yaktests' } },
  { ...at(6), kind: 'work', id: '3', tool: 'WebFetch', place: { kind: 'web', host: 'secrethost.example' } },
  { ...at(8), kind: 'work', id: '4', tool: 'vaultserver', place: { kind: 'mcp', server: 'vaultserver', tool: 'mcptool' } },
];
const history = buildHistory(events);
const leaks = (text: string) => SECRET.filter((s) => text.toLowerCase().includes(s));

function recorder(): { ctx: Canvas2D; text: string[] } {
  const text: string[] = [];
  const target: Record<string, unknown> = {
    fillText: (s: string) => text.push(s),
    measureText: (s: string) => ({ width: s.length * 8 }),
  };
  const ctx = new Proxy(target, {
    get: (o, k: string) => o[k] ?? (() => undefined),
    set: (o, k: string, v) => {
      o[k] = v;
      return true;
    },
  });
  return { ctx: ctx as unknown as Canvas2D, text };
}

/** Says every name the chart could ask its naming for. */
function talkative(frames: Frame[]): ChartRenderer {
  const camera = { x: 0, y: 0, zoom: 1 };
  return {
    draw(f) {
      frames.push(f);
      for (const a of worldAt(f.history, f.t).airports) {
        f.ctx.fillText(`${f.naming.code(a)} ${f.naming.name(a)}`, 0, 0);
        for (const w of a.areas) f.ctx.fillText(f.naming.area(a, w.name), 0, 0);
      }
    },
    locate: () => ({ x: 0, y: 0, heading: 0 }),
    hit: () => null,
    fit: () => camera,
    home: () => camera,
    ready: async () => undefined,
    dispose: () => undefined,
  };
}

const palette = new Proxy({}, { get: () => '#000' }) as Palette;
const spec = (extra: Partial<ClipSpec> = {}): ClipSpec => ({
  history, range: { from: T0, to: T0 + 15_000 }, rate: 1, follow: null, showNames: false, demo: false, since: T0, ...extra,
});

describe('clip privacy', () => {
  it('never returns a real name when redacted', () => {
    const naming = clipNaming(history, false);
    expect(naming.redacted).toBe(true);
    expect(naming.showText).toBe(false);
    const airports = [...history.airports.values()];
    expect(airports.length).toBe(3);
    for (const a of airports) {
      const said = [naming.code(a), naming.name(a), ...a.areas.map((w) => naming.area(a, w.name)), naming.area(a, 'zebrafolder-unseen')];
      expect(said.flatMap(leaks)).toEqual([]);
      if (a.kind === 'project') expect(naming.code(a)).not.toBe(a.code);
    }
  });

  it('draws no real name in any frame, and does not pass the chart real names', () => {
    const frames: Frame[] = [];
    const { ctx, text } = recorder();
    const composer = createComposer(talkative(frames), spec({ follow: 'a' }), palette);
    for (let i = 0; i <= 10; i++) composer.draw(ctx, i / 10, 1);
    expect(text.length).toBeGreaterThan(50);
    expect(text.flatMap(leaks)).toEqual([]);
    expect(frames.every((f) => f.naming.redacted && !f.naming.showText)).toBe(true);
  });

  it('shows real names only when asked', () => {
    const { ctx, text } = recorder();
    createComposer(talkative([]), spec({ showNames: true }), palette).draw(ctx, 0.9, 1);
    expect(text.flatMap(leaks)).toContain('quietotter');
    // The test is only worth something if the names were there to leak.
    expect(placeWords({ kind: 'mcp', server: 'vaultserver', tool: 'mcptool' }, [...history.airports.values()], '').detail).toBe('mcptool');
  });
});

describe('clip caption', () => {
  const captionOf = (extra: Partial<ClipSpec>) => {
    const { ctx, text } = recorder();
    createComposer(talkative([]), spec(extra), palette).draw(ctx, 0.5, 1);
    return text;
  };
  it('marks demo data, and only demo data', () => {
    expect(captionOf({ demo: true })).toContain('DEMO');
    expect(captionOf({ demo: false })).not.toContain('DEMO');
  });
  it('states the speed when it is not real time', () => {
    expect(captionOf({ rate: 60 })).toContain('60x speed');
    expect(captionOf({ rate: 1 }).some((t) => t.includes('speed'))).toBe(false);
  });
});

describe('clip framing', () => {
  const cameras = (h = history) => {
    const frames: Frame[] = [];
    const composer = createComposer(talkative(frames), spec({ history: h }), palette);
    for (let i = 0; i < 900; i += 15) composer.draw(recorder().ctx, i / 900, 1);
    return frames;
  };

  it('paces the holding ring by clip time, not flight time', () => {
    const frames: Frame[] = [];
    const composer = createComposer(talkative(frames), spec({ rate: 240 }), palette);
    for (const i of [0, 60, 899]) composer.draw(recorder().ctx, i / 900, 1);
    expect(frames.map((f) => Math.round(f.viewT!))).toEqual([0, 1000, 14_983]);
  });

  it('makes room for the ground stop band only while it is there, without a jump', () => {
    const stopped = buildHistory([...events, { ...at(9), kind: 'fault', fault: 'rate_limit', until: T0 + 60_000 }]);
    const calm = cameras();
    const banded = cameras(stopped);
    const shift = banded.map((f, i) => (calm[i]!.camera.y - f.camera.y) * f.camera.zoom);
    expect(shift[0]).toBeCloseTo(0, 1);
    expect(shift.at(-1)).toBeCloseTo(16, 1);
    for (let i = 1; i < shift.length; i++) expect(Math.abs(shift[i]! - shift[i - 1]!)).toBeLessThan(5);
  });
});

describe('clip determinism', () => {
  it('draws the same frame for the same moment, whatever was drawn before', () => {
    const run = (order: number[]) => {
      const frames: Frame[] = [];
      const composer = createComposer(talkative(frames), spec({ follow: 'a' }), palette);
      for (const x of order) composer.draw(recorder().ctx, x, 1);
      return new Map(order.map((x, i) => [x, [frames[i]!.t, frames[i]!.camera]]));
    };
    const forward = run([0, 0.25, 0.5]);
    const backward = run([0.5, 0.25, 0]);
    for (const [x, value] of forward) expect(backward.get(x)).toEqual(value);
  });
});
