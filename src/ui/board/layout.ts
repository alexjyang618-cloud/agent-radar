/**
 * How the board fills its window. Type moves in steps of the type scale, and
 * depends on the window alone, so the board never changes size because a
 * flight arrived.
 */

import type { DrumId } from './flaps';

export type ColumnId = 'departed' | 'flight' | 'from' | 'to' | 'waypoint' | 'aircraft' | 'fuel' | 'status' | 'remarks' | 'age';

export interface Column {
  id: ColumnId;
  /** Heading. The waypoint sits under the "To" heading and has none. */
  label: string;
  cells: number;
  align: 'left' | 'right';
  drum: DrumId;
}

export interface PlacedColumn extends Column {
  x: number;
  width: number;
}

export interface Scale {
  /** Flap character size, from the type scale. */
  type: 14 | 16 | 20 | 28 | 40;
  cellW: number;
  cellH: number;
  pitch: number;
  /** Heading sizes, from the type scale. */
  title: 20 | 28 | 40;
  label: 12 | 14 | 16 | 20;
  margin: number;
}

export interface BoardLayout {
  scale: Scale;
  columns: PlacedColumn[];
  rows: number;
  left: number;
  right: number;
  headerY: number;
  labelsY: number;
  rowsY: number;
}

const COLUMNS: readonly Column[] = [
  { id: 'departed', label: 'Departed', cells: 5, align: 'left', drum: 'clock' },
  { id: 'flight', label: 'Flight', cells: 10, align: 'left', drum: 'text' },
  { id: 'from', label: 'From', cells: 3, align: 'left', drum: 'text' },
  { id: 'to', label: 'To', cells: 3, align: 'left', drum: 'text' },
  { id: 'waypoint', label: '', cells: 10, align: 'left', drum: 'text' },
  { id: 'aircraft', label: 'Aircraft', cells: 10, align: 'left', drum: 'text' },
  { id: 'fuel', label: 'Fuel', cells: 5, align: 'right', drum: 'fuel' },
  { id: 'status', label: 'Status', cells: 11, align: 'left', drum: 'text' },
  { id: 'age', label: 'For', cells: 7, align: 'right', drum: 'age' },
  { id: 'remarks', label: 'Remarks', cells: 17, align: 'left', drum: 'text' },
];

const SCALES: readonly Scale[] = [
  { type: 40, cellW: 28, cellH: 56, pitch: 60, title: 40, label: 20, margin: 32 },
  { type: 28, cellW: 21, cellH: 40, pitch: 44, title: 40, label: 16, margin: 32 },
  { type: 20, cellW: 15, cellH: 28, pitch: 32, title: 28, label: 14, margin: 32 },
  { type: 16, cellW: 12, cellH: 24, pitch: 28, title: 28, label: 12, margin: 24 },
  { type: 14, cellW: 10, cellH: 20, pitch: 24, title: 20, label: 12, margin: 16 },
];

const MIN_ROWS = 10;
/** Columns given up, in order, when the window is too narrow for all of them. */
const SPARE: readonly ColumnId[] = ['aircraft', 'departed'];

/** The To code and its waypoint read as one, so the gap between them is a single cell. */
function gapUnits(columns: readonly Column[]): number {
  return columns.length - 1 - (columns.some((c) => c.id === 'waypoint') ? 1 : 0);
}

function fitColumns(scale: Scale, width: number, columns: readonly Column[]): PlacedColumn[] | null {
  const units = gapUnits(columns);
  const inner = width - scale.margin * 2;
  const cells = columns.reduce((n, c) => n + c.cells, 0) + 1;
  let spare = inner - cells * scale.cellW;
  if (spare < units * scale.cellW * 0.7) return null;

  // Wide windows give extra cells to the two columns that get cut short.
  const extra = { waypoint: 0, remarks: 0 };
  while (spare - scale.cellW > units * scale.cellW * 2 && extra.waypoint < 8) {
    extra.waypoint++;
    spare -= scale.cellW;
  }
  while (spare - scale.cellW > units * scale.cellW * 2 && extra.remarks < 8) {
    extra.remarks++;
    spare -= scale.cellW;
  }

  const placed: PlacedColumn[] = [];
  let x = scale.margin;
  let used = 0;
  columns.forEach((c, i) => {
    const n = c.cells + (c.id === 'waypoint' ? extra.waypoint : c.id === 'remarks' ? extra.remarks : 0);
    if (i > 0) {
      if (c.id === 'waypoint') x += scale.cellW;
      else {
        // Spread the leftover pixels so the last column meets the right margin.
        used++;
        x += Math.round((spare * used) / units) - Math.round((spare * (used - 1)) / units);
      }
    }
    placed.push({ ...c, cells: n, x, width: n * scale.cellW });
    x += n * scale.cellW;
  });
  return placed;
}

/** Tall enough for the title, set solid as the ground stop plate, to clear its edges. */
export function headerHeight(scale: Scale): number {
  return Math.max(scale.cellH, 40);
}

function rowsFor(scale: Scale, height: number): { rows: number; headerY: number; labelsY: number; rowsY: number } {
  const headerY = scale.margin / 2;
  const labelsY = headerY + headerHeight(scale) + scale.margin / 2;
  const rowsY = labelsY + 28;
  const room = height - rowsY - scale.margin / 2;
  const rows = Math.max(1, Math.floor(room / scale.pitch));
  // Height that does not make a whole row is shared between the header and the foot.
  const slack = Math.max(0, Math.floor((room - rows * scale.pitch) / 8) * 4);
  return { rows, headerY, labelsY: labelsY + slack, rowsY: rowsY + slack };
}

export function layoutBoard(width: number, height: number): BoardLayout {
  const smallest = SCALES[SCALES.length - 1]!;
  let choice: { scale: Scale; columns: PlacedColumn[] } | null = null;
  const options = [COLUMNS, ...SPARE.map((_, i) => COLUMNS.filter((c) => !SPARE.slice(0, i + 1).includes(c.id)))];
  // Losing a column is better than type too small to read across a room.
  for (const scale of SCALES) {
    for (const columns of scale.type > 16 ? [COLUMNS] : options) {
      const placed = fitColumns(scale, width, columns);
      if (placed && (rowsFor(scale, height).rows >= MIN_ROWS || scale === smallest)) {
        choice = { scale, columns: placed };
        break;
      }
    }
    if (choice) break;
  }
  if (!choice) {
    let x = smallest.margin;
    const columns = options[options.length - 1]!.map((c) => {
      const placed = { ...c, x, width: c.cells * smallest.cellW };
      x += placed.width + 8;
      return placed;
    });
    choice = { scale: smallest, columns };
  }
  const last = choice.columns[choice.columns.length - 1]!;
  return { ...choice, ...rowsFor(choice.scale, height), left: choice.scale.margin, right: last.x + last.width };
}
