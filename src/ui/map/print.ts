/** Everything on the chart that never changes: sea, land, relief, grid, rose. */

import { GRID, ROSE, WATER_NAMES, geography, type WaterName } from '../../core/chart';
import type { Canvas2D } from './api';
import { textWidth, type Box, type Occupied } from './labels';
import { italic, sans, type Palette } from './palette';
import type { View } from './view';

interface Prepared {
  tolerance: number;
  shallow: Path2D;
  middle: Path2D;
  deep: Path2D;
  coast: Path2D;
  upland: Path2D;
}

let prepared: { levels: Prepared[]; hachures: Path2D } | null = null;

function toPath(loops: Float32Array[], curved: boolean): Path2D {
  const p = new Path2D();
  for (const l of loops) {
    if (curved) {
      // Round each corner through the middles of its sides.
      const n = l.length;
      p.moveTo((l[n - 2]! + l[0]!) / 2, (l[n - 1]! + l[1]!) / 2);
      for (let i = 0; i < n; i += 2) {
        const j = (i + 2) % n;
        p.quadraticCurveTo(l[i]!, l[i + 1]!, (l[i]! + l[j]!) / 2, (l[i + 1]! + l[j + 1]!) / 2);
      }
      p.closePath();
      continue;
    }
    p.moveTo(l[0]!, l[1]!);
    for (let i = 2; i < l.length; i += 2) p.lineTo(l[i]!, l[i + 1]!);
    p.closePath();
  }
  return p;
}

function prepare(): NonNullable<typeof prepared> {
  if (prepared) return prepared;
  const g = geography();
  const hachures = new Path2D();
  for (let i = 0; i < g.hachures.length; i += 4) {
    hachures.moveTo(g.hachures[i]!, g.hachures[i + 1]!);
    hachures.lineTo(g.hachures[i + 2]!, g.hachures[i + 3]!);
  }
  prepared = {
    hachures,
    levels: g.levels.map(({ tolerance, shapes }, i) => ({
      tolerance,
      shallow: toPath(shapes.shallow, i > 0),
      middle: toPath(shapes.middle, i > 0),
      deep: toPath(shapes.deep, i > 0),
      coast: toPath(shapes.coast, i > 0),
      upland: toPath(shapes.upland, i > 0),
    })),
  };
  return prepared;
}

/** Degrees between graticule lines, and between ticks, for a zoom. */
export function graticule(zoom: number): { step: number; tick: number } {
  const steps: Array<[number, number]> = [
    [2, 1 / 3], [1, 1 / 6], [0.5, 1 / 12], [0.25, 1 / 20], [1 / 6, 1 / 60], [1 / 12, 1 / 60],
  ];
  for (let i = steps.length - 1; i >= 0; i--) {
    const [step, tick] = steps[i]!;
    if (step * 128 * zoom >= 88) return { step, tick };
  }
  return { step: 2, tick: 1 / 3 };
}

export function drawPrint(ctx: Canvas2D, v: View, c: Palette): void {
  const { levels, hachures } = prepare();
  const z = v.zoom;
  const level = levels.find((l) => l.tolerance * z <= 0.45) ?? levels[levels.length - 1]!;

  ctx.fillStyle = c.sea0;
  ctx.fillRect(0, 0, v.width, v.height);

  ctx.save();
  ctx.translate(v.ox, v.oy);
  ctx.scale(z, z);
  ctx.lineJoin = 'round';

  // The middle contour bounds the shelf; everything shoreward of it is a step lighter.
  ctx.fillStyle = c.sea1;
  ctx.fill(level.middle, 'evenodd');
  ctx.fillStyle = c.sea2;
  ctx.fill(level.shallow, 'evenodd');
  ctx.strokeStyle = c.faint;
  ctx.lineWidth = 0.75 / z;
  ctx.globalAlpha = 0.7;
  ctx.stroke(level.middle);
  ctx.globalAlpha = 0.42;
  ctx.stroke(level.deep);
  ctx.globalAlpha = 1;

  ctx.fillStyle = c.land0;
  ctx.fill(level.coast, 'evenodd');
  ctx.fillStyle = c.land1;
  ctx.fill(level.upland, 'evenodd');
  ctx.strokeStyle = c.faint;
  ctx.lineWidth = Math.min(1.1, 0.7 + z * 0.12) / z;
  ctx.globalAlpha = 0.85;
  ctx.stroke(hachures);
  ctx.globalAlpha = 1;
  ctx.restore();

  drawGrid(ctx, v, c);

  ctx.save();
  ctx.translate(v.ox, v.oy);
  ctx.scale(z, z);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = c.line;
  // Rivers widen towards the sea and stop at the shore.
  ctx.save();
  ctx.clip(level.coast, 'evenodd');
  for (const r of geography().rivers) {
    const n = r.length / 2;
    ctx.globalAlpha = 0.55;
    for (let part = 0; part < 3; part++) {
      const a = Math.floor((n * part) / 3);
      const b = Math.min(n - 1, Math.floor((n * (part + 1)) / 3));
      ctx.lineWidth = [1.5, 1.1, 0.75][part]! / z;
      ctx.beginPath();
      ctx.moveTo(r[a * 2]!, r[a * 2 + 1]!);
      for (let i = a + 1; i <= b; i++) ctx.lineTo(r[i * 2]!, r[i * 2 + 1]!);
      ctx.stroke();
    }
  }
  ctx.restore();
  ctx.lineWidth = Math.min(1.6, 1 + z * 0.2) / z;
  ctx.stroke(level.coast);
  ctx.restore();

  drawRose(ctx, v, c);
}

