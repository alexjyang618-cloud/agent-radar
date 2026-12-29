/**
 * Flight states.
 *
 * `History` is built by feeding it events. It keeps, for every flight, a set of
 * small time-ordered histories. `worldAt(history, t)` then answers "what did
 * the sky look like at time t" as a pure query. Live view, replay and export
 * are the same query with a different `t`, so they can never disagree.
 *
 * Nothing here knows about pixels. The map turns a flight's `track` into
 * motion; the board turns a `FlightView` into a row.
 */

import type {
  Certainty,
  FaultType,
  HoldReason,
  LandOutcome,
  Place,
  ProjectRef,
  RadarEvent,
  SourceId,
} from './events';
import { airframeFor, type Airframe } from './airframe';
import { assignCode } from './codes';

// ---------------------------------------------------------------- tuning ----

export const TUNING = {
  /** Airborne, no tool running, and nothing heard for this long: lost contact. */
  lostAfterQuietMs: 4 * 60_000,
  /** Airborne with a tool still running and nothing heard for this long: lost contact. */
  lostAfterBusyMs: 20 * 60_000,
  /** This many failed tool calls inside the window is turbulence. */
  turbulenceFailures: 3,
  turbulenceWindowMs: 2 * 60_000,
  /** How long "refuelling" shows after a compaction. */
  refuelShowMs: 20_000,
  /** A parked flight stays on the map and board this long after landing. */
  parkedVisibleMs: 15 * 60_000,
  /** A diverted or lost flight stays visible this long. */
  troubleVisibleMs: 45 * 60_000,
  /** A subagent that has come home disappears after this long. */
  returnedVisibleMs: 25_000,
  /** A hold with nothing heard for this long has been abandoned; it becomes lost contact. */
  holdAbandonedMs: 12 * 60 * 60_000,
  /** A ground stop with no known end is assumed over after this long. */
  groundStopMaxMs: 60 * 60_000,
} as const;

// ----------------------------------------------------------------- types ----

/** The logical state of a flight. Exactly one applies at any moment. */
export type FlightStatus =
  /** On the ground at its home airport: not yet departed, or the turn is finished. */
  | 'parked'
  /** Working. */
  | 'airborne'
  /** Waiting on the user. The one state that must be visible from across the room. */
  | 'holding'
  /** The turn ended in an error. */
  | 'diverted'
  /** Was airborne and has gone silent. Always a guess. */
  | 'lost';

interface Stamped {
  t: number;
}

export interface StatusEntry extends Stamped {
  status: Exclude<FlightStatus, 'lost'>;
  hold?: { reason: HoldReason; certainty: Certainty; id?: string };
  outcome?: LandOutcome;
  fault?: FaultType;
  /** The user's own interruption was recorded, rather than inferred. */
  byUser?: boolean;
}

export interface TrackPoint extends Stamped {
  place: Place;
  tool: string;
  /** The `work` id, so the map can tell a subagent launch from ordinary work. */
  id: string;
  spawns: boolean;
}

export interface WorkItem {
  id: string;
  tool: string;
  place: Place;
  t0: number;
  t1?: number;
  ok?: boolean;
  spawns: boolean;
  /** Known to have begun running (so it is not what a hold is waiting on). */
  started?: boolean;
}

export interface FuelReading extends Stamped {
  used: number;
  window: number;
  windowGuess: boolean;
}

export interface FlightRecord {
  key: string;
  source: SourceId;
  callsign: string;
  /** The numeric part of the callsign, shared by a flight and its subagents. */
  flightNumber: number;
  parent?: string;
  spawnId?: string;
  children: string[];
  depth: number;
  project: ProjectRef;
  /** The home came from a source that may not know it. The first sure `open` replaces it. */
  projectProvisional?: boolean;
  agentType?: string;
  via?: string;
  openedAt: number;
  closedAt?: number;
  /** Further waits on the user that arrived while one was already showing. */
  waiting: Array<{ t: number; reason: HoldReason; certainty: Certainty; id: string }>;
  /** Count of `prompt` events. Zero means it has never departed. */
  prompts: number[];
  status: StatusEntry[];
  track: TrackPoint[];
  work: WorkItem[];
  heard: number[];
  fuel: FuelReading[];
  /** Reported context window sizes. When present they replace assumed ones. */
  windows: Array<Stamped & { window: number }>;
  refuels: Array<Stamped & { before?: number; after?: number }>;
  failures: number[];
  model: Array<Stamped & { model: string }>;
  title: Array<Stamped & { title: string }>;
}

