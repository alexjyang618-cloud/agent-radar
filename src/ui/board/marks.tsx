/** Small symbols drawn for the board, the strips and the panel. Stroke 1, square ends. */

/** A racetrack holding pattern. Dashed when the hold is a guess. */
export function HoldMark({ guess = false }: { guess?: boolean }) {
  return (
    <svg className="mark" width="20" height="12" viewBox="0 0 20 12" aria-hidden="true">
      <path d="M6 1.5h8a4.5 4.5 0 0 1 0 9H6a4.5 4.5 0 0 1 0-9Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray={guess ? '3 2' : undefined} />
      <path d="M8 -1.5 12 1.5 8 4.5Z" fill="currentColor" />
    </svg>
  );
}

/** A cross where a flight came down. */
export function FailMark() {
  return (
    <svg className="mark" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M1.5 1.5l9 9M10.5 1.5l-9 9" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

/** From one place to another. */
export function ToMark() {
  return (
    <svg className="mark" width="16" height="8" viewBox="0 0 16 8" aria-hidden="true">
      <path d="M0 4h11" stroke="currentColor" />
      <path d="M10 1l5 3-5 3Z" fill="currentColor" />
    </svg>
  );
}

export function CloseMark() {
  return (
    <svg className="mark" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M1 1l10 10M11 1L1 11" stroke="currentColor" />
    </svg>
  );
}

/** Points right when shut, down when open. */
export function FoldMark({ open }: { open: boolean }) {
  return (
    <svg className="mark" width="8" height="8" viewBox="0 0 8 8" aria-hidden="true">
      <path d={open ? 'M0 2h8L4 7Z' : 'M2 0v8l5-4Z'} fill="currentColor" />
    </svg>
  );
}

/** A small stack of strips: opens the strip list. */
export function StripsMark() {
  return (
    <svg className="mark" width="16" height="12" viewBox="0 0 16 12" aria-hidden="true">
      <path d="M0 .5h16M0 5.5h16M0 11.5h16M4.5 0v12" stroke="currentColor" />
    </svg>
  );
}

/**
 * Context window left, as a ruled scale: a tick per step, tall where there is
 * still fuel, short where it is spent. `steps` ticks, `every` px apart.
 */
export function FuelScale({ remaining, steps, every, height }: { remaining: number; steps: number; every: number; height: number }) {
  const width = steps * every + 1;
  const full = Math.round(remaining * steps);
  let left = '';
  let spent = '';
  for (let i = 0; i <= steps; i++) {
    const x = i * every + 0.5;
    if (i <= full) left += `M${x} 0V${height}`;
    else spent += `M${x} ${height - 3}V${height}`;
  }
  return (
    <svg className="fuel-scale" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <path d={spent} stroke="var(--rule-2)" />
      <path d={left} stroke="currentColor" />
    </svg>
  );
}
