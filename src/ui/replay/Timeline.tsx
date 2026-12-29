import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { DAY, SPANS, dayName, dayStart } from '../../core/timeline/ruler';
import { MOMENT_WORD, flightMoments, flightSegments } from '../../core/timeline/segments';
import { flightsBetween, groundStopStretches, trafficProfile, type TrafficProfile } from '../../core/timeline/traffic';
import { follow, rangeOf, withSpan, type AxisRange, type AxisView } from '../../core/timeline/window';
import { clockTimeSeconds } from '../../core/words';
import type { History } from '../../core/world';
import { engine } from '../app/bridge';
import { store, useStore, useTick } from '../app/store';
import { DayMenu } from './DayMenu';
import { ExportPanel } from './ExportPanel';
import { NextGlyph, NowGlyph, PauseGlyph, PlayGlyph, PrevGlyph } from './glyphs';
import { BUCKET_PX, paintLane, paintTrack, snap } from './paint';
import { loadFonts, palette, type Palette } from './palette';
import './timeline.css';

const RATES = [1, 8, 60] as const;
const STEP_MS = 10_000;
const BIG_STEP_MS = 60_000;
/** Room at the right end so the playhead's index is not cut off at now. */
const END_PAD = 6;
/** New events redraw the traffic at most this often. */
const TRAFFIC_EVERY_MS = 250;
/** How close a click on the lane must be to a moment to land exactly on it. */
const SNAP_PX = 6;

const earliest = (): number => Math.min(store.status?.since ?? Infinity, store.history.t0);

/** Move the clock. Reaching now means returning to it; playing carries on playing. */
function seek(t: number): void {
  if (t >= Date.now()) {
    store.goLive();
    return;
  }
  const playing = store.replay?.playing === true;
  store.scrubTo(Math.max(earliest(), t));
  if (playing) store.play();
}

function togglePlay(rate: number): void {
  if (store.isLive()) store.scrubTo(Date.now());
  else if (store.replay?.playing) store.pause();
  else store.play(rate);
}

/** The next moment of the selected flight before or after the clock, if there is one. */
function neighbour(direction: -1 | 1) {
  const rec = store.selected ? store.history.flights.get(store.selected) : undefined;
  if (!rec) return undefined;
  const t = store.now();
  const moments = flightMoments(rec);
  // Half a second of slack, so stepping back twice does not stick on one moment.
  return direction > 0 ? moments.find((m) => m.t > t + 1) : moments.findLast((m) => m.t < t - 500);
}

function jump(direction: -1 | 1): void {
  const m = neighbour(direction);
  if (!m) return;
  store.scrubTo(m.t);
}

/** Mouse clicks do not take focus, so Space keeps meaning play and pause. */
const keepFocus = (e: { preventDefault(): void }) => e.preventDefault();

