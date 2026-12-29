import type { ReactNode } from 'react';
import { AIRFRAME_NAME, modelLabel } from '../../core/airframe';
import type { Place } from '../../core/events';
import { PLAIN } from '../../core/names';
import { flightAt, type Airport, type FlightView } from '../../core/world';
import {
  clockTime,
  clockTimeSeconds,
  elapsed,
  guessSentence,
  placeWords,
  statusSentence,
  statusWord,
  toolPhrase,
  troubleSentence,
  viaLabel,
} from '../../core/words';
import { store, useFlight, useStore, useWorld } from '../app/store';
import './panel.css';
import { byCallsign } from './families';
import { flightLog } from './log';
import { CloseMark, FailMark, FuelScale, HoldMark } from './marks';

const NAMING = PLAIN;
/** Subagents listed before the rest are counted. */
const SUBAGENTS_SHOWN = 12;
const numbers = new Intl.NumberFormat('en-US');

/** Details of the selected flight, on the right edge of the map. */
export function DetailPanel({ flightKey }: { flightKey: string }) {
  const s = useStore();
  const v = useFlight(flightKey);
  const world = useWorld(2);
  const rec = s.history.flights.get(flightKey);

  if (!v || !rec) {
    return (
      <aside className="panel" aria-label="Flight">
        <header className="panel-header">
          <div className="panel-title">
            <h2 className="mono">{rec?.callsign ?? 'No flight'}</h2>
            <Close />
          </div>
          <p className="panel-status">{rec ? `Not opened yet at ${clockTime(world.t)}` : 'This flight is no longer loaded'}</p>
        </header>
      </aside>
    );
  }

  const t = world.t;
  const place = v.status === 'parked' ? null : v.place;
  const guess = guessSentence(v);
  const trouble = troubleSentence(v);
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
    <aside className="panel" aria-label={`Flight ${v.callsign}`}>
      <header className="panel-header" data-tone={v.status === 'holding' ? 'amber' : v.status === 'diverted' ? 'red' : 'plain'}>
        <div className="panel-title">
          <h2 className="mono">{v.callsign}</h2>
          <Close />
        </div>
        <p className="panel-status">
          {v.status === 'holding' && <HoldMark />}
          {v.status === 'diverted' && <FailMark />}
          {statusSentence(v)}
        </p>
        {trouble && trouble !== statusSentence(v) && <p className="panel-trouble">{trouble}</p>}
        {guess && <p className="panel-guess">{guess}</p>}
        <button className="panel-follow" aria-pressed={s.following} onClick={() => s.setFollowing(!s.following)}>
          {s.following ? 'Following on the map' : 'Follow on the map'}
        </button>
      </header>

      <div className="panel-body">
        <section>
          <dl className="facts">
            {NAMING.showText && v.title && <Fact label="Task">{v.title}</Fact>}
            {parent && (
              <Fact label="Launched by">
                <button className="panel-link mono" onClick={() => store.select(parent.key)}>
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
            <Fact label={`${sentenceCase(statusWord(v))} for`}>
              <span className="mono">{elapsed(t - v.statusSince)}</span>
            </Fact>
          </dl>
        </section>

        <section>
          <h3>Fuel</h3>
          <Fuel fuel={v.fuel} />
        </section>

        {v.running.length > 0 && (
          <section>
            <h3>Running now</h3>
            <ul className="lines">
              {runningLines(v).map((r) => (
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
                    <span className="line-end">{elapsed(t - c.statusSince)}</span>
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
    </aside>
  );
}

/** Running tools, with subagent calls folded into one line timed from the first. */
function runningLines(v: FlightView): Array<{ phrase: string; since: number }> {
  const lines = new Map<string, number>();
  for (const r of v.running) {
    const n = v.activeChildren;
    const waiting = n > 0 && (r.tool === 'Agent' || r.tool === 'Task');
    const phrase = waiting ? `Waiting on ${n} ${n === 1 ? 'subagent' : 'subagents'}` : toolPhrase(r.tool);
    if (!lines.has(phrase)) lines.set(phrase, r.since);
  }
  return [...lines].map(([phrase, since]) => ({ phrase, since }));
}

/** What needs the user first, then what failed, then what is flying. */
function childRank(v: FlightView): number {
  return v.status === 'holding' ? 0 : v.status === 'diverted' ? 1 : v.status === 'parked' ? 3 : 2;
}

function sentenceCase(word: string): string {
  return word.charAt(0) + word.slice(1).toLowerCase();
}

function Close() {
  return (
    <button className="panel-close" onClick={() => store.select(null)} aria-label="Close" title="Close (Esc)">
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
      {fuel.windowGuess && <p className="panel-note">Context window assumed {numbers.format(fuel.window / 1000)}k.</p>}
    </>
  );
}