export type AirportKind = 'project' | 'web' | 'mcp' | 'disk';

export interface Airport {
  /** `project:<key>`, `web`, `mcp:<server>`, or `disk`. */
  id: string;
  kind: AirportKind;
  name: string;
  /** Three letters, unique on the map. */
  code: string;
  firstSeen: number;
  /** Top-level folders seen so far, as waypoints around a project airport. */
  areas: Array<{ name: string; firstSeen: number }>;
}

export interface GroundStop {
  t0: number;
  /** When a later successful response proved it was over. */
  t1?: number;
  /** When the source said it would reset. */
  until?: number;
  flight: string;
}

export interface History {
  flights: Map<string, FlightRecord>;
  /** Flight keys in the order they were first seen. */
  order: string[];
  airports: Map<string, Airport>;
  groundStops: GroundStop[];
  /** Earliest and latest event times seen. */
  t0: number;
  t1: number;
  eventCount: number;
  takenNumbers: Set<number>;
}

/** One flight as it was at a moment in time. */
export interface FlightView {
  key: string;
  callsign: string;
  flightNumber: number;
  source: SourceId;
  parent?: string;
  depth: number;
  project: ProjectRef;
  /** Airport id of the home project. */
  home: string;
  agentType?: string;
  via?: string;
  title?: string;
  model?: string;
  airframe: Airframe;
  status: FlightStatus;
  statusSince: number;
  /** Set when status is 'holding'. */
  hold?: { reason: HoldReason; certainty: Certainty };
  /** Set when status is 'parked' after a turn, or 'diverted'. */
  outcome?: LandOutcome;
  /** True when the user's own interruption was recorded. */
  stoppedByUser: boolean;
  fault?: FaultType;
  /** True when the flight has never departed. */
  neverDeparted: boolean;
  /** A subagent that has finished and flown back to its parent. */
  returned: boolean;
  turbulence: boolean;
  refuelling: boolean;
  /** Held on the ground or in the air by a ground stop. */
  groundStopped: boolean;
  /** Context window remaining, 0..1. Absent until the first reading. */
  fuel?: { remaining: number; used: number; window: number; windowGuess: boolean };
  /** Where it is working now, and since when. */
  place: Place;
  placeSince: number;
  /** Tools running right now, oldest first. */
  running: Array<{ tool: string; since: number; place: Place }>;
  openedAt: number;
  departedAt?: number;
  lastHeardAt: number;
  /** When this flight, or any subagent below it, was last heard. "No contact" is counted from here. */
  contactAt: number;
  /** Subagents in the air right now. */
  activeChildren: number;
  /** Needs the user: holding. Sorted first everywhere. */
  needsYou: boolean;
}

export interface WorldView {
  t: number;
  /** Visible flights, most urgent first. */
  flights: FlightView[];
  airports: Airport[];
  groundStop: null | { since: number; until?: number; certainty: Certainty };
  counts: { airborne: number; holding: number; diverted: number; lost: number; parked: number };
  /** How many of the holding flights are guesses. Counts that include a guess are shown with `~`. */
  likelyHolds: number;
}

// ------------------------------------------------------------- building ----

export function createHistory(): History {
  return {
    flights: new Map(),
    order: [],
    airports: new Map(),
    groundStops: [],
    t0: Number.POSITIVE_INFINITY,
    t1: 0,
    eventCount: 0,
    takenNumbers: new Set(),
  };
}

export function buildHistory(events: readonly RadarEvent[]): History {
  const h = createHistory();
  applyEvents(h, events);
  return h;
}

export function applyEvents(h: History, events: readonly RadarEvent[]): void {
  for (const e of events) applyEvent(h, e);
}

/** Insert keeping time order. Events nearly always arrive in order, so this is O(1). */
function insertByTime<T extends Stamped>(list: T[], item: T): void {
  let i = list.length;
  while (i > 0 && list[i - 1]!.t > item.t) i--;
  if (i === list.length) list.push(item);
  else list.splice(i, 0, item);
}

function insertNumber(list: number[], n: number): void {
  let i = list.length;
  while (i > 0 && list[i - 1]! > n) i--;
  if (i === list.length) list.push(n);
  else list.splice(i, 0, n);
}

