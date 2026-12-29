/**
 * The engine runs in the main process. It owns the sources, keeps the events
 * for the current mode, and hands them to whoever is listening. It is the only
 * thing that touches the disk.
 */

import fs from 'node:fs';
import path from 'node:path';
import type {
  EngineMessage,
  EngineMode,
  EngineStatus,
  PreciseState,
  RadarEvent,
  SourceStatus,
} from '../core/events';
import type { SourceAdapter, SourceSink } from '../sources/types';

export interface EngineOptions {
  /** The app's own data folder. The only place the engine writes. */
  dataDir: string;
  appVersion: string;
  initialMode?: EngineMode;
  /** Build the adapters for a mode. Injected so tests can pass fakes. */
  adapters: (mode: EngineMode) => SourceAdapter[];
  /** Precise mode controls, supplied by the hooks module. */
  precise?: {
    state(): Promise<PreciseState>;
    install(): Promise<PreciseState>;
    uninstall(): Promise<PreciseState>;
  };
}

type Listener = (message: EngineMessage) => void;

/** Events older than this are not loaded on start. Replay can ask for more. */
const DEFAULT_LOOKBACK_MS = 24 * 60 * 60 * 1000;
/** Events held in memory. Past this, the longest-finished flights are let go. */
const MAX_EVENTS = 600_000;

/**
 * Drop whole flights, least recently heard first, until at most `target`
 * events remain. A flight heard from in the last ten minutes is always kept,
 * and so is the parent of any flight that is kept.
 */
export function pruneFlights(events: RadarEvent[], target: number, now = Date.now()): RadarEvent[] {
  const last = new Map<string, number>();
  const count = new Map<string, number>();
  const parent = new Map<string, string>();
  for (const e of events) {
    if (e.t > (last.get(e.flight) ?? 0)) last.set(e.flight, e.t);
    count.set(e.flight, (count.get(e.flight) ?? 0) + 1);
    if (e.kind === 'open' && e.parent) parent.set(e.flight, e.parent);
  }
  // A family is heard from whenever any member is.
  const rootOf = (flight: string): string => {
    let f = flight;
    for (let i = 0; i < 8 && parent.has(f); i++) f = parent.get(f)!;
    return f;
  };
  const familyLast = new Map<string, number>();
  const familyCount = new Map<string, number>();
  for (const [flight, t] of last) {
    const root = rootOf(flight);
    if (t > (familyLast.get(root) ?? 0)) familyLast.set(root, t);
    familyCount.set(root, (familyCount.get(root) ?? 0) + (count.get(flight) ?? 0));
  }
  const drop = new Set<string>();
  let remaining = events.length;
  const oldestFirst = [...familyLast].sort((a, b) => a[1] - b[1]);
  for (const [root, t] of oldestFirst) {
    if (remaining <= target || now - t < 10 * 60_000) break;
    drop.add(root);
    remaining -= familyCount.get(root) ?? 0;
  }
  return drop.size === 0 ? events : events.filter((e) => !drop.has(rootOf(e.flight)));
}

export class Engine {
  private mode: EngineMode;
  private since: number;
  private events: RadarEvent[] = [];
  private listeners = new Set<Listener>();
  private adapters: SourceAdapter[] = [];
  private sourceStatus = new Map<string, SourceStatus>();
  private generation = 0;
  private prefs: Record<string, unknown> | null = null;
  private prefsTimer: NodeJS.Timeout | null = null;
  private starting: Promise<void> = Promise.resolve();
  private preciseInstalled = false;
  private loading = true;

  constructor(private readonly options: EngineOptions) {
    this.mode = options.initialMode ?? 'live';
    this.since = Date.now() - DEFAULT_LOOKBACK_MS;
  }

  async start(): Promise<void> {
    await this.precise.state().catch(() => undefined);
    this.starting = this.restart();
    await this.starting;
  }

  async stop(): Promise<void> {
    this.generation++;
    await Promise.all(this.adapters.map((a) => a.stop().catch(() => undefined)));
    this.adapters = [];
    this.flushPrefs();
  }

  getMode(): EngineMode {
    return this.mode;
  }

  status(): EngineStatus {
    return {
      mode: this.mode,
      sources: [...this.sourceStatus.values()],
      since: this.since,
      appVersion: this.options.appVersion,
      precise: this.preciseInstalled,
      loading: this.loading,
    };
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener({ type: 'reset', mode: this.mode, events: this.events.slice(), status: this.status() });
    return () => {
      this.listeners.delete(listener);
    };
  }

  async setMode(mode: EngineMode): Promise<void> {
    if (mode === this.mode) return;
    this.mode = mode;
    this.since = Date.now() - DEFAULT_LOOKBACK_MS;
    this.starting = this.restart();
    await this.starting;
  }

