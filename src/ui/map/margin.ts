/** The paper edge: neatline, degree labels, title block, ground stop band. */

import { GRID } from '../../core/chart';
import { clockTime } from '../../core/words';
import type { WorldView } from '../../core/world';
import type { Canvas2D } from './api';
import { textWidth } from './labels';
import { mono, sans, type Palette } from './palette';
import { graticule } from './print';
import { MARGIN, type View } from './view';

const LADDER = 4;

function degrees(value: number, positive: string, negative: string): string {
  const total = Math.round(Math.abs(value) * 60);
  const d = Math.floor(total / 60);
  const m = total % 60;
  const side = value < 0 ? negative : positive;
  return m === 0 ? `${d}°${side}` : `${d}°${String(m).padStart(2, '0')}'`;
}

export function drawMargin(ctx: Canvas2D, v: View, c: Palette): void {
  const { left, top, right, bottom } = v;
  if (right - left < 80 || bottom - top < 80) return;
  const l = Math.round(left);
  const t = Math.round(top);
  const r = Math.round(right);
  const b = Math.round(bottom);
  const x0 = l - MARGIN;
  const y0 = t - MARGIN;
  const x1 = r + MARGIN;
  const y1 = b + MARGIN;

  ctx.fillStyle = c.ink0;
  ctx.fillRect(x0, y0, x1 - x0, MARGIN);
  ctx.fillRect(x0, b, x1 - x0, MARGIN);
  ctx.fillRect(x0, t, MARGIN, b - t);
  ctx.fillRect(r, t, MARGIN, b - t);

  const { step, tick } = graticule(v.zoom);
  const xOf = (lon: number) => v.ox + GRID.xOf(lon) * v.zoom;
  const yOf = (lat: number) => v.oy + GRID.yOf(lat) * v.zoom;

  // The ladder: alternate ticks filled, between two hairlines.
  ctx.fillStyle = c.faint;
  const i0 = Math.floor(GRID.lonAt((l - v.ox) / v.zoom) / tick);
  const i1 = Math.ceil(GRID.lonAt((r - v.ox) / v.zoom) / tick);
  for (let i = i0; i < i1; i++) {
    if (i & 1) continue;
    const a = Math.max(l, xOf(i * tick));
    const w = Math.min(r, xOf((i + 1) * tick)) - a;
    if (w <= 0) continue;
    ctx.fillRect(a, t - LADDER, w, LADDER);
    ctx.fillRect(a, b, w, LADDER);
  }
  const j0 = Math.floor(GRID.latAt((b - v.oy) / v.zoom) / tick);
  const j1 = Math.ceil(GRID.latAt((t - v.oy) / v.zoom) / tick);
  for (let j = j0; j < j1; j++) {
    if (j & 1) continue;
    const a = Math.max(t, yOf((j + 1) * tick));
    const h = Math.min(b, yOf(j * tick)) - a;
    if (h <= 0) continue;
    ctx.fillRect(l - LADDER, a, LADDER, h);
    ctx.fillRect(r, a, LADDER, h);
  }
  ctx.strokeStyle = c.line;
  ctx.lineWidth = 1;
  ctx.strokeRect(l - 0.5, t - 0.5, r - l + 1, b - t + 1);
  ctx.strokeStyle = c.faint;
  ctx.strokeRect(l - LADDER - 0.5, t - LADDER - 0.5, r - l + LADDER * 2 + 1, b - t + LADDER * 2 + 1);

  ctx.font = mono(11);
  ctx.fillStyle = c.ivory2;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const gap = LADDER + (MARGIN - LADDER) / 2;
  for (let i = Math.ceil(GRID.lonAt((l - v.ox) / v.zoom) / step); ; i++) {
    const x = xOf(i * step);
    if (x > r - 24) break;
    if (x < l + 24) continue;
    const text = degrees(i * step, 'E', 'W');
    ctx.fillText(text, x, t - gap + 0.5);
    ctx.fillText(text, x, b + gap + 0.5);
  }
  for (let j = Math.ceil(GRID.latAt((b - v.oy) / v.zoom) / step); ; j++) {
    const y = yOf(j * step);
    if (y < t + 24) break;
    if (y > b - 24) continue;
    const text = degrees(j * step, 'N', 'S');
    for (const [x, turn] of [[l - gap, -1], [r + gap, 1]] as const) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate((turn * Math.PI) / 2);
      ctx.fillText(text, 0, 0.5);
      ctx.restore();
    }
  }
}

