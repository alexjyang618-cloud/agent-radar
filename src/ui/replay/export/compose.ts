/**
 * The finished picture: the chart, and a slim caption strip under it carrying
 * the name, the date, a running clock and a moving tape of time. The preview
 * and the encoder both draw through here, so what is previewed is what is saved.
 */

import {
  CLIP_SECONDS,
  clampCamera,
  ease,
  frameTime,
  smoothSeries,
  unionCamera,
  type CameraLike,
} from '../../../core/timeline/clip';
import { DAY, fullDate } from '../../../core/timeline/ruler';
import { groundStopStretches, trafficProfile, type TrafficProfile } from '../../../core/timeline/traffic';
import type { AxisRange } from '../../../core/timeline/window';
import { PLAIN, redactedNaming, type Naming } from '../../../core/names';
import { clockTimeSeconds } from '../../../core/words';
import { groundStopAt, type History } from '../../../core/world';
import type { Camera, Canvas2D, ChartRenderer } from '../../map/api';
import { BUCKET_PX, paintTrack } from '../paint';
import type { Palette } from '../palette';

export const CLIP_WIDTH = 1920;
export const CLIP_HEIGHT = 1080;
/**
 * The picture is laid out at 1280 by 720 and drawn at 1.5 times, so 11px chart
 * type is still readable when the clip is watched small in a feed.
 */
export const CLIP_SCALE = 1.5;
export const LAYOUT_W = CLIP_WIDTH / CLIP_SCALE;
export const LAYOUT_H = CLIP_HEIGHT / CLIP_SCALE;
const STRIP_H = 56;
const CHART_H = LAYOUT_H - STRIP_H;

export interface ClipSpec {
  history: History;
  range: AxisRange;
  rate: number;
  /** Flight the camera follows. Null frames all traffic. */
  follow: string | null;
  /** Off by default everywhere. Only the checkbox turns it on. */
  showNames: boolean;
  demo: boolean;
  since: number;
}

export interface ClipComposer {
  /** `at` runs from 0 (first frame) to 1 (end). `scale` is device pixels per layout pixel. */
  draw(ctx: Canvas2D, at: number, scale: number): void;
}

/** The naming a clip uses. Redacted unless the user asked for real names. */
export function clipNaming(history: History, showNames: boolean): Naming {
  return showNames ? PLAIN : redactedNaming([...history.airports.values()]);
}

export function createComposer(renderer: ChartRenderer, spec: ClipSpec, p: Palette): ClipComposer {
  const naming = clipNaming(spec.history, spec.showNames);
  const camera = planCamera(renderer, spec);
  const tape = createTape(spec, p);

  return {
    draw(ctx, at, scale) {
      const t = frameTime(spec.range, at, 1);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, LAYOUT_W, CHART_H);
      ctx.clip();
      renderer.draw({
        ctx,
        width: LAYOUT_W,
        height: CHART_H,
        dpr: scale,
        history: spec.history,
        t,
        // The ring keeps its own slow time, however fast the replay runs.
        viewT: at * CLIP_SECONDS * 1000,
        camera: camera(at),
        naming,
        selected: spec.follow,
        hovered: null,
      });
      ctx.restore();
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.save();
      drawStrip(ctx, spec, p, t, scale, tape);
      ctx.restore();
    },
  };
}

// ----------------------------------------------------------------- strip ----

const PAD = 24;

type Tape = (ctx: Canvas2D, t: number, x0: number, x1: number, scale: number) => void;

