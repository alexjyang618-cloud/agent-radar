/** Turning chart coordinates into CSS pixels for one frame. */

import { CHART } from '../../core/chart';
import type { Camera, Frame } from './api';

export interface View {
  width: number;
  height: number;
  dpr: number;
  zoom: number;
  /** CSS px of chart point (0, 0). */
  ox: number;
  oy: number;
  /** The part of the frame inside the neatline. */
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The part of the chart that must be visible in the whole-chart view, in chart units. */
export const SHEET = { x0: -36, y0: -34, x1: 1604, y1: 1022 } as const;

/** Width of the paper margin outside the neatline. */
export const MARGIN = 24;
/** The bottom margin is deeper: it also carries the title and the scale, so neither covers the chart. */
export const FOOT = 48;

export function viewOf(f: Frame): View {
  const { width, height, dpr, camera } = f;
  const inset = f.inset ?? { left: 0, right: 0, top: 0, bottom: 0 };
  return {
    width,
    height,
    dpr,
    zoom: camera.zoom,
    ox: width / 2 - camera.x * camera.zoom,
    oy: height / 2 - camera.y * camera.zoom,
    left: inset.left + MARGIN,
    top: inset.top + MARGIN,
    right: width - inset.right - MARGIN,
    bottom: height - inset.bottom - FOOT,
  };
}

/**
 * Aircraft shrink faster than the chart's symbols when zoomed out, so traffic
 * stays countable. A smaller window shows the whole chart at a smaller zoom, so
 * this fits them to the window too.
 */
export const craftScale = (zoom: number): number => Math.min(1.8, Math.max(0.66, Math.pow(zoom / 0.9, 0.72)));

/** A subagent beside its parent: an escort from afar, nearly full size close up. */
export const escortScale = (zoom: number): number => 0.6 + 0.24 * Math.min(1, Math.max(0, (zoom - 0.8) / 1.4));

export const symbolScale = (zoom: number): number => Math.min(1.7, Math.max(0.84, Math.pow(zoom / 0.75, 0.42)));

export function toChart(c: Camera, width: number, height: number, px: number, py: number): { x: number; y: number } {
  return { x: c.x + (px - width / 2) / c.zoom, y: c.y + (py - height / 2) / c.zoom };
}

/** The whole chart, framed in the part of the window no panel covers. */
export function homeWithin(width: number, height: number, inset: { left: number; right: number; top: number; bottom: number }): Camera {
  const cam = homeCamera(width - inset.left - inset.right, height - inset.top - inset.bottom);
  return { ...cam, x: cam.x - (inset.left - inset.right) / 2 / cam.zoom, y: cam.y - (inset.top - inset.bottom) / 2 / cam.zoom };
}

export function homeCamera(width: number, height: number): Camera {
  const w = Math.max(80, width - MARGIN * 2);
  const h = Math.max(80, height - MARGIN - FOOT);
  // Never so far out that the drawn world runs short on a very wide window.
  const zoom = Math.max(Math.min(w / (SHEET.x1 - SHEET.x0), h / (SHEET.y1 - SHEET.y0)), width / 2900);
  // The deeper bottom margin puts the middle of the chart above the middle of the window.
  return { x: (SHEET.x0 + SHEET.x1) / 2, y: (SHEET.y0 + SHEET.y1) / 2 + (FOOT - MARGIN) / 2 / zoom, zoom };
}

export const ZOOM_MAX = 5;

export function clampCamera(cam: Camera, width: number, height: number): Camera {
  const least = homeCamera(width, height).zoom * 0.9;
  return {
    x: Math.min(CHART.width + 60, Math.max(-60, cam.x)),
    y: Math.min(CHART.height + 40, Math.max(-40, cam.y)),
    zoom: Math.min(ZOOM_MAX, Math.max(least, cam.zoom)),
  };
}
