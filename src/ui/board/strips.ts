/** The order of the strips down the rail, as one flat list the arrow keys can walk. */

import type { FlightView } from '../../core/world';
import { SWARM_LIMIT, byCallsign, groupFlights } from './families';

export type StripItem =
  | { kind: 'flight'; id: string; view: FlightView; nested: boolean }
  /** A swarm folded to a count. Opens and shuts. */
  | { kind: 'swarm'; id: string; number: number; count: number; flying: number; held: boolean; open: boolean };

/**
 * Urgent flights first, then families. Calm subagents sit under their parent
 * wherever it is, including among the urgent ones.
 */
export function stripItems(flights: readonly FlightView[], opened: ReadonlySet<number>): StripItem[] {
  const { urgent, families } = groupFlights(flights);
  const left = new Map(families.map((f) => [f.number, f]));
  const items: StripItem[] = [];

  const under = (number: number) => {
    const subagents = left.get(number)?.subagents ?? [];
    left.delete(number);
    const many = subagents.length > SWARM_LIMIT;
    const open = opened.has(number);
    if (many) {
      const flying = subagents.filter((v) => v.status !== 'parked').length;
      const held = subagents.some((v) => v.status === 'airborne' && v.groundStopped);
      items.push({ kind: 'swarm', id: `swarm:${number}`, number, count: subagents.length, flying, held, open });
    }
    if (!many || open) {
      for (const view of [...subagents].sort(byCallsign)) items.push({ kind: 'flight', id: view.key, view, nested: true });
    }
  };

  for (const view of urgent) {
    items.push({ kind: 'flight', id: view.key, view, nested: false });
    if (view.depth === 0) under(view.flightNumber);
  }
  for (const f of families) {
    if (!left.has(f.number)) continue;
    if (f.head) items.push({ kind: 'flight', id: f.head.key, view: f.head, nested: false });
    under(f.number);
  }
  return items;
}

/** The flight above or below the selected one. Swarm lines are passed over. */
export function stepSelection(items: readonly StripItem[], selected: string | null, by: 1 | -1): string | null {
  const keys = items.flatMap((i) => (i.kind === 'flight' ? [i.view.key] : []));
  if (keys.length === 0) return null;
  const at = selected === null ? -1 : keys.indexOf(selected);
  if (at < 0) return by === 1 ? keys[0]! : keys[keys.length - 1]!;
  return keys[Math.max(0, Math.min(keys.length - 1, at + by))]!;
}
