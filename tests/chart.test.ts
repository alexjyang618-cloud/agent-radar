import { describe, expect, it } from 'vitest';
import { ALTERNATES, assignSites, fieldFor, geography, sitePoint, SITES, type SiteMap } from '../src/core/chart';
import { PLAIN } from '../src/core/names';
import type { Canvas2D } from '../src/ui/map/api';
import { layoutAirportLabels } from '../src/ui/map/fields';
import { spotOffset, swing } from '../src/ui/map/blocks';
import { bringClear, clampCamera, FOOT, homeCamera, homeWithin, MARGIN, symbolScale, viewOf, WORLD } from '../src/ui/map/view';
import { ROSE } from '../src/core/chart/features';
import type { Airport } from '../src/core/world';

const airport = (id: string, kind: Airport['kind'], firstSeen: number): Airport => ({ id, kind, name: id, code: 'AAA', firstSeen, areas: [] });

describe('chart', () => {
  it('draws the same coast every time', () => {
    const g = geography();
    let sum = 0;
    for (const l of g.levels[2]!.shapes.coast) for (const v of l) sum = (sum * 31 + Math.round(v * 100)) >>> 0;
    expect(sum).toMatchInlineSnapshot(`63234632`);
  });

  it('puts every site and alternate on land, well apart', () => {
    const g = geography();
    const wet = [...SITES, ...ALTERNATES].filter((s) => g.landAt(s.x, s.y) < 3);
    expect(wet).toEqual([]);
    const main = SITES.filter((s) => s.group === 'main');
    expect(main).toHaveLength(24);
    const close: string[] = [];
    for (let i = 0; i < main.length; i++) for (let j = 0; j < i; j++) {
      const d = Math.hypot(main[i]!.x - main[j]!.x, main[i]!.y - main[j]!.y);
      if (d < 92) close.push(`${main[i]!.x},${main[i]!.y} / ${main[j]!.x},${main[j]!.y} ${d.toFixed(0)}`);
    }
    expect(close).toEqual([]);
  });

  it('never moves an airport once placed, and copes with too many', () => {
    const map: SiteMap = {};
    assignSites(map, [airport('project:a', 'project', 1), airport('web', 'web', 2)]);
    const before = { ...map };
    const many = Array.from({ length: 90 }, (_, i) => airport(`project:${i}`, 'project', 10 + i));
    const servers = Array.from({ length: 14 }, (_, i) => airport(`mcp:${i}`, 'mcp', 200 + i));
    assignSites(map, [...many, ...servers]);
    expect(map).toMatchObject(before);
    const places = Object.values(map).map((i) => sitePoint(i));
    expect(new Set(places.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)).size).toBe(places.length);
    expect(assignSites(map, many)).toBe(false);
  });

  it('keeps every site, code and name inside the frame and off the compass rose at any window size', () => {
    // Stands in for a canvas: about as wide as the real lettering.
    const ruler = { font: '', measureText: (s: string) => ({ width: s.length * 7 }) } as unknown as Canvas2D;
    const RAIL = 296;
    const bad: string[] = [];
    for (const [w, h] of [[960, 600], [1024, 700], [1280, 800], [1440, 900], [1920, 1080], [2560, 1080], [3440, 1440], [960, 1200]] as const) {
      for (const rail of [0, RAIL]) {
        // Less the title bar, with and without the timeline.
        for (const height of [h - 40, h - 40 - 56]) {
          const width = w - rail;
          const cam = homeCamera(width, height);
          for (const s of [...SITES, ...ALTERNATES]) {
            const x = width / 2 + (s.x - cam.x) * cam.zoom;
            const y = height / 2 + (s.y - cam.y) * cam.zoom;
            const r = ('group' in s && s.group === 'web' ? 15 : 10) * symbolScale(cam.zoom) + 1;
            const at = `${s.x},${s.y} in ${w}x${height} rail ${rail}`;
            if (x - r < MARGIN || x + r > width - MARGIN || y - r < MARGIN || y + r > height - FOOT) bad.push(`${at}: neatline`);
            if (Math.hypot(s.x - ROSE.x, s.y - ROSE.y) * cam.zoom < ROSE.r * cam.zoom + 18 + r) bad.push(`${at}: rose`);
            const i = SITES.findIndex((o) => o === s);
            const group = SITES[i]?.group;
            if (!group) continue;
            const one = { ...airport('project:q', group === 'isle' ? 'mcp' : group === 'web' || group === 'disk' ? group : 'project', 1), name: 'harbour-lights-api' };
            for (const l of layoutAirportLabels(ruler, cam.zoom, [one], () => fieldFor('project:q', i), PLAIN)) {
              if (!l.nameBox) bad.push(`${at}: no name`);
              for (const b of [l.codeBox, l.nameBox ?? l.codeBox]) {
                const bx = width / 2 - cam.x * cam.zoom + b.x;
                const by = height / 2 - cam.y * cam.zoom + b.y;
                if (bx < MARGIN || by < MARGIN || bx + b.w > width - MARGIN || by + b.h > height - FOOT) bad.push(`${at}: name`);
              }
            }
          }
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('takes a data block round its aircraft, never across it', () => {
    const [w, h, r] = [62, 42, 14];
    for (let from = 0; from < 24; from++) for (let to = 0; to < 24; to++) {
      const a = spotOffset(from, r, w, h);
      const b = spotOffset(to, r, w, h);
      for (let f = 0; f <= 1; f += 0.05) {
        const p = swing(a, b, f, r * 0.8, w, h);
        const inside = p.x < r * 0.45 && p.x + w > -r * 0.45 && p.y < r * 0.45 && p.y + h > -r * 0.45;
        expect(inside, `${from} to ${to} at ${f.toFixed(2)}`).toBe(false);
      }
    }
  });

  it('never shows past the drawn world, and keeps its scale when the panel opens', () => {
    for (const [w, h] of [[960, 504], [960, 1100], [1100, 640], [1280, 704], [1920, 984], [2560, 984], [3440, 1344]] as const) {
      for (const left of [0, 296]) for (const right of [0, 344]) for (const top of [0, 20, 52]) {
        const inset = { left, right, top, bottom: 0 };
        const at = `${w}x${h} ${left} ${right} ${top}`;
        const cams = [homeWithin(w, h, inset)];
        expect(cams[0]!.zoom, at).toBeCloseTo(homeWithin(w, h, { ...inset, right: 0 }).zoom, 9);
        for (const x of [-9000, -60, 700, 1660, 9000]) for (const y of [-9000, -40, 500, 1040, 9000]) for (const zoom of [0.01, 0.4, 1, 5]) {
          cams.push(clampCamera({ x, y, zoom }, w, h, inset));
        }
        for (const camera of cams) {
          const v = viewOf({ width: w, height: h, dpr: 1, camera, inset } as Parameters<typeof viewOf>[0]);
          expect(v.left, at).toBeGreaterThanOrEqual(v.ox + WORLD.x0 * v.zoom - 1e-6);
          expect(v.right, at).toBeLessThanOrEqual(v.ox + WORLD.x1 * v.zoom + 1e-6);
          expect(v.top, at).toBeGreaterThanOrEqual(v.oy + WORLD.y0 * v.zoom - 1e-6);
          expect(v.bottom, at).toBeLessThanOrEqual(v.oy + WORLD.y1 * v.zoom + 1e-6);
          // Paper shows only where the world is truly too small for the window.
          if (h / camera.zoom < WORLD.y1 - WORLD.y0) expect(v.top, at).toBeCloseTo(top + MARGIN, 6);
        }
        for (const s of SITES) {
          const c = homeWithin(w, h, inset, s);
          const x = w / 2 + (s.x - c.x) * c.zoom;
          expect(x, `${at} ${s.x},${s.y}`).toBeGreaterThan(left + MARGIN + 8);
          expect(x, `${at} ${s.x},${s.y}`).toBeLessThan(w - right - MARGIN - 8);
          expect(bringClear(c, s, w, h, inset).x).toBeCloseTo(c.x, 6);
        }
      }
    }
  });
});