function hash32(s: string): number {
  let x = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    x ^= s.charCodeAt(i);
    x = Math.imul(x, 0x01000193);
  }
  return x >>> 0;
}

const CALLSIGN_PREFIX = 'RDR';

function nextFlightNumber(h: History, key: string): number {
  // 100..999, derived from the key so a flight keeps its number across launches.
  let n = 100 + (hash32(key) % 900);
  for (let i = 0; i < 900 && h.takenNumbers.has(n); i++) n = n === 999 ? 100 : n + 1;
  h.takenNumbers.add(n);
  return n;
}

// I and O are left out, as on aircraft registrations: alone they read as 1 and 0.
const SUFFIX = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

function suffixLetters(index: number): string {
  // 0 -> A, 23 -> Z, 24 -> AA
  let s = '';
  let n = index;
  do {
    s = SUFFIX.charAt(n % SUFFIX.length) + s;
    n = Math.floor(n / SUFFIX.length) - 1;
  } while (n >= 0);
  return s;
}

export function airportIdForPlace(place: Place, home: ProjectRef): string {
  switch (place.kind) {
    case 'project':
      return `project:${place.project.key}`;
    case 'web':
      return 'web';
    case 'mcp':
      return `mcp:${place.server}`;
    case 'disk':
      return 'disk';
    case 'here':
      return `project:${home.key}`;
  }
}

function touchAirport(h: History, id: string, kind: AirportKind, name: string, t: number): Airport {
  let a = h.airports.get(id);
  if (!a) {
    const taken = new Set<string>();
    for (const other of h.airports.values()) taken.add(other.code);
    a = { id, kind, name, code: assignCode(name, kind, taken), firstSeen: t, areas: [] };
    h.airports.set(id, a);
  } else if (t < a.firstSeen) {
    a.firstSeen = t;
  }
  return a;
}

function touchPlace(h: History, place: Place, t: number): void {
  switch (place.kind) {
    case 'project': {
      const a = touchAirport(h, `project:${place.project.key}`, 'project', place.project.name, t);
      if (place.area) {
        const known = a.areas.find((x) => x.name === place.area);
        if (!known) a.areas.push({ name: place.area, firstSeen: t });
        else if (t < known.firstSeen) known.firstSeen = t;
      }
      return;
    }
    case 'web':
      touchAirport(h, 'web', 'web', 'Web', t);
      return;
    case 'mcp':
      touchAirport(h, `mcp:${place.server}`, 'mcp', place.server, t);
      return;
    case 'disk':
      touchAirport(h, 'disk', 'disk', 'Local disk', t);
      return;
    case 'here':
      return;
  }
}

function ensureFlight(h: History, e: RadarEvent): FlightRecord | undefined {
  const existing = h.flights.get(e.flight);
  if (existing) return existing;
  // A flight must be opened before anything else is known about it. Events for
  // an unopened flight are dropped; adapters always open first.
  if (e.kind !== 'open') return undefined;

  const parent = e.parent ? h.flights.get(e.parent) : undefined;
  let callsign: string;
  let flightNumber: number;
  if (parent) {
    flightNumber = parent.flightNumber;
    const base = parent.depth === 0 ? `${CALLSIGN_PREFIX} ${flightNumber}` : parent.callsign;
    callsign = `${base}${suffixLetters(parent.children.length)}`;
    parent.children.push(e.flight);
  } else {
    flightNumber = nextFlightNumber(h, e.flight);
    callsign = `${CALLSIGN_PREFIX} ${flightNumber}`;
  }

  const rec: FlightRecord = {
    key: e.flight,
    source: e.source,
    callsign,
    flightNumber,
    parent: parent ? e.parent : undefined,
    spawnId: e.spawnId,
    children: [],
    depth: parent ? parent.depth + 1 : 0,
    project: e.project,
    projectProvisional: e.provisional === true,
    openedAt: e.t,
    waiting: [],
    prompts: [],
    status: [{ t: e.t, status: 'parked' }],
    track: [],
    work: [],
    heard: [],
    fuel: [],
    windows: [],
    refuels: [],
    failures: [],
    model: [],
    title: [],
  };
  h.flights.set(e.flight, rec);
  h.order.push(e.flight);
  return rec;
}

