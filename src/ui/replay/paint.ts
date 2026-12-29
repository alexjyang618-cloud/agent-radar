/**
 * Draws the time axis and the traffic above it. The timeline and the caption
 * strip of an exported clip both use it, so they always look alike.
 */

import type { Canvas2D } from '../map/api';
import type { Moment, Segment } from '../../core/timeline/segments';
import { ticksFor } from '../../core/timeline/ruler';
import type { Stretch, TrafficProfile } from '../../core/timeline/traffic';
import type { Palette } from './palette';

/** Width of one bucket of traffic: a 1px stroke and a 1px gap. */
export const BUCKET_PX = 2;

export interface TrackPaint {
  ctx: Canvas2D;
  p: Palette;
  dpr: number;
  /** Horizontal extent of the axis. */
  x0: number;
  x1: number;
  from: number;
  to: number;
  /** Top and bottom of the traffic drawing. */
  top: number;
  base: number;
  /** Baseline of the tick labels. */
  labelY: number;
  /** Loaded history starts here; nothing is claimed about earlier. */
  since: number;
  now: number;
  traffic: TrafficProfile;
  stops: readonly Stretch[];
  /** A stretch of the label row already in use, so no tick label is half hidden behind it. */
  taken?: ReadonlyArray<{ x0: number; x1: number }>;
  /** Diversions already marked elsewhere, such as in the selected flight's own lane. */
  marked?: ReadonlySet<number>;
}

/** Whole device pixels, so hairlines stay crisp at any display scale. */
export const snap = (x: number, dpr: number): number => Math.round(x * dpr) / dpr;

