/**
 * Paths made of straight lines and circular arcs, flown at a speed that only
 * changes on the straights. Canvas convention: x right, y down, headings in
 * radians clockwise from east.
 */

/** 1 turns right (clockwise on screen), -1 turns left. */
export type Turn = 1 | -1;

export type Segment =
  | { kind: 'line'; len: number; x: number; y: number; h: number }
  | { kind: 'arc'; len: number; cx: number; cy: number; r: number; turn: Turn; h: number };

/** Constant acceleration over part of a path. */
interface Phase {
  /** Seconds from the start of the path. */
  t: number;
  /** Distance and speed at that moment. */
  s: number;
  v: number;
  a: number;
}

export interface Path {
  segments: Segment[];
  /** Distance at which each segment starts. */
  starts: number[];
  length: number;
  phases: Phase[];
  /** Repeat from this distance for ever, or -1 to stop at the end. */
  loopFrom: number;
  /** Seconds until the end, or until the loop is entered. */
  duration: number;
}

export interface PathPoint {
  x: number;
  y: number;
  heading: number;
}

export const FLY = {
  /** The turn radius of everything at working speed, in chart units. */
  radius: 24,
  /** Working speed, chart units a second. Turns are flown at this. */
  speed: 18,
  /** Seconds to fly once round while waiting or working, whatever the radius. */
  lap: 18,
  /** Fast aircraft turn wider so that they never turn quicker than this (rad/s). */
  turnRate: 0.85,
  /** Speeding up and slowing down on the straights. */
  gain: 20,
  brake: 26,
  /** Local hops and the sea crossing. */
  cruiseMin: 26,
  cruiseMax: 82,
  /** A subagent on its way back flies at up to this at first, and faster if time runs short. */
  chaseMax: 125,
  /** No path is ever flown faster than this, or turned quicker than `turnMax`. */
  speedMax: 98,
  turnMax: 1.7,
} as const;

const TAU = Math.PI * 2;

export function wrap(a: number): number {
  let x = a % TAU;
  if (x > Math.PI) x -= TAU;
  else if (x < -Math.PI) x += TAU;
  return x;
}

const positive = (a: number): number => {
  const x = ((a % TAU) + TAU) % TAU;
  // Rounding can turn "no turn at all" into a full circle.
  return x > TAU - 1e-7 ? 0 : x;
};

function lineFrom(p: PathPoint, len: number): Segment {
  return { kind: 'line', len, x: p.x, y: p.y, h: p.heading };
}

function arcFrom(p: PathPoint, r: number, turn: Turn, angle: number): Segment {
  return {
    kind: 'arc',
    len: r * angle,
    cx: p.x - turn * r * Math.sin(p.heading),
    cy: p.y + turn * r * Math.cos(p.heading),
    r,
    turn,
    h: p.heading,
  };
}

export function along(seg: Segment, d: number, out: PathPoint): PathPoint {
  if (seg.kind === 'line') {
    out.x = seg.x + Math.cos(seg.h) * d;
    out.y = seg.y + Math.sin(seg.h) * d;
    out.heading = seg.h;
  } else {
    const h = seg.h + (seg.turn * d) / seg.r;
    out.x = seg.cx + seg.turn * seg.r * Math.sin(h);
    out.y = seg.cy - seg.turn * seg.r * Math.cos(h);
    out.heading = h;
  }
  return out;
}

function endOf(seg: Segment): PathPoint {
  return along(seg, seg.len, { x: 0, y: 0, heading: 0 });
}

/** Builds a path piece by piece while keeping track of speed. */
export class Builder {
  private segments: Segment[] = [];
  private starts: number[] = [];
  private phases: Phase[] = [];
  private length = 0;
  private time = 0;
  at: PathPoint;

  constructor(
    start: PathPoint,
    public v: number,
  ) {
    this.at = { x: start.x, y: start.y, heading: start.heading };
  }

  private push(seg: Segment): void {
    if (seg.len < 1e-6) return;
    this.segments.push(seg);
    this.starts.push(this.length);
    this.length += seg.len;
    this.at = endOf(seg);
  }

  /** Cover `len` going from the present speed to `to`, changing evenly. */
  private ramp(len: number, to: number): void {
    if (len < 1e-6) return;
    const a = (to * to - this.v * this.v) / (2 * len);
    this.phases.push({ t: this.time, s: this.length, v: this.v, a });
    this.time += (2 * len) / Math.max(1e-6, this.v + to);
    this.v = to;
  }

