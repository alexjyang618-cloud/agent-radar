/** Transport symbols, drawn on a 12px grid so their edges land on whole pixels. */

function Glyph({ d }: { d: string }) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export const PlayGlyph = () => <Glyph d="M2 0 12 6 2 12Z" />;
export const PauseGlyph = () => <Glyph d="M2 0H5V12H2ZM7 0H10V12H7Z" />;
/** Forward to the end: a triangle meeting the line that marks now. */
export const NowGlyph = () => <Glyph d="M1 1 9 6 1 11ZM10 0H11V12H10Z" />;
export const PrevGlyph = () => <Glyph d="M8 2V10L3 6Z" />;
export const NextGlyph = () => <Glyph d="M4 2V10L9 6Z" />;
export const UpGlyph = () => <Glyph d="M2 8H10L6 4Z" />;
