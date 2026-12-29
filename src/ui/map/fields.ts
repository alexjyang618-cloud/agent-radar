/** Airports, their waypoints and airways, and all of their labels. */

import { ALTERNATES, geography, SITES, standAt, waypointAt, type Field } from '../../core/chart';
import type { Naming } from '../../core/names';
import type { Airport } from '../../core/world';
import type { Canvas2D } from './api';
import { Occupied, textWidth, type Box } from './labels';
import { italic, mono, sans, type Palette } from './palette';
import { SHEET, symbolScale, type View } from './view';

export interface FieldsInput {
  airports: readonly Airport[];
  field(id: string): Field;
  /** Sites in use, so the empty ones can be marked. */
  usedSites: ReadonlySet<number>;
  naming: Naming;
  /** Where codes and names will be printed, for other lettering to keep off. They are drawn with the traffic. */
  labels: readonly AirportLabel[];
  closed: boolean;
}

const HALF_TURN = Math.PI * 2;

function symbol(ctx: Canvas2D, c: Palette, a: Airport, f: Field, x: number, y: number, k: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.lineWidth = 1.25;
  ctx.strokeStyle = c.ivory1;
  ctx.fillStyle = c.ivory1;
  const bar = (angle: number, half: number, wide: number, shift = 0) => {
    ctx.save();
    ctx.rotate(angle);
    ctx.fillRect(-half, shift - wide / 2, half * 2, wide);
    ctx.restore();
  };
  // Knock the chart out behind the symbol so the coast does not run through it.
  const knock = (r: number) => {
    const ink = ctx.fillStyle;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, HALF_TURN);
    ctx.fillStyle = c.land0;
    ctx.fill();
    ctx.fillStyle = ink;
  };
  switch (a.kind) {
    case 'project': {
      knock(6 * k);
      ctx.beginPath();
      ctx.arc(0, 0, 6 * k, 0, HALF_TURN);
      ctx.stroke();
      bar(f.runway, 10.5 * k, 2.6 * k);
      break;
    }
    case 'web': {
      knock(11 * k);
      ctx.beginPath();
      ctx.arc(0, 0, 11 * k, 0, HALF_TURN);
      ctx.stroke();
      bar(f.runway, 15.5 * k, 2.6 * k, -3.2 * k);
      bar(f.runway, 15.5 * k, 2.6 * k, 3.2 * k);
      bar(f.runway + 1.15, 10 * k, 2 * k);
      break;
    }
    case 'mcp': {
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const t = (i * Math.PI) / 3;
        ctx.lineTo(Math.cos(t) * 8 * k, Math.sin(t) * 8 * k);
      }
      ctx.closePath();
      ctx.fillStyle = c.land0;
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 1.7 * k, 0, HALF_TURN);
      ctx.fillStyle = c.ivory1;
      ctx.fill();
      break;
    }
    case 'disk': {
      const r = 6 * k;
      ctx.fillStyle = c.land0;
      ctx.fillRect(-r, -r, r * 2, r * 2);
      ctx.strokeRect(-r, -r, r * 2, r * 2);
      ctx.fillStyle = c.ivory1;
      ctx.beginPath();
      ctx.arc(0, 0, 1.7 * k, 0, HALF_TURN);
      ctx.fill();
      break;
    }
  }
  ctx.restore();
}

/** Lettering with the chart cleared from behind it, so lines never run through a name. */
export function print(ctx: Canvas2D, v: View, c: Palette, text: string, x: number, y: number): void {
  const ground = geography().landAt((x + 14 - v.ox) / v.zoom, (y - 4 - v.oy) / v.zoom);
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3;
  ctx.strokeStyle = ground > 0 ? c.land0 : ground > -14 ? c.sea2 : c.sea1;
  ctx.strokeText(text, x, y);
  ctx.fillText(text, x, y);
}

const extent = (a: Airport): number => (a.kind === 'web' ? 15 : a.kind === 'project' ? 10 : 8);

/** An airport's code and name, each at its own strength. */
export function drawLabel(ctx: Canvas2D, v: View, c: Palette, l: AirportLabel, code: number, name: number): void {
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.font = CODE;
  ctx.fillStyle = c.ivory1;
  ctx.globalAlpha = code;
  if (code > 0) print(ctx, v, c, l.code, v.ox + l.codeBox.x, v.oy + l.codeBox.y + 12);
  ctx.globalAlpha = name;
  if (!l.nameBox || name <= 0) return;
  ctx.font = NAME;
  ctx.fillStyle = c.ivory1;
  print(ctx, v, c, l.name, v.ox + l.nameBox.x, v.oy + l.nameBox.y + 11);
}