export function paintTrack(o: TrackPaint): void {
  const { ctx, p, dpr, x0, x1, from, to, top, base } = o;
  const px = 1 / dpr;
  const xOf = (t: number) => x0 + ((t - from) / (to - from)) * (x1 - x0);

  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, 0, x1 - x0, o.labelY + 8);
  ctx.clip();

  for (const s of o.stops) paintGroundStop(o, xOf(s.from), xOf(Math.min(s.to, o.now)));

  // Traffic: one stroke per bucket, like an engraved profile, with the count's
  // outline over it. The height is a count, so steps stay steps.
  const { air, hold, peak } = o.traffic;
  const scale = (base - top - 4) / Math.max(4, peak);
  const height = (n: number) => (n === 0 ? 0 : Math.max(2, Math.round(n * scale)));
  const bucketX = (i: number) => snap(xOf(o.traffic.from + i * o.traffic.bucketMs), dpr);
  const lastBucket = Math.min(air.length, Math.ceil((o.now - o.traffic.from) / o.traffic.bucketMs));

  ctx.fillStyle = p.chartFaint;
  for (let i = 0; i < lastBucket; i++) {
    const h = height(air[i]!);
    if (h > 0) ctx.fillRect(bucketX(i), base - h, 1, h);
  }
  ctx.fillStyle = p.ivory1;
  let before = 0;
  for (let i = 0; i < lastBucket; i++) {
    const h = height(air[i]!);
    const x = bucketX(i);
    if (h > 0) ctx.fillRect(x, base - h, bucketX(i + 1) - x, 1);
    if (h !== before) ctx.fillRect(x, base - Math.max(h, before), 1, Math.abs(h - before) + 1);
    before = h;
  }
  ctx.fillStyle = p.amber;
  for (let i = 0; i < lastBucket; i++) {
    const h = height(hold[i]!);
    if (h > 0) ctx.fillRect(bucketX(i), base - h, 1, h);
  }

  // A diversion is a moment, not an amount: a cross on a stem.
  let lastX = -Infinity;
  for (const t of o.traffic.diversions) {
    if (t > o.now) break;
    if (o.marked?.has(t)) continue;
    const x = snap(xOf(t), dpr);
    if (x - lastX < 6) continue;
    lastX = x;
    ctx.fillStyle = p.red;
    ctx.fillRect(x, top + 6, 1, base - top - 6);
    paintCross(ctx, x + 0.5, top + 3, 2.5, p.red);
  }

  // The axis. It is drawn only where history is loaded.
  const lineFrom = Math.max(x0, xOf(o.since));
  const lineTo = Math.min(x1, xOf(o.now));
  ctx.fillStyle = p.rule2;
  if (lineTo > lineFrom) ctx.fillRect(lineFrom, base, lineTo - lineFrom, px);

  ctx.font = `400 11px ${p.mono}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  for (const tick of ticksFor(from, to, x1 - x0)) {
    const x = snap(xOf(tick.t), dpr);
    const known = tick.t >= o.since && tick.t <= o.now;
    ctx.fillStyle = tick.level === 0 && known ? p.ivory2 : p.rule2;
    ctx.fillRect(x, base, px, tick.level === 0 ? 16 : tick.level === 1 ? 6 : 3);
    if (tick.label) {
      const a = x + 4;
      const b = a + ctx.measureText(tick.label).width;
      if (b > x1 || o.taken?.some((r) => a < r.x1 + 4 && b > r.x0 - 4)) continue;
      ctx.fillStyle = tick.midnight ? p.ivory1 : p.ivory2;
      ctx.fillText(tick.label, x + 4, o.labelY);
    }
  }
  ctx.restore();
}

function paintGroundStop(o: TrackPaint, a: number, b: number): void {
  const { ctx, p, dpr, x0, x1, top, base } = o;
  const left = snap(Math.max(x0, a), dpr);
  const right = snap(Math.min(x1, b), dpr);
  if (right <= left) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, right - left, base - top);
  ctx.clip();
  ctx.strokeStyle = p.rule1;
  ctx.lineWidth = 1;
  ctx.beginPath();
  // Anchored to the band's own start, so the hatching travels with it.
  for (let x = a - (base - top); x < right; x += 4) {
    if (x + (base - top) < left) continue;
    ctx.moveTo(x, base);
    ctx.lineTo(x + (base - top), top);
  }
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = p.rule2;
  ctx.fillRect(left, top, right - left, 1);
}

export function paintCross(ctx: Canvas2D, x: number, y: number, r: number, colour: string): void {
  ctx.strokeStyle = colour;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x - r, y - r);
  ctx.lineTo(x + r, y + r);
  ctx.moveTo(x + r, y - r);
  ctx.lineTo(x - r, y + r);
  ctx.stroke();
}

/** One flight's own history: a line whose shape, not only its colour, says what it was doing. */
export function paintLane(
  o: Pick<TrackPaint, 'ctx' | 'p' | 'dpr' | 'x0' | 'x1' | 'from' | 'to' | 'now'>,
  y: number,
  segments: readonly Segment[],
  moments: readonly Moment[],
): void {
  const { ctx, p, dpr, x0, x1, from, to } = o;
  const xOf = (t: number) => x0 + ((t - from) / (to - from)) * (x1 - x0);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, y - 8, x1 - x0, 16);
  ctx.clip();
  for (const s of segments) {
    if (s.to <= from || s.from >= to || s.from > o.now) continue;
    const a = snap(Math.max(x0 - 8, xOf(s.from)), dpr);
    const b = snap(Math.min(x1 + 8, xOf(Math.min(s.to, o.now))), dpr);
    const w = Math.max(1, b - a);
    switch (s.status) {
      case 'parked':
        ctx.fillStyle = p.rule2;
        ctx.fillRect(a, y, w, 1);
        break;
      case 'airborne':
        ctx.fillStyle = p.ivory0;
        ctx.fillRect(a, y - 1, w, 3);
        break;
      case 'lost':
        // A guess, so dashed.
        ctx.fillStyle = p.ivory2;
        for (let x = a; x < b; x += 6) ctx.fillRect(x, y, Math.min(3, b - x), 1);
        break;
      case 'diverted':
        // Over once it has happened. The cross marks the moment.
        ctx.fillStyle = p.redDim;
        ctx.fillRect(a, y, w, 1);
        break;
      case 'holding':
        paintRacetrack(ctx, a, y + 0.5, w, p.amber, s.likely === true);
        break;
    }
  }
  for (const m of moments) {
    if (m.t < from || m.t > to || m.t > o.now) continue;
    const x = snap(xOf(m.t), dpr);
    if (m.kind === 'diverted') {
      paintCross(ctx, x + 0.5, y + 0.5, 3, p.red);
    } else if (m.kind !== 'holding') {
      ctx.fillStyle = p.ivory0;
      ctx.fillRect(x, y - 4, 1, 9);
    }
  }
  ctx.restore();
}

/**
 * The holding pattern in plan view. Too short to draw as a loop, it is a bar.
 * A guess is hollow or dashed; a certain hold is solid.
 */
function paintRacetrack(ctx: Canvas2D, x: number, y: number, w: number, colour: string, likely: boolean): void {
  if (w < 12) {
    const width = Math.max(2, w);
    if (likely && width >= 4) {
      ctx.strokeStyle = colour;
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y - 3, width - 1, 6);
    } else {
      ctx.fillStyle = colour;
      ctx.fillRect(x, y - 3.5, width, 7);
    }
    return;
  }
  const r = 3;
  ctx.strokeStyle = colour;
  ctx.lineWidth = 1.5;
  if (likely) ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.arc(x + r + 1, y, r, Math.PI / 2, (Math.PI * 3) / 2);
  ctx.arc(x + w - r - 1, y, r, -Math.PI / 2, Math.PI / 2);
  ctx.closePath();
  ctx.stroke();
  if (likely) ctx.setLineDash([]);
}