/** The instrument along the bottom of the window: scrub, play, return to now, export. */
export function Timeline() {
  const s = useStore();
  useTick(2);
  const [rate, setRate] = useState<number>(1);
  const [span, setSpan] = useState<number>(SPANS[1]!.ms);
  const [loadingDay, setLoadingDay] = useState<number | null>(null);
  const [day, setDay] = useState<number | null>(null);
  const [failedDay, setFailedDay] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);
  const clip = useRef<AxisRange | null>(null);
  const view = useRef<AxisView>({ span: SPANS[1]!.ms, end: null });
  const peak = useRef<HTMLSpanElement>(null);
  const request = useRef(0);

  const live = s.isLive();
  const playing = live || s.replay?.playing === true;
  const t = s.now();

  const changeSpan = useCallback((ms: number) => {
    view.current = withSpan(view.current, ms, store.now(), Date.now(), store.isLive());
    setSpan(ms);
  }, []);

  const changeRate = (next: number) => {
    setRate(next);
    if (store.replay?.playing) store.play(next);
  };

  const openDay = async (start: number) => {
    const mine = ++request.current;
    setFailedDay(null);
    if (start === dayStart(Date.now())) {
      setLoadingDay(null);
      setDay(null);
      store.goLive();
      return;
    }
    view.current = { span: DAY, end: start + DAY };
    setSpan(DAY);
    setDay(start);
    store.scrubTo(start);
    if ((store.status?.since ?? Infinity) > start) {
      const selected = store.selected;
      setLoadingDay(start);
      try {
        await engine.loadSince(start);
      } catch {
        if (mine === request.current) setFailedDay(start);
      }
      if (mine !== request.current) return;
      setLoadingDay(null);
      if (selected && store.history.flights.has(selected)) store.select(selected);
    }
    // Go to where the day begins to be interesting.
    const { first } = flightsBetween(store.history, start, dayStart(start, 1));
    store.scrubTo(first ?? start + DAY / 2);
  };

  // Switching between live and demo data abandons whatever day was open.
  useEffect(() => {
    request.current++;
    setLoadingDay(null);
    setFailedDay(null);
    setDay(null);
  }, [s.mode]);

  useEffect(() => {
    if (live) setDay(null);
  }, [live]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const target = e.target;
      if (target instanceof HTMLInputElement) return;
      const step = e.shiftKey ? BIG_STEP_MS : STEP_MS;
      switch (e.key) {
        case ' ':
          // A control reached with the keyboard keeps its own Space.
          if (target instanceof HTMLElement && target !== document.body && target.matches(':focus-visible')) return;
          togglePlay(rate);
          break;
        case 'ArrowLeft':
          seek(store.now() - step);
          break;
        case 'ArrowRight':
          if (store.isLive()) return;
          seek(store.now() + step);
          break;
        case 'l':
        case 'L':
          store.goLive();
          break;
        case '[':
          jump(-1);
          break;
        case ']':
          jump(1);
          break;
        default:
          return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rate]);

  const rec = s.selected ? s.history.flights.get(s.selected) : undefined;
  const before = rec && neighbour(-1);
  const after = rec && neighbour(1);

  let message: ReactNode = null;
  if (loadingDay !== null) message = `Loading ${dayName(loadingDay)}`;
  else if (failedDay !== null) message = `${dayName(failedDay)} could not be loaded`;
  else if (!s.connected) message = 'Loading';
  else if (s.history.flights.size === 0) message = 'No history yet';
  else if (day !== null && t >= day && t < day + DAY && flightsBetween(s.history, day, dayStart(day, 1)).flights === 0) {
    message = `No flights on ${dayName(day)}`;
  }

  return (
    <footer className="timeline" data-replay={!live} aria-label="Timeline">
      <button
        className="tl-play"
        title={playing ? 'Pause (Space)' : 'Play (Space)'}
        aria-label={playing ? 'Pause' : 'Play'}
        onMouseDown={keepFocus}
        onClick={() => togglePlay(rate)}
      >
        {playing ? <PauseGlyph /> : <PlayGlyph />}
      </button>

      <div className="tl-clock mono">
        <div className="tl-time">
          <span className="tl-state">{live ? 'NOW' : 'REPLAY'}</span>
          <LiveClock />
        </div>
        <div className="tl-rates" role="group" aria-label="Replay speed">
          {RATES.map((r) => (
            <button
              key={r}
              aria-pressed={!live && rate === r}
              disabled={live}
              title={live ? 'Step back in time to replay faster' : `Replay at ${r}x`}
              onMouseDown={keepFocus}
              onClick={() => changeRate(r)}
            >
              {r}x
            </button>
          ))}
        </div>
      </div>

      <div className="tl-gutter mono">
        {rec && (
          <div className="tl-lane">
            <button
              disabled={!before}
              title={before ? `Previous ${MOMENT_WORD[before.kind]} ([)` : 'Nothing earlier'}
              aria-label="Previous moment"
              onMouseDown={keepFocus}
              onClick={() => jump(-1)}
            >
              <PrevGlyph />
            </button>
            <span>{rec.callsign}</span>
            <button
              disabled={!after}
              title={after ? `Next ${MOMENT_WORD[after.kind]} (])` : 'Nothing later'}
              aria-label="Next moment"
              onMouseDown={keepFocus}
              onClick={() => jump(1)}
            >
              <NextGlyph />
            </button>
          </div>
        )}
        <span className="tl-peak" ref={peak} title="Most flights in the air at once in the time shown" />
      </div>

      <Track view={view} clip={clip} peak={peak} message={message} span={span} onSpan={changeSpan} />

      <button
        className="tl-now"
        disabled={live}
        title={live ? 'Showing now' : 'Return to now (L)'}
        onMouseDown={keepFocus}
        onClick={() => s.goLive()}
      >
        <NowGlyph />
        <span>Now</span>
      </button>

      <div className="tl-range">
        <div className="tl-spans mono" role="group" aria-label="Time shown">
          {SPANS.map((x) => (
            <button
              key={x.ms}
              aria-pressed={span === x.ms}
              title={x.title}
              onMouseDown={keepFocus}
              onClick={() => changeSpan(x.ms)}
            >
              {x.label}
            </button>
          ))}
        </div>
        <DayMenu t={t} loading={loadingDay} onPick={(d) => void openDay(d)} />
      </div>

      <div className="tl-export">
        <button
          className="button"
          aria-expanded={exporting}
          disabled={s.history.flights.size === 0 && !exporting}
          onMouseDown={keepFocus}
          onClick={() => setExporting(true)}
        >
          Export clip
        </button>
      </div>

      {exporting && (
        <ExportPanel
          onRange={(r) => {
            clip.current = r;
          }}
          onClose={() => {
            clip.current = null;
            setExporting(false);
          }}
        />
      )}
    </footer>
  );
}

