import { useEffect, useRef, useState } from 'react';
import { dayName, dayStart, recentDays } from '../../core/timeline/ruler';
import { flightsBetween } from '../../core/timeline/traffic';
import { store } from '../app/store';
import { UpGlyph } from './glyphs';

const DAYS = 8;

interface DayMenuProps {
  /** The time on the clock. */
  t: number;
  loading: number | null;
  onPick(day: number): void;
}

/** Which day the clock is on, and a list of recent ones to open. */
export function DayMenu({ t, loading, onPick }: DayMenuProps) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const today = dayStart(Date.now());
  const current = loading ?? dayStart(t);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    // Captured, so Escape closes the list and does nothing else.
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      setOpen(false);
    };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [open]);

  return (
    <div className="tl-day" ref={box}>
      <button
        className="tl-day-button"
        aria-expanded={open}
        title="Open another day"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen(!open)}
      >
        <span>{current === today ? 'Today' : dayName(current)}</span>
        <UpGlyph />
      </button>
      {open && (
        <ul className="tl-days">
          {recentDays(Date.now(), DAYS).map((d) => (
            <li key={d}>
              <button
                aria-current={d === current ? 'date' : undefined}
                onClick={() => {
                  setOpen(false);
                  onPick(d);
                }}
              >
                <span>{d === today ? 'Today' : dayName(d)}</span>
                <span className="tl-day-count mono">{countText(d)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Only days that are fully loaded have a count. The rest are not claimed to be empty. */
function countText(day: number): string {
  if ((store.status?.since ?? Infinity) > day) return '';
  const { flights } = flightsBetween(store.history, day, dayStart(day, 1));
  return flights === 0 ? 'No flights' : flights === 1 ? '1 flight' : `${flights} flights`;
}
