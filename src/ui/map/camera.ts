/**
 * The on-screen camera: where it is, where it is going, and how it gets there.
 * This runs on the wall clock. It moves the view only, never the traffic.
 */

import type { Camera } from './api';

export interface Size {
  width: number;
  height: number;
}

interface Glide {
  from: Camera;
  to: Camera;
  start: number;
  ms: number;
}

/** `--ease` from the design tokens, cubic-bezier(0.2, 0, 0, 1), so the chart moves with the panels. */
export function ease(f: number): number {
  if (f <= 0) return 0;
  if (f >= 1) return 1;
  // Solve x(u) = f by halving; x(u) = 0.6u(1-u)^2 + u^3 only ever rises.
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 22; i++) {
    const u = (lo + hi) / 2;
    if (0.6 * u * (1 - u) ** 2 + u ** 3 < f) lo = u;
    else hi = u;
  }
  const u = (lo + hi) / 2;
  return 3 * u * u * (1 - u) + u ** 3;
}

/** A length that slides to a new value when told to. */
export class Slide {
  private from: number;
  private start = -Infinity;
  constructor(private to: number, private readonly ms: number) {
    this.from = to;
  }
  go(to: number, at: number): void {
    if (to === this.to) return;
    this.from = this.at(at);
    this.to = to;
    this.start = at;
  }
  at(now: number): number {
    const f = (now - this.start) / this.ms;
    return f >= 1 ? this.to : this.from + (this.to - this.from) * ease(f);
  }
}

export class CameraRig {
  now: Camera = { x: 0, y: 0, zoom: 1 };
  private glide: Glide | null = null;
  /** Zooming about a fixed point on screen. */
  private zooming: { px: number; py: number; x: number; y: number; to: number } | null = null;
  private drift = { x: 0, y: 0 };
  instant = false;

  constructor(private readonly clamp: (c: Camera, size: Size) => Camera) {}

  set(c: Camera): void {
    this.now = c;
    this.halt();
  }

  halt(): void {
    this.glide = null;
    this.zooming = null;
    this.drift = { x: 0, y: 0 };
  }

  get moving(): boolean {
    return this.glide !== null || this.zooming !== null || this.drift.x !== 0 || this.drift.y !== 0;
  }

  /** Travel to a camera. Zoom changes evenly in ratio, not in amount. */
  goTo(to: Camera, at: number, ms: number): void {
    this.halt();
    if (this.instant || ms <= 0) this.now = to;
    else this.glide = { from: { ...this.now }, to, start: at, ms };
  }

  pan(dx: number, dy: number, size: Size): void {
    this.glide = null;
    this.zooming = null;
    this.now = this.clamp({ x: this.now.x - dx / this.now.zoom, y: this.now.y - dy / this.now.zoom, zoom: this.now.zoom }, size);
  }

  /** Let go of a drag: carry on a little and settle. Speeds in px a second. */
  release(vx: number, vy: number): void {
    if (this.instant) return;
    this.drift = Math.sqrt(vx * vx + vy * vy) > 60 ? { x: vx, y: vy } : { x: 0, y: 0 };
  }

  /** Zoom by a factor, keeping the chart under (px, py) where it is. */
  zoomBy(factor: number, px: number, py: number, size: Size): void {
    this.glide = null;
    this.drift = { x: 0, y: 0 };
    const base = this.zooming && this.zooming.px === px && this.zooming.py === py ? this.zooming.to : this.now.zoom;
    const to = this.clamp({ ...this.now, zoom: base * factor }, size).zoom;
    this.zooming = {
      px,
      py,
      x: this.now.x + (px - size.width / 2) / this.now.zoom,
      y: this.now.y + (py - size.height / 2) / this.now.zoom,
      to,
    };
  }

  /** Pull towards a point while following. `inset` is the uncovered centre. */
  follow(x: number, y: number, centre: { px: number; py: number }, dt: number, size: Size): void {
    const z = this.now.zoom;
    const tx = x - (centre.px - size.width / 2) / z;
    const ty = y - (centre.py - size.height / 2) / z;
    const f = this.instant ? 1 : 1 - Math.exp(-dt * 2.6);
    this.now = this.clamp({ x: this.now.x + (tx - this.now.x) * f, y: this.now.y + (ty - this.now.y) * f, zoom: z }, size);
    if (this.zooming) {
      this.zooming.x = this.now.x + (this.zooming.px - size.width / 2) / z;
      this.zooming.y = this.now.y + (this.zooming.py - size.height / 2) / z;
    }
  }

  step(at: number, dt: number, size: Size): void {
    if (this.glide) {
      const g = this.glide;
      const f = Math.min(1, (at - g.start) / g.ms);
      const k = ease(f);
      const zoom = g.from.zoom * Math.pow(g.to.zoom / g.from.zoom, k);
      // Move in step with the zoom, so the path across the chart looks straight.
      const ratio = g.to.zoom / g.from.zoom;
      const m = Math.abs(ratio - 1) < 1e-3 ? k : (1 / zoom - 1 / g.from.zoom) / (1 / g.to.zoom - 1 / g.from.zoom);
      this.now = { x: g.from.x + (g.to.x - g.from.x) * m, y: g.from.y + (g.to.y - g.from.y) * m, zoom };
      if (f >= 1) this.glide = null;
      return;
    }
    if (this.zooming) {
      const zm = this.zooming;
      const gap = Math.log(zm.to / this.now.zoom);
      const done = this.instant || Math.abs(gap) < 0.0015;
      const zoom = done ? zm.to : this.now.zoom * Math.exp(gap * (1 - Math.exp(-dt * 13)));
      this.now = this.clamp({ x: zm.x - (zm.px - size.width / 2) / zoom, y: zm.y - (zm.py - size.height / 2) / zoom, zoom }, size);
      if (done) this.zooming = null;
      return;
    }
    if (this.drift.x !== 0 || this.drift.y !== 0) {
      const { x, y } = this.drift;
      this.now = this.clamp({ x: this.now.x - (x * dt) / this.now.zoom, y: this.now.y - (y * dt) / this.now.zoom, zoom: this.now.zoom }, size);
      const f = Math.exp(-dt * 5);
      this.drift = Math.abs(x * f) + Math.abs(y * f) < 6 ? { x: 0, y: 0 } : { x: x * f, y: y * f };
    }
  }
}