/** Remove a provisional home's airport when nothing else uses it. */
function forgetAirportIfUnused(h: History, rec: FlightRecord): void {
  const id = `project:${rec.project.key}`;
  const airport = h.airports.get(id);
  if (!airport || airport.areas.length > 0) return;
  for (const other of h.flights.values()) {
    if (other !== rec && other.project.key === rec.project.key) return;
  }
  h.airports.delete(id);
}

function lastStatus(rec: FlightRecord): StatusEntry {
  return rec.status[rec.status.length - 1]!;
}

function setStatus(rec: FlightRecord, entry: StatusEntry): void {
  insertByTime(rec.status, entry);
}

/** Any sign of work while parked or diverted means the flight is up again. */
function ensureAirborne(rec: FlightRecord, t: number): void {
  const s = lastStatus(rec);
  if (s.t <= t && (s.status === 'parked' || s.status === 'diverted')) {
    setStatus(rec, { t, status: 'airborne' });
  }
}

/**
 * End a hold. `id` is the call that was answered, when known. `byResult` is
 * true when the evidence is a tool result rather than an explicit resume.
 */
function releaseHold(rec: FlightRecord, t: number, id?: string, byResult = false): void {
  // A wait that was queued behind the one showing is answered like any other.
  if (id !== undefined && rec.waiting.length > 0) rec.waiting = rec.waiting.filter((x) => x.id !== id);
  const s = lastStatus(rec);
  if (s.status !== 'holding' || s.t > t) return;
  if (s.hold?.id !== undefined) {
    // The hold names the blocked call. Only that call ends it.
    if (id !== undefined && s.hold.id !== id) return;
  } else if (byResult || id !== undefined) {
    // The hold does not say which call is blocked (hooks do not). One call
    // finishing or starting ends it only once nothing asked for before the
    // hold could still be the blocked call; otherwise a quick read finishing,
    // or another call starting, beside a blocked command would clear it. A
    // call known to be running is not blocked, and a subagent launch stays
    // open for as long as the subagent flies. Calls from before the current
    // prompt are stale and do not count.
    const turn = rec.prompts[rec.prompts.length - 1] ?? 0;
    for (let i = rec.work.length - 1; i >= 0 && i >= rec.work.length - 64; i--) {
      const w = rec.work[i]!;
      if (w.t0 < turn) break;
      if (w.t1 === undefined && w.t0 <= s.t && !w.started && !w.spawns) return;
    }
  }
  const next = rec.waiting.shift();
  if (next) {
    // Another question was already waiting behind this one.
    setStatus(rec, { t, status: 'holding', hold: { reason: next.reason, certainty: next.certainty, id: next.id } });
    return;
  }
  setStatus(rec, { t, status: 'airborne' });
}

function endGroundStop(h: History, t: number): void {
  const g = h.groundStops[h.groundStops.length - 1];
  if (g && g.t1 === undefined && t > g.t0) g.t1 = t;
}

