/** Names printed on the chart. All invented. */

export interface WaterName {
  text: string;
  x: number;
  y: number;
  /** One of the seven type sizes. */
  size: 11 | 12 | 14 | 16 | 20;
  /** Extra space between letters, in CSS px at any zoom. */
  spread: number;
  /** Degrees, clockwise. */
  tilt: number;
  /** Total bend of the baseline in degrees. */
  bend: number;
  /** Hidden below this zoom. */
  from: number;
}

export const WATER_NAMES: readonly WaterName[] = [
  { text: 'The Long Passage', x: 1030, y: 474, size: 20, spread: 9, tilt: -64, bend: 22, from: 0 },
  { text: 'Merrin Bay', x: 646, y: 226, size: 14, spread: 2, tilt: 6, bend: -10, from: 0 },
  { text: 'Tarrow Mouth', x: 640, y: 577, size: 12, spread: 1, tilt: 13, bend: 0, from: 0 },
  { text: 'Oxna Roads', x: 760, y: 410, size: 12, spread: 1, tilt: -18, bend: 0, from: 0.6 },
  { text: 'Southern Water', x: 330, y: 992, size: 16, spread: 4, tilt: -5, bend: 12, from: 0 },
  { text: 'Skelder Sound', x: 1352, y: 588, size: 12, spread: 1, tilt: 22, bend: 0, from: 0.6 },
  { text: 'Corran Deep', x: 1140, y: 160, size: 14, spread: 3, tilt: -8, bend: 8, from: 0 },
  { text: 'Hesper Bank', x: 1046, y: 632, size: 12, spread: 1, tilt: 0, bend: 0, from: 0.5 },
  { text: 'Hollin Race', x: 960, y: 372, size: 11, spread: 1, tilt: 24, bend: 0, from: 1 },
  { text: 'Loch Arrel', x: 262, y: 376, size: 11, spread: 1, tilt: -34, bend: 0, from: 0.9 },
  { text: 'Vane Channel', x: 1454, y: 634, size: 11, spread: 1, tilt: -32, bend: 0, from: 1 },
  { text: 'Outer Isles', x: 1168, y: 984, size: 16, spread: 4, tilt: 0, bend: 0, from: 0 },
];

/** The compass rose sits in open water. */
export const ROSE = { x: 1010, y: 832, r: 74 } as const;
