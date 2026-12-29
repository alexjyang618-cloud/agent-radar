/** Draws one frame of the chart and its traffic. See `api.ts` for the rules. */

import { ALTERNATES, outward } from '../../core/chart';
import { MOTION, Motion, type Pose } from '../../core/motion';
import { elapsed, elapsedShort, fuelText, stateSince, statusWord } from '../../core/words';
import { airportIdForPlace, flightAt, TUNING, worldAt, type Airport, type FlightView, type History, type WorldView } from '../../core/world';
import type { Naming } from '../../core/names';
import type { Camera, Canvas2D, ChartRenderer, Frame, Located } from './api';
import { BlockLayouts, crowded, MARK_MS, sideTowards, spotOffset, swing, type BlockItem, type Scene } from './blocks';
import { drawFields, drawLabel, layoutAirportLabels, print, type AirportLabel } from './fields';
import { Occupied, textWidth, type Box } from './labels';
import { BAND, drawGroundStop, drawMargin, drawTitle } from './margin';
import { fontsReady, mono, readPalette, type Palette } from './palette';
import { drawLettering, drawPrint, soundingBoxes, waterNameBoxes } from './print';
import { LENGTH, shapeFor, traceAircraft } from './silhouettes';
import { isDemo, loadSites, sitesFor } from './siteBook';
import { clampCamera, craftScale, escortScale, FOOT, homeCamera, MARGIN, SHEET, symbolScale, viewOf, withinWorld, type View } from './view';

const TRAIL = { everyMs: 1000, dots: 10 } as const;
const RING_MS = 4200;
const LINE = 14;
/** Seconds. */
const AHEAD = 0.4;

interface Line {
  text: string;
  font: string;
  ink: string;
  /** A refuelling mark follows the text. */
  tanker?: boolean;
}

interface Craft {
  v: FlightView;
  p: Pose;
  x: number;
  y: number;
  /** Length in CSS px. */
  size: number;
  alpha: number;
  lines: Line[];
}

interface Hit {
  key: string;
  x: number;
  y: number;
  r: number;
  block?: { x: number; y: number; w: number; h: number };
}

/** Radius a block keeps clear of: the aircraft, or the corner marks round a selected one. */
const clearance = (length: number, selected: boolean): number => (selected ? Math.max(15, length * 0.72) + 3 : length / 2);

const smooth = (f: number): number => {
  const x = Math.min(1, Math.max(0, f));
  return x * x * (3 - 2 * x);
};

/** Fades at the edges of the time a flight is shown, so nothing pops. */
function presence(v: FlightView, t: number, since: number): number {
  let a = v.parent ? 1 : smooth((t - since) / 500);
  const age = t - v.statusSince;
  const limit =
    v.status === 'parked'
      ? v.returned || (v.depth > 0 && v.neverDeparted)
        ? TUNING.returnedVisibleMs
        : TUNING.parkedVisibleMs
      : v.status === 'diverted' || v.status === 'lost'
        ? TUNING.troubleVisibleMs
        : Infinity;
  if (limit !== Infinity) a *= smooth((limit - age) / 900);
  return a;
}

const short = (lines: Line[], v: FlightView): boolean => lines.length === 1 && v.depth > 0;

const exact = new WeakMap<History, Motion>();
const live = new WeakMap<History, Motion>();

/** Replay and export share one that follows from the history alone. The live view keeps its own. */
function motionFor(h: History, isLive: boolean): Motion {
  const all = isLive ? live : exact;
  let m = all.get(h);
  if (!m) all.set(h, (m = new Motion(h, sitesFor(h), isLive)));
  return m;
}

/** Length on screen in CSS px. */
const lengthOf = (v: FlightView, p: Pose, zoom: number): number =>
  LENGTH[shapeFor(v.airframe)] * craftScale(zoom) * p.scale * (v.depth > 0 ? escortScale(zoom) : 1);

/** Whose block stays put when two want the same space. */
const rankOf = (v: FlightView, full: boolean): number => (v.status === 'holding' ? 3 : full ? 2 : v.status === 'diverted' || v.status === 'lost' ? 1 : 0);

