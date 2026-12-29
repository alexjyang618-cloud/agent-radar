/**
 * The one store. It holds the event history and the few pieces of interface
 * state every region shares: the clock, the selection, the view.
 *
 * The map's draw loop reads `store.history` and `store.now()` directly every
 * frame. React components use the hooks at the bottom.
 */

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { EngineMessage, EngineMode, EngineStatus } from '../../core/events';
import { applyEvents, createHistory, flightAt, worldAt, type FlightView, type History, type WorldView } from '../../core/world';
import { engine } from './bridge';

export type View = 'map' | 'board';

export interface ReplayClock {
  /** Replay time at the moment of `wall`. */
  t: number;
  /** performance.now() when `t` was set. */
  wall: number;
  playing: boolean;
  /** Replay seconds per real second. */
  rate: number;
}

class RadarStore {
  history: History = createHistory();
  /** Bumps whenever events arrive or everything is replaced. */
  historyVersion = 0;
  /** Bumps only when everything is replaced (mode change, day load). */
  epoch = 0;
  mode: EngineMode = 'live';
  status: EngineStatus | null = null;
  connected = false;

  view: View = 'map';
  selected: string | null = null;
  following = false;
  railOpen = true;
  replay: ReplayClock | null = null;

  private version = 0;
  private listeners = new Set<() => void>();
  private notifyQueued = false;
  private unsubscribe: (() => void) | null = null;

  // --------------------------------------------------------------- time ----

  /** The time everything on screen should be drawn for. */
  now(): number {
    const r = this.replay;
    if (!r) return Date.now();
    if (!r.playing) return r.t;
    return Math.min(Date.now(), r.t + (performance.now() - r.wall) * r.rate);
  }

  isLive(): boolean {
    return this.replay === null;
  }

  // ------------------------------------------------------------- engine ----

  connect(): void {
    if (this.unsubscribe) return;
    this.unsubscribe = engine.subscribe((message) => this.receive(message));
  }

  private receive(message: EngineMessage): void {
    switch (message.type) {
      case 'reset': {
        const h = createHistory();
        applyEvents(h, message.events);
        this.history = h;
        this.mode = message.mode;
        this.status = message.status;
        this.connected = true;
        this.historyVersion++;
        this.epoch++;
        if (this.selected && !h.flights.has(this.selected)) this.selected = null;
        break;
      }
      case 'events':
        applyEvents(this.history, message.events);
        this.historyVersion++;
        break;
      case 'status':
        this.status = message.status;
        this.mode = message.status.mode;
        break;
    }
    this.changed();
  }

  // ------------------------------------------------------------ actions ----

  setView(view: View): void {
    if (this.view === view) return;
    this.view = view;
    this.changed();
  }

  select(key: string | null): void {
    if (this.selected === key) return;
    this.selected = key;
    if (key === null) this.following = false;
    this.changed();
  }

  setFollowing(following: boolean): void {
    if (this.following === following) return;
    this.following = following && this.selected !== null;
    this.changed();
  }

  setRailOpen(open: boolean): void {
    if (this.railOpen === open) return;
    this.railOpen = open;
    this.changed();
  }

  async setMode(mode: EngineMode): Promise<void> {
    if (mode === this.mode) return;
    this.replay = null;
    this.selected = null;
    this.following = false;
    this.changed();
    await engine.setMode(mode);
  }

  /** Move the clock to a past moment and stop there. */
  scrubTo(t: number): void {
    const clamped = Math.min(t, Date.now());
    this.replay = { t: clamped, wall: performance.now(), playing: false, rate: this.replay?.rate ?? 1 };
    this.changed();
  }

  play(rate?: number): void {
    const t = this.now();
    this.replay = { t, wall: performance.now(), playing: true, rate: rate ?? this.replay?.rate ?? 1 };
    this.changed();
  }

  pause(): void {
    if (!this.replay) return;
    this.replay = { ...this.replay, t: this.now(), wall: performance.now(), playing: false };
    this.changed();
  }

  /** Return to the present. */
  goLive(): void {
    if (!this.replay) return;
    this.replay = null;
    this.changed();
  }

  // ---------------------------------------------------------- subscribe ----

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getVersion = (): number => this.version;

  /** Coalesce bursts of events into one notification per frame. */
  private changed(): void {
    this.version++;
    if (this.notifyQueued) return;
    this.notifyQueued = true;
    queueMicrotask(() => {
      this.notifyQueued = false;
      for (const listener of this.listeners) listener();
    });
  }
}

export const store = new RadarStore();

/** Re-render when anything in the store changes. Read fields off `store`. */
export function useStore(): RadarStore {
  useSyncExternalStore(store.subscribe, store.getVersion);
  return store;
}

/** A counter that ticks `hz` times a second, to refresh time-derived views. */
export function useTick(hz: number): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 1000 / hz);
    return () => clearInterval(id);
  }, [hz]);
  return tick;
}

/** The world at the store's clock, refreshed on new events and `hz` times a second. */
export function useWorld(hz = 2): WorldView {
  const s = useStore();
  const tick = useTick(hz);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => worldAt(s.history, s.now()), [s.history, s.historyVersion, s.replay, tick]);
}

/** One flight at the store's clock. Unlike the world list, it never ages out. */
export function useFlight(key: string | null, hz = 2): FlightView | null {
  const s = useStore();
  const tick = useTick(hz);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => {
    if (!key) return null;
    const rec = s.history.flights.get(key);
    return rec ? flightAt(s.history, rec, s.now()) : null;
  }, [key, s.history, s.historyVersion, s.replay, tick]);
}
