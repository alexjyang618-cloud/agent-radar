import { useEffect } from 'react';
import { BoardView } from '../board/BoardView';
import { DetailPanel } from '../board/DetailPanel';
import { FlightRail } from '../board/FlightRail';
import { MapView } from '../map/MapView';
import { Timeline } from '../replay/Timeline';
import { chrome } from './bridge';
import { StageNotice } from './StageNotice';
import { useStore } from './store';
import { TitleBar } from './TitleBar';

export function App() {
  const s = useStore();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement) return;
      if (event.key === 'F11') {
        event.preventDefault();
        void chrome.toggleFullScreen();
      } else if (event.key === 'Escape') {
        if (s.selected) s.select(null);
        else if (!s.isLive()) s.goLive();
      } else if (event.key === 'm' || event.key === 'M') {
        s.setView('map');
      } else if (event.key === 'b' || event.key === 'B') {
        s.setView('board');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [s]);

  return (
    <div className="app" data-mode={s.mode} data-view={s.view}>
      <TitleBar />
      <main className="stage">
        {s.view === 'map' ? (
          <>
            <MapView />
            {s.railOpen && <FlightRail />}
            {s.selected && <DetailPanel flightKey={s.selected} />}
          </>
        ) : (
          <BoardView />
        )}
        <StageNotice />
      </main>
      <Timeline />
    </div>
  );
}
