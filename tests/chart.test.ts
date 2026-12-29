import { describe, expect, it } from 'vitest';
import { ALTERNATES, assignSites, geography, sitePoint, SITES, type SiteMap } from '../src/core/chart';
import type { Airport } from '../src/core/world';

const airport = (id: string, kind: Airport['kind'], firstSeen: number): Airport => ({ id, kind, name: id, code: 'AAA', firstSeen, areas: [] });

describe('chart', () => {
  it('draws the same coast every time', () => {
    const g = geography();
    let sum = 0;
    for (const l of g.levels[2]!.shapes.coast) for (const v of l) sum = (sum * 31 + Math.round(v * 100)) >>> 0;
    expect(sum).toMatchInlineSnapshot(`3988454280`);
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
});
