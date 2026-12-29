import { useStore, useWorld } from './store';

/**
 * The few words the stage needs when there is nothing to draw, or when what is
 * drawn is not real. Set over the chart like a printed note.
 */
export function StageNotice() {
  const s = useStore();
  const world = useWorld(1);

  // The board says all of this in its own header and on its own flaps.
  if (s.view === 'board') return null;
  if (!s.connected) return <p className="stage-note">Starting</p>;

  const source = s.status?.sources.find((x) => x.id === 'claude-code');
  const empty = world.flights.length === 0;

  return (
    <>
      {s.mode === 'demo' && (
        <p className="stage-stamp mono" aria-label="Demo data">
          DEMO DAY · SCRIPTED TRAFFIC
        </p>
      )}
      {s.mode === 'live' && empty && s.isLive() && (
        <div className="stage-note">
          {s.status?.loading ? (
            <p>Reading sessions</p>
          ) : source?.state === 'error' ? (
            <>
              <p className="stage-note-strong">Sessions could not be read</p>
              <p>{source.message ?? 'Claude Code session files are not readable.'}</p>
            </>
          ) : (
            <>
              <p className="stage-note-strong">No flights</p>
              <p>{source?.state === 'empty' && source.message ? source.message : 'Agents appear here when Claude Code is running.'}</p>
            </>
          )}
          {!s.status?.loading && (
            <button className="button" onClick={() => void s.setMode('demo')}>
              Show the demo day
            </button>
          )}
        </div>
      )}
    </>
  );
}
