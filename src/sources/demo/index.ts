/**
 * The demo day: made-up sessions, read by the real reader, in real time. It
 * reads nothing from this machine. See `cast.ts` for who is in it,
 * `opening.ts` for the first minutes and `traffic.ts` for the rest.
 */

import type { RadarEvent } from '../../core/events';
import type { SourceAdapter, SourceSink, SourceStartOptions } from '../types';
import { SEED } from './cast';
import { RATE_LIMIT, opening } from './opening';
import type { Conditions } from './pilot';
import { Player } from './player';
import { DAY_BEGAN, earlierDay, earlierToday } from './traffic';
import { Weather } from './weather';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const TICK_MS = 100;
/** Replay offers a week. Further back than this there is nothing. */
const MAX_DAYS = 10;

/** The whole day for a launch time. The same launch time gives the same day. */
export function demoDay(launch: number): Player {
  const stop = (from: number, minutes: number) => ({ from: launch + from, to: launch + from + minutes * MINUTE });
  const on: Conditions = {
    weather: new Weather(
      String(SEED),
      [
        stop(-6.1 * HOUR, 1.5),
        stop(-1.6 * HOUR, 4),
        { from: launch + RATE_LIMIT.from * 1000, to: launch + RATE_LIMIT.to * 1000 },
      ],
      true,
    ),
    // Hours ago, one call every few seconds is detail enough. Now, it should look busy.
    pace: (t) => (t < launch - 4 * MINUTE ? [3, 15] : [0.3, 2.2]),
  };
  return new Player([...earlierToday(launch, on), ...opening(launch, on)]);
}

/** Traffic on the days before the demo day, back to `since`. */
export function earlierDays(since: number, launch: number): RadarEvent[] {
  const began = launch - DAY_BEGAN;
  const out: RadarEvent[] = [];
  const day = new Date(Math.max(since, launch - MAX_DAYS * 24 * HOUR));
  day.setHours(0, 0, 0, 0);
  for (; day.getTime() < began; day.setDate(day.getDate() + 1)) {
    // A day still going on when the demo day began would overlap it.
    if (day.getTime() + 20 * HOUR > began) break;
    for (const event of new Player(earlierDay(day)).take(began)) out.push(event);
  }
  // Drop sessions that began before `since`: without their beginning they mean nothing.
  const session = (e: RadarEvent) => e.flight.split('/')[0]!;
  const early = new Set(out.filter((e) => e.t < since).map(session));
  return out.filter((e) => !early.has(session(e)));
}

/** The last day started in this process, so that opening an earlier day in replay does not restart it. */
let last: { launch: number; since: number } | undefined;

export function createDemoAdapter(): SourceAdapter {
  let timer: NodeJS.Timeout | undefined;
  let run = 0;

  return {
    id: 'demo',
    async start(sink: SourceSink, { since }: SourceStartOptions): Promise<void> {
      const mine = ++run;
      clearInterval(timer);
      // Only a request for older history reaches further back than last time.
      const launch = last && since < last.since ? last.launch : Date.now();
      last = { launch, since };
      sink.status({ id: 'demo', state: 'ok' });

      const player = demoDay(launch);
      const past = earlierDays(since, launch);
      // Written an hour at a time, so the window stays responsive meanwhile.
      for (let t = launch - DAY_BEGAN; ; t = Math.min(t + HOUR, Date.now())) {
        const now = Date.now();
        for (const event of player.take(Math.min(t, now))) past.push(event);
        if (t >= now) break;
        await new Promise<void>((resolve) => setImmediate(resolve));
        if (mine !== run) return;
      }
      past.sort((a, b) => a.t - b.t);
      sink.emit(past);

      timer = setInterval(() => {
        const events = player.take(Date.now());
        if (events.length > 0) sink.emit(events);
      }, TICK_MS);
    },
    async stop(): Promise<void> {
      run++;
      clearInterval(timer);
      timer = undefined;
    },
  };
}