function drawStrip(ctx: Canvas2D, spec: ClipSpec, p: Palette, t: number, scale: number, tape: Tape): void {
  const top = CHART_H;
  ctx.fillStyle = p.ink0;
  ctx.fillRect(0, top, LAYOUT_W, STRIP_H);
  ctx.fillStyle = p.rule2;
  ctx.fillRect(0, top, LAYOUT_W, 1 / scale);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  const rule = (x: number) => {
    ctx.fillStyle = p.rule1;
    ctx.fillRect(x, top, 1 / scale, STRIP_H);
  };
  const baseline = top + 35;

  let x = PAD;
  ctx.font = `700 20px ${p.sans}`;
  ctx.fillStyle = p.ivory0;
  ctx.fillText('Agent Radar', x, baseline);
  x += Math.ceil(ctx.measureText('Agent Radar').width) + PAD;
  rule(x);
  if (spec.demo) {
    x += 16;
    ctx.font = `700 16px ${p.mono}`;
    ctx.fillStyle = p.ivory0;
    ctx.fillText('DEMO', x, baseline);
    x += Math.ceil(ctx.measureText('DEMO').width) + 16;
    rule(x);
  }

  // From the right: clock, then date above speed. Mono, so nothing shifts as it runs.
  ctx.font = `400 28px ${p.mono}`;
  const clock = clockTimeSeconds(t);
  const clockW = Math.ceil(ctx.measureText('00:00:00').width);
  let right = LAYOUT_W - PAD - clockW;
  ctx.fillStyle = p.ivory0;
  ctx.fillText(clock, right, top + 38);
  right -= 16;

  ctx.font = `400 12px ${p.mono}`;
  ctx.textAlign = 'right';
  ctx.fillStyle = p.ivory1;
  const date = fullDate(t);
  const timed = spec.rate !== 1;
  ctx.fillText(date, right, timed ? top + 24 : top + 33);
  if (timed) ctx.fillText(`${spec.rate}x speed`, right, top + 40);
  right -= Math.ceil(ctx.measureText('Wed 30 Sep 2026').width) + PAD;
  rule(right);

  tape(ctx, t, x + 1, right, scale);
}

/**
 * Time slides past a fixed mark, as on an altitude tape, with the day's traffic
 * on it. It makes a time-lapse legible: you can see how fast the hour goes by.
 */
function createTape(spec: ClipSpec, p: Palette): Tape {
  const length = spec.range.to - spec.range.from;
  // Show about twice the clip's own length, so the tape moves half its width.
  const span = Math.min(DAY, length * 2);
  let profile: TrafficProfile | null = null;

  return (ctx, t, x0, x1, scale) => {
    const width = x1 - x0;
    const bucketMs = (span / width) * BUCKET_PX;
    if (!profile || profile.bucketMs !== bucketMs) {
      const first = Math.floor((spec.range.from - span) / bucketMs) * bucketMs;
      profile = trafficProfile(spec.history, first, bucketMs, Math.ceil((length + span * 2) / bucketMs));
    }
    const mark = x0 + width / 2;
    paintTrack({
      ctx,
      p,
      dpr: scale,
      x0,
      x1,
      from: t - span / 2,
      to: t + span / 2,
      top: CHART_H + 6,
      base: CHART_H + 36,
      labelY: CHART_H + 49,
      since: spec.since,
      // The tape stops at the moment shown. What comes next has not happened yet.
      now: t,
      traffic: profile,
      stops: groundStopStretches(spec.history, t - span / 2, t),
    });
    ctx.fillStyle = p.ivory0;
    // It stops at the axis, so the labels pass beneath it whole.
    ctx.fillRect(Math.round(mark * scale) / scale, CHART_H, 1, 36);
    ctx.beginPath();
    ctx.moveTo(mark - 3.5, CHART_H);
    ctx.lineTo(mark + 4.5, CHART_H);
    ctx.lineTo(mark + 0.5, CHART_H + 5);
    ctx.closePath();
    ctx.fill();
  };
}

// ---------------------------------------------------------------- camera ----

const SAMPLES = CLIP_SECONDS * 20;

/** Height of the band the chart draws across its top during a ground stop. */
const BAND = 32;
const NEARLY_WHOLE = 1.3;

