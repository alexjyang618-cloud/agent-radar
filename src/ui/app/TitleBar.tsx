import { useCallback, useEffect, useState } from 'react';
import { dayName, dayStart } from '../../core/timeline/ruler';
import { clockTimeSeconds } from '../../core/words';
import { chrome } from './bridge';
import { SourcesPanel } from './SourcesPanel';
import { useStore, useTick, useWorld, type View } from './store';

const VIEWS: Array<{ id: View; label: string; key: string }> = [
  { id: 'map', label: 'Map', key: 'M' },
  { id: 'board', label: 'Board', key: 'B' },
];

/**
 * The title bar is the window's drag handle and its instrument strip: what is
 * showing, live or demo, what needs you, and the time.
 */
export function TitleBar() {
  const s = useStore();
  const world = useWorld(1);
  // Fast replay skips seconds, so its clock is refreshed more often.
  useTick(s.replay?.playing ? 10 : 1);
  const [full, setFull] = useState(false);
  useEffect(() => chrome.onFullScreen(setFull), []);
  const { holding, diverted, lost, airborne } = world.counts;
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const closeSources = useCallback(() => setSourcesOpen(false), []);

  return (
    <header className="titlebar" data-desktop={chrome.isDesktop} data-full={full}>
      <div className="titlebar-brand">Agent Radar</div>

      <nav className="titlebar-views" aria-label="View">
        {VIEWS.map((v) => (
          <button
            key={v.id}
            className="titlebar-tab"
            aria-pressed={s.view === v.id}
            title={`${v.label} (${v.key})`}
            onClick={() => s.setView(v.id)}
          >
            {v.label}
          </button>
        ))}
      </nav>

      {/* Demo data is marked in the window's own frame, so it is in every view and every screenshot. */}
      {s.mode === 'demo' && (
        <div className="titlebar-demo mono" aria-label="Demo day, scripted traffic">
          DEMO<span className="titlebar-demo-long"> DAY · SCRIPTED TRAFFIC</span>
        </div>
      )}

      <div className="titlebar-drag" />

      <div className="titlebar-counts mono" aria-live="polite">
        {/* A count that includes a guess says so. */}
        {holding > 0 && (
          <span className="count count-amber">
            {world.likelyHolds > 0 ? '~' : ''}
            {holding} HOLDING
          </span>
        )}
        {diverted > 0 && <span className="count count-red">{diverted} DIVERTED</span>}
        {/* Lost contact is a guess, so it is not shown in red. */}
        {lost > 0 && <span className="count">~{lost} NO CONTACT</span>}
        <span className="count count-airborne">{airborne} AIRBORNE</span>
      </div>

      <div className="titlebar-mode" role="group" aria-label="Data">
        <button className="titlebar-tab" aria-pressed={s.mode === 'live'} onClick={() => void s.setMode('live')}>
          Live
        </button>
        <button className="titlebar-tab" aria-pressed={s.mode === 'demo'} onClick={() => void s.setMode('demo')}>
          Demo
        </button>
        <button
          className="titlebar-tab"
          data-sources-toggle
          aria-expanded={sourcesOpen}
          onClick={() => setSourcesOpen((open) => !open)}
        >
          Sources
        </button>
      </div>

      <time className="titlebar-clock mono" data-replay={!s.isLive()}>
        {!s.isLive() && (
          <span className="titlebar-replay">
            REPLAY{dayStart(s.now()) === dayStart(Date.now()) ? '' : ` ${dayName(s.now())}`}
          </span>
        )}
        {clockTimeSeconds(s.now())}
      </time>

      {sourcesOpen && <SourcesPanel onClose={closeSources} />}
    </header>
  );
}
