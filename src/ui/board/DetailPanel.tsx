import { useState, type ReactNode } from 'react';
import { AIRFRAME_NAME, modelLabel } from '../../core/airframe';
import type { Place } from '../../core/events';
import { PLAIN } from '../../core/names';
import { flightAt, type Airport, type FlightView, type WorkItem } from '../../core/world';
import {
  clockTime,
  clockTimeSeconds,
  elapsed,
  guessSentence,
  placeWords,
  statusSentence,
  statusWord,
  toolNoun,
  toolPhrase,
  troubleSentence,
  viaLabel,
  windowSize,
} from '../../core/words';
import { store, useFlight, useStore, useWorld } from '../app/store';
import './panel.css';
import { openCalls } from './blocked';
import { byCallsign, shownSince } from './families';
import { flightLog } from './log';
import { CloseMark, FailMark, FuelScale, HoldMark } from './marks';

const NAMING = PLAIN;
/** Subagents listed before the rest are counted. */
const SUBAGENTS_SHOWN = 12;
const numbers = new Intl.NumberFormat('en-US');

/** Details of the selected flight, on the right edge of the map. */
export function DetailPanel({ flightKey }: { flightKey: string | null }) {
  // The last flight stays on the panel while it slides away.
  const [shown, setShown] = useState(flightKey);
  if (flightKey !== null && shown !== flightKey) setShown(flightKey);
  return (
    <aside
      className="panel"
      aria-label="Flight details"
      data-open={flightKey !== null}
      inert={flightKey === null}
      onTransitionEnd={(event) => {
        if (event.target === event.currentTarget && flightKey === null) setShown(null);
      }}
    >
      {shown !== null && <Details key={shown} flightKey={shown} />}
    </aside>
  );
}

