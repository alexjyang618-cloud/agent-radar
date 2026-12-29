/** What each line of the board says, and which lines are on which page. */

import { modelLabel } from '../../core/airframe';
import type { FlightView, WorldView } from '../../core/world';
import { clockTime, elapsedShort, fuelText, placeWords, remarkWord, statusSentence, statusWord } from '../../core/words';
import { groupFlights, shownSince, SWARM_LIMIT, type Family } from './families';
import type { ColumnId } from './layout';

/** Which ink a cell is printed in. The numbers index the glyph atlas. */
export const INK = { bright: 0, plain: 1, quiet: 2, amber: 3, red: 4 } as const;

export interface BoardRow {
  /** Stable identity: a flight key, or a swarm. */
  id: string;
  /** The flight a click selects. */
  flight: string;
  /** Lines with the same block are kept on one page where they fit. */
  block: string;
  cells: Record<ColumnId, string>;
  /** Ink for the columns that matter at a glance, and for the rest. */
  ink: number;
  detailInk: number;
  /** The line as a sentence, for screen readers. */
  spoken: string;
}

export interface BoardRows {
  /** Needs you, then failed. On every page. */
  urgent: BoardRow[];
  rest: BoardRow[];
}

function inks(v: FlightView): { ink: number; detailInk: number } {
  if (v.status === 'holding') return { ink: INK.amber, detailInk: INK.amber };
  if (v.status === 'diverted') return { ink: INK.red, detailInk: INK.red };
  if (v.status === 'parked') return { ink: INK.quiet, detailInk: INK.quiet };
  return { ink: INK.bright, detailInk: INK.plain };
}

function aircraft(model: string | undefined): string {
  return model ? modelLabel(model) : 'UNKNOWN';
}

/** A host cut mid-suffix reads as a different site, so a long one loses its suffix instead. */
export function shortHost(host: string): string {
  const bare = host.replace(/^www\./, '');
  return bare.length > 10 ? bare.replace(/\.[^.]+$/, '') : bare;
}

function flightRow(v: FlightView, world: WorldView, block: string): BoardRow {
  const from = placeWords({ kind: 'here' }, world.airports, v.home).code;
  // A flight on the ground is not going anywhere, so its destination is blank.
  const to = v.status === 'parked' ? { code: '', detail: '' } : placeWords(v.place, world.airports, v.home);
  const age = elapsedShort(world.t - shownSince(v, world.groundStop));
  return {
    id: v.key,
    flight: v.key,
    block,
    cells: {
      departed: v.departedAt !== undefined ? clockTime(v.departedAt) : '',
      flight: v.callsign,
      from,
      to: to.code,
      waypoint: v.place.kind === 'web' ? shortHost(to.detail) : to.detail,
      aircraft: aircraft(v.model),
      fuel: fuelText(v.fuel),
      status: statusWord(v),
      remarks: remarkWord(v),
      age,
    },
    ...inks(v),
    spoken: `${v.callsign}. ${statusSentence(v)}, ${age}.`,
  };
}

/** A swarm on one line: how many, and where they are if they agree. */
function swarmRow(family: Family, head: string, world: WorldView, block: string): BoardRow {
  const all = family.subagents;
  const flying = all.filter((v) => v.status !== 'parked');
  const seen = flying.length > 0 ? flying : all;
  const places = seen.map((v) => placeWords(v.place, world.airports, v.home));
  const codes = new Set(places.map((p) => p.code));
  const details = new Set(places.map((p) => p.detail));
  const models = new Set(all.map((v) => aircraft(v.model)));
  const departed = Math.min(...all.map((v) => v.departedAt ?? v.openedAt));
  const callsign = `RDR ${family.number}`;
  return {
    id: `swarm:${family.number}`,
    flight: head,
    block,
    cells: {
      departed: clockTime(departed),
      flight: `${callsign}+${all.length}`,
      from: placeWords({ kind: 'here' }, world.airports, all[0]!.home).code,
      to: flying.length > 0 && codes.size === 1 ? [...codes][0]! : '',
      waypoint: flying.length === 0 ? '' : codes.size > 1 ? `${codes.size} PLACES` : details.size === 1 ? [...details][0]! : '',
      aircraft: models.size === 1 ? [...models][0]! : 'MIXED',
      fuel: '',
      status: flying.length > 0 ? statusWord(flying[0]!) : 'RETURNED',
      remarks: `${all.length} SUBAGENTS`,
      age: elapsedShort(world.t - (flying[0]?.groundStopped && world.groundStop ? Math.max(departed, world.groundStop.since) : departed)),
    },
    ink: flying.length > 0 ? INK.bright : INK.quiet,
    detailInk: flying.length > 0 ? INK.plain : INK.quiet,
    spoken: `${callsign}. ${all.length} subagents, ${flying.length} en route.`,
  };
}

export function boardRows(world: WorldView): BoardRows {
  const { urgent, families } = groupFlights(world.flights);
  const rest: BoardRow[] = [];
  for (const f of families) {
    const block = String(f.number);
    if (f.head) rest.push(flightRow(f.head, world, block));
    if (f.subagents.length > SWARM_LIMIT) {
      const head = f.head?.key ?? urgent.find((v) => v.flightNumber === f.number && v.depth === 0)?.key;
      rest.push(swarmRow(f, head ?? f.subagents[0]!.key, world, block));
    } else {
      for (const v of f.subagents) rest.push(flightRow(v, world, block));
    }
  }
  return { urgent: urgent.map((v) => flightRow(v, world, v.key)), rest };
}

/**
 * Split the board into pages. What needs the user is repeated at the top of
 * every page, unless there is so much of it that nothing else would ever show.
 */
export function paginate(rows: BoardRows, capacity: number): BoardRow[][] {
  const pin = rows.urgent.length <= Math.floor((capacity * 2) / 3);
  const pinned = pin ? rows.urgent : [];
  const flowing = pin ? rows.rest : [...rows.urgent, ...rows.rest];
  const room = Math.max(1, capacity - pinned.length);

  const blocks: BoardRow[][] = [];
  for (const row of flowing) {
    const last = blocks[blocks.length - 1];
    if (last && last[0]!.block === row.block) last.push(row);
    else blocks.push([row]);
  }

  const pages: BoardRow[][] = [];
  let page: BoardRow[] = [];
  const turn = () => {
    pages.push([...pinned, ...page]);
    page = [];
  };
  for (const block of blocks) {
    if (page.length > 0 && page.length + block.length > room) turn();
    for (const row of block) {
      if (page.length === room) turn();
      page.push(row);
    }
  }
  if (page.length > 0 || pages.length === 0) turn();
  return pages;
}

/** A destination stays up at least this long, so a busy agent does not make the board chatter. */
export const PLACE_HOLD_MS = 5000;

export interface HeldPlace {
  to: string;
  waypoint: string;
  since: number;
}

/** Slow the To columns down. `held` is carried from one call to the next. */
export function steadyPlaces(rows: readonly BoardRow[], held: Map<string, HeldPlace>, now: number): BoardRow[] {
  return rows.map((row) => {
    const { to, waypoint } = row.cells;
    const h = held.get(row.id);
    // Blank to somewhere, or somewhere to blank, is a change of state: show it at once.
    if (h && h.to !== '' && to !== '' && now - h.since < PLACE_HOLD_MS) {
      return { ...row, cells: { ...row.cells, to: h.to, waypoint: h.waypoint } };
    }
    if (!h || h.to !== to || h.waypoint !== waypoint) held.set(row.id, { to, waypoint, since: now });
    return row;
  });
}
