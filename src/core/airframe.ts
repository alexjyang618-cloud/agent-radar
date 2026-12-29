/**
 * Aircraft size is the model. Bigger model, bigger aircraft.
 * The match is by family name so new version numbers keep working.
 */

export type Airframe =
  /** Four engines. The largest models. */
  | 'heavy'
  /** Twin-engine widebody. */
  | 'wide'
  /** Single-aisle jet. */
  | 'narrow'
  /** Turboprop. The small, fast models. */
  | 'light'
  /** Model not reported. Drawn as a narrow jet with no size claim. */
  | 'unknown';

const FAMILIES: Array<[RegExp, Airframe]> = [
  [/fable|mythos/i, 'heavy'],
  [/opus/i, 'wide'],
  [/sonnet/i, 'narrow'],
  [/haiku/i, 'light'],
];

export function airframeFor(model: string | undefined): Airframe {
  if (!model) return 'unknown';
  for (const [pattern, frame] of FAMILIES) if (pattern.test(model)) return frame;
  return 'unknown';
}

/** Short model name for display: "claude-opus-5-6" becomes "Opus 5.6". */
export function modelLabel(model: string | undefined): string {
  if (!model) return 'Unknown model';
  const m = /^(?:claude-)?([a-z]+)-(\d+)(?:-(\d+))?/i.exec(model);
  if (!m) return model;
  const family = m[1]!.charAt(0).toUpperCase() + m[1]!.slice(1).toLowerCase();
  return m[3] !== undefined ? `${family} ${m[2]}.${m[3]}` : `${family} ${m[2]}`;
}

export const AIRFRAME_NAME: Record<Airframe, string> = {
  heavy: 'Heavy',
  wide: 'Widebody',
  narrow: 'Narrowbody',
  light: 'Turboprop',
  unknown: 'Unknown type',
};