  /** A straight, reaching up to `cruise` in the middle if there is room. */
  line(len: number, cruise: number, to: number): this {
    if (len < 1e-6) return this;
    const start: PathPoint = { ...this.at };
    const g = FLY.gain;
    const b = FLY.brake;
    const v0 = this.v;
    // Highest speed from which it can still slow to `to` in time.
    const reach = Math.sqrt((2 * g * b * len + b * v0 * v0 + g * to * to) / (g + b));
    const peak = Math.min(Math.max(cruise, v0, to), reach);
    if (peak <= Math.max(v0, to) + 1e-3) {
      const need = Math.abs(to * to - v0 * v0) / (2 * (to > v0 ? g : b));
      if (need < len && to < v0) {
        // Hold speed, then brake.
        const hold = len - need;
        this.phases.push({ t: this.time, s: this.length, v: v0, a: 0 });
        this.time += hold / v0;
        this.length += hold;
        this.ramp(need, to);
        this.length -= hold;
      } else if (need < len && to > v0) {
        this.ramp(need, to);
        this.phases.push({ t: this.time, s: this.length + need, v: to, a: 0 });
        this.time += (len - need) / to;
      } else {
        this.ramp(len, to);
      }
    } else {
      const up = (peak * peak - v0 * v0) / (2 * g);
      const down = (peak * peak - to * to) / (2 * b);
      const base = this.length;
      this.ramp(up, peak);
      const level = Math.max(0, len - up - down);
      if (level > 1e-6) {
        this.phases.push({ t: this.time, s: base + up, v: peak, a: 0 });
        this.time += level / peak;
      }
      this.length = base + up + level;
      this.ramp(down, to);
      this.length = base;
    }
    this.push(lineFrom(start, len));
    return this;
  }

  /** A turn at steady speed. */
  arc(r: number, turn: Turn, angle: number, to: number = this.v): this {
    const len = r * angle;
    if (len < 1e-6) return this;
    this.ramp(len, to);
    this.push(arcFrom(this.at, r, turn, angle));
    return this;
  }

  /** Come to rest at the end. */
  stop(): Path {
    this.phases.push({ t: this.time, s: this.length, v: 0, a: 0 });
    return this.done(-1);
  }

  /** An independent builder at the same point, to try something out. */
  copy(): Builder {
    const c = new Builder(this.at, this.v);
    c.segments = this.segments.slice();
    c.starts = this.starts.slice();
    c.phases = this.phases.slice();
    c.length = this.length;
    c.time = this.time;
    return c;
  }

  /** Seconds flown so far. */
  get elapsed(): number {
    return this.time;
  }

  /**
   * Circle for ever from here, easing down to an unhurried lap. `due` gives the
   * angle round the circle it ought to be at, once it is circling at that
   * steady rate; it flies a little faster or slower for a while, whichever is
   * sooner done, to get there.
   */
  circle(r: number, turn: Turn, due?: number): Path {
    const from = this.length;
    const duration = this.time;
    const steady = (r * TAU) / FLY.lap;
    // From joining speed to the steady one.
    const ease = 2;
    this.phases.push({ t: this.time, s: from, v: this.v, a: (steady - this.v) / ease });
    let t = this.time + ease;
    let s = from + ((this.v + steady) / 2) * ease;
    if (due !== undefined) {
      const ahead = positive(due + (ease * steady) / r - (s - from) / r);
      const gain = Math.min(36, Math.max(steady * 1.35, r * 0.75)) - steady;
      const lose = steady * 0.45;
      const sooner = ahead / gain < (TAU - ahead) / lose;
      const v = sooner ? steady + gain : steady - lose;
      const span = sooner ? (ahead * r) / gain : ((TAU - ahead) * r) / lose;
      this.phases.push({ t, s, v, a: 0 });
      t += span;
      s += v * span;
    }
    this.phases.push({ t, s, v: steady, a: 0 });
    this.push(arcFrom(this.at, r, turn, TAU));
    return { ...this.done(from), duration };
  }

  /** Fly a racetrack for ever from here. */
  racetrack(straight: number, r: number, turn: Turn): Path {
    const from = this.length;
    this.phases.push({ t: this.time, s: from, v: this.v, a: 0 });
    const duration = this.time;
    for (let i = 0; i < 2; i++) {
      this.push(lineFrom(this.at, straight));
      this.push(arcFrom(this.at, r, turn, Math.PI));
    }
    return { ...this.done(from), duration };
  }

  private done(loopFrom: number): Path {
    return {
      segments: this.segments,
      starts: this.starts,
      length: this.length,
      phases: this.phases,
      loopFrom,
      duration: this.time,
    };
  }
}