/** Written straight to the page every frame, so 60x replay runs smoothly without re-rendering anything. */
function LiveClock() {
  const ref = useRef<HTMLTimeElement>(null);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const text = clockTimeSeconds(store.now());
      if (ref.current && ref.current.textContent !== text) ref.current.textContent = text;
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, []);
  return <time ref={ref} />;
}

interface TrackProps {
  view: { current: AxisView };
  clip: { current: AxisRange | null };
  /** Shows the highest count on the axis, which is what the profile is scaled to. */
  peak: { current: HTMLSpanElement | null };
  message: ReactNode;
  span: number;
  onSpan(ms: number): void;
}

function Track({ view, clip, peak, message, span, onSpan }: TrackProps) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const spanRef = useRef(span);
  spanRef.current = span;

  useEffect(() => {
    const el = box.current!;
    const cv = canvas.current!;
    const ctx = cv.getContext('2d')!;
    const p = palette();
    let width = 0;
    let height = 0;
    let raf = 0;
    let painted = '';
    let fonts = 0;
    let pointer: { x: number; y: number } | null = null;
    let dragging = false;
    let moved = false;
    let wheel = 0;
    const traffic = trafficCache();

    const resize = new ResizeObserver(() => {
      width = el.clientWidth;
      height = el.clientHeight;
      painted = '';
    });
    resize.observe(el);
    void loadFonts().then(() => {
      fonts = 1;
      painted = '';
    });

    const axisWidth = () => Math.max(1, width - END_PAD);
    const timeAt = (x: number, r: AxisRange) => r.from + (x / axisWidth()) * (r.to - r.from);

    const drag = (now: number) => {
      if (!pointer) return;
      const w = axisWidth();
      const v = view.current;
      let end = v.end ?? now;
      // Held past either end, the axis runs under the playhead.
      if (pointer.x < 0) end -= v.span * 0.02 * Math.min(1, -pointer.x / 80);
      if (pointer.x > w) end = Math.min(now, end + v.span * 0.02 * Math.min(1, (pointer.x - w) / 80));
      end = Math.max(end, Math.min(now, earliest() + v.span));
      view.current = { ...v, end };
      const r = { from: end - v.span, to: end };
      let t = Math.max(earliest(), Math.min(now, timeAt(Math.min(w, Math.max(0, pointer.x)), r)));
      if (!moved && pointer.y < 18) t = nearestMoment(pointer.x, r) ?? t;
      if (store.replay?.t !== t || store.replay.playing) store.scrubTo(t);
    };

    const nearestMoment = (x: number, r: AxisRange): number | null => {
      const rec = store.selected ? store.history.flights.get(store.selected) : undefined;
      if (!rec) return null;
      let best: number | null = null;
      let distance = SNAP_PX;
      for (const m of flightMoments(rec)) {
        const d = Math.abs(((m.t - r.from) / (r.to - r.from)) * axisWidth() - x);
        if (d <= distance) {
          distance = d;
          best = m.t;
        }
      }
      return best;
    };

    const frame = () => {
      raf = requestAnimationFrame(frame);
      const now = Date.now();
      if (store.replay?.playing && store.now() >= now) store.goLive();
      if (dragging) drag(now);
      const t = store.now();
      const live = store.isLive();
      view.current = follow(view.current, t, now, live);
      if (width === 0) return;
      const dpr = window.devicePixelRatio || 1;
      const r = rangeOf(view.current, now);
      const pxPerMs = ((width - END_PAD) * dpr) / view.current.span;
      const profile = traffic(store.history, store.historyVersion, r, ((r.to - r.from) / axisWidth()) * BUCKET_PX, axisWidth(), now);
      const range = clip.current;
      const key = [
        Math.round(r.to * pxPerMs), Math.round(t * pxPerMs), live, live || Math.floor(t / 1000), width, height, dpr, fonts,
        profile.id, store.selected, dragging ? '' : pointer?.x, range?.from, range?.to, store.status?.since,
      ].join('|');
      if (key === painted) return;
      painted = key;
      if (peak.current) peak.current.textContent = profile.value.peak > 0 ? `Peak ${profile.value.peak}` : '';
      if (cv.width !== Math.round(width * dpr) || cv.height !== Math.round(height * dpr)) {
        cv.width = Math.round(width * dpr);
        cv.height = Math.round(height * dpr);
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      paint(ctx, p, {
        width, height, dpr, t, now, live, range: r, traffic: profile.value, clip: range,
        hover: pointer && !dragging ? timeAt(pointer.x, r) : null,
      });
    };
    frame();

    const place = (e: PointerEvent) => {
      const rect = el.getBoundingClientRect();
      pointer = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || !store.connected) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      place(e);
      dragging = true;
      moved = false;
      drag(Date.now());
    };
    const move = (e: PointerEvent) => {
      const from = pointer?.x;
      place(e);
      if (dragging && from !== undefined && Math.abs(pointer!.x - from) > 0) moved = true;
    };
    const up = () => {
      if (!dragging) return;
      drag(Date.now());
      dragging = false;
      // Let go at the right end, with the axis up to date, and you are back at now.
      const now = Date.now();
      const { end } = view.current;
      if (pointer && pointer.x >= axisWidth() && end !== null && now - end < view.current.span * 0.01) store.goLive();
    };
    const leave = () => {
      if (!dragging) pointer = null;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      wheel += e.deltaY;
      if (Math.abs(wheel) < 80) return;
      const i = SPANS.findIndex((x) => x.ms === spanRef.current) + Math.sign(wheel);
      wheel = 0;
      const next = SPANS[i];
      if (next) onSpan(next.ms);
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('pointerleave', leave);
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      cancelAnimationFrame(raf);
      resize.disconnect();
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('pointerleave', leave);
      el.removeEventListener('wheel', onWheel);
    };
  }, [view, clip, peak, onSpan]);

  const t = store.now();
  return (
    <div
      className="tl-track"
      ref={box}
      role="slider"
      tabIndex={0}
      aria-label="Time shown"
      aria-valuemin={0}
      aria-valuemax={Date.now()}
      aria-valuenow={t}
      aria-valuetext={store.isLive() ? 'Now' : `${dayName(t)} ${clockTimeSeconds(t)}`}
    >
      <canvas ref={canvas} />
      {message && <div className="tl-message">{message}</div>}
    </div>
  );
}

