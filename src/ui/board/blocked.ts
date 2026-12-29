/** Which calls a held flight is waiting to run, as opposed to those already running. */

import { lastAt, type FlightRecord, type FlightView, type WorkItem } from '../../core/world';

const RECENT = 64;

export interface Calls {
  waiting: WorkItem[];
  running: WorkItem[];
}

export function openCalls(rec: Pick<FlightRecord, 'work' | 'status'>, v: Pick<FlightView, 'status' | 'activeChildren'>, t: number): Calls {
  const open = rec.work.slice(-RECENT * 4).filter((w) => w.t0 <= t && (w.t1 === undefined || w.t1 > t)).slice(-RECENT);
  if (v.status !== 'holding') return { waiting: [], running: open };

  const entry = rec.status[lastAt(rec.status, t)];
  const id = entry?.hold?.id;
  const named = id === undefined ? undefined : open.find((w) => w.id === id);
  const isWaiting = (w: WorkItem): boolean => {
    if (named) return w === named;
    // The source did not say which call. Rule out what is known to be running
    // or was asked for later.
    return !w.started && w.t0 <= (entry?.t ?? t) && !(w.spawns && v.activeChildren > 0);
  };
  return { waiting: open.filter(isWaiting), running: open.filter((w) => !isWaiting(w)) };
}
