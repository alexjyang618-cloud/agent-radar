import { useEffect, useRef, useState } from 'react';
import { modelLabel } from '../../core/airframe';
import type { FlightView, WorldView } from '../../core/world';
import { elapsedShort, fuelText, groundStopSentence, placeWords, statusSentence, statusWord, troubleSentence } from '../../core/words';
import { store, useStore, useWorld } from '../app/store';
import './rail.css';
import { shownSince } from './families';
import { FailMark, FoldMark, FuelScale, HoldMark, StripsMark, ToMark } from './marks';
import { quietReason, sourceTrouble } from './quiet';
import { stepSelection, stripItems, type StripItem } from './strips';

/** Flight progress strips down the left edge of the map. Draws its own closed state. */
export function FlightRail() {
  const s = useStore();
  const world = useWorld(2);
  const [opened, setOpened] = useState<ReadonlySet<number>>(new Set());
  const items = stripItems(world.flights, opened);
  const list = useRef<HTMLDivElement>(null);

  const latest = useRef(items);
  latest.current = items;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest('input, select, textarea, [role="slider"]')) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const key = stepSelection(latest.current, store.selected, event.key === 'ArrowDown' ? 1 : -1);
        if (!key) return;
        event.preventDefault();
        store.select(key);
        const strip = list.current?.querySelector<HTMLElement>(`[data-flight="${CSS.escape(key)}"]`);
        strip?.focus({ preventScroll: true });
        strip?.scrollIntoView({ block: 'nearest' });
      } else if (event.key === 'Enter' && store.selected) {
        // Enter on any other button still presses that button.
        const button = target?.closest('button');
        if (button && button.dataset.flight !== store.selected) return;
        event.preventDefault();
        store.setFollowing(!store.following);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const quiet = world.flights.length === 0 ? quietReason(s, world.t) : null;
  const trouble = quiet ? null : sourceTrouble(s);
  const toggle = (number: number) =>
    setOpened((was) => {
      const next = new Set(was);
      if (!next.delete(number)) next.add(number);
      return next;
    });

  // The tab lies under the rail, so sliding the rail away uncovers it.
  return (
    <>
    <RailTab world={world} hidden={s.railOpen} />
    <aside className="rail" aria-label="Flights" data-open={s.railOpen} inert={!s.railOpen}>
      <header className="rail-header">
        <h2>Flights</h2>
        <button className="close" onClick={() => s.setRailOpen(false)} aria-label="Close the flight list" title="Close the flight list" />
      </header>
      {trouble && <p className="rail-note">{trouble}</p>}
      {world.groundStop && (
        <div className="rail-stop">
          <h3>Ground stop</h3>
          <p>{groundStopSentence(world.groundStop)}</p>
        </div>
      )}
      {quiet ? (
        <>
          <p className="rail-note">{quiet.sentence}</p>
          {s.mode === 'live' && s.isLive() && s.connected && !s.status?.loading && (
            <button className="link rail-demo" onClick={() => void s.setMode('demo')}>
              Show the demo day
            </button>
          )}
        </>
      ) : (
        <div className="rail-list" ref={list}>
          {items.map((item) => (
            <Strip key={item.id} item={item} world={world} selected={s.selected} toggle={toggle} />
          ))}
        </div>
      )}
    </aside>
    </>
  );
}

/** Shut, the rail is one tab. It still says who is waiting. */
function RailTab({ world, hidden }: { world: WorldView; hidden: boolean }) {
  const { holding, diverted } = world.counts;
  return (
    <button className="rail-tab" inert={hidden} onClick={() => store.setRailOpen(true)} title="Open the flight list">
      <StripsMark />
      <span>Flights</span>
      {holding > 0 && (
        <span className="mono rail-tab-holding">
          {world.likelyHolds > 0 ? '~' : ''}
          {holding} HOLDING
        </span>
      )}
      {diverted > 0 && <span className="mono rail-tab-failed">{diverted} DIVERTED</span>}
    </button>
  );
}

function tone(v: FlightView): string {
  // Solid amber is kept for a wait that was recorded.
  if (v.status === 'holding') return v.hold?.certainty === 'inferred' ? 'amber-guess' : 'amber';
  if (v.status === 'diverted') return 'red';
  if (v.status === 'parked') return 'quiet';
  return v.status === 'lost' ? 'guess' : 'plain';
}

function Strip(props: {
  item: StripItem;
  world: WorldView;
  selected: string | null;
  toggle: (number: number) => void;
}) {
  const { item, world, selected, toggle } = props;
  if (item.kind === 'swarm') {
    return (
      <button className="strip-swarm" aria-expanded={item.open} onClick={() => toggle(item.number)}>
        <FoldMark open={item.open} />
        <span>{item.count} subagents</span>
        <span className="strip-swarm-count mono">{item.flying > 0 ? `${item.flying} ${item.held ? 'RATE LIMIT' : 'EN ROUTE'}` : 'RETURNED'}</span>
      </button>
    );
  }

  const v = item.view;
  const from = placeWords({ kind: 'here' }, world.airports, v.home).code;
  const to = v.status === 'parked' ? null : placeWords(v.place, world.airports, v.home);
  const isSelected = selected === v.key;
  const sentence =
    v.status === 'holding' || v.status === 'diverted' || v.status === 'lost' ? statusSentence(v) : troubleSentence(v);

  return (
    <button
      className="strip"
      data-tone={tone(v)}
      data-nested={item.nested}
      data-flight={v.key}
      aria-pressed={isSelected}
      onClick={() => store.select(v.key)}
    >
      <span className="strip-id">
        <span className="strip-callsign mono">{v.callsign}</span>
        {!item.nested && <span className="strip-model">{v.model ? modelLabel(v.model) : 'Unknown'}</span>}
      </span>
      <span className="strip-body">
        {!item.nested && (
          <span className="strip-route mono">
            {from}
            {to && to.code !== from && (
              <>
                <ToMark />
                {to.code}
              </>
            )}
            {to && <i>{to.detail}</i>}
          </span>
        )}
        <span className="strip-state mono">
          {v.status === 'holding' && <HoldMark guess={v.hold?.certainty === 'inferred'} />}
          {v.status === 'diverted' && <FailMark />}
          {statusWord(v)}
          <span className="strip-age">{elapsedShort(world.t - shownSince(v, world.groundStop))}</span>
        </span>
      </span>
      <span className="strip-fuel mono" title={v.fuel?.windowGuess ? 'Context left. The window size is assumed.' : 'Context left'}>
        {fuelText(v.fuel)}
        {v.fuel && !item.nested && <FuelScale remaining={v.fuel.remaining} steps={10} every={4} height={8} />}
      </span>
      {sentence && <span className="strip-sentence">{sentence}</span>}
    </button>
  );
}