export function applyEvent(h: History, e: RadarEvent): void {
  if (!Number.isFinite(e.t)) return;
  const rec = ensureFlight(h, e);
  if (!rec) return;

  h.eventCount++;
  if (e.t < h.t0) h.t0 = e.t;
  if (e.t > h.t1) h.t1 = e.t;
  insertNumber(rec.heard, e.t);

  switch (e.kind) {
    case 'open': {
      // A flight's home is fixed by its first sure `open`. A hook may report a
      // flight before the session file does, from whatever folder the agent
      // is in at that moment; that home is provisional and is replaced.
      if (rec.projectProvisional && e.provisional !== true && e.project.key !== rec.project.key) {
        forgetAirportIfUnused(h, rec);
        rec.project = e.project;
      }
      if (e.provisional !== true) rec.projectProvisional = false;
      touchAirport(h, `project:${rec.project.key}`, 'project', rec.project.name, e.t);
      if (e.t < rec.openedAt) rec.openedAt = e.t;
      if (e.model) insertByTime(rec.model, { t: e.t, model: e.model });
      if (e.title) insertByTime(rec.title, { t: e.t, title: e.title });
      if (e.agentType) rec.agentType = e.agentType;
      if (e.via) rec.via = e.via;
      if (e.spawnId) rec.spawnId = e.spawnId;
      return;
    }
    case 'prompt': {
      rec.waiting = [];
      insertNumber(rec.prompts, e.t);
      setStatus(rec, { t: e.t, status: 'airborne' });
      return;
    }
    case 'work': {
      ensureAirborne(rec, e.t);
      touchPlace(h, e.place, e.t);
      const spawns = e.spawns === true;
      insertByTime(rec.track, { t: e.t, place: e.place, tool: e.tool, id: e.id, spawns });
      // Kept in start order (queries search it), even if two sources interleave.
      const item: WorkItem = { id: e.id, tool: e.tool, place: e.place, t0: e.t, spawns };
      let at = rec.work.length;
      while (at > 0 && rec.work[at - 1]!.t0 > e.t) at--;
      if (at === rec.work.length) rec.work.push(item);
      else rec.work.splice(at, 0, item);
      return;
    }
    case 'work-end': {
      for (let i = rec.work.length - 1; i >= 0; i--) {
        const w = rec.work[i]!;
        if (w.id === e.id) {
          if (w.t1 === undefined) {
            w.t1 = Math.max(e.t, w.t0);
            w.ok = e.ok;
          }
          break;
        }
      }
      if (!e.ok && !e.denied) insertNumber(rec.failures, e.t);
      // A result coming back means the blocked call was answered. It does not
      // by itself relaunch a parked flight: late results trail in after landing.
      releaseHold(rec, e.t, e.id, true);
      return;
    }
    case 'pulse': {
      ensureAirborne(rec, e.t);
      return;
    }
    case 'fuel': {
      if (e.window > 0 && e.used >= 0) {
        insertByTime(rec.fuel, { t: e.t, used: e.used, window: e.window, windowGuess: e.windowGuess });
      }
      // A model response arriving proves any rate limit has lifted.
      endGroundStop(h, e.t);
      return;
    }
    case 'window': {
      if (e.window > 0) insertByTime(rec.windows, { t: e.t, window: e.window });
      return;
    }
    case 'refuel': {
      insertByTime(rec.refuels, { t: e.t, before: e.before, after: e.after });
      return;
    }
    case 'hold': {
      // A session that has ended cannot be waiting, until a new prompt reopens
      // it. (A hook's hold can be stamped just after the file's last line.)
      if (rec.closedAt !== undefined && (rec.prompts[rec.prompts.length - 1] ?? 0) <= rec.closedAt) return;
      // Claude Code also notifies the main session when a subagent is waiting
      // for permission. That is the subagent's wait, already showing on it.
      if (e.id === undefined && e.reason === 'permission' && childIsHolding(h, rec)) return;
      const s = lastStatus(rec);
      if (s.status === 'holding' && s.t <= e.t) {
        // Already holding. A second report of the same wait does not restart
        // the clock, but a certain report replaces a guess.
        if (s.hold && e.id !== undefined && s.hold.id !== undefined && e.id !== s.hold.id) {
          // A different call is also waiting. It takes over when this one is answered.
          if (!rec.waiting.some((x) => x.id === e.id)) {
            rec.waiting.push({ t: e.t, reason: e.reason, certainty: e.certainty, id: e.id });
          }
          return;
        }
        if (s.hold && s.hold.certainty === 'inferred' && e.certainty === 'observed') {
          s.hold = { reason: e.reason, certainty: 'observed', id: s.hold.id ?? e.id };
        }
        return;
      }
      ensureAirborne(rec, e.t);
      setStatus(rec, {
        t: e.t,
        status: 'holding',
        hold: { reason: e.reason, certainty: e.certainty, id: e.id },
      });
      return;
    }
    case 'resume': {
      if (e.id !== undefined) {
        for (let i = rec.work.length - 1; i >= 0 && i >= rec.work.length - 64; i--) {
          if (rec.work[i]!.id === e.id) {
            rec.work[i]!.started = true;
            break;
          }
        }
      }
      releaseHold(rec, e.t, e.id);
      return;
    }
    case 'land': {
      closeOpenWork(rec, e.t);
      rec.waiting = [];
      setStatus(rec, {
        t: e.t,
        status: e.outcome === 'error' ? 'diverted' : 'parked',
        outcome: e.outcome,
        fault: e.fault,
        byUser: e.byUser === true,
      });
      if (e.fault === 'rate_limit') startGroundStop(h, e.t, e.flight);
      return;
    }
    case 'fault': {
      if (e.fault === 'rate_limit') startGroundStop(h, e.t, e.flight, e.until);
      return;
    }
    case 'close': {
      closeOpenWork(rec, e.t);
      rec.waiting = [];
      rec.closedAt = e.t;
      const s = lastStatus(rec);
      if (s.status === 'airborne' || s.status === 'holding') {
        // Never filed behind a hold that was stamped a moment later.
        setStatus(rec, { t: Math.max(e.t, s.t), status: 'parked', outcome: 'done' });
      }
      // A session ending ends its subagents too, and any wait they were in.
      for (const key of rec.children) {
        if (h.flights.get(key)?.closedAt === undefined) applyEvent(h, { ...e, flight: key });
      }
      return;
    }
  }
}