class Renderer implements ChartRenderer {
  private c: Palette = readPalette();
  private base: OffscreenCanvas | null = null;
  private baseKey = '';
  private worlds = new Map<number, WorldView>();
  private worldsOf: History | null = null;
  private trail = new Map<string, Pose | null>();
  private trailOf = '';
  private labels = new Map<string, AirportLabel[]>();
  private layouts = new BlockLayouts();
  private ids = new WeakMap<object, number>();
  private nextId = 1;
  private hits: Hit[] = [];
  /** Whether the last frame was of the live view, so `locate` agrees with it. */
  private live = false;
  private measure: Canvas2D | null = null;

  constructor() {
    void loadSites();
  }

  private id(o: object): number {
    let n = this.ids.get(o);
    if (n === undefined) this.ids.set(o, (n = this.nextId++));
    return n;
  }

  // ---------------------------------------------------------------- frame --

  draw(f: Frame): void {
    const { ctx, history, t, naming } = f;
    const v = viewOf(f);
    const motion = motionFor(history, f.live === true);
    this.live = f.live === true;
    motion.frame(t);
    const world = worldAt(history, t);
    // The chart gives way to the ground stop band rather than running under it.
    if (world.groundStop) {
      v.top += Math.round(BAND * smooth((t - world.groundStop.since) / 240));
      withinWorld(v);
    }
    this.measure = ctx;
    if (this.worldsOf !== history) {
      this.worldsOf = history;
      this.worlds.clear();
    }

    const labels = this.airportLabels(world, motion, v.zoom, history, naming, f.selected);
    this.drawBase(f, v, world, labels);

    const selected = f.selected ? history.flights.get(f.selected) : undefined;
    const family = new Set<string>();
    if (selected) {
      const head = selected.parent ? (history.flights.get(selected.parent) ?? selected) : selected;
      family.add(head.key);
      for (const k of head.children) family.add(k);
      for (const k of selected.children) family.add(k);
    }

    const airports = new Map(world.airports.map((a) => [a.id, a]));
    const craft: Craft[] = [];
    // Drawn quietest first, so what matters ends up on top.
    for (let i = world.flights.length - 1; i >= 0; i--) {
      const view = world.flights[i]!;
      const p = motion.poseAt(view.key, t);
      if (!p || p.aboard) continue;
      const x = v.ox + p.x * v.zoom;
      const y = v.oy + p.y * v.zoom;
      const alpha = presence(view, t, motion.since(view.key)) * (view.parent ? smooth((p.scale - 0.4) / 0.35) : 1);
      if (alpha <= 0.01) continue;
      const size = lengthOf(view, p, v.zoom);
      const full = view.key === f.selected || view.key === f.hovered;
      const lines = this.linesFor(view, p, t, airports, naming, full, v.zoom, selected !== undefined && !family.has(view.key));
      craft.push({ v: view, p, x, y, size, alpha, lines });
    }

    if (selected) this.drawFamily(ctx, v, craft, selected.key, selected.parent, motion, t);
    this.drawTrails(ctx, v, craft, motion, t, f);
    this.drawHolds(ctx, v, craft, motion, t, f.still === true, f.viewT ?? t);
    // Codes and names print over passing traffic, but never over a flight that
    // is holding, lost, down or selected.
    this.hits = [];
    const kin = selected !== undefined ? family : null;
    const above = (x: Craft) => rankOf(x.v, x.v.key === f.selected) > 0;
    this.drawCraft(ctx, v, craft.filter((x) => !above(x)), f, kin);
    this.drawLabels(ctx, v, craft.filter(above), labels, f);
    this.drawCraft(ctx, v, craft.filter(above), f, kin);
    this.drawBlocks(ctx, v, craft, f, motion);

    drawMargin(ctx, v, this.c, f.corner);
    if (world.groundStop) drawGroundStop(ctx, v, this.c, world.groundStop);
    drawTitle(ctx, v, this.c, isDemo(history));
  }

  // ----------------------------------------------------------- the chart --