// ------------------------------------------------------------ title block --

const TITLE = { width: 276, height: 104 } as const;
/** On a small sheet only the scale is kept. */
const TITLE_SMALL = { width: 212, height: 48 } as const;

/** The largest round number of miles that fits. */
function scaleMiles(zoom: number, room: number): number {
  let best = 1;
  for (const base of [1, 2, 5, 10, 20, 50, 100, 200]) if (base * GRID.mile * zoom <= room) best = base;
  return best;
}

export function drawTitle(ctx: Canvas2D, v: View, c: Palette, demo: boolean): void {
  const roomy = v.right - v.left >= 900 && v.bottom - v.top >= 560;
  if (!demo && (v.right - v.left < 480 || v.bottom - v.top < 300)) return;
  const { width, height } = roomy ? TITLE : TITLE_SMALL;
  const x = Math.round(v.right) - width;
  const y = Math.round(v.bottom) - height;
  ctx.fillStyle = c.ink1;
  ctx.fillRect(x, y, width, height);
  ctx.strokeStyle = c.line;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x + 0.5, y + height);
  ctx.lineTo(x + 0.5, y + 0.5);
  ctx.lineTo(x + width, y + 0.5);
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  if (roomy) {
    ctx.fillStyle = c.ivory1;
    ctx.font = sans(14, true);
    ctx.fillText('Varrow Coast and Outer Isles', x + 16, y + 26);
    ctx.font = sans(11);
    ctx.fillStyle = c.ivory2;
    ctx.fillText('Invented coast. Soundings in fathoms.', x + 16, y + 44);
  }
  if (demo) {
    ctx.font = mono(11, true);
    ctx.fillStyle = c.ivory0;
    ctx.fillText('DEMO', x + width - 16 - textWidth(ctx, mono(11, true), 'DEMO'), y + height - 20);
  }

  const miles = scaleMiles(v.zoom, roomy ? 168 : 104);
  const w = miles * GRID.mile * v.zoom;
  const bx = x + 16;
  const by = y + height - 38;
  const parts = miles % 4 === 0 || miles % 10 === 0 ? (miles % 20 === 0 || miles % 4 === 0 ? 4 : 5) : miles === 5 ? 5 : miles;
  ctx.strokeStyle = c.ivory2;
  ctx.fillStyle = c.ivory2;
  ctx.strokeRect(bx + 0.5, by + 0.5, Math.round(w), 4);
  for (let i = 0; i < parts; i += 2) ctx.fillRect(bx + (w * i) / parts, by, w / parts, 5);
  ctx.font = mono(11);
  ctx.fillText('0', bx, by + 18);
  const label = `${miles} nm`;
  ctx.fillText(label, bx + Math.max(20, w - textWidth(ctx, mono(11), String(miles)) / 2), by + 18);
}

// ------------------------------------------------------------- ground stop --

export const BAND = 32;

export function drawGroundStop(ctx: Canvas2D, v: View, c: Palette, stop: NonNullable<WorldView['groundStop']>): void {
  const x = Math.round(v.left);
  const y = Math.round(v.top);
  const w = Math.round(v.right) - x;
  ctx.fillStyle = c.ink1;
  ctx.fillRect(x, y, w, BAND);
  ctx.fillStyle = c.line;
  ctx.fillRect(x, y + BAND, w, 1);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = c.ivory0;
  ctx.font = mono(14, true);
  const title = 'GROUND STOP';
  const tw = textWidth(ctx, mono(14, true), title);
  ctx.fillText(title, x + 16, y + BAND / 2 + 1);
  const since = clockTime(stop.since);
  const full =
    stop.until !== undefined
      ? `Rate limit hit at ${since}. Resets at ${clockTime(stop.until)}.`
      : `Rate limit hit at ${since}. No reset time given. Likely still on.`;
  ctx.font = sans(12);
  ctx.fillStyle = c.ivory1;
  if (tw + 48 + textWidth(ctx, sans(12), full) < w) ctx.fillText(full, x + 32 + tw, y + BAND / 2 + 1);
}
