/**
 * A flight and its subagents, kept together. The board and the strips both
 * read this, so they group and order flights the same way.
 */

import { stateSince } from '../../core/words';
import type { FlightView, WorldView } from '../../core/world';

/** More calm subagents than this and they are shown as one line. */
export const SWARM_LIMIT = 3;

export interface Family {
  /** Flight number, shared by a flight and everything it launched. */
  number: number;
  /** The flight itself, unless it is urgent or no longer visible. */
  head?: FlightView;
  /** Calm subagents, in callsign order. */
  subagents: FlightView[];
}

export interface Grouped {
  /** Holding, then failed. These stand alone, subagent or not. */
  urgent: FlightView[];
  families: Family[];
}

export function isUrgent(v: FlightView): boolean {
  return v.status === 'holding' || v.status === 'diverted';
}

/**
 * Turbulence does not move a family: it comes and goes, and a list that
 * reshuffles for it cannot be read.
 */
function rank(v: FlightView): number {
  return v.status === 'lost' ? 0 : v.status === 'airborne' ? 1 : 2;
}

/**
 * Since when to count the state on show. A flight held by a ground stop has
 * been held only since the stop began, however long it has been up.
 */
export function shownSince(v: FlightView, stop: WorldView['groundStop']): number {
  return v.status === 'airborne' && v.groundStopped && stop ? Math.max(v.statusSince, stop.since) : stateSince(v);
}

/** Callsigns in launch order: A..Z come before AA. */
export function byCallsign(a: FlightView, b: FlightView): number {
  return a.callsign.length - b.callsign.length || (a.callsign < b.callsign ? -1 : a.callsign > b.callsign ? 1 : 0);
}

/** `flights` must already be in world order, most urgent first. */
export function groupFlights(flights: readonly FlightView[]): Grouped {
  const urgent: FlightView[] = [];
  const byNumber = new Map<number, Family>();
  for (const v of flights) {
    if (isUrgent(v)) {
      urgent.push(v);
      continue;
    }
    let family = byNumber.get(v.flightNumber);
    if (!family) byNumber.set(v.flightNumber, (family = { number: v.flightNumber, subagents: [] }));
    if (v.depth === 0) family.head = v;
    else family.subagents.push(v);
  }
  const rankOf = (f: Family) => Math.min(...[...(f.head ? [f.head] : []), ...f.subagents].map(rank));
  const families = [...byNumber.values()].sort((a, b) => rankOf(a) - rankOf(b) || a.number - b.number);
  for (const f of families) f.subagents.sort(byCallsign);
  return { urgent, families };
}
