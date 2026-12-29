/** The paper edge: neatline, degree labels, title, scale, ground stop band. */

import { GRID } from '../../core/chart';
import { clockTime } from '../../core/words';
import type { WorldView } from '../../core/world';
import type { Canvas2D } from './api';
import { textWidth } from './labels';
import { mono, sans, type Palette } from './palette';
import { graticule } from './print';
import { FOOT, MARGIN, type View } from './view';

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
  const y1 = b + FOOT;

  ctx.fillStyle = c.ink0;
  ctx.fillRect(x0, y0, x1 - x0, MARGIN);
  ctx.fillRect(x0, b, x1 - x0, y1 - b);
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

// ---------------------------------------------------------- title and scale --

/** The largest round number of miles that fits. */
function scaleMiles(zoom: number, room: number): number {
  let best = 1;
  for (const base of [1, 2, 5, 10, 20, 50, 100, 200]) if (base * GRID.mile * zoom <= room) best = base;
  return best;
}

const TITLE = 'Varrow Coast and Outer Isles';
const REMARK = 'Invented coast. Soundings in fathoms.';

/** One line of print under the chart: its name on the left, its scale on the right. */
export function drawTitle(ctx: Canvas2D, v: View, c: Palette, demo: boolean): void {
  const y = Math.round(v.bottom) + 34;
  const small = mono(11);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  const miles = scaleMiles(v.zoom, 132);
  const w = Math.round(miles * GRID.mile * v.zoom);
  const label = `${miles} nm`;
  let right = Math.round(v.right) - Math.ceil(textWidth(ctx, small, label));
  ctx.font = small;
  ctx.fillStyle = c.ivory2;
  ctx.fillText(label, right, y + 0.5);
  right -= 8 + w;
  const parts = miles % 4 === 0 ? 4 : miles % 5 === 0 ? 5 : miles;
  ctx.strokeStyle = c.ivory2;
  ctx.lineWidth = 1;
  ctx.strokeRect(right + 0.5, y - 1.5, w - 1, 4);
  for (let i = 0; i < parts; i += 2) ctx.fillRect(right + (w * i) / parts, y - 2, w / parts, 5);
  right -= 8 + textWidth(ctx, small, '0');
  ctx.fillText('0', right, y + 0.5);

  let x = Math.round(v.left);
  const put = (font: string, ink: string, text: string) => {
    const tw = textWidth(ctx, font, text);
    if (x + tw > right - 24) return;
    ctx.font = font;
    ctx.fillStyle = ink;
    ctx.fillText(text, x, y + 0.5);
    x += tw + 16;
  };
  if (demo) put(mono(11, true), c.ivory0, 'DEMO');
  put(sans(12, true), c.ivory1, TITLE);
  put(sans(11), c.ivory2, REMARK);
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
