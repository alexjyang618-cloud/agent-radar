import { useEffect, useMemo, useRef, useState } from 'react';
import { CLIP_SPEEDS, clipRange } from '../../core/timeline/clip';
import { dayName, dayStart } from '../../core/timeline/ruler';
import type { AxisRange } from '../../core/timeline/window';
import { clockTime, clockTimeSeconds } from '../../core/words';
import { engine } from '../app/bridge';
import { store, useStore } from '../app/store';
import { createRenderer } from './chart';
import { LAYOUT_W, createComposer, type ClipSpec } from './export/compose';
import { encodeClip, findFormat, type ClipFormat, type ClipResult } from './export/encode';
import { loadFonts, palette } from './palette';

const PREVIEW_W = 640;
const PREVIEW_H = 360;
const PREVIEW_FPS = 30;
const DEFAULT_RATE = 8;

type Phase =
  | { kind: 'ready' }
  | { kind: 'working'; done: number; total: number }
  | { kind: 'saving' }
  | { kind: 'saved'; name: string; result: ClipResult }
  /** Made, but the save dialog was closed. The clip is kept so it can still be saved. */
  | { kind: 'unsaved'; name: string; result: ClipResult; failed: boolean }
  | { kind: 'failed' };

interface ExportPanelProps {
  onRange(range: AxisRange | null): void;
  onClose(): void;
}

