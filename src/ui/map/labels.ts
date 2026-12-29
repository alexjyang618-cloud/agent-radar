/** Rectangles that must not overlap, and text measuring. */

import type { Canvas2D } from './api';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export class Occupied {
  private boxes: Box[] = [];

  add(b: Box): void {
    this.boxes.push(b);
  }

  free(b: Box, gap = 0): boolean {
    for (const o of this.boxes) {
      if (b.x < o.x + o.w + gap && b.x + b.w + gap > o.x && b.y < o.y + o.h + gap && b.y + b.h + gap > o.y) return false;
    }
    return true;
  }

  /** Claim the box if nothing is there. */
  claim(b: Box, gap = 0): boolean {
    if (!this.free(b, gap)) return false;
    this.add(b);
    return true;
  }
}

const widths = new Map<string, number>();

export function textWidth(ctx: Canvas2D, font: string, text: string): number {
  const key = `${font}|${text}`;
  let w = widths.get(key);
  if (w === undefined) {
    ctx.font = font;
    w = ctx.measureText(text).width;
    if (widths.size > 4000) widths.clear();
    widths.set(key, w);
  }
  return w;
}

export function forgetWidths(): void {
  widths.clear();
}
