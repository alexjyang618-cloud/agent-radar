/**
 * Draws the split-flap cells.
 *
 * Canvas rather than DOM: a full board is over a thousand cells and each one
 * needs four moving halves, which as elements would mean several thousand
 * nodes to style and composite. Here every character is drawn once per ink
 * into an atlas, a turning cell costs four image copies, a still cell costs
 * nothing, and the frame loop stops when the last flap lands.
 */

import {
  GLYPHS,
  STAGGER_MS,
  advance,
  aim,
  atRest,
  createCell,
  falling,
  settle,
  windTo,
  type Cell,
  type DrumId,
} from './flaps';

export interface Strip {
  x: number;
  y: number;
  cells: number;
  drum: DrumId;
}

export interface FlapGeometry {
  width: number;
  height: number;
  cellW: number;
  cellH: number;
  type: number;
  strips: Strip[];
}

interface Placed {
  cell: Cell;
  /** Device pixels. */
  x: number;
  y: number;
}

/** Order matches INK in rows.ts. */
const INKS = [
  { token: '--ivory-0', weight: 700 },
  { token: '--ivory-1', weight: 400 },
  { token: '--ivory-2', weight: 400 },
  { token: '--amber', weight: 700 },
  { token: '--red', weight: 700 },
] as const;
/** The board is caught turning when it is first shown, not wound from blank. */
const OPENING_FLAPS = 10;