/** Distance and speed after `t` seconds. */
export function progress(p: Path, t: number): { s: number; v: number } {
  let i = p.phases.length - 1;
  while (i > 0 && p.phases[i]!.t > t) i--;
  const ph = p.phases[i];
  if (!ph) return { s: 0, v: 0 };
  const dt = Math.max(0, t - ph.t);
  return { s: ph.s + ph.v * dt + 0.5 * ph.a * dt * dt, v: Math.max(0, ph.v + ph.a * dt) };
}

export function pointAt(p: Path, s: number, out: PathPoint): PathPoint {
  let d = s;
  if (d >= p.length) {
    if (p.loopFrom >= 0) d = p.loopFrom + ((d - p.loopFrom) % (p.length - p.loopFrom));
    else d = p.length;
  }
  let i = p.segments.length - 1;
  while (i > 0 && p.starts[i]! > d) i--;
  return along(p.segments[i]!, Math.max(0, d - p.starts[i]!), out);
}

// ------------------------------------------------------------- planning --

export function cruiseFor(distance: number): number {
  return FLY.cruiseMin + (FLY.cruiseMax - FLY.cruiseMin) * (1 - Math.exp(-distance / 430));
}

interface Joined {
  turn: Turn;
  angle: number;
  straight: number;
  /** Heading on the straight. */
  heading: number;
}

/**
 * Turn from `p` at radius `r1`, then straight, arriving tangent to a circle at
 * `c` of radius `r2` flown in direction `turn2`. A radius of zero is a point.
 */
function join(p: PathPoint, r1: number, turn1: Turn, cx: number, cy: number, r2: number, turn2: Turn): Joined | null {
  const c1x = p.x - turn1 * r1 * Math.sin(p.heading);
  const c1y = p.y + turn1 * r1 * Math.cos(p.heading);
  const dx = cx - c1x;
  const dy = cy - c1y;
  const d = Math.sqrt(dx * dx + dy * dy);
  const q = turn2 * r2 - turn1 * r1;
  if (d < 1e-6) return Math.abs(q) < 1e-6 ? { turn: turn1, angle: 0, straight: 0, heading: p.heading } : null;
  if (Math.abs(q) > d) return null;
  const heading = Math.atan2(dy, dx) - Math.asin(q / d);
  return {
    turn: turn1,
    angle: positive(turn1 * (heading - p.heading)),
    straight: Math.sqrt(Math.max(0, d * d - q * q)),
    heading,
  };
}

const TURNS: readonly Turn[] = [1, -1];

/** Bring a slow aircraft up to working speed before it turns. */
function rollOut(b: Builder): void {
  if (b.v < FLY.speed - 1e-6) b.line((FLY.speed ** 2 - b.v ** 2) / (2 * 15), FLY.speed, FLY.speed);
}

interface Option {
  brakeFirst: boolean;
  first: Joined;
  /** Direction round the final circle and how far round it before the path ends. */
  turn2: Turn;
  lastAngle: number;
  cost: number;
}

/**
 * The shortest way from the present position to a circle, or through part of
 * one to a fixed final pose. Fast aircraft either sweep a wide turn or slow
 * down first, whichever is shorter.
 */
function approach(b: Builder, circle: (turn: Turn) => { x: number; y: number } | null, r2: number, finalHeading: number | null, slowTo: number): Turn {
  for (let tries = 0; ; tries++) {
    let best: Option | null = null;
    const brakeRoom = Math.max(0, (b.v ** 2 - FLY.speed ** 2) / (2 * FLY.brake));
    for (const brakeFirst of [false, true]) {
      if (brakeFirst && brakeRoom < 1) continue;
      const p = brakeFirst
        ? { x: b.at.x + Math.cos(b.at.heading) * brakeRoom, y: b.at.y + Math.sin(b.at.heading) * brakeRoom, heading: b.at.heading }
        : b.at;
      const v = brakeFirst ? FLY.speed : b.v;
      const r1 = Math.max(FLY.radius, v / FLY.turnRate);
      for (const turn1 of TURNS) {
        for (const turn2 of TURNS) {
          const c = circle(turn2);
          if (!c) continue;
          const j = join(p, r1, turn1, c.x, c.y, r2, turn2);
          if (!j) continue;
          if ((v * v - slowTo * slowTo) / (2 * FLY.brake) > j.straight + 1e-6) continue;
          const lastAngle = finalHeading === null ? 0 : positive(turn2 * (finalHeading - j.heading));
          const cost = (brakeFirst ? brakeRoom * 1.3 : 0) + j.angle * r1 + j.straight + lastAngle * r2;
          if (!best || cost < best.cost - 1e-6) best = { brakeFirst, first: j, turn2, lastAngle, cost };
        }
      }
    }
    if (best) {
      if (best.brakeFirst) b.line(brakeRoom, FLY.speed, FLY.speed);
      b.arc(Math.max(FLY.radius, b.v / FLY.turnRate), best.first.turn, best.first.angle);
      b.line(best.first.straight, cruiseFor(best.first.straight), slowTo);
      if (best.lastAngle > 0) b.arc(r2, best.turn2, best.lastAngle);
      return best.turn2;
    }
    // Too close to turn onto it: carry on ahead and look again.
    b.line(14 + tries * 6, FLY.speed, Math.min(b.v, Math.max(FLY.speed, b.v - 8)));
  }
}

