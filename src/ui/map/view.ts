/** Turning chart coordinates into CSS pixels for one frame. */

import { CHART, EXTENT } from '../../core/chart';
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

/** The drawn world, less the strip where its outlines are closed off with straight lines. */
export const WORLD = { x0: EXTENT.x0 + 24, y0: EXTENT.y0 + 24, x1: EXTENT.x1 - 24, y1: EXTENT.y1 - 24 } as const;

/** The neatline never goes past the drawn world: in a very tall window the paper shows instead. */
export function withinWorld(v: View): View {
  v.left = Math.max(v.left, v.ox + WORLD.x0 * v.zoom);
  v.top = Math.max(v.top, v.oy + WORLD.y0 * v.zoom);
  v.right = Math.min(v.right, v.ox + WORLD.x1 * v.zoom);
  v.bottom = Math.min(v.bottom, v.oy + WORLD.y1 * v.zoom);
  return v;
}

export function viewOf(f: Frame): View {
  const { width, height, dpr, camera } = f;
  const inset = f.inset ?? { left: 0, right: 0, top: 0, bottom: 0 };
  return withinWorld({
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
  });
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

export interface Inset {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
const NONE: Inset = { left: 0, right: 0, top: 0, bottom: 0 };

/**
 * The whole chart, framed beside the flight list. The detail panel does not
 * shrink it: a chart squeezed into what is left could not be read. It stays at
 * that scale and moves just enough to bring `focus`, a chart point, clear.
 */
export function homeWithin(width: number, height: number, inset: Inset, focus?: { x: number; y: number } | null): Camera {
  const cam = homeCamera(width - inset.left, height - inset.top - inset.bottom);
  const home = { ...cam, x: cam.x - inset.left / 2 / cam.zoom, y: cam.y - (inset.top - inset.bottom) / 2 / cam.zoom };
  return focus ? bringClear(home, focus, width, height, inset) : clampCamera(home, width, height, inset);
}

/** Move a camera as little as will put a chart point well inside the uncovered part of the window. */
export function bringClear(cam: Camera, p: { x: number; y: number }, width: number, height: number, inset: Inset): Camera {
  const shift = (at: number, from: number, to: number, room: number): number => {
    const r = Math.min(room, (to - from) / 2);
    return at - Math.max(from + r, Math.min(to - r, at));
  };
  const dx = shift(width / 2 + (p.x - cam.x) * cam.zoom, inset.left, width - inset.right, 130);
  const dy = shift(height / 2 + (p.y - cam.y) * cam.zoom, inset.top, height - inset.bottom, 110);
  if (dx === 0 && dy === 0) return cam;
  return clampCamera({ x: cam.x + dx / cam.zoom, y: cam.y + dy / cam.zoom, zoom: cam.zoom }, width, height, inset);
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

/** Keeps a camera on the drawn world, as seen between the panels. */
export function clampCamera(cam: Camera, width: number, height: number, inset: Inset = NONE): Camera {
  const least = homeCamera(width - inset.left, height - inset.top - inset.bottom).zoom * 0.9;
  const zoom = Math.min(ZOOM_MAX, Math.max(least, cam.zoom));
  const hold = (at: number, world0: number, world1: number, edge0: number, edge1: number): number => {
    const lo = world0 - edge0 / zoom;
    const hi = world1 - edge1 / zoom;
    return lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, at));
  };
  const x = Math.min(CHART.width + 60 + inset.right / zoom, Math.max(-60 - inset.left / zoom, cam.x));
  const y = Math.min(CHART.height + 40, Math.max(-40, cam.y));
  return {
    x: hold(x, WORLD.x0, WORLD.x1, inset.left + MARGIN - width / 2, width / 2 - inset.right - MARGIN),
    y: hold(y, WORLD.y0, WORLD.y1, inset.top + MARGIN - height / 2, height / 2 - inset.bottom - FOOT),
    zoom,
  };
}
