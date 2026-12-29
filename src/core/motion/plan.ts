/**
 * Where every aircraft is, at any instant.
 *
 * Each flight's record is turned into a list of legs. A leg is a path that
 * starts exactly where, and exactly as fast as, the one before it left off. A
 * decision to start a new leg takes effect `reactMs` after the event that
 * caused it. A leg depends only on events before it starts.
 *
 * Some events arrive many seconds after they happened. There are two ways to
 * take them, and a `Motion` is made for one or the other:
 *
 * - Exact, for replay and export. A path follows from the history alone. If an
 *   event is slipped in behind what was already worked out, it is worked out
 *   again, so the same history always gives the same path.
 * - Live. What has been shown is never taken back. If the aircraft has already
 *   been drawn at a later time than the one a decision should have taken effect,
 *   the decision takes effect at that later time instead, from wherever the
 *   aircraft then is. It turns and flies there at its normal speed.
 *
 * Nothing is stepped from frame to frame. The one exception is a subagent
 * rejoining its parent: the parent's own path is not known in advance, so that
 * chase is worked out in fixed steps from the instant it began, which still
 * gives the same answer for the same instant every time.
 */

import type { Place } from '../events';
import { hashText } from '../chart/noise';
import { ALTERNATES, letteringBox, offSheet, outward, standAt, stationsAt, waypointAt, type Field, type Point } from '../chart/sites';
import { airportIdForPlace, flightAt, isVisible, TUNING, type FlightRecord, type History, type StatusEntry, type TrackPoint } from '../world';
import {
  Builder,
  FLY,
  TAXI,
  comeDown,
  fanOut,
  flyTo,
  hold,
  landAt,
  pointAt,
  progress,
  rollFromStand,
  wrap,
  type Berth,
  type Path,
  type PathPoint,
  type Turn,
} from './path';

export const MOTION = {
  /** Delay between an event and the aircraft responding to it. */
  reactMs: 1200,
  /** A new course is flown at least this long before the next change. */
  commitMs: 1500,
  /** Span over which position is averaged. This is what makes rolls gradual. */
  smoothMs: 900,
  /** Size of an aircraft on the ground relative to one in the air. */
  groundScale: 0.4,
  /** Longest a subagent takes to get back to its parent. */
  rejoinMs: 16_000,
  /** No event is believed to turn up later than this after it happened. */
  latestMs: 60_000,
  /** The last part of rejoining, while it merges. */
  mergeMs: 1800,
} as const;

/** Where airfields are. The caller owns site assignment. */
export interface Places {
  field(airportId: string): Field;
}

export type LegKind = 'fly' | 'hold' | 'land' | 'divert' | 'rejoin' | 'lost';

interface Leg {
  kind: LegKind;
  /** Epoch ms. */
  t0: number;
  /** No later leg may begin before this. */
  commit: number;
  goal: string;
  path?: Path;
  at?: PathPoint;
  chase?: Chase;
  /** Size at the start and end, and when it changes (ms after t0). */
  scale: [number, number, number, number];
  /** Airport this leg is heading for, if any. */
  to?: string;
}

interface Chase {
  /** x, y, heading, speed per step. */
  steps: number[];
  /** Step at which the merge begins, once known. */
  mergeAt: number;
}

interface Plan {
  rec: FlightRecord;
  legs: Leg[];
  /** Entries already taken into account. */
  nextStatus: number;
  nextTrack: number;
  status: StatusEntry | null;
  track: TrackPoint | null;
  /** Counts when last checked, to notice late arrivals. */
  seenHeard: number;
  /** Everything heard up to this moment has been checked for silence. */
  heardTo: number;
  plannedTo: number;
  /** Entries at or before `plannedTo`, to tell when one was slipped in behind it. */
  used: number;
  /** The project it was given a stand at. A flight's home can be corrected once it is known. */
  home: string;
  slot: number;
}

export interface Pose {
  x: number;
  y: number;
  heading: number;
  /** Radians. Positive when rolling right. */
  bank: number;
  /** Chart units a second. */
  speed: number;
  /** 1 in the air, smaller on the ground. */
  scale: number;
  /** Not drawn: a subagent that is still aboard, or back with, its parent. */
  aboard: boolean;
  /** At rest on a stand, an alternate, or lost. */
  still: boolean;
}

interface Raw extends PathPoint {
  v: number;
  scale: number;
  aboard: boolean;
  still: boolean;
}