  /** Reload with history going back to `since`. Used by replay to open an earlier day. */
  async loadSince(since: number): Promise<void> {
    // Already covered, but perhaps still loading: wait for it either way.
    if (since >= this.since) return this.starting;
    this.since = since;
    this.starting = this.restart();
    await this.starting;
  }

  get precise(): NonNullable<EngineOptions['precise']> {
    const controls = this.options.precise;
    if (!controls) {
      return {
        state: async () => ({ installed: false }),
        install: async () => ({ installed: false, message: 'Precise mode is not available in this build.' }),
        uninstall: async () => ({ installed: false }),
      };
    }
    // Every answer also updates the status the window sees.
    const track = async (result: Promise<PreciseState>): Promise<PreciseState> => {
      const state = await result;
      if (state.installed !== this.preciseInstalled) {
        this.preciseInstalled = state.installed;
        this.broadcast({ type: 'status', status: this.status() });
      }
      return state;
    };
    return {
      state: () => track(controls.state()),
      install: () => track(controls.install()),
      uninstall: () => track(controls.uninstall()),
    };
  }

  // ------------------------------------------------------------ sources ----

  private async restart(): Promise<void> {
    const generation = ++this.generation;
    const stopping = this.adapters;
    this.adapters = [];
    await Promise.all(stopping.map((a) => a.stop().catch(() => undefined)));
    // Another restart began while the old sources were stopping. It owns the next start.
    if (generation !== this.generation) return;
    this.events = [];
    this.sourceStatus.clear();
    this.loading = true;
    this.broadcast({ type: 'reset', mode: this.mode, events: [], status: this.status() });

    // History from every source is gathered first and merged by time, so a
    // hold reported by a hook lands between the right two session-file events.
    // Once history is in, events are passed on as they arrive.
    const backlog: RadarEvent[] = [];
    let live = false;

    const adapters = this.options.adapters(this.mode);
    this.adapters = adapters;
    await Promise.all(
      adapters.map(async (adapter) => {
        const sink: SourceSink = {
          emit: (events) => {
            if (generation !== this.generation || events.length === 0) return;
            if (live) this.append(events);
            else for (const event of events) backlog.push(event);
          },
          status: (status) => {
            if (generation !== this.generation) return;
            this.sourceStatus.set(status.id, status);
            this.broadcast({ type: 'status', status: this.status() });
          },
        };
        try {
          await adapter.start(sink, { since: this.since });
        } catch {
          // An adapter failing to start must never take the app down, and its
          // error text may hold paths, so it is not passed on.
          sink.status({ id: adapter.id, state: 'error', message: 'This source could not be read.' });
        }
      }),
    );
    if (generation !== this.generation) return;

    backlog.sort((a, b) => a.t - b.t);
    this.events = backlog.length > MAX_EVENTS ? pruneFlights(backlog, Math.floor(MAX_EVENTS * 0.75)) : backlog;
    live = true;
    this.loading = false;
    this.broadcast({ type: 'reset', mode: this.mode, events: this.events.slice(), status: this.status() });
  }

  private append(events: RadarEvent[]): void {
    for (const e of events) this.events.push(e);
    if (this.events.length > MAX_EVENTS) {
      // Memory is bounded by letting whole flights go, oldest first, never by
      // cutting a flight's history in half. Everyone listening starts again
      // from what is left, so the window sheds the same flights.
      this.events = pruneFlights(this.events, Math.floor(MAX_EVENTS * 0.75));
      this.broadcast({ type: 'reset', mode: this.mode, events: this.events.slice(), status: this.status() });
      return;
    }
    this.broadcast({ type: 'events', events });
  }

  private broadcast(message: EngineMessage): void {
    for (const listener of this.listeners) {
      try {
        listener(message);
      } catch {
        // A closed window is not the engine's problem.
      }
    }
  }

  // -------------------------------------------------------------- prefs ----

  private prefsPath(): string {
    return path.join(this.options.dataDir, 'prefs.json');
  }

  private loadPrefs(): Record<string, unknown> {
    if (this.prefs) return this.prefs;
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(this.prefsPath(), 'utf8'));
      this.prefs = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      this.prefs = {};
    }
    return this.prefs;
  }

  getPref(key: string): unknown {
    return this.loadPrefs()[key];
  }

  setPref(key: string, value: unknown): void {
    this.loadPrefs()[key] = value;
    if (this.prefsTimer) return;
    this.prefsTimer = setTimeout(() => this.flushPrefs(), 400);
  }

  flushPrefs(): void {
    if (this.prefsTimer) {
      clearTimeout(this.prefsTimer);
      this.prefsTimer = null;
    }
    if (!this.prefs) return;
    try {
      fs.mkdirSync(this.options.dataDir, { recursive: true });
      const tmp = `${this.prefsPath()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.prefs, null, 2));
      fs.renameSync(tmp, this.prefsPath());
    } catch {
      // Preferences are a convenience. Losing them is not an error worth showing.
    }
  }
}
