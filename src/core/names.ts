/**
 * What things are called on screen.
 *
 * The app shows real project and folder names. Exported clips do not, unless
 * the user chooses to: they use the `redacted` naming, which swaps every
 * project, folder and MCP server name for a neutral invented one and hides
 * file names, hostnames and session titles.
 *
 * Everything that draws a name takes a `Naming` and asks it. Nothing reads
 * `airport.name` directly.
 */

import type { Airport } from './world';

export interface Naming {
  /** Three-letter code. */
  code(airport: Airport): string;
  /** Full name of the airport. */
  name(airport: Airport): string;
  /** Name of a waypoint (a top-level folder) at an airport. */
  area(airport: Airport, area: string): string;
  /** File names, hostnames, MCP tool names and session titles may be shown. */
  readonly showText: boolean;
  readonly redacted: boolean;
}

/** Real names, as the app shows them. */
export const PLAIN: Naming = {
  code: (a) => a.code,
  name: (a) => a.name,
  area: (_a, area) => area,
  showText: true,
  redacted: false,
};

// Invented fields. None is a real airport.
const FIELDS: Array<[string, string]> = [
  ['ALD', 'Aldous Field'],
  ['BRK', 'Brakewater'],
  ['CRN', 'Cairn Point'],
  ['DWL', 'Dunwell'],
  ['ESK', 'Eskerholm'],
  ['FYN', 'Fyne Water'],
  ['GRM', 'Grimsay'],
  ['HLT', 'Holt Cross'],
  ['INV', 'Inverlaw'],
  ['JRD', 'Jarrow Down'],
  ['KLD', 'Kelder'],
  ['LMN', 'Lomond Strand'],
  ['MRL', 'Marlow Heath'],
  ['NSS', 'Ness Head'],
  ['ORM', 'Ormsby'],
  ['PNT', 'Pentland'],
  ['QRY', 'Quarry Bank'],
  ['RSK', 'Roskill'],
  ['STN', 'Stanmoor'],
  ['TRN', 'Tarn Hows'],
  ['ULV', 'Ulverscroft'],
  ['VRN', 'Varne'],
  ['WSK', 'Wesker Flats'],
  ['YRL', 'Yarrowlea'],
];

const NAVAIDS: Array<[string, string]> = [
  ['MKA', 'Station A'],
  ['MKB', 'Station B'],
  ['MKC', 'Station C'],
  ['MKD', 'Station D'],
  ['MKE', 'Station E'],
  ['MKF', 'Station F'],
  ['MKG', 'Station G'],
  ['MKH', 'Station H'],
];

const WAYPOINT_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

/**
 * Neutral naming for exports. Assignment follows the order airports were
 * first seen, so the same history always gets the same invented names.
 */
export function redactedNaming(airports: readonly Airport[]): Naming {
  const ordered = [...airports].sort((a, b) => a.firstSeen - b.firstSeen || (a.id < b.id ? -1 : 1));
  const alias = new Map<string, [string, string]>();
  let field = 0;
  let navaid = 0;
  for (const a of ordered) {
    if (a.kind === 'project') {
      const base = FIELDS[field % FIELDS.length]!;
      const lap = Math.floor(field / FIELDS.length);
      alias.set(a.id, lap === 0 ? base : [base[0], `${base[1]} ${lap + 1}`]);
      field++;
    } else if (a.kind === 'mcp') {
      alias.set(a.id, NAVAIDS[navaid % NAVAIDS.length]!);
      navaid++;
    } else if (a.kind === 'web') {
      alias.set(a.id, ['WEB', 'Web']);
    } else {
      alias.set(a.id, ['DSK', 'Local disk']);
    }
  }
  return {
    code: (a) => alias.get(a.id)?.[0] ?? '---',
    name: (a) => alias.get(a.id)?.[1] ?? 'Unnamed',
    area: (a, area) => {
      const i = a.areas.findIndex((x) => x.name === area);
      if (i < 0) return 'WPT';
      const letter = WAYPOINT_LETTERS[i % WAYPOINT_LETTERS.length]!;
      const lap = Math.floor(i / WAYPOINT_LETTERS.length);
      return `WPT ${letter}${lap > 0 ? lap + 1 : ''}`;
    },
    showText: false,
    redacted: true,
  };
}