const STEP = 1 / 30;
const GOLDEN = 2.39996;
const TAU = Math.PI * 2;
/** Radius and berths of the circles a swarm shares. */
const RINGS: ReadonlyArray<readonly [number, number]> = [
  [20, 5],
  [38, 10],
  [56, 15],
];
/** Clear space round a racetrack for the inner ring, 24 px at the whole-chart zoom of a small window. */
const HOLD_ROOM = 44;
const STATION_RADIUS = 28;
/** Wide enough for three abreast to be told apart from afar. */
const SHARED_RADIUS = 30;

const smooth = (f: number): number => {
  const x = Math.min(1, Math.max(0, f));
  return x * x * (3 - 2 * x);
};

function rawPose(): Raw {
  return { x: 0, y: 0, heading: 0, v: 0, scale: 1, aboard: false, still: false };
}

export class Motion {
  private plans = new Map<string, Plan>();
  /** The latest instant drawn so far, and flights that turned up after drawing began. */
  private shownTo = -Infinity;
  private known = -1;
  private arrived = new Map<string, number>();
  /** Exact only: goes up when paths had to be worked out again. */
  revision = 0;

  constructor(
    private readonly history: History,
    private readonly places: Places,
    private readonly live = false,
  ) {}

  /**
   * Live only: call before drawing an instant. A flight that appears once drawing has
   * begun starts from the present, however long ago its first event was, so it
   * is seen to leave its stand rather than turning up in mid-air.
   */
  frame(t: number): void {
    if (!this.live) return;
    const { order } = this.history;
    if (this.known >= 0) {
      for (let i = this.known; i < order.length; i++) {
        const rec = this.history.flights.get(order[i]!)!;
        // Older than any late event can be: a day being filled in, not news.
        if (rec.openedAt > this.shownTo - MOTION.latestMs) this.arrived.set(rec.key, this.shownTo);
      }
    }
    this.known = order.length;
    this.shownTo = Math.max(this.shownTo, t);
  }

  /** When a flight was first there to be seen. */
  since(key: string): number {
    const rec = this.history.flights.get(key);
    return Math.max(rec?.openedAt ?? 0, this.arrived.get(key) ?? 0);
  }

  // ------------------------------------------------------------- queries --

  /** The aircraft at `t`, or null if the flight is unknown or not yet open. */
  poseAt(key: string, t: number): Pose | null {
    const plan = this.plan(key);
    if (!plan || t < plan.rec.openedAt) return null;
    this.ensure(plan, t);

    // Averaging the path over a short span behind `t` rounds the instant at
    // which a turn starts into a roll. The velocity of that average is exactly
    // the chord across the span, so the nose always points along the track.
    const w = MOTION.smoothMs / 1000;
    const n = 8;
    const a = this.raw(plan, t - MOTION.smoothMs, rawPose());
    const b = this.raw(plan, t, rawPose());
    const p = rawPose();
    let x = (a.x + b.x) / 2;
    let y = (a.y + b.y) / 2;
    for (let i = 1; i < n; i++) {
      this.raw(plan, t - MOTION.smoothMs + (MOTION.smoothMs * i) / n, p);
      x += p.x;
      y += p.y;
    }
    x /= n;
    y /= n;

    const vx = (b.x - a.x) / w;
    const vy = (b.y - a.y) / w;
    const speed = Math.sqrt(vx * vx + vy * vy);
    let heading = b.heading;
    let bank = 0;
    if (speed > 0.05) {
      heading = Math.atan2(vy, vx);
      const rate = wrap(b.heading - a.heading) / w;
      const limit = 0.86;
      bank = limit * Math.tanh((rate * 0.95) / limit) * smooth((b.scale - MOTION.groundScale) / (1 - MOTION.groundScale)) * smooth(speed / 14);
    }
    return { x, y, heading: wrap(heading), bank, speed, scale: b.scale, aboard: b.aboard, still: b.still && speed < 0.05 };
  }

  /** What the flight is doing at `t` in flying terms. */
  legAt(key: string, t: number): { kind: LegKind; since: number; to?: string } | null {
    const plan = this.plan(key);
    if (!plan) return null;
    this.ensure(plan, t);
    const leg = this.find(plan, t);
    return leg ? { kind: leg.kind, since: leg.t0, to: leg.to } : null;
  }