  /** The printed chart and its airports, redrawn only when the view of them changes. */
  private drawBase(f: Frame, v: View, world: WorldView, labels: AirportLabel[]): void {
    const { history, t, naming } = f;
    const sites = sitesFor(history);
    let marks = 0;
    let newest = 1;
    for (const a of world.airports) {
      marks += 1 + a.areas.length;
      newest = Math.min(newest, (t - a.firstSeen) / 600);
      for (const x of a.areas) newest = Math.min(newest, (t - x.firstSeen) / 600);
    }
    const closed = world.groundStop !== null;
    const key = [
      v.width, v.height, v.dpr, v.ox, v.oy, v.zoom, this.id(labels), this.id(naming), marks, closed,
      world.airports.length ? naming.code(world.airports[0]!) : '', newest < 1 ? Math.floor(newest * 40) : '',
    ].join('|');
    const pw = Math.round(v.width * v.dpr);
    const ph = Math.round(v.height * v.dpr);
    if (key !== this.baseKey || !this.base) {
      if (!this.base || this.base.width !== pw || this.base.height !== ph) this.base = new OffscreenCanvas(pw, ph);
      const b = this.base.getContext('2d', { alpha: false })!;
      b.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
      drawPrint(b, v, this.c);
      const taken = new Occupied();
      // Lettering avoids airfields, so they are laid out first but drawn last.
      const layer = { airports: world.airports, field: sites.field, usedSites: sites.used(), naming, labels, closed };
      drawFields(b, v, this.c, layer, taken);
      drawLettering(b, v, this.c, taken);
      this.baseKey = key;
    }
    f.ctx.drawImage(this.base, 0, 0, v.width, v.height);
  }

  // --------------------------------------------------------------- traffic --

  private pastPose(motion: Motion, key: string, at: number): Pose | null {
    const id = `${key}@${at}`;
    let p = this.trail.get(id);
    if (p === undefined) {
      p = motion.poseAt(key, at);
      if (this.trail.size > 12_000) this.trail.clear();
      this.trail.set(id, p);
    }
    return p;
  }

