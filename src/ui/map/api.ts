/**
 * The seam between the chart and everything that uses it.
 *
 * The on-screen map and the clip exporter both draw through `ChartRenderer`.
 * A frame is a pure function of (history, time, camera, naming): the same
 * inputs always produce the same pixels. That is what makes replay honest and
 * lets export render frame by frame, offscreen, faster or slower than real time.
 */

import type { Naming } from '../../core/names';
import type { History } from '../../core/world';

export { CHART } from '../../core/chart';

/** World units are abstract chart units. The whole chart is `CHART.width` by `CHART.height`. */
export interface Camera {
  /** Chart point at the centre of the view. */
  x: number;
  y: number;
  /** CSS pixels per chart unit. */
  zoom: number;
}

export type Canvas2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface Frame {
  ctx: Canvas2D;
  /** Size in CSS pixels. The context is already scaled by `dpr`. */
  width: number;
  height: number;
  dpr: number;
  history: History;
  /** The instant to draw, epoch ms. */
  t: number;
  camera: Camera;
  naming: Naming;
  /** Flight key to emphasise, if any. */
  selected?: string | null;
  /** Flight key under the pointer, if any. */
  hovered?: string | null;
  /** Insets (CSS px) covered by panels, so labels and framing avoid them. */
  inset?: { left: number; right: number; top: number; bottom: number };
  /** Width of a tab standing in the top left corner, for the degree labels to keep out from under. */
  corner?: number;
  /**
   * Viewing time in ms: how long someone has been watching, whatever speed the
   * flights run at. It paces the holding ring, which would strobe on flight time
   * in a fast replay. Clip time in an export. Falls back to `t`.
   */
  viewT?: number;
  /**
   * The window is showing the present as it happens. An event that arrives late
   * then sends an aircraft on from where it was last drawn, rather than moving
   * it. Leave this out for replay and export, where a frame must follow from
   * the history alone.
   */
  live?: boolean;
  /** Hold the range ring still, for people who prefer reduced motion. */
  still?: boolean;
}

export interface Located {
  /** Chart coordinates. */
  x: number;
  y: number;
  /** Radians, 0 = east, clockwise positive (canvas convention). */
  heading: number;
}

export interface ChartRenderer {
  /** Draw one complete frame: chart, airports, traffic, labels. */
  draw(frame: Frame): void;
  /** Where a flight is at `t`, or null if it is not on the chart then. */
  locate(history: History, key: string, t: number): Located | null;
  /** The flight at a point in CSS pixels, for clicks and hover. Uses the last drawn frame. */
  hit(px: number, py: number): string | null;
  /** A camera that frames the given flights (or all traffic) at `t`. */
  fit(history: History, t: number, width: number, height: number, keys?: readonly string[]): Camera;
  /** The camera that shows the whole chart. */
  home(width: number, height: number): Camera;
  /** Resolves when fonts and saved airport sites are loaded. Wait for it before the first `draw`. */
  ready(): Promise<void>;
  /** Free caches. */
  dispose(): void;
}