function fileName(range: AxisRange, demo: boolean, container: string): string {
  const d = new Date(range.from);
  const two = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${clockTime(range.from).replace(':', '')}`;
  return `agent-radar-${demo ? 'demo-' : ''}${stamp}.${container}`;
}

const megabytes = (n: number) => `${(n / 1_000_000).toFixed(1)} MB`;

/** Choose a stretch, see exactly what the clip will look like, and save it. */
export function ExportPanel({ onRange, onClose }: ExportPanelProps) {
  const s = useStore();
  const earliest = Math.max(s.status?.since ?? 0, Number.isFinite(s.history.t0) ? s.history.t0 : 0);
  const fits = (rate: number) => Date.now() - earliest >= rate * 15_000;

  const [rate, setRate] = useState(() => (fits(DEFAULT_RATE) ? DEFAULT_RATE : 1));
  const [followSelected, setFollowSelected] = useState(true);
  const [showNames, setShowNames] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: 'ready' });
  const [format, setFormat] = useState<ClipFormat | null | 'checking'>('checking');
  const [renderer] = useState(createRenderer);
  const preview = useRef<HTMLCanvasElement>(null);
  const abort = useRef<AbortController | null>(null);
  const [anchor, setAnchor] = useState(() => store.now());

  const working = phase.kind === 'working' || phase.kind === 'saving';

  useEffect(() => {
    void findFormat().then(setFormat);
    return () => {
      abort.current?.abort();
      renderer.dispose();
    };
  }, [renderer]);

  // The clip is about the moment under the playhead. It moves when the
  // playhead is put somewhere, not while replay is running.
  const { replay } = s;
  useEffect(() => {
    // Once a clip exists (saved, or made and not yet saved) the moment it
    // covers is settled. Moving it would discard the clip and its message.
    if (working || replay?.playing || phase.kind !== 'ready') return;
    const id = setTimeout(() => setAnchor(replay ? replay.t : Date.now()), 100);
    return () => clearTimeout(id);
  }, [replay, working, phase.kind]);

  const selected = s.selected ? s.history.flights.get(s.selected) : undefined;
  const follow = selected && followSelected ? selected.key : null;

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const wanted = useMemo(() => clipRange(anchor, rate, earliest, Date.now()), [anchor, rate, s.epoch]);
  const next: ClipSpec = useMemo(
    () => ({ history: s.history, range: wanted, rate, follow, showNames, demo: s.mode === 'demo', since: s.status?.since ?? wanted.from }),
    [s.history, wanted, rate, follow, showNames, s.mode, s.status?.since],
  );

  // From the moment export starts until an option changes, the panel is about
  // that one clip. New events, the playhead and the selection do not touch it.
  const settled = useRef({ spec: next, rec: selected });
  if (phase.kind === 'ready') settled.current = { spec: next, rec: selected };
  const { spec, rec } = settled.current;
  const { range } = spec;

  useEffect(() => onRange(range), [range, onRange]);

  const choose = (change: () => void) => {
    change();
    setPhase({ kind: 'ready' });
  };

  // The preview is the clip: the same composer, drawn small, looping.
  useEffect(() => {
    if (working) return;
    const ctx = preview.current?.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    let last = -Infinity;
    let stopped = false;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    void Promise.all([loadFonts(), renderer.ready()]).then(() => {
      if (stopped) return;
      const composer = createComposer(renderer, spec, palette());
      const started = performance.now();
      const draw = (wall: number) => {
        if (!still) raf = requestAnimationFrame(draw);
        if (wall - last < 1000 / PREVIEW_FPS - 2) return;
        last = wall;
        const at = still ? 0.5 : (Math.max(0, wall - started) / 15_000) % 1;
        composer.draw(ctx, at, ctx.canvas.width / LAYOUT_W);
      };
      raf = requestAnimationFrame(draw);
    });
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
    };
  }, [renderer, spec, working]);

  const save = async (name: string, result: ClipResult) => {
    setPhase({ kind: 'saving' });
    try {
      const saved = await engine.saveFile(name, result.bytes);
      setPhase(saved ? { kind: 'saved', name: saved, result } : { kind: 'unsaved', name, result, failed: false });
    } catch {
      setPhase({ kind: 'unsaved', name, result, failed: true });
    }
  };

  const start = async () => {
    if (!format || format === 'checking') return;
    const controller = new AbortController();
    abort.current = controller;
    const { signal } = controller;
    setPhase({ kind: 'working', done: 0, total: format.fps * 15 });
    try {
      const small = preview.current?.getContext('2d');
      const result = await encodeClip(
        createRenderer,
        spec,
        format,
        (done, total, canvas) => {
          if (done % 6 !== 0 && done !== total) return;
          setPhase({ kind: 'working', done, total });
          if (small) {
            small.setTransform(1, 0, 0, 1, 0, 0);
            small.imageSmoothingQuality = 'high';
            small.drawImage(canvas, 0, 0, small.canvas.width, small.canvas.height);
          }
        },
        signal,
      );
      await save(fileName(range, spec.demo, format.container), result);
    } catch {
      setPhase(signal.aborted ? { kind: 'ready' } : { kind: 'failed' });
    }
  };

  const dismiss = useRef(onClose);
  dismiss.current = () => {
    // The first Escape stops the work, the next closes the panel.
    if (phase.kind === 'working') abort.current?.abort();
    else if (phase.kind !== 'saving') onClose();
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      dismiss.current();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);

  const dpr = window.devicePixelRatio || 1;
  const when = dayStart(range.from) === dayStart(Date.now()) ? '' : `${dayName(range.from)}, `;

  return (
    <section className="xp" aria-label="Export clip">
      <canvas
        ref={preview}
        className="xp-preview"
        width={Math.round(PREVIEW_W * dpr)}
        height={Math.round(PREVIEW_H * dpr)}
        aria-label="Preview of the clip"
      />
      <div className="xp-side">
        <button className="close" aria-label="Close" title="Close (Esc)" disabled={phase.kind === 'saving'} onClick={onClose} />
        <h2>Export a 15-second clip</h2>
        <p className="xp-when mono">
          {when}
          {clockTimeSeconds(range.from)} to {clockTimeSeconds(range.to)}
        </p>

        <fieldset disabled={working}>
          <legend>Speed</legend>
          {CLIP_SPEEDS.map((c) => (
            <label key={c.rate} className="xp-row" data-off={!fits(c.rate)}>
              <input
                type="radio"
                name="clip-speed"
                checked={rate === c.rate}
                disabled={!fits(c.rate)}
                onChange={() => choose(() => setRate(c.rate))}
              />
              <span className="mono xp-rate">{c.rate}x</span>
              <span>{c.covers}</span>
            </label>
          ))}
        </fieldset>

        {rec && (
          <fieldset disabled={working}>
            <legend>Camera</legend>
            <label className="xp-row">
              <input type="radio" name="clip-camera" checked={followSelected} onChange={() => choose(() => setFollowSelected(true))} />
              <span>
                Follow <span className="mono">{rec.callsign}</span>
              </span>
            </label>
            <label className="xp-row">
              <input type="radio" name="clip-camera" checked={!followSelected} onChange={() => choose(() => setFollowSelected(false))} />
              <span>All traffic</span>
            </label>
          </fieldset>
        )}

        <fieldset disabled={working}>
          <legend>Names</legend>
          <label className="xp-row">
            <input type="checkbox" checked={showNames} onChange={() => choose(() => setShowNames(!showNames))} />
            <span>Show real project and file names</span>
          </label>
        </fieldset>

        <div className="xp-foot">
          <p className="xp-status" role="status">
            <Status phase={phase} format={format} />
          </p>
          <div className="xp-actions">
            {phase.kind === 'saved' ? (
              <button className="button" onClick={() => setPhase({ kind: 'ready' })}>
                New clip
              </button>
            ) : (
              <button
                className="button button-primary"
                disabled={working || !format || format === 'checking'}
                onClick={() => {
                  if (phase.kind === 'unsaved') void save(phase.name, phase.result);
                  else void start();
                }}
              >
                {phase.kind === 'unsaved' ? 'Save clip' : 'Export clip'}
              </button>
            )}
            {phase.kind === 'working' && (
              <button className="button" onClick={() => abort.current?.abort()}>
                Cancel
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function Status({ phase, format }: { phase: Phase; format: ClipFormat | null | 'checking' }) {
  switch (phase.kind) {
    case 'working':
      return (
        <span className="mono">
          Frame {String(phase.done).padStart(3, ' ')} of {phase.total}
        </span>
      );
    case 'saving':
      return <>Saving</>;
    case 'saved':
      return (
        <>
          Clip saved, {megabytes(phase.result.bytes.length)}
          <span className="mono xp-file">{phase.name}</span>
        </>
      );
    case 'unsaved':
      return <>{phase.failed ? 'The clip could not be written there. Try another folder.' : 'Not saved. The clip is still here.'}</>;
    case 'failed':
      return <>The clip could not be made. Nothing was saved.</>;
    case 'ready':
      if (format === 'checking') return <>Checking video formats</>;
      if (format === null) return <>This computer has no video encoder the app can use.</>;
      return (
        <>
          1920 x 1080, {format.fps} fps, {format.name}
        </>
      );
  }
}