/** Plan the whole move up front, so it can ease into things before they happen. */
function planCamera(renderer: ChartRenderer, spec: ClipSpec): (at: number) => Camera {
  // A slow push in: enough to feel alive, slow enough not to be noticed.
  const push = (at: number) => 0.92 + 0.08 * ease(at);
  const path = spec.follow ? followPath(renderer, spec, spec.follow) : null;
  if (path) {
    const home = renderer.home(LAYOUT_W, CHART_H);
    return (at) => {
      const { a, b, u } = between(path, at);
      const c = mix(a, b, u);
      return clampCamera({ ...c, zoom: c.zoom * push(at) }, home, LAYOUT_W, CHART_H);
    };
  }

  const open = wideFrame(renderer, spec, 0);
  const stopped = Array.from({ length: SAMPLES + 1 }, (_, i) =>
    groundStopAt(spec.history, frameTime(spec.range, i, SAMPLES)) ? 1 : 0,
  );
  if (!stopped.includes(1)) return (at) => open(push(at));
  // The band takes the top of the chart, so the framing gives way to it and back.
  const banded = wideFrame(renderer, spec, BAND);
  const room = smoothSeries(stopped, (SAMPLES / CLIP_SECONDS) * 0.4);
  return (at) => {
    const { a, b, u } = between(room, at);
    return mix(open(push(at)), banded(push(at)), a + (b - a) * u);
  };
}

function between<T>(path: readonly T[], at: number): { a: T; b: T; u: number } {
  const s = Math.min(path.length - 1, Math.max(0, at * (path.length - 1)));
  const i = Math.floor(s);
  return { a: path[i]!, b: path[Math.min(path.length - 1, i + 1)]!, u: s - i };
}

function mix(a: CameraLike, b: CameraLike, u: number): CameraLike {
  return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, zoom: a.zoom + (b.zoom - a.zoom) * u };
}

/**
 * One framing that holds all traffic for the whole clip, below the top `inset`
 * pixels. A camera chasing a crowd only looks nervous.
 */
function wideFrame(renderer: ChartRenderer, spec: ClipSpec, inset: number): (push: number) => CameraLike {
  const height = CHART_H - inset;
  const cameras: Camera[] = [];
  for (let i = 0; i <= 30; i++) cameras.push(renderer.fit(spec.history, frameTime(spec.range, i, 30), LAYOUT_W, height));
  const home = renderer.home(LAYOUT_W, height);
  const traffic = unionCamera(cameras, LAYOUT_W, height);
  // Nearly the whole chart is worse than the whole chart: it slices an airfield
  // off one edge to gain nothing.
  const all = traffic.zoom < home.zoom * NEARLY_WHOLE ? home : traffic;
  return (push) => {
    const c = clampCamera({ ...all, zoom: all.zoom * push }, home, LAYOUT_W, height);
    return { ...c, y: c.y - inset / 2 / c.zoom };
  };
}

function followPath(renderer: ChartRenderer, spec: ClipSpec, key: string): CameraLike[] | null {
  const xs: number[] = [];
  const ys: number[] = [];
  let zoom = Infinity;
  let missing = 0;
  for (let i = 0; i <= SAMPLES; i++) {
    const t = frameTime(spec.range, i, SAMPLES);
    const at = renderer.locate(spec.history, key, t);
    if (!at) {
      // Not on the chart yet, or no longer: stay where it was last seen.
      if (xs.length === 0) missing++;
      else xs.push(xs[xs.length - 1]!), ys.push(ys[ys.length - 1]!);
      continue;
    }
    xs.push(at.x);
    ys.push(at.y);
    if (i % 20 === 0 || zoom === Infinity) {
      zoom = Math.min(zoom, renderer.fit(spec.history, t, LAYOUT_W, CHART_H, [key]).zoom);
    }
  }
  if (xs.length === 0) return null;
  while (missing-- > 0) xs.unshift(xs[0]!), ys.unshift(ys[0]!);

  const sigma = (SAMPLES / CLIP_SECONDS) * 1.2;
  const cx = smoothSeries(xs, sigma);
  const cy = smoothSeries(ys, sigma);
  // Pull back until the aircraft never gets further than a third of the way to
  // the edge. A time-lapse, where it darts about, is framed wider by itself.
  let dx = 1e-6;
  let dy = 1e-6;
  for (let i = 0; i < xs.length; i++) {
    dx = Math.max(dx, Math.abs(xs[i]! - cx[i]!));
    dy = Math.max(dy, Math.abs(ys[i]! - cy[i]!));
  }
  zoom = Math.min(zoom, (LAYOUT_W * 0.33) / dx, (CHART_H * 0.33) / dy);
  return cx.map((x, i) => ({ x, y: cy[i]!, zoom }));
}