/** Recount only when the axis, the scale or the history has moved on. */
function trafficCache() {
  let key = '';
  let history: History | null = null;
  let version = -1;
  let at = 0;
  let id = 0;
  let value: TrafficProfile;
  return (h: History, v: number, r: AxisRange, bucketMs: number, width: number, now: number) => {
    // Buckets sit on fixed moments, so the profile slides without shimmering.
    const first = Math.floor(r.from / bucketMs) * bucketMs;
    const count = Math.ceil(width / BUCKET_PX) + 2;
    const next = `${first}|${bucketMs}|${count}`;
    if (next !== key || h !== history || (v !== version && now - at >= TRAFFIC_EVERY_MS)) {
      value = trafficProfile(h, first, bucketMs, count);
      key = next;
      history = h;
      version = v;
      at = now;
      id++;
    }
    return { id, value };
  };
}

interface TrackFrame {
  width: number;
  height: number;
  dpr: number;
  t: number;
  now: number;
  live: boolean;
  range: AxisRange;
  traffic: TrafficProfile;
  clip: AxisRange | null;
  hover: number | null;
}

const BASE = 36;
const LABEL_Y = 49;

function paint(ctx: CanvasRenderingContext2D, p: Palette, f: TrackFrame): void {
  const { dpr } = f;
  const x1 = f.width - END_PAD;
  const xOf = (t: number) => ((t - f.range.from) / (f.range.to - f.range.from)) * x1;
  const rec = store.selected ? store.history.flights.get(store.selected) : undefined;
  const axis = { ctx, p, dpr, x0: 0, x1, from: f.range.from, to: f.range.to, now: f.now };

  const playhead = snap(Math.min(x1, xOf(f.t)), dpr);
  const hover = f.hover !== null && f.hover <= f.now && f.hover >= f.range.from ? f.hover : null;
  const taken = [];
  if (!f.live) taken.push(flagBox(ctx, p, playhead, x1));
  if (hover !== null) taken.push(flagBox(ctx, p, snap(xOf(hover), dpr), x1));
  const moments = rec ? flightMoments(rec) : [];

  paintTrack({
    ...axis,
    taken,
    marked: new Set(moments.filter((m) => m.kind === 'diverted').map((m) => m.t)),
    top: rec ? 18 : 6,
    base: BASE,
    labelY: LABEL_Y,
    since: earliest(),
    traffic: f.traffic,
    stops: groundStopStretches(store.history, f.range.from, f.range.to),
  });
  if (rec) paintLane(axis, 10, flightSegments(store.history, rec), moments);

  if (f.clip) {
    // The stretch a clip will cover, bracketed on the axis itself.
    const a = snap(Math.max(0, xOf(f.clip.from)), dpr);
    const b = snap(Math.min(x1, xOf(f.clip.to)), dpr);
    if (b >= 0 && a <= x1) {
      ctx.fillStyle = p.ivory0;
      ctx.fillRect(a, BASE - 1, Math.max(3, b - a), 3);
      ctx.fillRect(a, BASE - 5, 1, 11);
      ctx.fillRect(Math.max(a + 2, b - 1), BASE - 5, 1, 11);
    }
  }

  if (hover !== null) {
    const x = snap(xOf(hover), dpr);
    ctx.fillStyle = p.rule2;
    ctx.fillRect(x, 0, 1, BASE);
    flag(ctx, p, x, x1, clockTimeSeconds(hover), false);
  }

  const x = playhead;
  if (x < 0) return;
  ctx.fillStyle = p.ivory0;
  ctx.fillRect(x, 0, 1, f.height);
  ctx.beginPath();
  ctx.moveTo(x - 4, 0);
  ctx.lineTo(x + 5, 0);
  ctx.lineTo(x + 0.5, 6);
  ctx.closePath();
  ctx.fill();
  if (!f.live) flag(ctx, p, x, x1, clockTimeSeconds(f.t), true);
}

/** Where a time label goes on the axis row: whichever side of its line has room. */
function flagBox(ctx: CanvasRenderingContext2D, p: Palette, x: number, x1: number): { x0: number; x1: number } {
  ctx.font = `400 11px ${p.mono}`;
  const w = Math.ceil(ctx.measureText('00:00:00').width) + 8;
  const left = x + w + 1 > x1 + END_PAD ? x - w : x + 1;
  return { x0: left, x1: left + w };
}

function flag(ctx: CanvasRenderingContext2D, p: Palette, x: number, x1: number, text: string, solid: boolean): void {
  const { x0: left, x1: right } = flagBox(ctx, p, x, x1);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = solid ? p.ivory0 : p.ink0;
  ctx.fillRect(left, 39, right - left, 16);
  ctx.fillStyle = solid ? p.ink0 : p.ivory1;
  ctx.fillText(text, left + 4, LABEL_Y + 2);
}