  /** The rest of the present course as x, y pairs, ending where it starts to circle. */
  courseAhead(key: string, t: number): number[] {
    const plan = this.plan(key);
    if (!plan) return [];
    this.ensure(plan, t);
    const leg = this.find(plan, t);
    if (!leg?.path) return [];
    const p = leg.path;
    const end = p.loopFrom >= 0 ? p.loopFrom : p.length;
    const s0 = progress(p, (t - leg.t0) / 1000).s;
    const out: number[] = [];
    if (s0 >= end) return out;
    const q: PathPoint = { x: 0, y: 0, heading: 0 };
    p.segments.forEach((seg, i) => {
      const from = Math.max(s0, p.starts[i]!);
      const to = Math.min(end, p.starts[i]! + seg.len);
      if (to <= from) return;
      const n = seg.kind === 'line' ? 1 : Math.max(2, Math.ceil((to - from) / 4));
      for (let k = out.length ? 1 : 0; k <= n; k++) {
        pointAt(p, Math.min(from + ((to - from) * k) / n, p.length - 1e-6), q);
        out.push(q.x, q.y);
      }
    });
    return out;
  }

  /** The middle of the circle or racetrack a flight is on or bound for. */
  anchorAt(key: string, t: number): Point | null {
    const plan = this.plan(key);
    if (!plan) return null;
    this.ensure(plan, t);
    const p = this.find(plan, t)?.path;
    if (!p || p.loopFrom < 0) return null;
    const a: PathPoint = { x: 0, y: 0, heading: 0 };
    const b: PathPoint = { x: 0, y: 0, heading: 0 };
    pointAt(p, p.loopFrom, a);
    pointAt(p, (p.loopFrom + p.length) / 2, b);
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  /** The racetrack being flown at `t`: a closed outline and its centre. */
  racetrackAt(key: string, t: number): { outline: number[]; x: number; y: number } | null {
    const plan = this.plan(key);
    if (!plan) return null;
    this.ensure(plan, t);
    const leg = this.find(plan, t);
    if (leg?.kind !== 'hold' || !leg.path) return null;
    const p = leg.path;
    const q: PathPoint = { x: 0, y: 0, heading: 0 };
    const outline: number[] = [];
    let x = 0;
    let y = 0;
    const n = 132;
    for (let k = 0; k < n; k++) {
      pointAt(p, p.loopFrom + ((p.length - p.loopFrom) * k) / n, q);
      outline.push(q.x, q.y);
      x += q.x;
      y += q.y;
    }
    return { outline, x: x / n, y: y / n };
  }

  // ------------------------------------------------------------ planning --

  private plan(key: string): Plan | null {
    const known = this.plans.get(key);
    if (known) return known;
    const rec = this.history.flights.get(key);
    if (!rec) return null;
    const plan: Plan = {
      rec,
      legs: [],
      nextStatus: 0,
      nextTrack: 0,
      status: null,
      track: null,
      seenHeard: 0,
      heardTo: -Infinity,
      plannedTo: this.arrived.get(key) ?? -Infinity,
      used: 0,
      home: rec.project.key,
      slot: 0,
    };
    this.plans.set(key, plan);
    plan.slot = rec.parent ? 0 : this.slotFor(rec);
    return plan;
  }

  /** The first stand not taken by a flight that was on the map when this one opened. */
  private slotFor(rec: FlightRecord): number {
    const taken = new Set<number>();
    for (const key of this.history.order) {
      const other = this.history.flights.get(key)!;
      if (other === rec || other.parent || other.project.key !== rec.project.key) continue;
      if (other.openedAt > rec.openedAt || (other.openedAt === rec.openedAt && other.key > rec.key)) continue;
      const view = flightAt(this.history, other, rec.openedAt);
      if (view && isVisible(view, rec.openedAt)) taken.add(this.plan(key)!.slot);
    }
    let slot = 0;
    while (taken.has(slot)) slot++;
    return slot;
  }

  private ensure(plan: Plan, t: number): void {
    const { rec } = plan;
    if (t <= plan.plannedTo && rec.heard.length === plan.seenHeard) return;
    if (rec.heard.length !== plan.seenHeard) {
      if (plan.home !== rec.project.key) {
        plan.home = rec.project.key;
        if (!this.live) this.forget(plan);
        if (!rec.parent) plan.slot = this.slotFor(rec);
      }
      if (!this.live && usedBy(rec, plan.plannedTo) !== plan.used) this.forget(plan);
      plan.seenHeard = rec.heard.length;
      // Entries may have been slipped in behind what was already used. They
      // are out of date by now, so carry on from after the last one used.
      plan.nextStatus = after(rec.status, plan.status, plan.nextStatus);
      plan.nextTrack = after(rec.track, plan.track, plan.nextTrack);
    }
    // Live, nothing before this may change.
    const shown = this.live ? plan.plannedTo + 1 : -Infinity;
    const until = Math.max(t, plan.plannedTo);

    for (;;) {
      const ns = rec.status[plan.nextStatus];
      const nt = rec.track[plan.nextTrack];
      const cause = Math.min(ns ? ns.t : Infinity, nt ? nt.t : Infinity);
      this.checkSilence(plan, Math.min(until, cause + MOTION.reactMs), shown);
      const last = plan.legs[plan.legs.length - 1];
      const when = Math.max(cause + MOTION.reactMs, last ? last.commit : -Infinity, shown);
      if (when > until) break;
      // Everything heard by then is weighed together, so a burst of tool calls
      // is one turn and not five.
      while (rec.status[plan.nextStatus] && rec.status[plan.nextStatus]!.t + MOTION.reactMs <= when) {
        plan.status = rec.status[plan.nextStatus++]!;
      }
      while (rec.track[plan.nextTrack] && rec.track[plan.nextTrack]!.t + MOTION.reactMs <= when) {
        plan.track = rec.track[plan.nextTrack++]!;
      }
      this.decide(plan, when);
    }
    plan.plannedTo = until;
    plan.used = usedBy(rec, until);

    // Spoken for by a subagent, or by an event that filled in the silence.
    const last = plan.legs[plan.legs.length - 1];
    if (last?.kind === 'lost' && last.t0 < until && until >= shown && flightAt(this.history, rec, until)?.status !== 'lost') this.decide(plan, until);
  }

  /** Start again: this path, and those of any subagents, which are flown relative to it. */
  private forget(plan: Plan): void {
    if (plan.plannedTo > -Infinity) this.revision++;
    plan.legs = [];
    plan.nextStatus = 0;
    plan.nextTrack = 0;
    plan.status = null;
    plan.track = null;
    plan.heardTo = -Infinity;
    plan.plannedTo = -Infinity;
    plan.used = 0;
    for (const key of plan.rec.children) {
      const child = this.plans.get(key);
      if (child) this.forget(child);
    }
  }

  /** Freeze an aircraft that went quiet, and let it go when it is heard again. */
  private checkSilence(plan: Plan, until: number, shown: number): void {
    const { heard } = plan.rec;
    let i = lastIndexUpTo(heard, plan.heardTo);
    for (;;) {
      while (i + 1 < heard.length && heard[i + 1]! <= until && (i < 0 || heard[i + 1]! - heard[i]! <= TUNING.lostAfterQuietMs)) i++;
      const from = heard[i];
      if (from === undefined) return;
      plan.heardTo = from;
      const next = heard[i + 1];
      const back = next !== undefined && next <= until;
      const end = back ? next - 1 : until;
      if (end - from <= TUNING.lostAfterQuietMs) return;
      const last = plan.legs[plan.legs.length - 1];
      if (last && last.kind !== 'lost' && plan.status?.status === 'airborne') {
        const view = flightAt(this.history, plan.rec, end);
        const t0 = Math.max(view?.statusSince ?? 0, shown);
        if (view?.status === 'lost' && t0 >= last.t0 && t0 <= end) {
          const p = this.rawNow(plan, t0);
          plan.legs.push({
            kind: 'lost',
            t0,
            commit: t0,
            goal: `lost:${t0}`,
            at: { x: p.x, y: p.y, heading: p.heading },
            scale: [p.scale, p.scale, 0, 0],
          });
        }
      }
      if (!back) return;
      i++;
      plan.heardTo = next;
      const planned = Math.min(plan.rec.status[plan.nextStatus]?.t ?? Infinity, plan.rec.track[plan.nextTrack]?.t ?? Infinity);
      if (plan.legs[plan.legs.length - 1]?.kind === 'lost' && planned > next) {
        // Heard again, with nothing new to do: take up the same work from
        // where it was last seen.
        this.decide(plan, Math.max(next + MOTION.reactMs, shown));
      }
    }
  }

  /** Start a new leg at `when` if what the flight should be doing has changed. */
  private decide(plan: Plan, when: number): void {
    const { rec, status, track } = plan;
    if (!status) return;
    const last = plan.legs[plan.legs.length - 1];
    const now = this.rawNow(plan, when);
    const flying = last !== undefined;
    const grounded = !flying || (last.kind === 'land' && last.path !== undefined && when - last.t0 >= last.path.duration * 1000);
    const home = `project:${rec.project.key}`;

    const add = (kind: LegKind, goal: string, path: Path, extra: Partial<Leg> = {}) => {
      plan.legs.push({ kind, t0: when, commit: when + MOTION.commitMs, goal, path, scale: [now.scale, 1, 0, 1400], ...extra });
    };
    const start = () => new Builder(now, now.v);

    switch (status.status) {
      case 'parked': {
        if (!flying) return;
        if (rec.parent) {
          if (last.goal === `rejoin:${status.t}`) return;
          plan.legs.push({
            kind: 'rejoin',
            t0: when,
            commit: when,
            goal: `rejoin:${status.t}`,
            chase: { steps: [now.x, now.y, now.heading, now.v], mergeAt: -1 },
            scale: [now.scale, 1, 0, 800],
          });
          return;
        }
        if (last.goal === 'land') return;
        const f = this.places.field(home);
        const stand = standAt(f, plan.slot);
        const c = Math.cos(f.runway);
        const s = Math.sin(f.runway);
        const roll = 34;
        const before = stand.along + TAXI.into * 2 - TAXI.exit - roll;
        const path = landAt(start(), { x: f.x + c * before, y: f.y + s * before, heading: f.runway }, roll, stand.offset);
        const ends = path.duration * 1000;
        add('land', 'land', path, { to: home, scale: [now.scale, MOTION.groundScale, Math.max(0, ends - 6200), ends - 1500] });
        return;
      }
      case 'diverted': {
        const goal = `divert:${status.t}`;
        if (last?.goal === goal) return;
        const spot = this.alternateFor(rec.key, now);
        const path = comeDown(start(), spot);
        const ends = path.duration * 1000;
        add('divert', goal, path, { scale: [now.scale, 0.72, Math.max(0, ends - 2600), ends] });
        return;
      }
      case 'holding': {
        const goal = `hold:${status.t}`;
        if (last?.goal === goal) return;
        if (grounded && !rec.parent) {
          // Blocked before it ever left: get clear of the stand first.
          const b = this.takeOff(plan, start());
          add('hold', goal, this.clearHold(b, when));
          return;
        }
        add('hold', goal, this.clearHold(start(), when));
        return;
      }
      case 'airborne':
        break;
    }

    const place: Place = track ? track.place : { kind: 'here' };
    const goal = goalKey(place);
    if (rec.parent && (!flying || last.kind === 'rejoin')) {
      // Leave from wherever the parent is, on a heading of its own.
      const i = this.history.flights.get(rec.parent)?.children.indexOf(rec.key) ?? 0;
      const side = i % 2 === 0 ? 1 : -1;
      // Alternate sides, working round to the tail, near ones and far ones in turn.
      const by = (side * (10 + ((Math.floor(i / 2) * 11.5) % 168)) * Math.PI) / 180;
      const path = fanOut(start(), by, 52 + (((i >> 1) + (i & 1)) % 3) * 34);
      add('fly', 'fan', path, { commit: when + path.duration * 1000, scale: [0.4, 1, 0, 1600], to: home });
      return;
    }

    if (grounded) {
      const b = this.takeOff(plan, start());
      const target = this.target(plan, place, when);
      const path = flyTo(b, target.berth, when);
      add('fly', goal, path, { commit: when + 5200, to: target.airport, scale: [now.scale, 1, 2600, 5600] });
      return;
    }

    if (last.goal === goal) return;
    if (place.kind === 'here') {
      // Thinking, or a shell in the working folder. If it is already near
      // home, that is no reason to go anywhere else.
      const f = this.places.field(home);
      if (last.kind === 'fly' && (f.x - now.x) ** 2 + (f.y - now.y) ** 2 < 170 ** 2) return;
    }
    const target = this.target(plan, place, when);
    add('fly', goal, flyTo(start(), target.berth, when), { to: target.airport });
  }

  private takeOff(plan: Plan, b: Builder): Builder {
    const f = this.places.field(`project:${plan.rec.project.key}`);
    return rollFromStand(b, standAt(f, plan.slot).offset, 26);
  }

  private alternateFor(key: string, from: Point): Point {
    let best = ALTERNATES[0]!;
    let least = Infinity;
    for (const p of ALTERNATES) {
      const d = (p.x - from.x) ** 2 + (p.y - from.y) ** 2;
      if (d < least) {
        least = d;
        best = p;
      }
    }
    const h = hashText(key);
    const a = (h % 360) * (Math.PI / 180);
    const r = 19;
    return { x: best.x + Math.cos(a) * r, y: best.y + Math.sin(a) * r };
  }

  /**
   * The circle a flight joins for a place, and its berth on it. Flights that
   * may share a place never share a berth.
   */
  private target(plan: Plan, place: Place, when: number): { berth: Berth; airport: string } {
    const { rec } = plan;
    const airport = airportIdForPlace(place, rec.project);
    const f = this.places.field(airport);
    let p: Point | null = null;
    if (place.kind === 'project' && place.area !== undefined) {
      const i = this.history.airports.get(airport)?.areas.findIndex((a) => a.name === place.area) ?? -1;
      if (i >= 0) p = waypointAt(airport, f, i);
    }
    if (rec.parent) {
      // Three rings about one centre, each holding as many as fit evenly.
      const n = this.history.flights.get(rec.parent)?.children.indexOf(rec.key) ?? 0;
      let berth = n % 30;
      let ring = 0;
      while (berth >= RINGS[ring]![1]) berth -= RINGS[ring++]![1];
      const [r, room] = RINGS[ring]!;
      const at = p ?? stationsAt(f, false)[0]!;
      const out = outward(f, at);
      const c = { x: at.x + out.x * 24, y: at.y + out.y * 24 };
      // Beside the edge of the sheet the rings move in, so that none are cut off.
      const over = offSheet(c, 62);
      const from = Math.atan2(500 - c.y, 790 - c.x);
      return {
        berth: { x: c.x + Math.cos(from) * over, y: c.y + Math.sin(from) * over, r: r + Math.floor(n / 30) * 9, phase: ((berth * 2 + ring) * Math.PI) / room },
        airport,
      };
    }
    const n = plan.slot;
    if (p) {
      const out = outward(f, p);
      const wide = Math.floor(n / 3) % 3;
      const shift = 8 + wide * 9;
      return { berth: { x: p.x + out.x * shift, y: p.y + out.y * shift, r: SHARED_RADIUS + wide * 22, phase: ((n % 3) * TAU) / 3 + wide }, airport };
    }
    // Nowhere in particular at this field: a station of its own.
    const abroad = !airport.startsWith('project:');
    const all = stationsAt(f, abroad);
    const clear = all.filter((s) => this.lettered(s, STATION_RADIUS + 6, when) === 0);
    const from = abroad ? this.before(rec, airport, when) : n;
    const s = (clear.length > 0 ? clear : all)[from % (clear.length || all.length)]!;
    return { berth: { ...s, r: STATION_RADIUS, phase: n * GOLDEN }, airport };
  }

  /** How many other flights were already at an overseas airport, so that each takes the next circle. */
  private before(rec: FlightRecord, airport: string, when: number): number {
    const arrived = (r: FlightRecord): number => {
      let at = Infinity;
      for (const p of r.track) {
        if (p.t > when) break;
        if (airportIdForPlace(p.place, r.project) !== airport) at = Infinity;
        else if (at === Infinity) at = p.t;
      }
      return at;
    };
    const mine = arrived(rec);
    let n = 0;
    for (const o of this.history.flights.values()) {
      if (o === rec || o.parent || o.openedAt > when) continue;
      const at = arrived(o);
      if (at > mine || (at === mine && o.key > rec.key) || at === Infinity) continue;
      if (flightAt(this.history, o, when)?.status === 'airborne') n++;
    }
    return n;
  }

  /** How many airports' lettering a circle would cross, of those on the chart at `when`. */
  private lettered(p: Point, r: number, when: number): number {
    let n = 0;
    for (const a of this.history.airports.values()) {
      if (a.firstSeen > when) continue;
      const b = letteringBox(this.places.field(a.id));
      const dx = Math.max(b.x0 - p.x, 0, p.x - b.x1);
      const dy = Math.max(b.y0 - p.y, 0, p.y - b.y1);
      if (dx * dx + dy * dy < r * r) n++;
    }
    return n;
  }

  /** The nearest racetrack that stays on the sheet, ring and all, and off every airport's name. */
  private clearHold(b: Builder, when: number): Path {
    let best: Path | null = null;
    let least = Infinity;
    const q: PathPoint = { x: 0, y: 0, heading: 0 };
    // Straight on if that will do, else turning away by more and more.
    for (const eighths of [0, 1, -1, 2, -2, 3, -3, 4]) {
      const first = (eighths * Math.PI) / 4;
      const detour = Math.abs(eighths) * 0.9;
      if (least <= detour) break;
      for (let ahead = 0; ahead <= 180; ahead += 15) {
        for (const turn of [1, -1] as const satisfies readonly Turn[]) {
          const path = hold(b.copy(), first, ahead, turn);
          let cost = detour + ahead * 0.03 + (turn === 1 ? 0 : 0.1);
          for (let k = 0; k < 20 && cost < least; k++) {
            pointAt(path, path.loopFrom + ((path.length - path.loopFrom) * k) / 20, q);
            const out = offSheet(q, HOLD_ROOM);
            // Off the sheet is worse than over a name: it would be out of sight.
            cost += this.lettered(q, 13, when) + (out > 0 ? 2 + out / 10 : 0);
          }
          if (cost < least) {
            least = cost;
            best = path;
          }
        }
        if (least < detour + ahead * 0.03 + 0.2) break;
      }
    }
    return best!;
  }

  // ----------------------------------------------------------- positions --

  private find(plan: Plan, t: number): Leg | null {
    const { legs } = plan;
    let lo = 0;
    let hi = legs.length - 1;
    let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (legs[mid]!.t0 <= t) {
        ans = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return ans >= 0 ? legs[ans]! : null;
  }

  private rawNow(plan: Plan, t: number): Raw {
    return this.raw(plan, t, rawPose());
  }

  /** The unsmoothed position. Legs up to `t` must already be planned. */
  private raw(plan: Plan, t: number, out: Raw): Raw {
    const leg = this.find(plan, t);
    out.aboard = false;
    out.still = false;
    if (!leg) {
      const parent = plan.rec.parent ? this.plan(plan.rec.parent) : null;
      if (parent) {
        this.ensure(parent, t);
        this.raw(parent, t, out);
        out.aboard = true;
        return out;
      }
      const f = this.places.field(`project:${plan.rec.project.key}`);
      const s = standAt(f, plan.slot);
      out.x = s.x;
      out.y = s.y;
      out.heading = s.heading;
      out.v = 0;
      out.scale = MOTION.groundScale;
      out.still = true;
      return out;
    }

    const [k0, k1, ka, kb] = leg.scale;
    out.scale = k0 + (k1 - k0) * smooth((t - leg.t0 - ka) / Math.max(1, kb - ka));
    if (leg.path) {
      const { s, v } = progress(leg.path, (t - leg.t0) / 1000);
      pointAt(leg.path, s, out);
      out.v = v;
      out.still = leg.path.loopFrom < 0 && s >= leg.path.length - 1e-6;
    } else if (leg.at) {
      out.x = leg.at.x;
      out.y = leg.at.y;
      out.heading = leg.at.heading;
      out.v = 0;
      out.still = true;
    } else if (leg.chase) {
      this.chase(plan, leg, leg.chase, t, out);
    }
    return out;
  }

  /** A subagent on its way back to its parent. */
  private chase(plan: Plan, leg: Leg, c: Chase, t: number, out: Raw): void {
    const parent = this.plan(plan.rec.parent!)!;
    this.ensure(parent, t);
    const at = (t - leg.t0) / 1000 / STEP;
    const target = rawPose();
    const maxSteps = MOTION.rejoinMs / 1000 / STEP;
    const mergeSteps = MOTION.mergeMs / 1000 / STEP;

    // Extend the worked-out part far enough to cover `t`.
    while (c.mergeAt < 0 && c.steps.length / 4 - 1 <= at) {
      const i = c.steps.length - 4;
      let x = c.steps[i]!;
      let y = c.steps[i + 1]!;
      let h = c.steps[i + 2]!;
      let v = c.steps[i + 3]!;
      const n = i / 4;
      this.raw(parent, leg.t0 + n * STEP * 1000, target);
      const ex = target.x - x;
      const ey = target.y - y;
      const gap = Math.sqrt(ex * ex + ey * ey);
      // Seconds left before it has to be back, so that it always is.
      const left = Math.max(0.8, (maxSteps - n) * STEP);
      const hurry = Math.max(0, n / maxSteps - 0.35);
      const lined = Math.abs(wrap(target.heading - h)) < 0.5 || target.v < 4;
      if ((gap < 2.5 && lined) || n >= maxSteps) {
        c.mergeAt = n;
        break;
      }
      // Aim at the parent's own velocity plus a share of the gap.
      const pull = Math.min(1.1 * gap, Math.max(Math.min(36 + gap * 0.3, FLY.chaseMax - 20), hurry > 0 ? (gap * 1.7) / left : 0));
      const wx = Math.cos(target.heading) * target.v + (ex / gap) * pull;
      const wy = Math.sin(target.heading) * target.v + (ey / gap) * pull;
      const want = Math.sqrt(wx * wx + wy * wy);
      const off = want > 0.5 ? wrap(Math.atan2(wy, wx) - h) : 0;
      const rate = Math.min(1.5, 0.5 + n * STEP * 2);
      const turn = Math.max(-rate, Math.min(rate, off * 2.4));
      h += turn * STEP;
      const aim = Math.max(Math.min(want, 14), want * Math.max(0.35, Math.cos(off)));
      v += Math.max(-(38 + hurry * 160) * STEP, Math.min((34 + hurry * 120) * STEP, aim - v));
      x += Math.cos(h) * v * STEP;
      y += Math.sin(h) * v * STEP;
      c.steps.push(x, y, h, v);
    }

    const last = c.steps.length / 4 - 1;
    const n = Math.min(last, Math.max(0, Math.floor(at)));
    const m = Math.min(last, n + 1);
    const f = Math.min(1, Math.max(0, at - n));
    const g = (k: number, step: number) => c.steps[step * 4 + k]!;
    if (c.mergeAt < 0 || at <= c.mergeAt) {
      out.x = g(0, n) + (g(0, m) - g(0, n)) * f;
      out.y = g(1, n) + (g(1, m) - g(1, n)) * f;
      out.heading = g(2, n) + (g(2, m) - g(2, n)) * f;
      out.v = g(3, n) + (g(3, m) - g(3, n)) * f;
      return;
    }

    // Close the last of the gap relative to the parent, then stay with it.
    const e = c.mergeAt;
    this.raw(parent, leg.t0 + e * STEP * 1000, target);
    const ox = g(0, e) - target.x;
    const oy = g(1, e) - target.y;
    const oh = wrap(g(2, e) - target.heading);
    const ov = g(3, e) - target.v;
    const span = Math.max(mergeSteps, Math.sqrt(ox * ox + oy * oy) / 64 / STEP);
    const k = 1 - smooth((at - e) / span);
    this.raw(parent, t, target);
    out.x = target.x + ox * k;
    out.y = target.y + oy * k;
    out.heading = target.heading + oh * k;
    out.v = target.v + ov * k;
    out.scale = target.scale + (0.4 - target.scale) * (1 - k) + (1 - target.scale) * k;
    out.aboard = at - e >= span;
  }
}

function goalKey(place: Place): string {
  switch (place.kind) {
    case 'project':
      return `at:project:${place.project.key}|${place.area ?? ''}`;
    case 'web':
      return 'at:web';
    case 'mcp':
      return `at:mcp:${place.server}`;
    case 'disk':
      return 'at:disk';
    case 'here':
      return 'here';
  }
}

/** Where to carry on in a list after the entry last used, wherever it is now. */
function after<T>(list: readonly T[], used: T | null, hint: number): number {
  if (used === null) return 0;
  if (list[hint - 1] === used) return hint;
  return list.lastIndexOf(used) + 1;
}

function lastIndexUpTo(list: readonly number[], t: number): number {
  let i = list.length - 1;
  while (i >= 0 && list[i]! > t) i--;
  return i;
}

function usedBy(rec: FlightRecord, t: number): number {
  let n = lastIndexUpTo(rec.heard, t) + 1;
  for (const list of [rec.status, rec.track]) for (let i = list.length - 1; i >= 0; i--) if (list[i]!.t <= t) n++;
  return n;
}