export class FlapCanvas {
  private ctx: CanvasRenderingContext2D;
  private atlas: HTMLCanvasElement | null = null;
  private strips: Placed[][] = [];
  private turning = new Set<Placed>();
  private frame = 0;
  private tileW = 0;
  private tileH = 0;
  private hinge = 1;
  /** Small type keeps its characters whole at rest: the hinge shows only beside them. */
  private hingeBehind = false;
  /** Until the first values arrive after a layout, cells are placed without a full turn. */
  private opening = true;
  private everShown = false;
  private still = matchMedia('(prefers-reduced-motion: reduce)');

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
  }

  /** Lay the cells out afresh. Needs the fonts to be loaded. */
  setGeometry(g: FlapGeometry, dpr: number): void {
    const { canvas } = this;
    canvas.width = Math.round(g.width * dpr);
    canvas.height = Math.round(g.height * dpr);
    canvas.style.width = `${g.width}px`;
    canvas.style.height = `${g.height}px`;
    const gap = Math.max(1, Math.round(dpr));
    this.tileW = Math.round(g.cellW * dpr) - gap;
    this.tileH = Math.round(g.cellH * dpr);
    this.hinge = Math.max(1, Math.floor((g.type >= 40 ? 2 : 1) * dpr));
    this.hingeBehind = g.type < 28;
    this.atlas = this.buildAtlas(g.type * dpr);
    this.turning.clear();
    this.strips = g.strips.map((s) =>
      Array.from({ length: s.cells }, (_, i) => ({
        cell: createCell(s.drum),
        x: Math.round((s.x + i * g.cellW) * dpr),
        y: Math.round(s.y * dpr),
      })),
    );
    this.opening = true;
    this.redraw();
  }

  /** Set one strip's text. `text` must be exactly as long as the strip. */
  setText(index: number, text: string, ink: number, order: number, instant = false): void {
    const strip = this.strips[index];
    if (!strip) return;
    const now = performance.now();
    const jump = instant || this.still.matches || (this.opening && this.everShown);
    strip.forEach((p, i) => {
      const moves = aim(p.cell, text[i] ?? ' ', ink, now + (order + i) * STAGGER_MS);
      // A cell caught mid-turn when motion is switched off has to land too.
      if (!moves && !(jump && this.turning.has(p))) return;
      if (jump) {
        settle(p.cell);
        this.turning.delete(p);
        this.drawStill(p);
        return;
      }
      if (this.opening) windTo(p.cell, OPENING_FLAPS);
      this.turning.add(p);
    });
  }

  /** Call after a round of `setText`. */
  commit(): void {
    this.opening = false;
    this.everShown = true;
    if (this.turning.size > 0 && this.frame === 0) this.frame = requestAnimationFrame(this.step);
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.turning.clear();
  }

  private step = (): void => {
    const now = performance.now();
    this.ctx.fillStyle = this.token('--ink-0');
    for (const p of this.turning) {
      const progress = advance(p.cell, now);
      if (progress < 0) {
        this.drawStill(p);
        this.turning.delete(p);
      } else {
        this.drawTurning(p, progress);
      }
    }
    this.frame = this.turning.size > 0 ? requestAnimationFrame(this.step) : 0;
  };

  private redraw(): void {
    this.ctx.fillStyle = this.token('--ink-0');
    this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    for (const strip of this.strips) for (const p of strip) this.drawStill(p);
  }

  private source(char: string, ink: number): [number, number] {
    return [GLYPHS.indexOf(char) * this.tileW, ink * this.tileH];
  }

  private drawStill({ cell, x, y }: Placed): void {
    if (!this.atlas) return;
    const [sx, sy] = this.source(cell.char, cell.ink);
    this.ctx.drawImage(this.atlas, sx, sy, this.tileW, this.tileH, x, y, this.tileW, this.tileH);
  }

  /** The next character waits behind; the falling flap carries its lower half down over the old one. */
  private drawTurning({ cell, x, y }: Placed, progress: number): void {
    if (!this.atlas || atRest(cell)) return;
    const { ctx, atlas, tileW: w, tileH: h } = this;
    const half = Math.floor((h - this.hinge) / 2);
    const lower = half + this.hinge;
    const [ax, ay] = this.source(cell.char, cell.ink);
    const [bx, by] = this.source(falling(cell), cell.targetInk);
    ctx.drawImage(atlas, bx, by, w, lower, x, y, w, lower);
    ctx.drawImage(atlas, ax, ay + lower, w, h - lower, x, y + lower, w, h - lower);
    // Gravity: slow to let go, quick to land.
    const angle = progress * progress * Math.PI;
    const reach = Math.abs(Math.cos(angle));
    if (angle < Math.PI / 2) {
      const tall = Math.round(half * reach);
      if (tall > 0) ctx.drawImage(atlas, ax, ay, w, half, x, y + half - tall, w, tall);
    } else {
      const tall = Math.round((h - lower) * reach);
      if (tall > 0) ctx.drawImage(atlas, bx, by + lower, w, h - lower, x, y + lower, w, tall);
    }
    // While a flap is turning the hinge always shows as a full cut.
    if (this.hingeBehind) ctx.fillRect(x, y + half, w, this.hinge);
  }

  private token(name: string): string {
    return getComputedStyle(this.canvas).getPropertyValue(name).trim();
  }

  private buildAtlas(typePx: number): HTMLCanvasElement {
    const { tileW: w, tileH: h } = this;
    const atlas = document.createElement('canvas');
    atlas.width = w * GLYPHS.length;
    atlas.height = h * INKS.length;
    const c = atlas.getContext('2d', { alpha: false })!;
    const half = Math.floor((h - this.hinge) / 2);
    const lower = half + this.hinge;
    const cut = (y: number) => {
      c.fillStyle = this.token('--ink-0');
      c.fillRect(0, y + half, atlas.width, lower - half);
    };
    c.fillStyle = this.token('--ink-2');
    c.fillRect(0, 0, atlas.width, atlas.height);
    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
    INKS.forEach((ink, row) => {
      const y = row * h;
      if (this.hingeBehind) cut(y);
      c.font = `${ink.weight} ${typePx}px ${this.token('--mono')}`;
      c.fillStyle = this.token(ink.token);
      const cap = c.measureText('H').actualBoundingBoxAscent;
      // Sit the characters a touch low, so the hinge grazes the bar of an H or an
      // A instead of cutting it out.
      const baseline = y + Math.round((h + cap) / 2) + this.hinge;
      [...GLYPHS].forEach((char, i) => {
        c.save();
        c.beginPath();
        c.rect(i * w, y, w, h);
        c.clip();
        // Centred by its ink: the typeface sets its colon and point well left.
        const m = c.measureText(char);
        const ink0 = -m.actualBoundingBoxLeft;
        c.fillText(char, Math.round(i * w + (w - (m.actualBoundingBoxRight - ink0)) / 2 - ink0), baseline);
        c.restore();
      });
      // Large type can take the cut through the character that a real flap has.
      if (!this.hingeBehind) cut(y);
    });
    return atlas;
  }
}
