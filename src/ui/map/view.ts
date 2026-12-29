/** Turning chart coordinates into CSS pixels for one frame. */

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

/** Width of the paper margin outside the neatline. */
export const MARGIN = 24;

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
    bottom: height - inset.bottom - MARGIN,
  };
}

export const symbolScale = (zoom: number): number => Math.min(1.7, Math.max(0.84, Math.pow(zoom / 0.75, 0.42)));

export function toChart(c: Camera, width: number, height: number, px: number, py: number): { x: number; y: number } {
  return { x: c.x + (px - width / 2) / c.zoom, y: c.y + (py - height / 2) / c.zoom };
}
