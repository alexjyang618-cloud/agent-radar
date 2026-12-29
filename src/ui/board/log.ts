/** The flight log: places a flight has worked, newest first, with repeats folded. */

import type { Place } from '../../core/events';
import { lastAt, type FlightRecord } from '../../core/world';

export interface LogEntry {
  /** When it arrived there. */
  t: number;
  place: Place;
  tool: string;
}

function samePlace(a: Place, b: Place): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'project' && b.kind === 'project') {
    return a.project.key === b.project.key && a.area === b.area && a.file === b.file;
  }
  if (a.kind === 'web' && b.kind === 'web') return a.host === b.host;
  if (a.kind === 'mcp' && b.kind === 'mcp') return a.server === b.server;
  return true;
}

export function flightLog(rec: Pick<FlightRecord, 'track'>, t: number, limit = 12): LogEntry[] {
  const out: LogEntry[] = [];
  for (let i = lastAt(rec.track, t); i >= 0; i--) {
    const point = rec.track[i]!;
    const newer = out[out.length - 1];
    // Staying put is one entry, timed from when it got there.
    if (newer && samePlace(newer.place, point.place)) {
      newer.t = point.t;
      newer.tool = point.tool;
      continue;
    }
    if (out.length === limit) break;
    out.push({ t: point.t, place: point.place, tool: point.tool });
  }
  return out;
}