function childIsHolding(h: History, rec: FlightRecord): boolean {
  for (const key of rec.children) {
    const child = h.flights.get(key);
    if (child && lastStatus(child).status === 'holding') return true;
  }
  return false;
}

function closeOpenWork(rec: FlightRecord, t: number): void {
  for (let i = rec.work.length - 1; i >= 0 && i >= rec.work.length - 64; i--) {
    const w = rec.work[i]!;
    if (w.t1 === undefined && w.t0 <= t) w.t1 = t;
  }
}

function startGroundStop(h: History, t: number, flight: string, until?: number): void {
  const g = h.groundStops[h.groundStops.length - 1];
  if (g && g.t1 === undefined) {
    // An open stop that has run out (its reset time passed, or it is older
    // than we are willing to assume) is over. This limit is a new stop.
    const expiry = g.until ?? g.t0 + TUNING.groundStopMaxMs;
    if (t < expiry) {
      if (until !== undefined) g.until = until;
      return;
    }
    g.t1 = expiry;
  }
  h.groundStops.push({ t0: t, until, flight });
}

// -------------------------------------------------------------- querying ----

/** Index of the last entry with `t <= at`, or -1. */
export function lastAt<T extends Stamped>(list: readonly T[], at: number): number {
  let lo = 0;
  let hi = list.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid]!.t <= at) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

function lastNumberAt(list: readonly number[], at: number): number {
  let lo = 0;
  let hi = list.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid]! <= at) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

function countInWindow(list: readonly number[], from: number, to: number): number {
  const hi = lastNumberAt(list, to);
  if (hi < 0) return 0;
  const lo = lastNumberAt(list, from);
  return hi - lo;
}

export function groundStopAt(h: History, t: number): WorldView['groundStop'] {
  for (let i = h.groundStops.length - 1; i >= 0; i--) {
    const g = h.groundStops[i]!;
    if (g.t0 > t) continue;
    if (g.t1 !== undefined && g.t1 <= t) return null;
    if (g.until !== undefined) {
      return t < g.until ? { since: g.t0, until: g.until, certainty: 'observed' } : null;
    }
    if (t - g.t0 > TUNING.groundStopMaxMs) return null;
    // No reset time was reported: we know it started, we are guessing it is still on.
    return { since: g.t0, certainty: 'inferred' };
  }
  return null;
}

/**
 * When any subagent below this flight, at any depth, was last heard at or
 * before `t`. One that is waiting on the user counts as heard right now: its
 * silence is the user's, not a fault.
 */
export function descendantsHeardAt(h: History, rec: FlightRecord, t: number, depth: number): number {
  let heard = 0;
  if (depth > 6) return heard;
  for (const key of rec.children) {
    const child = h.flights.get(key);
    if (!child || child.openedAt > t) continue;
    const ci = lastAt(child.status, t);
    const hi = lastNumberAt(child.heard, t);
    if (ci >= 0 && child.status[ci]!.status === 'holding') {
      const since = Math.max(child.status[ci]!.t, hi >= 0 ? child.heard[hi]! : 0);
      // Unless it was abandoned: then it says nothing for anyone.
      if (t - since <= TUNING.holdAbandonedMs) return t;
    }
    if (hi >= 0 && child.heard[hi]! > heard) heard = child.heard[hi]!;
    const below = descendantsHeardAt(h, child, t, depth + 1);
    if (below > heard) heard = below;
  }
  return heard;
}

/**
 * When silence that began at `from` has lasted `limit`, not counting time
 * spent under a rate limit. Nothing can speak during a ground stop, so its
 * clock is paused; but a flight already lost before the stop stays lost.
 */
export function quietDeadline(h: History, from: number, limit: number): number {
  let deadline = from + limit;
  for (const g of h.groundStops) {
    const end = g.t1 ?? g.until ?? g.t0 + TUNING.groundStopMaxMs;
    if (end <= from) continue;
    if (g.t0 >= deadline) break;
    deadline += end - Math.max(g.t0, from);
  }
  return deadline;
}

