/**
 * One split-flap cell. A cell holds a drum of characters and can only turn
 * forwards, one flap at a time, so it reaches a new character by passing every
 * one in between. No drawing here.
 */

/** Every character the board can print. Anything else becomes a blank. */
export const GLYPHS = ' ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-.:/+~%<&';

export type DrumId = 'text' | 'clock' | 'age' | 'fuel';

/**
 * Each column's drum is printed in the order its values move, so an ordinary
 * change is one flap rather than a whole turn. Fuel burns down, so its digits
 * run backwards.
 */
export const DRUMS: Record<DrumId, string> = {
  text: GLYPHS,
  clock: ' 0123456789:',
  age: ' 0123456789HM<',
  fuel: ' %~-9876543210',
};

/** Time for a passing flap, and for the one that lands. */
export const FLAP_MS = 36;
export const SETTLE_MS = 110;
/** Delay added per cell along a row, so a row settles left to right. */
export const STAGGER_MS = 9;

export interface Cell {
  drum: DrumId;
  /** Character and ink now facing out. */
  char: string;
  ink: number;
  targetChar: string;
  targetInk: number;
  /** When the flap now falling started, or will start. Meaningless at rest. */
  start: number;
}

export function createCell(drum: DrumId): Cell {
  return { drum, char: ' ', ink: 0, targetChar: ' ', targetInk: 0, start: 0 };
}

export function atRest(cell: Cell): boolean {
  return cell.char === cell.targetChar && (cell.ink === cell.targetInk || cell.char === ' ');
}

export function nextChar(drum: DrumId, char: string): string {
  const order = DRUMS[drum];
  return order[(order.indexOf(char) + 1) % order.length]!;
}

/** Flaps that must fall to get from one character to another. */
export function distance(drum: DrumId, from: string, to: string): number {
  const order = DRUMS[drum];
  return (order.indexOf(to) - order.indexOf(from) + order.length) % order.length;
}

/** The character the falling flap will show. Same character, new ink: one flap. */
export function falling(cell: Cell): string {
  return cell.char === cell.targetChar ? cell.char : nextChar(cell.drum, cell.char);
}

function flapTime(cell: Cell): number {
  return falling(cell) === cell.targetChar ? SETTLE_MS : FLAP_MS;
}

/** Give the cell a new value. Returns true if it now has to turn. */
export function aim(cell: Cell, char: string, ink: number, at: number): boolean {
  const c = DRUMS[cell.drum].includes(char) ? char : ' ';
  if (c === cell.targetChar && (ink === cell.targetInk || c === ' ')) return false;
  const wasAtRest = atRest(cell);
  cell.targetChar = c;
  cell.targetInk = ink;
  if (wasAtRest) cell.start = at;
  return !atRest(cell);
}

/** Put the cell at its value with no motion. */
export function settle(cell: Cell): void {
  cell.char = cell.targetChar;
  cell.ink = cell.targetInk;
}

/**
 * Wind the cell to within `flaps` of its target. Used when the board is first
 * shown: it is caught already turning instead of starting from blank.
 */
export function windTo(cell: Cell, flaps: number): void {
  if (distance(cell.drum, cell.char, cell.targetChar) <= flaps) return;
  const order = DRUMS[cell.drum];
  cell.char = order[(order.indexOf(cell.targetChar) - flaps + order.length) % order.length]!;
  cell.ink = cell.targetInk;
}

/**
 * Let time pass. Returns how far the current flap has fallen, 0..1, or -1 when
 * the cell is at rest.
 */
export function advance(cell: Cell, now: number): number {
  while (!atRest(cell)) {
    const time = flapTime(cell);
    const elapsed = now - cell.start;
    if (elapsed < time) return Math.max(0, elapsed / time);
    cell.char = falling(cell);
    cell.ink = cell.targetInk;
    cell.start += time;
  }
  return -1;
}

/** Text as the drums can print it: upper case, accents dropped, unknowns blank. */
export function printable(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/_/g, '-')
    .replace(/[^ A-Z0-9\-.:/+~%<&]/g, ' ');
}

/**
 * Shorten a name to `width`. It is cut where one of its own parts ends if that
 * loses only a few characters, so half a word is a last resort.
 */
export function shorten(name: string, width: number): string {
  if (name.length <= width) return name;
  for (let i = width; i > 0 && i >= width - 6; i--) if (/[-._/ ]/.test(name[i]!)) return name.slice(0, i);
  return name.slice(0, width);
}

/** Exactly `width` characters. */
export function fit(text: string, width: number, align: 'left' | 'right'): string {
  const t = printable(shorten(text, width)).slice(0, width);
  return align === 'left' ? t.padEnd(width) : t.padStart(width);
}
