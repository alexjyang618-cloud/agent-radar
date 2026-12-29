/** Canvas cannot use CSS variables, so the tokens are read once and passed around. */

const NAMES = {
  ink0: '--ink-0',
  ink1: '--ink-1',
  sea0: '--sea-0',
  sea1: '--sea-1',
  land0: '--land-0',
  chartLine: '--chart-line',
  chartFaint: '--chart-faint',
  ivory0: '--ivory-0',
  ivory1: '--ivory-1',
  ivory2: '--ivory-2',
  amber: '--amber',
  red: '--red',
  redDim: '--red-dim',
  rule0: '--rule-0',
  rule1: '--rule-1',
  rule2: '--rule-2',
  sans: '--sans',
  mono: '--mono',
} as const;

export type Palette = Record<keyof typeof NAMES, string>;

let cached: Palette | null = null;

export function palette(): Palette {
  if (cached) return cached;
  const style = getComputedStyle(document.documentElement);
  const out = {} as Palette;
  for (const key of Object.keys(NAMES) as Array<keyof typeof NAMES>) {
    out[key] = style.getPropertyValue(NAMES[key]).trim();
  }
  cached = out;
  return out;
}

/** Canvas text silently falls back if a face is not loaded yet, so ask for ours first. */
export async function loadFonts(): Promise<void> {
  const { sans, mono } = palette();
  await Promise.all(
    [`400 12px ${sans}`, `700 12px ${sans}`, `italic 400 12px ${sans}`, `400 12px ${mono}`, `700 12px ${mono}`].map((f) =>
      // The mono face takes its points from a second file that covers only
      // these characters, and is skipped unless they are asked for.
      document.fonts.load(f, 'A0:.,'),
    ),
  );
}