/** A place on a circle shared with others. */
export interface Berth {
  x: number;
  y: number;
  /** Radius of the circle. */
  r: number;
  /** Radians round the circle at time zero. Everyone on it flies clockwise. */
  phase: number;
}

/** Fly to a circle and join it, settling into the berth. `t0` is when the path starts, epoch ms. */
export function flyTo(b: Builder, to: Berth, t0: number): Path {
  rollOut(b);
  approach(b, (turn) => (turn === 1 ? to : null), to.r, null, FLY.speed);
  const at = Math.atan2(b.at.y - to.y, b.at.x - to.x);
  // Every circle takes the same time to fly, so a set of rings turns as one.
  const due = to.phase + ((((t0 / 1000 + b.elapsed) % FLY.lap) / FLY.lap) * TAU);
  return b.circle(to.r, 1, due - at);
}

/** Fly to a point and stop there. */
export function comeDown(b: Builder, target: { x: number; y: number }): Path {
  rollOut(b);
  approach(b, () => target, 0, null, 0);
  return b.stop();
}

/** How an aircraft gets on and off the runway: turn off, run past the row, turn round into the stand. */
export const TAXI = { exit: 19, into: 6, speed: 13 } as const;

/** Land along `heading` at `touchdown`, roll out, and turn off onto a stand `offset` to the right. */
export function landAt(b: Builder, touchdown: PathPoint, roll: number, offset: number): Path {
  rollOut(b);
  const r = FLY.radius;
  approach(
    b,
    (turn) => ({ x: touchdown.x - turn * r * Math.sin(touchdown.heading), y: touchdown.y + turn * r * Math.cos(touchdown.heading) }),
    r,
    touchdown.heading,
    FLY.speed,
  );
  b.line(roll, TAXI.speed, TAXI.speed);
  b.arc(TAXI.exit, 1, Math.PI / 2, 8);
  b.line(offset - TAXI.exit, 8, 8);
  b.arc(TAXI.into, 1, Math.PI, 0);
  return b.stop();
}

/** Leave a stand: ease onto the runway centreline, then roll. Continue with another leg. */
export function rollFromStand(b: Builder, offset: number, roll: number): Builder {
  b.line(offset - TAXI.exit, 8, 8);
  b.arc(TAXI.exit, 1, Math.PI / 2, TAXI.speed + 3);
  return b.line(roll, FLY.speed, FLY.speed);
}

/** Hold: slow down, turn by `first` radians and carry on `ahead` if asked, then a racetrack to one side. */
export function hold(b: Builder, first: number, ahead: number, turn: Turn): Path {
  if (b.v > FLY.speed + 1e-6) b.line((b.v ** 2 - FLY.speed ** 2) / (2 * FLY.brake), FLY.speed, FLY.speed);
  else rollOut(b);
  if (first !== 0) b.arc(FLY.radius, first < 0 ? -1 : 1, Math.abs(first));
  b.line(ahead, FLY.speed, FLY.speed);
  return b.racetrack(HOLD.straight, HOLD.radius, turn);
}

export const HOLD = { straight: 46, radius: 17 } as const;

/** Break away onto `turnBy` radians from the present heading, run out, then circle. */
export function fanOut(b: Builder, turnBy: number, run: number): Path {
  rollOut(b);
  const turn: Turn = turnBy < 0 ? -1 : 1;
  // Small and light: escorts turn tighter than the flight they leave.
  b.arc(Math.max(14, b.v / 1.3), turn, Math.abs(turnBy));
  b.line(run, 46, FLY.speed);
  return b.circle(16, turn);
}