function Details({ flightKey }: { flightKey: string }) {
  const s = useStore();
  const v = useFlight(flightKey);
  const world = useWorld(2);
  const rec = s.history.flights.get(flightKey);

  if (!v || !rec) {
    return (
        <header className="panel-header">
          <div className="panel-title">
            <h2 className="mono">{rec?.callsign ?? 'No flight'}</h2>
            <Close />
          </div>
          <p className="panel-status">{rec ? `Not opened yet at ${clockTime(world.t)}` : 'This flight is no longer loaded'}</p>
        </header>
    );
  }

  const t = world.t;
  const place = v.status === 'parked' ? null : v.place;
  const guess = guessSentence(v);
  const trouble = troubleSentence(v);
  const calls = openCalls(rec, v, t);
  const log = flightLog(rec, t);
  const parent = rec.parent ? s.history.flights.get(rec.parent) : undefined;
  const homeAirport = world.airports.find((a) => a.id === v.home);
  const children = rec.children
    .flatMap((key) => {
      const child = s.history.flights.get(key);
      const view = child && flightAt(s.history, child, t);
      return view ? [view] : [];
    })
    .sort((a, b) => childRank(a) - childRank(b) || byCallsign(a, b));

  return (
    <>
      <header className="panel-header" data-tone={v.status === 'holding' ? 'amber' : v.status === 'diverted' ? 'red' : 'plain'}>
        <div className="panel-title">
          <h2 className="mono">{v.callsign}</h2>
          <Close />
        </div>
        <p className="panel-status">
          {v.status === 'holding' && <HoldMark guess={v.hold?.certainty === 'inferred'} />}
          {v.status === 'diverted' && <FailMark />}
          {statusSentence(v)}
        </p>
        {trouble && trouble !== statusSentence(v) && <p className="panel-trouble">{trouble}</p>}
        {guess && <p className="panel-guess">{guess}</p>}
        <button className="button panel-follow" aria-pressed={s.following} onClick={() => s.setFollowing(!s.following)}>
          {s.following ? 'Following on the map' : 'Follow on the map'}
        </button>
      </header>

      <div className="panel-body">
        <section>
          <dl className="facts">
            {NAMING.showText && v.title && <Fact label="Task">{v.title}</Fact>}
            {parent && (
              <Fact label="Launched by">
                <button className="link mono" onClick={() => store.select(parent.key)}>
                  {parent.callsign}
                </button>
              </Fact>
            )}
            {place && (
              <Fact label="Working at">
                <PlaceName place={place} airports={world.airports} home={v.home} />
                {NAMING.showText && place.kind === 'project' && place.file && <span className="fact-line mono">{place.file}</span>}
              </Fact>
            )}
            <Fact label="Home">
              <span className="mono">{homeAirport ? NAMING.code(homeAirport) : '---'}</span> {homeAirport && NAMING.name(homeAirport)}
            </Fact>
            <Fact label="Aircraft">
              {AIRFRAME_NAME[v.airframe]}
              <span className="fact-line">{modelLabel(v.model)}</span>
            </Fact>
            {v.agentType && <Fact label="Agent type">{v.agentType}</Fact>}
            {v.via && <Fact label="Started from">{viaLabel(v.via)}</Fact>}
            <Fact label="Departed">
              <span className="mono">{v.departedAt !== undefined ? clockTimeSeconds(v.departedAt) : 'Not yet'}</span>
            </Fact>
            {v.status === 'lost' ? (
              <Fact label="Last heard">
                <span className="mono">{elapsed(t - v.statusSince)}</span> ago
              </Fact>
            ) : (
              <Fact label={`${stateLabel(v)} for`}>
                <span className="mono">{elapsed(t - shownSince(v, world.groundStop))}</span>
              </Fact>
            )}
          </dl>
        </section>

        <section>
          <h3>Fuel</h3>
          <Fuel fuel={v.fuel} />
        </section>

        {v.hold?.reason === 'permission' && calls.waiting.length > 0 && (
          <section>
            <h3>Waiting to run</h3>
            <ul className="lines">
              {calls.waiting.map((w) => (
                <li key={w.id} className="line">
                  <span className="line-main">{toolNoun(w.tool)}</span>
                  <span className="line-tool">
                    <PlaceName place={w.place} airports={world.airports} home={v.home} />
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {calls.running.length > 0 && (
          <section>
            <h3>Running now</h3>
            <ul className="lines">
              {runningLines(calls.running, v.activeChildren).map((r) => (
                <li key={r.phrase} className="line">
                  <span className="line-main">{r.phrase}</span>
                  <span className="mono line-end">{elapsed(t - r.since)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {children.length > 0 && (
          <section>
            <h3>Subagents</h3>
            <ul className="lines">
              {children.slice(0, SUBAGENTS_SHOWN).map((c) => (
                <li key={c.key}>
                  <button
                    className="line line-button mono"
                    data-tone={c.status === 'holding' ? 'amber' : c.status === 'diverted' ? 'red' : c.status === 'parked' ? 'quiet' : 'plain'}
                    onClick={() => store.select(c.key)}
                  >
                    <span className="line-callsign">{c.callsign}</span>
                    <span className="line-main">{statusWord(c)}</span>
                    <span className="line-end">{elapsed(t - shownSince(c, world.groundStop))}</span>
                  </button>
                </li>
              ))}
            </ul>
            {children.length > SUBAGENTS_SHOWN && <p className="panel-more">{children.length - SUBAGENTS_SHOWN} more</p>}
          </section>
        )}

        {log.length > 0 && (
          <section>
            <h3>Flight log</h3>
            <ul className="lines">
              {log.map((entry) => (
                <li key={`${entry.t}`} className="line">
                  <span className="mono line-time">{clockTimeSeconds(entry.t)}</span>
                  <span className="line-main">
                    <PlaceName place={entry.place} airports={world.airports} home={v.home} />
                  </span>
                  <span className="line-tool">{toolPhrase(entry.tool)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </>
  );
}

/** Running tools, with subagent calls folded into one line timed from the first. */
function runningLines(running: readonly WorkItem[], n: number): Array<{ phrase: string; since: number }> {
  const lines = new Map<string, number>();
  for (const r of running) {
    const waiting = n > 0 && (r.tool === 'Agent' || r.tool === 'Task');
    const phrase = waiting ? `Waiting on ${n} ${n === 1 ? 'subagent' : 'subagents'}` : toolPhrase(r.tool);
    if (!lines.has(phrase)) lines.set(phrase, r.t0);
  }
  return [...lines].map(([phrase, since]) => ({ phrase, since }));
}

/** What needs the user first, then what failed, then what is flying. */
function childRank(v: FlightView): number {
  return v.status === 'holding' ? 0 : v.status === 'diverted' ? 1 : v.status === 'parked' ? 3 : 2;
}

/** The status word as part of a sentence, with its guess mark spelt out. */
function stateLabel(v: FlightView): string {
  const word = statusWord(v).toLowerCase();
  const text = word.startsWith('~') ? `likely ${word.slice(1)}` : word;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function Close() {
  return (
    <button className="close" onClick={() => store.select(null)} aria-label="Close" title="Close (Esc)">
      <CloseMark />
    </button>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function PlaceName({ place, airports, home }: { place: Place; airports: readonly Airport[]; home: string }) {
  const { code, detail } = placeWords(place, airports, home);
  // Folder names are waypoints and set in italic, as on the chart.
  const hidden = !NAMING.showText && place.kind !== 'project';
  return (
    <>
      <span className="mono">{code}</span> {!hidden && detail && <i>{detail}</i>}
    </>
  );
}

function Fuel({ fuel }: { fuel: FlightView['fuel'] }) {
  if (!fuel) return <p className="panel-note">No reading yet.</p>;
  const percent = Math.round(fuel.remaining * 100);
  return (
    <>
      <p className="fuel-reading">
        <span className="mono fuel-number">
          {fuel.windowGuess ? '~' : ''}
          {percent}%
        </span>
        context left
      </p>
      <FuelScale remaining={fuel.remaining} steps={50} every={6} height={12} />
      <p className="panel-note mono">
        {numbers.format(Math.round(fuel.used))} of {numbers.format(fuel.window)} tokens used
      </p>
      {fuel.windowGuess && <p className="panel-note">Context window assumed {windowSize(fuel.window)}.</p>}
    </>
  );
}
