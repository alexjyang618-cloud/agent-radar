/**
 * Which stretch of time the axis shows. In live mode it ends at now and moves
 * with it. In replay it stands still, so dragging the playhead maps a pixel to
 * the same moment throughout, and it only shifts when the playhead leaves it.
 * Playing off the end slides it along; a jump puts the playhead back in the middle.
 */

export interface AxisView {
  span: number;
  /** Right end of the axis, or null when it is pinned to now. */
  end: number | null;
}

export interface AxisRange {
  from: number;
  to: number;
}

export function rangeOf(view: AxisView, now: number): AxisRange {
  const to = view.end ?? now;
  return { from: to - view.span, to };
}

/** Keep the axis right for the current clock. Returns the same object when nothing changes. */
export function follow(view: AxisView, t: number, now: number, live: boolean): AxisView {
  if (live) return view.end === null ? view : { ...view, end: null };
  const end = view.end ?? now;
  const slack = view.span * 0.02;
  if (t > end + slack || t < end - view.span - slack) return { ...view, end: Math.max(t, Math.min(now, t + view.span / 2)) };
  if (t > end) return { ...view, end: t };
  if (t < end - view.span) return { ...view, end: t + view.span };
  return view.end === end ? view : { ...view, end };
}

/** Change span, keeping the playhead at the same place along the axis. */
export function withSpan(view: AxisView, span: number, t: number, now: number, live: boolean): AxisView {
  if (live) return { span, end: null };
  const { from } = rangeOf(view, now);
  const along = Math.min(1, Math.max(0, (t - from) / view.span));
  const end = t + (1 - along) * span;
  return { span, end: Math.max(t, Math.min(end, now)) };
}
