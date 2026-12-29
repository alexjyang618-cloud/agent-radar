/** The time axis: spans, tick marks and day arithmetic, all in local time. */

import { clockTime } from '../words';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export interface Span {
  ms: number;
  label: string;
  /** Read out and shown on hover. */
  title: string;
}

export const SPANS: readonly Span[] = [
  { ms: 15 * MINUTE, label: '15m', title: '15 minutes' },
  { ms: HOUR, label: '1h', title: '1 hour' },
  { ms: 6 * HOUR, label: '6h', title: '6 hours' },
  { ms: DAY, label: '24h', title: '24 hours' },
];

/** A ruler has long, middle and short marks. Only long ones carry a label. */
export interface Tick {
  t: number;
  level: 0 | 1 | 2;
  label?: string;
  /** Local midnight, where the label is a date. */
  midnight?: boolean;
}

/** [labelled, middle, short] steps, finest first. */
const STEPS: ReadonlyArray<readonly [number, number, number]> = [
  [MINUTE, 30 * SECOND, 10 * SECOND],
  [2 * MINUTE, MINUTE, 30 * SECOND],
  [5 * MINUTE, MINUTE, 30 * SECOND],
  [10 * MINUTE, 5 * MINUTE, MINUTE],
  [15 * MINUTE, 5 * MINUTE, MINUTE],
  [30 * MINUTE, 10 * MINUTE, 5 * MINUTE],
  [HOUR, 30 * MINUTE, 10 * MINUTE],
  [2 * HOUR, HOUR, 30 * MINUTE],
  [3 * HOUR, HOUR, 30 * MINUTE],
  [6 * HOUR, 3 * HOUR, HOUR],
  [12 * HOUR, 6 * HOUR, HOUR],
];

const MIN_LABEL_GAP = 72;
const MIN_TICK_GAP = 5;

export function ticksFor(from: number, to: number, width: number): Tick[] {
  if (!(to > from) || width <= 0) return [];
  const pxPerMs = width / (to - from);
  const steps = STEPS.find((s) => s[0] * pxPerMs >= MIN_LABEL_GAP) ?? STEPS[STEPS.length - 1]!;
  const [major, mid, fine] = steps;
  const step = fine * pxPerMs >= MIN_TICK_GAP ? fine : mid;

  const out: Tick[] = [];
  for (let t = Math.ceil((from + localOffset(from)) / step) * step - localOffset(from); t <= to; t += step) {
    // Local wall time as if it were UTC. Re-read per tick, so the axis stays
    // on whole hours when the clocks change.
    const wall = t + localOffset(t);
    if (wall % major === 0) {
      const midnight = wall % DAY === 0;
      out.push({ t, level: 0, label: midnight ? shortDate(t) : clockTime(t), midnight });
    } else {
      out.push({ t, level: wall % mid === 0 ? 1 : 2 });
    }
  }
  return out;
}

function localOffset(t: number): number {
  return -new Date(t).getTimezoneOffset() * MINUTE;
}

// ------------------------------------------------------------------ days ----

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "29 Dec" */
export function shortDate(t: number): string {
  const d = new Date(t);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** "Tue 29 Dec" */
export function dayName(t: number): string {
  return `${WEEKDAYS[new Date(t).getDay()]} ${shortDate(t)}`;
}

/** "Tue 29 Dec 2026" */
export function fullDate(t: number): string {
  return `${dayName(t)} ${new Date(t).getFullYear()}`;
}

/** Local midnight `offset` days from the day holding `t`. Days are not always 24 hours long. */
export function dayStart(t: number, offset = 0): number {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset).getTime();
}

/** Midnights of the last `count` days, today first. */
export function recentDays(now: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => dayStart(now, -i));
}
