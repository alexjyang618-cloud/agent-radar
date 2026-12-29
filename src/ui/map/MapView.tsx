import { useEffect, useRef } from 'react';
import { PLAIN } from '../../core/names';
import { groundStopAt } from '../../core/world';
import { store } from '../app/store';
import type { Camera } from './api';
import { CameraRig, Slide, type Size } from './camera';
import { BAND } from './margin';
import { createChartRenderer } from './renderer';
import { clampCamera, homeWithin } from './view';
import './map.css';

/** A drag shorter than this is a click. */
const SLOP = 4;
/** Zoom used when following from far out. */
const FOLLOW_ZOOM = 1.6;
/** The closed Flights tab stands in the corner; the chart starts below it. */
const TAB = { top: 20, width: 150 } as const;

const cssNumber = (name: string): number => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
const cssMs = (name: string): number => {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return parseFloat(v) * (v.endsWith('ms') ? 1 : 1000);
};

/** Runs the chart on a canvas until `stop` is called. */
function run(canvas: HTMLCanvasElement): () => void {
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const chart = createChartRenderer();
  const rig = new CameraRig((c, size) => clampCamera(c, size.width, size.height));
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const rail = cssNumber('--rail-w');
  const panel = cssNumber('--panel-w');
  const slide = cssMs('--dur-2');

  const size: Size = { width: 0, height: 0 };
  /** What the chart is to be framed within, once everything has finished sliding. */
  const target = () => ({
    left: store.railOpen ? rail : 0,
    right: store.selected ? panel : 0,
    top: (store.railOpen ? 0 : TAB.top) + (grounded ? BAND : 0),
    bottom: 0,
  });
  let grounded = false;
  const first = target();
  const slides = { left: new Slide(first.left, slide), right: new Slide(first.right, slide), top: new Slide(first.top, slide) };
  /** What is drawn now. The renderer makes room for the ground stop band itself, so that clips get it too. */
  const inset = { ...first };
  let dpr = 1;
  let atHome = true;
  let hovered: string | null = null;
  let pointer: { x: number; y: number } | null = null;
  let last = 0;
  let raf = 0;
  let stopped = false;
  let epoch = store.epoch;

  /** The whole chart, framed in the part of the window no panel covers. */
  const home = (): Camera => homeWithin(size.width, size.height, target());

  /**
   * The camera moved just enough that the selected flight is clear of both
   * panels. The scale is kept: a chart shrunk to fit beside them could not be read.
   */
  const clearOf = (cam: Camera): Camera => {
    const p = store.selected ? chart.locate(store.history, store.selected, store.now()) : null;
    if (!p) return cam;
    const x = size.width / 2 + (p.x - cam.x) * cam.zoom;
    const y = size.height / 2 + (p.y - cam.y) * cam.zoom;
    const room = 130;
    const x0 = (store.railOpen ? rail : 0) + room;
    const x1 = size.width - panel - room;
    const dx = x - Math.max(x0, Math.min(x1, x));
    const dy = y - Math.max(110, Math.min(size.height - 110, y));
    return dx === 0 && dy === 0 ? cam : clampCamera({ x: cam.x + dx / cam.zoom, y: cam.y + dy / cam.zoom, zoom: cam.zoom }, size.width, size.height);
  };

  const measure = () => {
    const box = canvas.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return;
    const nextDpr = window.devicePixelRatio || 1;
    if (box.width === size.width && box.height === size.height && nextDpr === dpr) return;
    size.width = box.width;
    size.height = box.height;
    dpr = nextDpr;
    canvas.width = Math.round(size.width * dpr);
    canvas.height = Math.round(size.height * dpr);
    if (atHome) rig.set(home());
    else rig.now = clampCamera(rig.now, size.width, size.height);
  };

  const frame = (at: number) => {
    raf = 0;
    if (stopped) return;
    const dt = Math.min(0.1, last ? (at - last) / 1000 : 0);
    last = at;
    measure();
    if (size.width > 0) {
      rig.instant = reduced.matches;
      const t = store.now();
      const stop = groundStopAt(store.history, t) !== null;
      if (stop !== grounded) {
        grounded = stop;
        if (atHome) rig.goTo(home(), at, slide);
      }
      // The neatline slides with the panels: same time, same curve.
      const want = target();
      for (const side of ['left', 'right', 'top'] as const) {
        const to = side === 'top' && grounded ? want.top - BAND : want[side];
        slides[side].go(to, at);
        inset[side] = reduced.matches ? to : slides[side].at(at);
      }

      if (store.epoch !== epoch) {
        epoch = store.epoch;
        hovered = null;
      }
      if (store.following && store.selected) {
        atHome = false;
        const p = chart.locate(store.history, store.selected, t);
        if (p) rig.follow(p.x, p.y, { px: (size.width + want.left - want.right) / 2, py: (size.height + want.top) / 2 }, dt, size);
      }
      rig.step(at, dt, size);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      chart.draw({
        ctx,
        width: size.width,
        height: size.height,
        dpr,
        history: store.history,
        t,
        camera: rig.now,
        naming: PLAIN,
        selected: store.selected,
        hovered,
        inset,
        corner: store.railOpen ? 0 : TAB.width,
        viewT: at,
        live: store.isLive(),
        still: reduced.matches,
      });

      const over = pointer && !drag ? chart.hit(pointer.x, pointer.y) : null;
      hovered = drag ? hovered : over;
      canvas.dataset.over = hovered ? 'flight' : '';
      // For scripts/check-map.mjs, which has no other way to see the camera.
      const { x, y, zoom } = rig.now;
      const camera = `${x.toFixed(1)} ${y.toFixed(1)} ${zoom.toFixed(4)}`;
      if (canvas.dataset.camera !== camera) canvas.dataset.camera = camera;
    }
    schedule();
  };

  const schedule = () => {
    if (!raf && !stopped && !document.hidden) raf = requestAnimationFrame(frame);
  };

  // -------------------------------------------------------------- pointer --

  let drag: { id: number; x: number; y: number; moved: boolean; vx: number; vy: number; at: number } | null = null;

  const place = (e: PointerEvent | WheelEvent | MouseEvent) => {
    const box = canvas.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };

  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 || drag) return;
    const p = place(e);
    canvas.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: p.x, y: p.y, moved: false, vx: 0, vy: 0, at: e.timeStamp };
  };

  const onMove = (e: PointerEvent) => {
    const p = place(e);
    pointer = p;
    if (!drag || e.pointerId !== drag.id) return;
    const dx = p.x - drag.x;
    const dy = p.y - drag.y;
    if (!drag.moved) {
      if (Math.abs(dx) + Math.abs(dy) < SLOP) return;
      drag.moved = true;
      rig.halt();
      if (store.following) store.setFollowing(false);
      canvas.dataset.drag = 'true';
    }
    atHome = false;
    rig.pan(dx, dy, size);
    const dt = Math.max(1, e.timeStamp - drag.at) / 1000;
    const k = Math.min(1, dt * 18);
    drag.vx += (dx / dt - drag.vx) * k;
    drag.vy += (dy / dt - drag.vy) * k;
    drag.at = e.timeStamp;
    drag.x = p.x;
    drag.y = p.y;
  };

  const onUp = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    delete canvas.dataset.drag;
    if (d.moved) {
      if (e.timeStamp - d.at < 60) rig.release(d.vx, d.vy);
      return;
    }
    if (e.type === 'pointerup') store.select(chart.hit(d.x, d.y));
  };

  const onLeave = () => {
    pointer = null;
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const p = place(e);
    const lines = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    // A trackpad pinch arrives as a wheel with ctrl held and small steps.
    const amount = Math.max(-240, Math.min(240, e.deltaY * lines)) * (e.ctrlKey ? 0.01 : 0.0022);
    atHome = false;
    rig.zoomBy(Math.exp(-amount), p.x, p.y, size);
  };

  const onDouble = (e: MouseEvent) => {
    const p = place(e);
    if (chart.hit(p.x, p.y)) return;
    atHome = false;
    rig.zoomBy(e.shiftKey ? 0.5 : 2, p.x, p.y, size);
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))) return;
    const cx = (size.width + inset.left - inset.right) / 2;
    const cy = size.height / 2;
    switch (e.key) {
      case '+':
      case '=':
        atHome = false;
        rig.zoomBy(1.5, cx, cy, size);
        break;
      case '-':
      case '_':
        atHome = false;
        rig.zoomBy(1 / 1.5, cx, cy, size);
        break;
      case '0':
        if (store.following) store.setFollowing(false);
        rig.goTo(home(), performance.now(), 620);
        atHome = true;
        break;
      case 'f':
      case 'F': {
        if (!store.selected) return;
        const on = !store.following;
        store.setFollowing(on);
        break;
      }
      default:
        return;
    }
    e.preventDefault();
  };

  const onVisible = () => {
    last = 0;
    if (document.hidden && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
    schedule();
  };

  // Opening or closing the rail reframes the whole-chart view, and only that.
  let railOpen = store.railOpen;
  let selected = store.selected;
  let following = store.following;
  const offStore = store.subscribe(() => {
    const now = performance.now();
    const moved = store.railOpen !== railOpen || store.selected !== selected;
    if (store.following !== following) {
      following = store.following;
      if (following) rig.halt();
      if (following && size.width > 0 && rig.now.zoom < FOLLOW_ZOOM) {
        const left = store.railOpen ? rail : 0;
        rig.zoomBy(FOLLOW_ZOOM / rig.now.zoom, (size.width + left - panel) / 2, size.height / 2, size);
      }
    }
    if (!moved) return;
    railOpen = store.railOpen;
    selected = store.selected;
    if (size.width === 0 || store.following) return;
    if (atHome) rig.goTo(home(), now, slide);
    else if (selected) {
      const to = clearOf(rig.now);
      if (to !== rig.now) rig.goTo(to, now, slide * 2);
    }
  });

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('pointerleave', onLeave);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('dblclick', onDouble);
  window.addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', onVisible);

  void chart.ready().then(schedule);

  return () => {
    stopped = true;
    if (raf) cancelAnimationFrame(raf);
    offStore();
    window.removeEventListener('keydown', onKey);
    document.removeEventListener('visibilitychange', onVisible);
    canvas.removeEventListener('pointerdown', onDown);
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerup', onUp);
    canvas.removeEventListener('pointercancel', onUp);
    canvas.removeEventListener('pointerleave', onLeave);
    canvas.removeEventListener('wheel', onWheel);
    canvas.removeEventListener('dblclick', onDouble);
    chart.dispose();
  };
}

export function MapView() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => run(ref.current!), []);
  return <canvas ref={ref} className="map-canvas" aria-label="Chart of running agents" role="img" />;
}