  private drawFamily(ctx: Canvas2D, v: View, craft: Craft[], key: string, parent: string | undefined, motion: Motion, t: number): void {
    const { c } = this;
    const headKey = parent ?? key;
    const head = craft.find((x) => x.v.key === headKey);
    if (head) {
      ctx.strokeStyle = c.ivory2;
      ctx.lineWidth = 0.75;
      const links = craft.filter((x) => x.v.parent === headKey && (parent === undefined || x.v.key === key));
      ctx.globalAlpha = links.length > 8 ? 0.28 : 0.6;
      ctx.beginPath();
      for (const x of links) {
        const dx = x.x - head.x;
        const dy = x.y - head.y;
        const d = Math.sqrt(dx * dx + dy * dy);
        const a = head.size * 0.7;
        const b = d - x.size * 0.7;
        if (b <= a) continue;
        ctx.moveTo(head.x + (dx / d) * a, head.y + (dy / d) * a);
        ctx.lineTo(head.x + (dx / d) * b, head.y + (dy / d) * b);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    const me = craft.find((x) => x.v.key === key);
    if (!me || me.v.status === 'lost') return;
    const course = motion.courseAhead(key, t);
    if (course.length < 4) return;
    ctx.strokeStyle = me.v.status === 'holding' ? c.amber : c.ivory1;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(me.x, me.y);
    for (let i = 2; i < course.length; i += 2) ctx.lineTo(v.ox + course[i]! * v.zoom, v.oy + course[i + 1]! * v.zoom);
    ctx.stroke();
  }

  private drawTrails(ctx: Canvas2D, v: View, craft: Craft[], motion: Motion, t: number, f: Frame): void {
    const context = `${this.id(motion)}|${motion.revision}`;
    if (context !== this.trailOf) {
      this.trailOf = context;
      this.trail.clear();
      this.worlds.clear();
    }
    const { c } = this;
    const newest = Math.floor(t / TRAIL.everyMs) * TRAIL.everyMs;
    for (const x of craft) {
      const { status, turbulence, key } = x.v;
      if (status === 'lost' || x.p.still) continue;
      const ink = status === 'holding' ? c.amber : status === 'diverted' ? c.red : c.ivory1;
      if (turbulence) {
        // A ripple fixed to the track, not to the aircraft.
        ctx.strokeStyle = ink;
        ctx.lineWidth = 1.1;
        const stepMs = 90;
        const first = Math.floor(t / stepMs) * stepMs;
        let px = x.x;
        let py = x.y;
        for (let i = 0; i < 74; i++) {
          const at = first - i * stepMs;
          const p = this.pastPose(motion, key, at);
          if (!p || p.aboard || p.scale < 0.9) break;
          const age = (t - at) / (74 * stepMs);
          const swing = Math.sin((at / 520) * Math.PI) * 3.4 * smooth(age * 5);
          const nx = v.ox + p.x * v.zoom - Math.sin(p.heading) * swing;
          const ny = v.oy + p.y * v.zoom + Math.cos(p.heading) * swing;
          ctx.globalAlpha = x.alpha * 0.85 * (1 - age);
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(nx, ny);
          ctx.stroke();
          px = nx;
          py = ny;
        }
        continue;
      }
      ctx.fillStyle = ink;
      const dots = x.v.depth > 0 ? 6 : TRAIL.dots;
      for (let i = 0; i < dots; i++) {
        const at = newest - i * TRAIL.everyMs;
        const p = this.pastPose(motion, key, at);
        if (!p || p.aboard || p.scale < 0.85) break;
        const age = (t - at) / (dots * TRAIL.everyMs);
        if (age >= 1) break;
        const dx = v.ox + p.x * v.zoom;
        const dy = v.oy + p.y * v.zoom;
        // Dots under the aircraft would show through its outline.
        if ((dx - x.x) ** 2 + (dy - x.y) ** 2 < (x.size * 0.42) ** 2) continue;
        ctx.globalAlpha = x.alpha * 0.8 * (1 - age);
        ctx.beginPath();
        ctx.arc(dx, dy, 1.5 - age * 0.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  private drawHolds(ctx: Canvas2D, v: View, craft: Craft[], motion: Motion, t: number, still: boolean, viewT: number): void {
    const { c } = this;
    ctx.strokeStyle = c.amber;
    for (const x of craft) {
      if (x.v.status !== 'holding') continue;
      const track = motion.racetrackAt(x.v.key, t);
      const guess = x.v.hold?.certainty === 'inferred';
      const since = t - x.v.statusSince;
      const cx = track ? v.ox + track.x * v.zoom : x.x;
      const cy = track ? v.oy + track.y * v.zoom : x.y;
      if (track) {
        ctx.lineWidth = 1;
        ctx.globalAlpha = 0.6 * x.alpha * smooth((since - MOTION.reactMs) / 600);
        if (guess) ctx.setLineDash([5, 4]);
        ctx.beginPath();
        for (let i = 0; i < track.outline.length; i += 2) {
          ctx.lineTo(v.ox + track.outline[i]! * v.zoom, v.oy + track.outline[i + 1]! * v.zoom);
        }
        ctx.closePath();
        ctx.stroke();
        ctx.setLineDash([]);
      }
      // The range ring: drawn from the centre of the hold outwards, slowly.
      const inner = 24;
      const outer = Math.max(104, 62 * v.zoom);
      const wave = still ? [0.45] : [(viewT / RING_MS) % 1, (viewT / RING_MS + 0.5) % 1];
      for (const w of wave) {
        ctx.lineWidth = 1.75;
        ctx.globalAlpha = x.alpha * smooth(since / 700) * Math.min(1, w * 6) * (1 - w) ** 0.8;
        if (guess) ctx.setLineDash([10, 7]);
        ctx.beginPath();
        ctx.arc(cx, cy, inner + (outer - inner) * w, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    ctx.globalAlpha = 1;
  }

  private drawCraft(ctx: Canvas2D, vw: View, craft: Craft[], f: Frame, family: Set<string> | null): void {
    const { c } = this;
    ctx.lineJoin = 'round';
    for (const x of craft) {
      const { v: view, p } = x;
      const isSelected = view.key === f.selected;
      const shape = shapeFor(view.airframe);
      ctx.globalAlpha = x.alpha;
      ctx.beginPath();
      traceAircraft(ctx, shape, x.x, x.y, p.heading, p.bank, x.size);
      if (view.status === 'lost') {
        // Hollow: only where it was last seen. Unbroken, or at this size it is specks.
        ctx.strokeStyle = c.ivory2;
        ctx.lineWidth = 1;
        ctx.stroke();
      } else {
        const parked = view.status === 'parked' && p.still;
        const quiet = parked || (family !== null && !family.has(view.key));
        ctx.fillStyle = view.status === 'holding' ? c.amber : view.status === 'diverted' ? c.red : quiet ? c.ivory1 : c.ivory0;
        ctx.fill();
      }
      if (view.status === 'diverted' && p.still) {
        // Down at an alternate: the strip itself is crossed out.
        let at = ALTERNATES[0]!;
        for (const a of ALTERNATES) if (Math.hypot(a.x - p.x, a.y - p.y) < Math.hypot(at.x - p.x, at.y - p.y)) at = a;
        const cx = vw.ox + at.x * vw.zoom;
        const cy = vw.oy + at.y * vw.zoom;
        const r = 7 * symbolScale(vw.zoom);
        ctx.strokeStyle = c.red;
        ctx.lineWidth = 1.75;
        ctx.beginPath();
        ctx.moveTo(cx - r, cy - r);
        ctx.lineTo(cx + r, cy + r);
        ctx.moveTo(cx + r, cy - r);
        ctx.lineTo(cx - r, cy + r);
        ctx.stroke();
      }
      if (isSelected) {
        // Four corner marks, as on a radar scope.
        const r = Math.max(15, x.size * 0.72);
        const arm = r * 0.36;
        ctx.strokeStyle = view.status === 'holding' ? c.amber : view.status === 'diverted' ? c.red : c.ivory0;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        for (const [sx, sy] of [[1, 1], [1, -1], [-1, -1], [-1, 1]] as const) {
          ctx.moveTo(x.x + sx * r, x.y + sy * (r - arm));
          ctx.lineTo(x.x + sx * r, x.y + sy * r);
          ctx.lineTo(x.x + sx * (r - arm), x.y + sy * r);
        }
        ctx.stroke();
      }
      this.hits.push({ key: view.key, x: x.x, y: x.y, r: Math.max(13, x.size / 2 + 3) });
    }
    ctx.globalAlpha = 1;
  }

  // ----------------------------------------------------------- data blocks --

  private linesFor(v: FlightView, p: Pose | null, t: number, airports: Map<string, Airport>, naming: Naming, full: boolean, zoom: number, dim: boolean): Line[] {
    const { c } = this;
    const strong = mono(12, true);
    const plain = mono(12);
    const ink0 = dim ? c.ivory2 : c.ivory0;
    const ink1 = dim ? c.ivory2 : c.ivory1;
    switch (v.status) {
      case 'holding': {
        return [
          { text: v.callsign, font: strong, ink: c.amber },
          { text: statusWord(v), font: strong, ink: c.amber },
          { text: elapsed(t - stateSince(v)), font: plain, ink: c.amber },
        ];
      }
      case 'diverted':
        return [
          { text: v.callsign, font: strong, ink: c.red },
          { text: statusWord(v), font: strong, ink: c.red },
        ];
      case 'lost':
        return [
          { text: v.callsign, font: plain, ink: full ? c.ivory1 : c.ivory2 },
          { text: `${statusWord(v)} ${elapsedShort(t - stateSince(v))}`, font: plain, ink: c.ivory2 },
        ];
      case 'parked':
        if (p?.still && !full && zoom < 1.9) return [];
        if (v.returned && !full) return [];
        return [
          { text: v.callsign, font: full ? strong : plain, ink: full ? c.ivory0 : c.ivory1 },
          ...(full || !p?.still ? [{ text: statusWord(v), font: plain, ink: c.ivory2 }] : []),
        ];
      case 'airborne': {
        if (v.depth > 0 && !full && zoom < 1.7) {
          return [{ text: v.callsign.replace(/^.*\d/, ''), font: plain, ink: ink1 }];
        }
        const home = airports.get(airportIdForPlace(v.place, v.project));
        const second = `${home ? naming.code(home) : '---'} ${fuelText(v.fuel)}`;
        const lines: Line[] = [
          { text: v.callsign, font: strong, ink: ink0 },
          { text: second, font: plain, ink: ink1, tanker: v.refuelling },
        ];
        if (v.turbulence) lines.push({ text: 'TURB', font: strong, ink: ink0 });
        return lines;
      }
    }
  }

  private worldFor(h: History, at: number): WorldView {
    let w = this.worlds.get(at);
    if (!w) {
      if (this.worlds.size > 64) this.worlds.clear();
      this.worlds.set(at, (w = worldAt(h, at)));
    }
    return w;
  }

  /**
   * Label positions for the airports on the chart. They stand clear of lost
   * and diverted flights, which stay where they are; the answer changes only
   * when one of those, or an airport, appears.
   */
  private airportLabels(world: WorldView, motion: Motion, zoom: number, h: History, naming: Naming, selected?: string | null): AirportLabel[] {
    const avoid: Box[] = [];
    let key = `${this.id(h)}|${this.id(naming)}|${zoom}|${world.airports.length}`;
    for (const f of world.flights) {
      if (f.status !== 'lost' && f.status !== 'diverted') continue;
      const p = motion.poseAt(f.key, world.t);
      if (!p?.still || p.aboard) continue;
      const r = clearance(lengthOf(f, p, zoom), f.key === selected) + 2;
      avoid.push({ x: p.x * zoom - r, y: p.y * zoom - r, w: r * 2, h: r * 2 });
      key += `|${p.x.toFixed(1)},${p.y.toFixed(1)},${r.toFixed(1)}`;
    }
    let out = this.labels.get(key);
    if (!out) {
      if (this.labels.size > 24) this.labels.clear();
      this.labels.set(key, (out = layoutAirportLabels(this.measure!, zoom, world.airports, sitesFor(h).field, naming, avoid)));
    }
    return out;
  }

  private soft = new Map<number, Box[]>();
  private softBoxes(zoom: number): Box[] {
    let out = this.soft.get(zoom);
    if (!out) this.soft.set(zoom, (out = [...waterNameBoxes(this.measure!, zoom), ...soundingBoxes(zoom)]));
    return out;
  }

  /** Codes and names, each fading out where it would run under one of `above`. */
  private drawLabels(ctx: Canvas2D, v: View, above: Craft[], labels: AirportLabel[], f: Frame): void {
    const strength = (b: Box | null): number => {
      if (!b) return 0;
      let deep = 0;
      for (const x of above) {
        const r = clearance(x.size, x.v.key === f.selected);
        const bx = v.ox + b.x;
        const by = v.oy + b.y;
        deep = Math.max(deep, Math.min(Math.min(bx + b.w, x.x + r) - Math.max(bx, x.x - r), Math.min(by + b.h, x.y + r) - Math.max(by, x.y - r)) * x.alpha);
      }
      return 1 - smooth(deep / 4);
    };
    for (const l of labels) drawLabel(ctx, v, this.c, l, strength(l.codeBox), strength(l.nameBox));
    ctx.globalAlpha = 1;
  }

  private sizeOf(lines: Line[]): { w: number; h: number } {
    let w = 0;
    for (const l of lines) w = Math.max(w, textWidth(this.measure!, l.font, l.text) + (l.tanker ? 14 : 0));
    return { w: Math.ceil(w), h: lines.length * LINE };
  }

  /**
   * The side a block tries first. Over a field it points away from the field,
   * so that the blocks of several aircraft there open out like a fan.
   */
  private sideFor(h: History, motion: Motion, v: FlightView, at: number): number {
    const p = motion.anchorAt(v.key, at);
    if (p) {
      const { field } = sitesFor(h);
      const f = field(airportIdForPlace(v.place, v.project));
      if ((p.x - f.x) ** 2 + (p.y - f.y) ** 2 < 220 ** 2) {
        const out = outward(f, p);
        return sideTowards(out.x, out.y);
      }
    }
    return v.flightNumber % 2;
  }

  private drawBlocks(ctx: Canvas2D, v: View, craft: Craft[], f: Frame, motion: Motion): void {
    const { history, naming } = f;
    const { c } = this;
    // Layouts are worked out at a rounded zoom so that zooming does not redo them every frame.
    const zoom = Math.pow(2, Math.round(Math.log2(v.zoom) * 4) / 4);
    const k = symbolScale(zoom);
    this.layouts.use([this.id(motion), motion.revision, this.id(naming), zoom, f.selected ?? '', f.hovered ?? ''].join('|'));
    const scene = (mark: number): Scene => {
      const at = mark * MARK_MS;
      // Positions already lag events by `reactMs`; words are read with the same lag.
      const w = this.worldFor(history, at - MOTION.reactMs);
      const airports = new Map(w.airports.map((a) => [a.id, a]));
      const items: BlockItem[] = [];
      for (const view of w.flights) {
        const p = this.pastPose(motion, view.key, at);
        if (!p || p.aboard) continue;
        // A layout is on screen for the half second after it is worked out, so
        // it is worked out for where everything will be in the middle of that.
        const px = (p.x + Math.cos(p.heading) * p.speed * AHEAD) * zoom;
        const py = (p.y + Math.sin(p.heading) * p.speed * AHEAD) * zoom;
        const full = view.key === f.selected || view.key === f.hovered;
        const lines = this.linesFor(view, p, at, airports, naming, full, zoom, false);
        const r = clearance(lengthOf(view, p, zoom), view.key === f.selected);
        if (lines.length === 0) {
          items.push({ key: view.key, x: px, y: py, r: r * 0.7, w: 0, h: 0, near: false, rank: 0, prefer: 0 });
          continue;
        }
        const s = this.sizeOf(lines);
        // Lean away from the direction of flight, so the block is not flown over.
        items.push({ key: view.key, x: px, y: py, r, w: s.w, h: s.h, near: short(lines, view), rank: rankOf(view, full), prefer: this.sideFor(history, motion, view, at) });
      }
      const sites = sitesFor(history);
      const reach = 9 * k;
      const fixed: Box[] = w.airports.map((a) => {
        const s = sites.field(a.id);
        return { x: s.x * zoom - reach, y: s.y * zoom - reach, w: reach * 2, h: reach * 2 };
      });
      for (const l of this.airportLabels(w, motion, zoom, history, naming, f.selected)) {
        fixed.push(l.codeBox);
        if (l.nameBox) fixed.push(l.nameBox);
      }
      const { x0, y0, x1, y1 } = SHEET;
      return { items, fixed, soft: this.softBoxes(zoom), sheet: { x0: x0 * zoom, y0: y0 * zoom, x1: x1 * zoom, y1: y1 * zoom } };
    };
    if (craft.every((x) => x.lines.length === 0)) return;
    const { from, to, mix } = this.layouts.spots(f.t, scene);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    const byKey = new Map(this.hits.map((h) => [h.key, h]));
    const put: Box[] = [];
    const names: Box[] = [];
    for (const l of this.airportLabels(this.worldFor(history, f.t), motion, v.zoom, history, naming, f.selected)) {
      for (const b of [l.codeBox, l.nameBox]) if (b) names.push({ ...b, x: v.ox + b.x, y: v.oy + b.y });
    }
    const inOrder = craft
      .filter((x) => x.lines.length > 0)
      .map((x) => ({ x, rank: rankOf(x.v, x.v.key === f.selected || x.v.key === f.hovered) }))
      .sort((a, b) => b.rank - a.rank || (a.x.v.key < b.x.v.key ? -1 : 1));
    for (const { x, rank } of inOrder) {
      const { w, h } = this.sizeOf(x.lines);
      const r = clearance(x.size, x.v.key === f.selected);
      // Left out where it would print over another. It fades, and stays put while it does.
      let toSpot = to.get(x.v.key) ?? x.v.flightNumber % 2;
      let fromSpot = from.get(x.v.key) ?? toSpot;
      if (crowded(toSpot) && crowded(fromSpot)) continue;
      let shown = x.alpha * (crowded(toSpot) ? 1 - mix : crowded(fromSpot) ? mix : 1);
      if (crowded(toSpot)) toSpot = fromSpot;
      else if (crowded(fromSpot)) fromSpot = toSpot;
      const b = spotOffset(toSpot, r, w, h, short(x.lines, x.v));
      const a = spotOffset(fromSpot, r, w, h, short(x.lines, x.v));
      const o = swing(a, b, mix, r * 0.8 + 2, w, h);
      if (x.x < v.left - 6 || x.x > v.right + 6 || x.y < v.top - 6 || x.y > v.bottom + 6) continue;
      // Slide along the neatline rather than under it.
      const wantX = x.x + o.x;
      const wantY = x.y + o.y;
      let px = Math.min(v.right - w - 6, Math.max(v.left + 6, wantX));
      let py = Math.min(v.bottom - h - 6, Math.max(v.top + 6, wantY));
      // If that pushed it over its own aircraft, let it slip past on one side.
      if (py !== wantY && px < x.x + r && px + w > x.x - r) {
        const over = Math.min(py + h, x.y + r) - Math.max(py, x.y - r);
        const to = x.x + r + w + 12 < v.right ? x.x + r + 6 : x.x - r - 6 - w;
        px += (to - px) * smooth(over / 10);
      } else if (px !== wantX && py < x.y + r && py + h > x.y - r) {
        const over = Math.min(px + w, x.x + r) - Math.max(px, x.x - r);
        const to = x.y + r + h + 10 < v.bottom ? x.y + r + 4 : x.y - r - 4 - h;
        py += (to - py) * smooth(over / 10);
      }
      const bx = Math.round(px * v.dpr) / v.dpr;
      const by = Math.round(py * v.dpr) / v.dpr;

      // Whatever the layout intended, never print over a block that matters more, or an airport's name.
      let deep = 0;
      for (const o of rank === 0 ? [...names, ...put] : put) deep = Math.max(deep, Math.min(Math.min(bx + w, o.x + o.w) - Math.max(bx, o.x), Math.min(by + h, o.y + o.h) - Math.max(by, o.y)));
      if (rank < 3) shown *= 1 - smooth((deep - 1) / 4);
      if (shown < 0.02) continue;
      if (shown > x.alpha * 0.5) put.push({ x: bx, y: by, w, h });

      // The leader runs from the aircraft to the nearest point of the block.
      if (!short(x.lines, x.v)) {
        const lost = x.v.status === 'lost';
        const nx = Math.min(bx + w + 3, Math.max(bx - 3, x.x));
        const ny = Math.min(by + h - 2, Math.max(by + 4, x.y));
        const dx = nx - x.x;
        const dy = ny - x.y;
        const d = Math.sqrt(dx * dx + dy * dy);
        const start = x.v.key === f.selected ? r : x.size * 0.36;
        if (d > start + (lost ? 9 : 3)) {
          if (lost) ctx.setLineDash([3, 3]);
          ctx.strokeStyle = x.lines[0]!.ink;
          ctx.globalAlpha = shown * (lost ? 0.9 : 0.55);
          ctx.lineWidth = 0.75;
          ctx.beginPath();
          ctx.moveTo(x.x + (dx / d) * start, x.y + (dy / d) * start);
          ctx.lineTo(nx, ny);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
      ctx.globalAlpha = shown;
      x.lines.forEach((l, i) => {
        const y = by + i * LINE + 11;
        ctx.font = l.font;
        ctx.fillStyle = l.ink;
        print(ctx, v, c, l.text, bx, y);
        if (l.tanker) {
          // A boom and drogue: taking on fuel.
          const tx = bx + textWidth(ctx, l.font, l.text) + 5;
          ctx.fillRect(tx, y - 9, 8, 1.5);
          ctx.fillRect(tx + 3.25, y - 9, 1.5, 6);
          ctx.fillRect(tx + 1.5, y - 3, 5, 1.5);
        }
      });
      const hit = byKey.get(x.v.key);
      if (hit) hit.block = { x: bx - 3, y: by - 2, w: w + 6, h: h + 4 };
    }
    ctx.globalAlpha = 1;
  }

  // --------------------------------------------------------------- queries --

  locate(history: History, key: string, t: number): Located | null {
    const rec = history.flights.get(key);
    if (!rec || !flightAt(history, rec, t)) return null;
    const p = motionFor(history, this.live).poseAt(key, t);
    return p ? { x: p.x, y: p.y, heading: p.heading } : null;
  }

  hit(px: number, py: number): string | null {
    let best: string | null = null;
    let least = Infinity;
    for (const h of this.hits) {
      const d = Math.sqrt((h.x - px) ** 2 + (h.y - py) ** 2);
      if (d <= h.r && d < least) {
        least = d;
        best = h.key;
      }
    }
    if (best) return best;
    for (let i = this.hits.length - 1; i >= 0; i--) {
      const b = this.hits[i]!.block;
      if (b && px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) return this.hits[i]!.key;
    }
    return null;
  }

  fit(history: History, t: number, width: number, height: number, keys?: readonly string[]): Camera {
    const list = keys ?? worldAt(history, t).flights.map((x) => x.key);
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const key of list) {
      const p = this.locate(history, key, t);
      if (!p) continue;
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x);
      y1 = Math.max(y1, p.y);
    }
    const whole = this.home(width, height);
    if (x0 === Infinity) return whole;
    const zoom = Math.min((width - MARGIN * 2) / (x1 - x0 + 240), (height - MARGIN - FOOT - BAND) / (y1 - y0 + 200), 2.6);
    return clampCamera({ x: (x0 + x1) / 2, y: (y0 + y1) / 2 + (FOOT - MARGIN) / 2 / Math.max(whole.zoom, zoom), zoom: Math.max(whole.zoom, zoom) }, width, height);
  }

  home(width: number, height: number): Camera {
    return homeCamera(width, height);
  }

  async ready(): Promise<void> {
    await Promise.all([fontsReady(), loadSites()]);
  }

  dispose(): void {
    this.base = null;
    this.baseKey = '';
    this.trail.clear();
    this.worlds.clear();
    this.worldsOf = null;
    this.layouts.use('');
  }
}

export function createChartRenderer(): ChartRenderer {
  return new Renderer();
}

export { clampCamera, homeCamera };