function drawGrid(ctx: Canvas2D, v: View, c: Palette): void {
  const { step } = graticule(v.zoom);
  ctx.strokeStyle = c.faint;
  ctx.globalAlpha = 0.5;
  ctx.lineWidth = 0.75;
  ctx.beginPath();
  const lon0 = Math.ceil(GRID.lonAt(-v.ox / v.zoom) / step);
  const lon1 = Math.floor(GRID.lonAt((v.width - v.ox) / v.zoom) / step);
  for (let i = lon0; i <= lon1; i++) {
    const x = v.ox + GRID.xOf(i * step) * v.zoom;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, v.height);
  }
  const lat0 = Math.ceil(GRID.latAt((v.height - v.oy) / v.zoom) / step);
  const lat1 = Math.floor(GRID.latAt(-v.oy / v.zoom) / step);
  for (let i = lat0; i <= lat1; i++) {
    const y = v.oy + GRID.yOf(i * step) * v.zoom;
    ctx.moveTo(0, y);
    ctx.lineTo(v.width, y);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
}

/** A compass rose: true ring outside, magnetic ring inside, a plain needle. */
function drawRose(ctx: Canvas2D, v: View, c: Palette): void {
  const x = v.ox + ROSE.x * v.zoom;
  const y = v.oy + ROSE.y * v.zoom;
  const r = ROSE.r * v.zoom;
  if (x + r < 0 || y + r < 0 || x - r > v.width || y - r > v.height || r < 26) return;
  const variation = (-11 * Math.PI) / 180;

  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = c.line;
  ctx.fillStyle = c.line;
  ctx.lineWidth = 0.75;
  ctx.globalAlpha = 0.62;

  const ring = (radius: number, turn: number, every: number) => {
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    for (let d = 0; d < 360; d += every) {
      const a = (d * Math.PI) / 180 + turn - Math.PI / 2;
      const len = d % 30 === 0 ? 0.1 : d % 10 === 0 ? 0.07 : 0.035;
      ctx.moveTo(Math.cos(a) * radius, Math.sin(a) * radius);
      ctx.lineTo(Math.cos(a) * (radius - r * len), Math.sin(a) * (radius - r * len));
    }
    ctx.stroke();
  };
  ring(r, 0, r > 90 ? 2 : r > 44 ? 5 : 10);
  ring(r * 0.68, variation, r > 90 ? 5 : 10);

  // Eight points, each half filled, the cardinals longer.
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4 - Math.PI / 2;
    const long = i % 2 === 0;
    const tip = r * (long ? 0.54 : 0.3);
    const waist = r * (long ? 0.075 : 0.055);
    const side = (s: number) => [Math.cos(a + (s * Math.PI) / 4) * waist, Math.sin(a + (s * Math.PI) / 4) * waist] as const;
    const [lx, ly] = side(-1);
    const [rx, ry] = side(1);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(lx, ly);
    ctx.lineTo(Math.cos(a) * tip, Math.sin(a) * tip);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(rx, ry);
    ctx.lineTo(Math.cos(a) * tip, Math.sin(a) * tip);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // North, marked on the outer ring with a simple arrowhead.
  ctx.globalAlpha = 0.9;
  ctx.beginPath();
  ctx.moveTo(0, -r - 11);
  ctx.lineTo(4, -r - 2);
  ctx.lineTo(-4, -r - 2);
  ctx.closePath();
  ctx.fill();
  if (r > 62) {
    ctx.font = sans(11);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.globalAlpha = 0.75;
    for (let d = 0; d < 360; d += 30) {
      if (d === 0) continue;
      const a = (d * Math.PI) / 180;
      ctx.save();
      ctx.rotate(a);
      ctx.fillText(String(d).padStart(3, '0'), 0, -r - 9);
      ctx.restore();
    }
  }
  if (r > 130) {
    ctx.font = italic(11);
    ctx.textAlign = 'center';
    ctx.fillText('Var 11°W', 0, r * 0.61);
  }
  ctx.restore();
}

// ---------------------------------------------------------------- lettering --

interface LaidName {
  marks: Array<{ ch: string; x: number; y: number; a: number }>;
  boxes: Box[];
}

const laid = new Map<string, LaidName>();