function runningAt(rec: FlightRecord, t: number): FlightView['running'] {
  const out: FlightView['running'] = [];
  // Work items are in start order. Jump to the last one begun by `t`, so asking
  // about an early moment of a long flight does not walk back from its end.
  let lo = 0;
  let hi = rec.work.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rec.work[mid]!.t0 <= t) lo = mid + 1;
    else hi = mid;
  }
  for (let i = lo - 1; i >= 0; i--) {
    const w = rec.work[i]!;
    if (t - w.t0 > TUNING.lostAfterBusyMs * 3) break;
    if (w.t1 === undefined || w.t1 > t) out.push({ tool: w.tool, since: w.t0, place: w.place });
    if (out.length >= 8) break;
  }
  return out.reverse();
}

/** The flight as it was at `t`, or null if it did not exist yet. Ignores visibility. */
export function flightAt(h: History, rec: FlightRecord, t: number): FlightView | null {
  if (t < rec.openedAt) return null;
  const si = lastAt(rec.status, t);
  if (si < 0) return null;
  const entry = rec.status[si]!;

  const heardIndex = lastNumberAt(rec.heard, t);
  const lastHeardAt = heardIndex >= 0 ? rec.heard[heardIndex]! : rec.openedAt;
  const running = runningAt(rec, t);

  let activeChildren = 0;
  for (const childKey of rec.children) {
    const child = h.flights.get(childKey);
    if (!child || child.openedAt > t) continue;
    const ci = lastAt(child.status, t);
    if (ci < 0) continue;
    const cs = child.status[ci]!.status;
    if (cs === 'airborne' || cs === 'holding') activeChildren++;
  }
  const childHeardAt = descendantsHeardAt(h, rec, t, 0);

  let status: FlightStatus = entry.status;
  let statusSince = entry.t;
  if (entry.status === 'airborne') {
    // A parent waiting on its subagents is not silent: its children speak for it.
    const heard = Math.max(lastHeardAt, childHeardAt);
    const limit = running.length > 0 ? TUNING.lostAfterBusyMs : TUNING.lostAfterQuietMs;
    const deadline = quietDeadline(h, heard, limit);
    if (t > deadline) {
      status = 'lost';
      statusSince = deadline;
    }
  } else if (entry.status === 'holding') {
    // Nobody answered and nothing has been heard for half a day: the session
    // is gone. Showing it amber for ever would bury real waits.
    const heard = Math.max(lastHeardAt, childHeardAt, entry.t);
    if (t - heard > TUNING.holdAbandonedMs) {
      status = 'lost';
      statusSince = heard + TUNING.holdAbandonedMs;
    }
  }

  const ti = lastAt(rec.track, t);
  const place: Place = ti >= 0 && status !== 'parked' ? rec.track[ti]!.place : { kind: 'here' };
  const placeSince = ti >= 0 && status !== 'parked' ? rec.track[ti]!.t : statusSince;

  const fi = lastAt(rec.fuel, t);
  let fuel: FlightView['fuel'];
  if (fi >= 0) {
    const f = rec.fuel[fi]!;
    // A reported window size beats an assumed one. Window sizes do not change
    // within a session, so the nearest report is used even if it came later.
    const wi = lastAt(rec.windows, t);
    const reported = wi >= 0 ? rec.windows[wi] : rec.windows[0];
    const window = reported && f.windowGuess ? Math.max(reported.window, 1) : f.window;
    fuel = {
      used: f.used,
      window,
      windowGuess: reported ? false : f.windowGuess,
      remaining: Math.max(0, Math.min(1, 1 - f.used / window)),
    };
  }

  const ri = lastAt(rec.refuels, t);
  const refuelling = ri >= 0 && t - rec.refuels[ri]!.t < TUNING.refuelShowMs;

  const mi = lastAt(rec.model, t);
  const model = mi >= 0 ? rec.model[mi]!.model : undefined;
  const tti = lastAt(rec.title, t);

  const pi = lastNumberAt(rec.prompts, t);
  const firstAirborne = rec.status.find((s) => s.status !== 'parked');
  const neverDeparted = !firstAirborne || firstAirborne.t > t;

  const turbulence =
    (status === 'airborne' || status === 'holding') &&
    countInWindow(rec.failures, t - TUNING.turbulenceWindowMs, t) >= TUNING.turbulenceFailures;

  const stop = groundStopAt(h, t);
  const groundStopped =
    stop !== null && rec.source === sourceOfStop(h, stop.since) && status !== 'diverted' && status !== 'lost';

  return {
    key: rec.key,
    callsign: rec.callsign,
    flightNumber: rec.flightNumber,
    source: rec.source,
    parent: rec.parent,
    depth: rec.depth,
    project: rec.project,
    home: `project:${rec.project.key}`,
    agentType: rec.agentType,
    via: rec.via,
    title: tti >= 0 ? rec.title[tti]!.title : undefined,
    model,
    airframe: airframeFor(model),
    status,
    statusSince,
    hold: status === 'holding' ? entry.hold && { reason: entry.hold.reason, certainty: entry.hold.certainty } : undefined,
    outcome: status === 'parked' || status === 'diverted' ? entry.outcome : undefined,
    stoppedByUser: status === 'parked' && entry.outcome === 'interrupted' && entry.byUser === true,
    fault: status === 'diverted' ? entry.fault : undefined,
    neverDeparted,
    returned: rec.depth > 0 && status === 'parked' && !neverDeparted,
    turbulence,
    refuelling,
    groundStopped,
    fuel,
    place,
    placeSince,
    running,
    openedAt: rec.openedAt,
    departedAt: pi >= 0 ? rec.prompts[pi]! : firstAirborne && firstAirborne.t <= t ? firstAirborne.t : undefined,
    lastHeardAt,
    contactAt: Math.max(lastHeardAt, childHeardAt),
    activeChildren,
    needsYou: status === 'holding',
  };
}

