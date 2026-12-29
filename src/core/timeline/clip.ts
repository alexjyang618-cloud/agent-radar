/** Which moments a clip shows, and how its camera moves. Pure, so every export of the same clip is identical. */

import type { AxisRange } from './window';

export const CLIP_SECONDS = 15;

export interface ClipSpeed {
  rate: number;
  /** How much replay time fits in the clip, in words. */
  covers: string;
}

export const CLIP_SPEEDS: readonly ClipSpeed[] = [
  { rate: 1, covers: '15 seconds' },
  { rate: 8, covers: '2 minutes' },
  { rate: 60, covers: '15 minutes' },
  { rate: 240, covers: '1 hour' },
];

/** The stretch around `anchor`, kept inside what is loaded and no later than now. */
export function clipRange(anchor: number, rate: number, earliest: number, now: number): AxisRange {
  const length = CLIP_SECONDS * 1000 * rate;
  let from = anchor - length / 2;
  if (from + length > now) from = now - length;
  if (from < earliest) from = Math.min(earliest, now - length);
  return { from, to: from + length };
}

/** Replay time of frame `i`. The first frame is `from`; the last is one step short of `to`. */
export function frameTime(range: AxisRange, i: number, frames: number): number {
  return range.from + ((range.to - range.from) * i) / frames;
}

export interface CameraLike {
  x: number;
  y: number;
  zoom: number;
}

/**
 * Smooth a series without lag: a Gaussian that looks both ways, which only
 * export can do because it already knows what happens next.
 */
export function smoothSeries(values: readonly number[], sigma: number): number[] {
  if (sigma <= 0) return [...values];
  const reach = Math.ceil(sigma * 3);
  const weights = Array.from({ length: reach + 1 }, (_, k) => Math.exp(-(k * k) / (2 * sigma * sigma)));
  const last = values.length - 1;
  return values.map((_, i) => {
    let sum = 0;
    let total = 0;
    for (let k = -reach; k <= reach; k++) {
      const w = weights[Math.abs(k)]!;
      sum += w * values[Math.min(last, Math.max(0, i + k))]!;
      total += w;
    }
    return sum / total;
  });
}

/** One camera that contains everything the given cameras see. */
export function unionCamera(cameras: readonly CameraLike[], width: number, height: number): CameraLike {
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (const c of cameras) {
    left = Math.min(left, c.x - width / 2 / c.zoom);
    right = Math.max(right, c.x + width / 2 / c.zoom);
    top = Math.min(top, c.y - height / 2 / c.zoom);
    bottom = Math.max(bottom, c.y + height / 2 / c.zoom);
  }
  return {
    x: (left + right) / 2,
    y: (top + bottom) / 2,
    zoom: Math.min(width / (right - left), height / (bottom - top)),
  };
}

/** Keep a camera inside the view `home` shows, so a clip never looks off the edge of the chart. */
export function clampCamera(c: CameraLike, home: CameraLike, width: number, height: number): CameraLike {
  const zoom = Math.max(c.zoom, home.zoom);
  const slackX = (width / 2) * (1 / home.zoom - 1 / zoom);
  const slackY = (height / 2) * (1 / home.zoom - 1 / zoom);
  return {
    x: Math.min(home.x + slackX, Math.max(home.x - slackX, c.x)),
    y: Math.min(home.y + slackY, Math.max(home.y - slackY, c.y)),
    zoom,
  };
}

/** 0 to 1 with no sudden start or stop. */
export function ease(x: number): number {
  const c = Math.min(1, Math.max(0, x));
  return c * c * (3 - 2 * c);
}
