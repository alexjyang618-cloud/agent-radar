/** The chart's colours and type, read from tokens.css so there is one source. */

const TOKENS = {
  ink0: '--ink-0',
  ink1: '--ink-1',
  sea0: '--sea-0',
  sea1: '--sea-1',
  sea2: '--sea-2',
  land0: '--land-0',
  land1: '--land-1',
  line: '--chart-line',
  faint: '--chart-faint',
  ivory0: '--ivory-0',
  ivory1: '--ivory-1',
  ivory2: '--ivory-2',
  amber: '--amber',
  amberDim: '--amber-dim',
  red: '--red',
  redDim: '--red-dim',
  rule0: '--rule-0',
  rule1: '--rule-1',
  rule2: '--rule-2',
} as const;

export type Palette = Record<keyof typeof TOKENS, string>;

export function readPalette(): Palette {
  const css = getComputedStyle(document.documentElement);
  const out = {} as Palette;
  for (const key of Object.keys(TOKENS) as Array<keyof typeof TOKENS>) out[key] = css.getPropertyValue(TOKENS[key]).trim();
  return out;
}

export type TypeSize = 11 | 12 | 14 | 16 | 20;

export const sans = (size: TypeSize, bold = false): string => `${bold ? 700 : 400} ${size}px "B612"`;
export const italic = (size: TypeSize): string => `italic 400 ${size}px "B612"`;
/** The stack `--mono` names: the first face only supplies the colon, comma and full stop. */
export const mono = (size: TypeSize, bold = false): string => `${bold ? 700 : 400} ${size}px "B612 Points", "B612 Mono", monospace`;

/** Resolves once every face the canvas uses can be drawn. */
export async function fontsReady(): Promise<void> {
  await Promise.all([sans(12), sans(14, true), italic(12), mono(12), mono(12, true)].map((f) => document.fonts.load(f, 'RDR 0:.,')));
}
