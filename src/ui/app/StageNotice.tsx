import { quietReason, sourceTrouble } from '../board/quiet';
import { useStore, useWorld } from './store';

/**
 * A note on the chart's margin for when there is nothing to draw. It says the
 * same sentence as the flight list and the board, and offers the demo day.
 */
export function StageNotice() {
  const s = useStore();
  const world = useWorld(1);

  // The board says this on its own flaps, and the open flight list in its own words.
  if (s.view === 'board' || s.railOpen || world.flights.length > 0 || s.mode !== 'live') return null;

  const quiet = quietReason(s, world.t);
  const settled = s.connected && !s.status?.loading;
  const heading = !settled ? 'Reading sessions' : sourceTrouble(s) ? 'Sessions could not be read' : 'No flights';

  return (
    <aside className="stage-note">
      <p className="stage-note-strong">{heading}</p>
      {settled && <p>{quiet.note}</p>}
      {settled && s.isLive() && (
        <button className="link" onClick={() => void s.setMode('demo')}>
          Show the demo day
        </button>
      )}
    </aside>
  );
}
