import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { WorldView } from '../../core/world';
import { clockTime, groundStopSentence, statusSentence } from '../../core/words';
import { store, useFlight, useStore, useWorld } from '../app/store';
import './board.css';
import { FlapCanvas, type Strip } from './FlapCanvas';
import { GLYPHS, fit } from './flaps';
import { headerHeight, layoutBoard, type BoardLayout, type ColumnId } from './layout';
import { quietReason, sourceTrouble } from './quiet';
import { INK, boardRows, steadyPlaces, type BoardRow, type HeldPlace } from './rows';
import { keepPlaces, layOut, pageRows, untidy, type Plan } from './slots';

/** How long a page stays up, and how long the board waits after someone turns one by hand. */
const PAGE_MS = 20_000;
const PAGE_HAND_MS = 60_000;
/** With one page there is nothing to turn to, so it is only put back in order this often. */
const TIDY_MS = 60_000;
/** Replay faster than this changes values too quickly for flaps to keep up. */
const FLAP_RATE_MAX = 8;

const BRIGHT_COLUMNS: ReadonlySet<ColumnId> = new Set(['flight', 'to', 'status', 'remarks']);
const CLOCK_CELLS = 5;

function showOnMap(key: string): void {
  store.select(key);
  store.setView('map');
}

export function BoardView() {
  const s = useStore();
  const world = useWorld(2);
  const root = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number; dpr: number } | null>(null);

  useLayoutEffect(() => {
    const el = root.current!;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight, dpr: window.devicePixelRatio });
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, []);

  const layout = useMemo(() => (size ? layoutBoard(size.w, size.h) : null), [size]);

  const held = useRef(new Map<string, HeldPlace>());
  const contents = useMemo(() => {
    const { urgent, rest } = boardRows(world);
    // Replay shows each moment exactly; only the live board is steadied.
    if (!s.isLive()) {
      held.current.clear();
      return { urgent, rest };
    }
    const now = performance.now();
    const ids = new Set([...urgent, ...rest].map((r) => r.id));
    for (const id of held.current.keys()) if (!ids.has(id)) held.current.delete(id);
    return { urgent: steadyPlaces(urgent, held.current, now), rest: steadyPlaces(rest, held.current, now) };
  }, [world, s]);

  // A page turn moves to `page` and lays the board out afresh.
  const [turned, setTurned] = useState({ page: 0, count: 0 });
  const last = useRef<{ plan: Plan; turn: number; layout: BoardLayout; epoch: number; t: number } | null>(null);
  const plan = useMemo(() => {
    if (!layout) return null;
    const l = last.current;
    const jumped = l !== null && (world.t < l.t || (s.replay !== null && !s.replay.playing && world.t !== l.t));
    const fresh = l === null || l.turn !== turned.count || l.layout !== layout || l.epoch !== s.epoch || jumped;
    const next = fresh ? layOut(contents, layout.rows) : keepPlaces(l.plan, contents);
    last.current = { plan: next, turn: turned.count, layout, epoch: s.epoch, t: world.t };
    return next;
  }, [contents, layout, turned.count, s, s.epoch, s.replay, world.t]);

  const waitUntil = useRef(0);
  const turnedAt = useRef(performance.now());
  const urgentIds = useRef<ReadonlySet<string>>(new Set());
  urgentIds.current = new Set(contents.urgent.map((r) => r.id));
  const pageCount = plan?.pages.length ?? 1;
  const shown = Math.min(turned.page, pageCount - 1);
  useEffect(() => {
    const id = setInterval(() => {
      const now = performance.now();
      if (now < waitUntil.current) return;
      const plan = last.current?.plan;
      if (pageCount === 1 && now - turnedAt.current < TIDY_MS && !(plan && untidy(plan, urgentIds.current))) return;
      turnedAt.current = now;
      setTurned((was) => ({ page: (Math.min(was.page, pageCount - 1) + 1) % pageCount, count: was.count + 1 }));
    }, PAGE_MS);
    return () => clearInterval(id);
  }, [pageCount]);

  const turn = useCallback(
    (by: number) => {
      waitUntil.current = performance.now() + PAGE_HAND_MS;
      setTurned((was) => ({ page: (Math.min(was.page, pageCount - 1) + by + pageCount) % pageCount, count: was.count + 1 }));
    },
    [pageCount],
  );

  const rows = useMemo(() => (plan ? pageRows(plan, shown, contents) : []), [plan, shown, contents]);
  const instant = s.replay !== null && s.replay.playing && s.replay.rate > FLAP_RATE_MAX;
  const empty = world.flights.length === 0 ? quietReason(s, world.t) : null;

  return (
    <div
      ref={root}
      className="board"
      onPointerMove={() => {
        // A moving pointer means someone is reading. A parked one must not stop the board.
        waitUntil.current = Math.max(waitUntil.current, performance.now() + PAGE_MS);
      }}
    >
      {layout && size && (
        <>
          <Flaps layout={layout} size={size} rows={rows} time={clockTime(world.t)} notice={empty?.flaps ?? null} instant={instant} />
          <Header layout={layout} world={world} page={shown} pageCount={pageCount} turn={turn} quiet={empty?.sentence ?? null} />
          <Lines layout={layout} rows={rows} turn={pageCount > 1 ? turn : null} />
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ flaps ----

function Flaps(props: {
  layout: BoardLayout;
  size: { w: number; h: number; dpr: number };
  rows: Array<BoardRow | null>;
  time: string;
  /** Ten characters shown in the Flight column when there are no flights. */
  notice: string | null;
  /** Set values without turning the flaps. */
  instant: boolean;
}) {
  const { layout, size, rows, time, notice, instant } = props;
  const canvas = useRef<HTMLCanvasElement>(null);
  const flaps = useRef<FlapCanvas | null>(null);
  const [ready, setReady] = useState(0);

  useEffect(() => {
    let cancelled = false;
    // The characters are drawn once into an atlas, so the typeface must be in first.
    void Promise.all([400, 700].map((w) => document.fonts.load(`${w} ${layout.scale.type}px ${getComputedStyle(document.documentElement).getPropertyValue('--mono')}`, GLYPHS))).then(() => {
      if (cancelled || !canvas.current) return;
      flaps.current ??= new FlapCanvas(canvas.current);
      const { cellW, cellH, pitch, type } = layout.scale;
      const strips: Strip[] = [{ x: layout.right - CLOCK_CELLS * cellW, y: layout.headerY + (headerHeight(layout.scale) - cellH) / 2, cells: CLOCK_CELLS, drum: 'clock' }];
      for (let r = 0; r < layout.rows; r++) {
        for (const c of layout.columns) strips.push({ x: c.x, y: layout.rowsY + r * pitch, cells: c.cells, drum: c.drum });
      }
      flaps.current.setGeometry({ width: size.w, height: size.h, cellW, cellH, type, strips }, size.dpr);
      setReady((n) => n + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [layout, size]);

  useEffect(
    () => () => {
      flaps.current?.dispose();
      flaps.current = null;
    },
    [],
  );

  useLayoutEffect(() => {
    const f = flaps.current;
    if (!f || ready === 0) return;
    f.setText(0, fit(time, CLOCK_CELLS, 'right'), INK.bright, 0, instant);
    let strip = 1;
    for (let r = 0; r < layout.rows; r++) {
      const row = rows[r];
      let order = r * 2;
      for (const c of layout.columns) {
        const text = row ? row.cells[c.id] : r === 0 && c.id === 'flight' && notice ? notice : '';
        const ink = row ? (BRIGHT_COLUMNS.has(c.id) ? row.ink : row.detailInk) : INK.plain;
        f.setText(strip++, fit(text, c.cells, c.align), ink, order, instant);
        order += c.cells;
      }
    }
    f.commit();
  }, [ready, layout, rows, time, notice, instant]);

  return <canvas ref={canvas} className="board-flaps" aria-hidden="true" />;
}

// ----------------------------------------------------------------- header ----

function Header(props: {
  layout: BoardLayout;
  world: WorldView;
  page: number;
  pageCount: number;
  turn: (by: number) => void;
  quiet: string | null;
}) {
  const { layout, world, page, pageCount, turn, quiet } = props;
  const s = useStore();
  const selected = useFlight(s.selected);
  const { scale } = layout;
  const stop = world.groundStop;
  const height = headerHeight(layout.scale);
  const clockWidth = CLOCK_CELLS * scale.cellW;
  const trouble = quiet === null ? sourceTrouble(s) : null;

  return (
    <>
      <header
        className="board-header"
        data-stop={stop !== null}
        data-title={stop ? Math.min(scale.title, 28) : scale.title}
        data-label={scale.label}
        style={{ left: layout.left, top: layout.headerY, width: layout.right - layout.left - clockWidth - scale.cellW, height }}
      >
        <h1>{stop ? 'Ground stop' : 'Departures'}</h1>
        {stop ? (
          <p>{groundStopSentence(stop)}</p>
        ) : quiet ? (
          <p>{quiet}</p>
        ) : trouble ? (
          <p>{trouble}</p>
        ) : selected ? (
          <p>
            <span className="mono board-callsign">{selected.callsign}</span>
            <span className="board-sentence">{statusSentence(selected)}</span>
          </p>
        ) : null}
        {selected && (
          <button className="link" onClick={() => showOnMap(selected.key)}>
            Show {stop ? selected.callsign : ''} on the map
          </button>
        )}
        <div className="board-controls">
          {pageCount > 1 && (
            <button className="link" onClick={() => turn(1)} title="Next page (Page Down)">
              Page <span className="mono">{page + 1}</span> of <span className="mono">{pageCount}</span>
            </button>
          )}
        </div>
      </header>
      <div className="board-labels" data-label={scale.label} style={{ top: layout.labelsY }} aria-hidden="true">
        {layout.columns.map((c) => (
          <span key={c.id} style={{ left: c.x, width: c.width, textAlign: c.align }}>
            {c.label}
          </span>
        ))}
      </div>
    </>
  );
}

// ------------------------------------------------------------------ lines ----

/** The line to frame: the flight's own, or its swarm's when it has none. */
function markedRow(rows: ReadonlyArray<BoardRow | null>, selected: string | null): number {
  if (selected === null) return -1;
  const own = rows.findIndex((r) => r?.id === selected);
  return own >= 0 ? own : rows.findIndex((r) => r?.flight === selected);
}

/** Invisible buttons over the drawn rows: clicking, focus and screen readers. */
function Lines({ layout, rows, turn }: { layout: BoardLayout; rows: Array<BoardRow | null>; turn: ((by: number) => void) | null }) {
  const s = useStore();
  const list = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
      if (event.target instanceof HTMLElement && event.target.closest('input, select, textarea, [role="slider"]')) return;
      if (turn && (event.key === 'PageDown' || event.key === 'PageUp')) {
        event.preventDefault();
        turn(event.key === 'PageDown' ? 1 : -1);
        return;
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      if (rows.length === 0) return;
      event.preventDefault();
      const by = event.key === 'ArrowDown' ? 1 : -1;
      const at = markedRow(rows, store.selected);
      let next = at < 0 ? 0 : at + by;
      // Pass blank rows, and a swarm's line: it selects its parent, just above.
      while (next >= 0 && next < rows.length && (!rows[next] || rows[next]!.flight === store.selected)) next += by;
      if (!rows[next]) return;
      store.select(rows[next]!.flight);
      list.current?.querySelector<HTMLElement>(`[data-row="${next}"]`)?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rows, turn]);

  const open = (event: KeyboardEvent, row: BoardRow) => {
    if (event.key === 'Enter' && s.selected === row.flight) {
      event.preventDefault();
      showOnMap(row.flight);
    }
  };

  const marked = markedRow(rows, s.selected);
  const inset = Math.round(layout.scale.cellW / 2);
  return (
    <ol className="board-lines" ref={list} aria-label="Flights">
      {rows.map((row, i) => row && (
        <li key={row.id} style={{ top: layout.rowsY + i * layout.scale.pitch, height: layout.scale.cellH }}>
          <button
            className="board-line"
            data-row={i}
            style={{ left: layout.left - inset, width: layout.right - layout.left + inset * 2 }}
            aria-pressed={i === marked}
            aria-label={row.spoken}
            onClick={() => store.select(row.flight)}
            onDoubleClick={() => showOnMap(row.flight)}
            onKeyDown={(event) => open(event, row)}
          />
        </li>
      ))}
    </ol>
  );
}