function sourceOfStop(h: History, since: number): SourceId | undefined {
  for (let i = h.groundStops.length - 1; i >= 0; i--) {
    const g = h.groundStops[i]!;
    if (g.t0 === since) return h.flights.get(g.flight)?.source;
  }
  return undefined;
}

/** Whether a flight should still be shown at `t`. Finished flights age out. */
export function isVisible(view: FlightView, t: number): boolean {
  switch (view.status) {
    case 'airborne':
    case 'holding':
      return true;
    case 'lost':
    case 'diverted':
      return t - view.statusSince < TUNING.troubleVisibleMs;
    case 'parked':
      if (view.returned) return t - view.statusSince < TUNING.returnedVisibleMs;
      if (view.depth > 0 && view.neverDeparted) return t - view.statusSince < TUNING.returnedVisibleMs;
      return t - view.statusSince < TUNING.parkedVisibleMs;
  }
}

/** Sort rank: what needs the user comes first, then what failed, then the rest. */
export function urgency(view: FlightView): number {
  switch (view.status) {
    case 'holding':
      return 0;
    case 'diverted':
      return 1;
    case 'lost':
      return 2;
    case 'airborne':
      return view.turbulence ? 3 : 4;
    case 'parked':
      return 5;
  }
}

export function compareFlights(a: FlightView, b: FlightView): number {
  const u = urgency(a) - urgency(b);
  if (u !== 0) return u;
  // Holding: longest wait first. Everything else: keep families together, by number.
  if (a.status === 'holding' && a.statusSince !== b.statusSince) return a.statusSince - b.statusSince;
  if (a.flightNumber !== b.flightNumber) return a.flightNumber - b.flightNumber;
  return a.callsign < b.callsign ? -1 : a.callsign > b.callsign ? 1 : 0;
}

export function worldAt(h: History, t: number): WorldView {
  const flights: FlightView[] = [];
  const counts = { airborne: 0, holding: 0, diverted: 0, lost: 0, parked: 0 };
  let likelyHolds = 0;
  for (const key of h.order) {
    const rec = h.flights.get(key)!;
    const view = flightAt(h, rec, t);
    if (!view || !isVisible(view, t)) continue;
    flights.push(view);
    counts[view.status]++;
    if (view.status === 'holding' && view.hold?.certainty === 'inferred') likelyHolds++;
  }
  flights.sort(compareFlights);

  const airports: Airport[] = [];
  for (const a of h.airports.values()) {
    if (a.firstSeen > t) continue;
    airports.push({ ...a, areas: a.areas.filter((x) => x.firstSeen <= t) });
  }

  return { t, flights, airports, groundStop: groundStopAt(h, t), counts, likelyHolds };
}