/** Where each letter of a water name goes, in CSS px from the chart origin. */
function layoutWaterName(ctx: Canvas2D, zoom: number, n: WaterName): LaidName {
  const key = `${n.text}|${zoom}`;
  const known = laid.get(key);
  if (known) return known;
  const font = italic(n.size);
  const letters = [...n.text];
  const advance = letters.map((ch) => textWidth(ctx, font, ch) + n.spread);
  const total = advance.reduce((a, b) => a + b, 0) - n.spread;
  const tilt = (n.tilt * Math.PI) / 180;
  const bend = (n.bend * Math.PI) / 180;

  // Walk the baseline, bending evenly from one end to the other.
  let angle = tilt - bend / 2;
  let px = 0;
  let py = 0;
  const marks = letters.map((ch, i) => {
    const w = advance[i]!;
    angle += (bend * w) / total / 2;
    const mark = { ch, x: px, y: py, a: angle };
    px += Math.cos(angle) * w;
    py += Math.sin(angle) * w;
    angle += (bend * w) / total / 2;
    return mark;
  });
  const ox = n.x * zoom - px / 2;
  const oy = n.y * zoom - py / 2;
  for (const m of marks) {
    m.x += ox;
    m.y += oy;
  }
  const h = n.size * 0.62;
  const boxes = marks.map((m, i) => ({
    x: m.x + (Math.cos(m.a) * advance[i]!) / 2 - h,
    y: m.y + (Math.sin(m.a) * advance[i]!) / 2 - h,
    w: h * 2,
    h: h * 2,
  }));
  if (laid.size > 200) laid.clear();
  const out = { marks, boxes };
  laid.set(key, out);
  return out;
}

/** The ground water names take up at a zoom, for data blocks to keep off. Relative to the chart origin. */
export function waterNameBoxes(ctx: Canvas2D, zoom: number): Box[] {
  const out: Box[] = [];
  for (const n of WATER_NAMES) {
    if (zoom < n.from) continue;
    const { boxes } = layoutWaterName(ctx, zoom, n);
    // Two letters at a time is close enough and half the work.
    for (let i = 0; i < boxes.length; i += 2) {
      const a = boxes[i]!;
      const b = boxes[Math.min(i + 1, boxes.length - 1)]!;
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      out.push({ x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y });
    }
  }
  return out;
}

/** The same for the soundings printed from afar. */
export function soundingBoxes(zoom: number): Box[] {
  if (zoom >= 1.25) return [];
  return geography().soundings.filter((s) => s.rank === 0).map((s) => ({ x: s.x * zoom - 11, y: s.y * zoom - 7, w: 22, h: 14 }));
}

function drawWaterName(ctx: Canvas2D, v: View, n: WaterName, taken: Occupied): void {
  const { marks, boxes } = layoutWaterName(ctx, v.zoom, n);
  const here = boxes.map((b) => ({ ...b, x: b.x + v.ox, y: b.y + v.oy }));
  if (!here.some((b) => b.x < v.width && b.x + b.w > 0 && b.y < v.height && b.y + b.h > 0)) return;
  if (!here.every((b) => taken.free(b, 2))) return;
  for (const b of here) taken.add(b);

  ctx.font = italic(n.size);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (const m of marks) {
    ctx.save();
    ctx.translate(v.ox + m.x, v.oy + m.y);
    ctx.rotate(m.a);
    ctx.fillText(m.ch, 0, 0);
    ctx.restore();
  }
}

/** Water names, then heights, then soundings, each only where there is room. */
export function drawLettering(ctx: Canvas2D, v: View, c: Palette, taken: Occupied): void {
  const rose = ROSE.r * v.zoom + 18;
  taken.add({ x: v.ox + ROSE.x * v.zoom - rose, y: v.oy + ROSE.y * v.zoom - rose, w: rose * 2, h: rose * 2 });

  ctx.fillStyle = c.line;
  for (const n of WATER_NAMES) if (v.zoom >= n.from) drawWaterName(ctx, v, n, taken);

  ctx.font = italic(11);
  ctx.textBaseline = 'middle';
  if (v.zoom > 0.9) {
    ctx.textAlign = 'left';
    ctx.globalAlpha = 0.8;
    for (const p of geography().peaks) {
      const x = v.ox + p.x * v.zoom;
      const y = v.oy + p.y * v.zoom;
      if (x < 0 || y < 0 || x > v.width || y > v.height) continue;
      if (!taken.claim({ x: x - 4, y: y - 7, w: 40, h: 14 }, 3)) continue;
      ctx.beginPath();
      ctx.moveTo(x, y - 3);
      ctx.lineTo(x + 3, y + 2.5);
      ctx.lineTo(x - 3, y + 2.5);
      ctx.closePath();
      ctx.fill();
      ctx.fillText(String(p.height), x + 6, y);
    }
  }

  ctx.textAlign = 'center';
  ctx.globalAlpha = 0.52;
  const most = v.zoom < 0.62 ? 0 : v.zoom < 1.25 ? 1 : v.zoom < 2.1 ? 2 : 3;
  for (const s of geography().soundings) {
    if (s.rank > most) break;
    const x = v.ox + s.x * v.zoom;
    const y = v.oy + s.y * v.zoom;
    if (x < 0 || y < 0 || x > v.width || y > v.height) continue;
    const text = String(s.depth);
    if (taken.claim({ x: x - 10, y: y - 7, w: 20, h: 14 }, 6)) ctx.fillText(text, x, y);
  }
  ctx.globalAlpha = 1;
}
