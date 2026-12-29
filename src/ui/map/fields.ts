/** Airports, their waypoints and airways, and all of their labels. */

import { ALTERNATES, SITES, standAt, waypointAt, type Field } from '../../core/chart';
import type { Naming } from '../../core/names';
import type { Airport } from '../../core/world';
import type { Canvas2D } from './api';
import { Occupied, textWidth, type Box } from './labels';
import { italic, mono, sans, type Palette } from './palette';
import { symbolScale, type View } from './view';

export interface FieldsInput {
  airports: readonly Airport[];
  field(id: string): Field;
  /** Sites in use, so the empty ones can be marked. */
  usedSites: ReadonlySet<number>;
  naming: Naming;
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

const extent = (a: Airport): number => (a.kind === 'web' ? 15 : a.kind === 'project' ? 10 : 8);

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
  ctx.globalAlpha = 0.6;
  ctx.beginPath();
  SITES.forEach((s, i) => {
    if (s.group !== 'main' || input.usedSites.has(i)) return;
    ctx.moveTo(X(s.x) + 2.2 * k, Y(s.y));
    ctx.arc(X(s.x), Y(s.y), 2.2 * k, 0, HALF_TURN);
  });
  for (const p of ALTERNATES) {
    ctx.moveTo(X(p.x) - 4 * k, Y(p.y) + 1.5 * k);
    ctx.lineTo(X(p.x) + 4 * k, Y(p.y) - 1.5 * k);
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
    const r = extent(a) * k;
    taken.add({ x: X(f.x) - r, y: Y(f.y) - r, w: r * 2, h: r * 2 });
    if (a.kind === 'project') {
      // Keep lettering off the apron.
      const p = standAt(f, 0);
      const q = standAt(f, 4);
      const [x0, x1] = [Math.min(X(p.x), X(q.x)), Math.max(X(p.x), X(q.x))];
      const [y0, y1] = [Math.min(Y(p.y), Y(q.y)), Math.max(Y(p.y), Y(q.y))];
      taken.add({ x: x0 - 8, y: y0 - 8, w: x1 - x0 + 16, h: y1 - y0 + 16 });
    }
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

  drawAirportLabels(ctx, v, c, shown, naming, taken, k);
  if (z >= 0.86) drawWaypointLabels(ctx, v, c, shown, naming, taken, k);
}

function drawAirportLabels(ctx: Canvas2D, v: View, c: Palette, shown: Array<{ a: Airport; f: Field }>, naming: Naming, taken: Occupied, k: number): void {
  const codeFont = mono(14, true);
  const nameFont = sans(12);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  // Codes for every airport before any name.
  const placed = shown.map(({ a, f }) => {
    const x = v.ox + f.x * v.zoom;
    const y = v.oy + f.y * v.zoom;
    const code = naming.code(a);
    const name = naming.name(a);
    const cw = textWidth(ctx, codeFont, code);
    const nw = textWidth(ctx, nameFont, name);
    const r = (extent(a) + 5) * k;
    const both = Math.max(cw, nw);
    // Right, left, above, below. Prefer a side with room for the name as well.
    const spots: Array<{ x: number; y: number; align: number }> = [
      { x: x + r, y: y - 9, align: 0 },
      { x: x - r - cw, y: y - 9, align: 1 },
      { x: x - cw / 2, y: y - r - 30, align: 0.5 },
      { x: x - cw / 2, y: y + r - 2, align: 0.5 },
      { x: x + r * 0.8, y: y - r - 22, align: 0 },
      { x: x + r * 0.8, y: y + r * 0.6, align: 0 },
    ];
    const codeBox = (s: { x: number; y: number }): Box => ({ x: s.x, y: s.y, w: cw, h: 15 });
    const nameBox = (s: { x: number; y: number; align: number }): Box => ({ x: s.x + (cw - nw) * s.align, y: s.y + 16, w: nw, h: 14 });
    const roomy = spots.find((s) => taken.free({ ...nameBox(s), x: s.x + (cw - both) * s.align, y: s.y, w: both, h: 30 }, 2));
    const spot = roomy ?? spots.find((s) => taken.free(codeBox(s), 1)) ?? spots[0]!;
    taken.add(codeBox(spot));
    ctx.font = codeFont;
    ctx.fillStyle = c.ivory1;
    ctx.fillText(code, spot.x, spot.y + 12);
    return { name, box: nameBox(spot) };
  });
  ctx.font = nameFont;
  ctx.fillStyle = c.ivory2;
  for (const p of placed) if (taken.claim(p.box, 1)) ctx.fillText(p.name, p.box.x, p.box.y + 11);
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
      ctx.fillText(text, spot.x, spot.y + 7);
    });
  }
}