export function drawFields(ctx: Canvas2D, v: View, c: Palette, input: FieldsInput, taken: Occupied): void {
  const { naming, airports } = input;
  const k = symbolScale(v.zoom);
  const z = v.zoom;
  const X = (x: number) => v.ox + x * z;
  const Y = (y: number) => v.oy + y * z;
  const shown = airports
    .map((a) => ({ a, f: input.field(a.id) }))
    .filter(({ f }) => X(f.x) > -140 * z && X(f.x) < v.width + 140 * z && Y(f.y) > -140 * z && Y(f.y) < v.height + 140 * z);

  // Unused fields and strips: a small open mark, no name.
  ctx.strokeStyle = c.line;
  ctx.lineWidth = 1;
  ctx.globalAlpha = 0.42;
  ctx.beginPath();
  SITES.forEach((s, i) => {
    if (s.group !== 'main' || input.usedSites.has(i)) return;
    ctx.moveTo(X(s.x) + 2.2 * k, Y(s.y));
    ctx.arc(X(s.x), Y(s.y), 2.2 * k, 0, HALF_TURN);
  });
  for (const p of ALTERNATES) {
    ctx.moveTo(X(p.x) + 2.6 * k, Y(p.y));
    ctx.arc(X(p.x), Y(p.y), 2.6 * k, 0, HALF_TURN);
    ctx.moveTo(X(p.x) - 5 * k, Y(p.y) + 1.8 * k);
    ctx.lineTo(X(p.x) + 5 * k, Y(p.y) - 1.8 * k);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Airways first, so that every symbol sits on top of them.
  ctx.strokeStyle = c.line;
  ctx.lineWidth = 0.75;
  ctx.globalAlpha = 0.6;
  ctx.beginPath();
  for (const { a, f } of shown) {
    a.areas.forEach((_, i) => {
      const w = waypointAt(a.id, f, i);
      const dx = (w.x - f.x) * z;
      const dy = (w.y - f.y) * z;
      const d = Math.sqrt(dx * dx + dy * dy);
      const from = 13 * k;
      const to = d - 6 * k;
      if (to <= from) return;
      ctx.moveTo(X(f.x) + (dx / d) * from, Y(f.y) + (dy / d) * from);
      ctx.lineTo(X(f.x) + (dx / d) * to, Y(f.y) + (dy / d) * to);
    });
  }
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Waypoint marks.
  ctx.strokeStyle = c.line;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (const { a, f } of shown) {
    a.areas.forEach((_, i) => {
      const w = waypointAt(a.id, f, i);
      const r = 3.6 * k;
      const x = X(w.x);
      const y = Y(w.y);
      ctx.moveTo(x, y - r);
      ctx.lineTo(x + r * 0.92, y + r * 0.62);
      ctx.lineTo(x - r * 0.92, y + r * 0.62);
      ctx.closePath();
      taken.add({ x: x - r - 1, y: y - r - 1, w: r * 2 + 2, h: r * 2 });
    });
  }
  ctx.stroke();

  for (const { a, f } of shown) {
    symbol(ctx, c, a, f, X(f.x), Y(f.y), k);
    for (const b of footprint(a, f, z)) taken.add({ ...b, x: v.ox + b.x, y: v.oy + b.y });
  }

  if (input.closed) {
    ctx.strokeStyle = c.ivory0;
    ctx.lineWidth = 1.75;
    ctx.beginPath();
    for (const { a, f } of shown) {
      if (a.kind !== 'project') continue;
      const r = 10 * k;
      ctx.moveTo(X(f.x) - r, Y(f.y) - r);
      ctx.lineTo(X(f.x) + r, Y(f.y) + r);
      ctx.moveTo(X(f.x) + r, Y(f.y) - r);
      ctx.lineTo(X(f.x) - r, Y(f.y) + r);
    }
    ctx.stroke();
  }

  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  for (const l of input.labels) {
    taken.add({ ...l.codeBox, x: v.ox + l.codeBox.x, y: v.oy + l.codeBox.y });
    if (l.nameBox) taken.add({ ...l.nameBox, x: v.ox + l.nameBox.x, y: v.oy + l.nameBox.y });
  }
  if (z >= 0.86) drawWaypointLabels(ctx, v, c, shown, naming, taken, k);
}

export interface AirportLabel {
  code: string;
  name: string;
  /** Relative to the chart origin, in CSS px at the zoom asked for. */
  codeBox: Box;
  /** Absent when there is no room for the name. */
  nameBox: Box | null;
}

const CODE = mono(14, true);
const NAME = sans(12);

/** The apron and symbol of an airport, which lettering keeps clear of. */
function footprint(a: Airport, f: Field, zoom: number): Box[] {
  const k = symbolScale(zoom);
  const r = extent(a) * k;
  const out: Box[] = [{ x: f.x * zoom - r, y: f.y * zoom - r, w: r * 2, h: r * 2 }];
  if (a.kind === 'project') {
    const p = standAt(f, 1);
    const q = standAt(f, 2);
    out.push({
      x: Math.min(p.x, q.x) * zoom - 8,
      y: Math.min(p.y, q.y) * zoom - 8,
      w: Math.abs(p.x - q.x) * zoom + 16,
      h: Math.abs(p.y - q.y) * zoom + 16,
    });
  }
  return out;
}

/**
 * Where every airport's code and name go at a zoom. It takes no account of
 * what part of the chart is in view, so labels do not shuffle while panning,
 * and data blocks can ask for it to keep out of the way.
 */
export function layoutAirportLabels(ctx: Canvas2D, zoom: number, airports: readonly Airport[], field: (id: string) => Field, naming: Naming, avoid: readonly Box[] = []): AirportLabel[] {
  const k = symbolScale(zoom);
  const taken = new Occupied();
  for (const b of avoid) taken.add(b);
  const all = airports.map((a) => ({ a, f: field(a.id) }));
  for (const { a, f } of all) for (const b of footprint(a, f, zoom)) taken.add(b);
  const placed = all.map(({ a, f }) => {
    const x = f.x * zoom;
    const y = f.y * zoom;
    const code = naming.code(a);
    const name = naming.name(a);
    const cw = textWidth(ctx, CODE, code);
    const nw = textWidth(ctx, NAME, name);
    const r = (extent(a) + 5) * k;
    const both = Math.max(cw, nw);
    // Right, left, above, below, then the right-hand corners.
    const spots = [
      { x: x + r, y: y - 9, align: 0 },
      { x: x - r - cw, y: y - 9, align: 1 },
      { x: x - cw / 2, y: y - r - 30, align: 0.5 },
      { x: x - cw / 2, y: y + r - 2, align: 0.5 },
      { x: x + r * 0.8, y: y - r - 22, align: 0 },
      { x: x + r * 0.8, y: y + r * 0.6, align: 0 },
    ];
    // Traffic and stands are planned round the side the field says.
    if (f.side < 0) [spots[0], spots[1]] = [spots[1]!, spots[0]!];
    type Spot = (typeof spots)[number];
    const onSheet = (s: Spot): boolean => {
      const left = s.x + (cw - both) * s.align;
      return left > SHEET.x0 * zoom + 4 && left + both < SHEET.x1 * zoom - 4 && s.y > SHEET.y0 * zoom && s.y + 30 < SHEET.y1 * zoom;
    };
    const codeBox = (s: Spot): Box => ({ x: s.x, y: s.y, w: cw, h: 15 });
    const nameBox = (s: Spot): Box => ({ x: s.x + (cw - nw) * s.align, y: s.y + 16, w: nw, h: 14 });
    // Without its name under it, a code above the symbol comes down to meet it.
    const alone = spots.map((s, i) => (i === 2 ? { ...s, y: s.y + 15 } : i === 4 ? { ...s, y: s.y + 11 } : s));
    const roomy = spots.find((s) => onSheet(s) && taken.free({ x: s.x + (cw - both) * s.align, y: s.y, w: both, h: 30 }, 2));
    const spot = roomy ?? alone.find((s) => onSheet(s) && taken.free(codeBox(s), 1)) ?? spots.find(onSheet) ?? spots[0]!;
    taken.add(codeBox(spot));
    return { code, name, codeBox: codeBox(spot), nameBox: nameBox(spot) };
  });
  return placed.map((p) => ({ ...p, nameBox: taken.claim(p.nameBox, 1) ? p.nameBox : null }));
}

function drawWaypointLabels(ctx: Canvas2D, v: View, c: Palette, shown: Array<{ a: Airport; f: Field }>, naming: Naming, taken: Occupied, k: number): void {
  const font = italic(11);
  ctx.fillStyle = c.line;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  for (const { a, f } of shown) {
    a.areas.forEach((area, i) => {
      const w = waypointAt(a.id, f, i);
      const text = naming.area(a, area.name);
      const tw = textWidth(ctx, font, text);
      const x = v.ox + w.x * v.zoom;
      const y = v.oy + w.y * v.zoom;
      const gap = 7 * k;
      const right = { x: x + gap, y: y - 7, w: tw, h: 14 };
      const left = { x: x - gap - tw, y: y - 7, w: tw, h: 14 };
      const under = { x: x - tw / 2, y: y + gap - 2, w: tw, h: 14 };
      const over = { x: x - tw / 2, y: y - gap - 14, w: tw, h: 14 };
      const order = w.x >= f.x ? [right, under, over, left] : [left, under, over, right];
      const spot = order.find((b) => taken.free(b, 2));
      if (!spot) return;
      taken.add(spot);
      ctx.font = font;
      print(ctx, v, c, text, spot.x, spot.y + 7);
    });
  }
}
