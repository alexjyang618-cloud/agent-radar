import { useEffect, useRef, useState } from 'react';
import type { PreciseState } from '../../core/events';
import { clockTime } from '../../core/words';
import { engine, chrome } from './bridge';
import { useStore } from './store';

function dayAndTime(t: number): string {
  const d = new Date(t);
  const day = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return `${day}, ${clockTime(t)}`;
}

/**
 * Where the data comes from, and the one optional setting: Precise mode.
 * Opens under the title bar. Nothing here changes anything until the user
 * presses a button.
 */
export function SourcesPanel({ onClose }: { onClose: () => void }) {
  const s = useStore();
  const ref = useRef<HTMLElement>(null);
  const [precise, setPrecise] = useState<PreciseState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void engine.precise.state().then((state) => {
      if (alive) setPrecise(state);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (ref.current && target && !ref.current.contains(target) && !target.closest('[data-sources-toggle]')) onClose();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPointer, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointer, true);
    };
  }, [onClose]);

  const change = async (action: 'install' | 'uninstall') => {
    setBusy(true);
    try {
      setPrecise(await engine.precise[action]());
    } finally {
      setBusy(false);
    }
  };

  const source = s.status?.sources.find((x) => x.id === (s.mode === 'demo' ? 'demo' : 'claude-code'));
  const installed = precise?.installed ?? s.status?.precise ?? false;

  return (
    <aside ref={ref} className="sources" aria-label="Sources">
      <button className="close" aria-label="Close" onClick={onClose} />
      <section className="sources-section">
        <h2 className="sources-heading">Data</h2>
        {s.mode === 'demo' ? (
          <p>This is the demo day: scripted traffic, not your agents. Switch to Live to see real sessions.</p>
        ) : (
          <>
            <p>
              Agent Radar reads the session files Claude Code writes on this computer. It never opens your project
              folders, changes nothing, and sends nothing anywhere.
            </p>
            <dl className="sources-facts">
              <dt>Claude Code</dt>
              <dd data-state={source?.state ?? 'empty'}>
                {s.status?.loading
                  ? 'Reading sessions'
                  : source?.state === 'ok'
                    ? 'Reading'
                    : (source?.message ?? 'No sessions found yet')}
              </dd>
              <dt>History from</dt>
              <dd className="mono">{s.status ? dayAndTime(s.status.since) : '--'}</dd>
            </dl>
          </>
        )}
      </section>

      <section className="sources-section">
        <h2 className="sources-heading">
          Precise mode <span className="sources-state">{installed ? 'On' : 'Off'}</span>
        </h2>
        <p>
          Session files do not record when an agent is waiting for permission, so that state is inferred and marked
          “likely”. Precise mode has Claude Code tell Agent Radar directly, through hooks in your Claude Code settings.
        </p>
        <p className="sources-note">
          Your settings are backed up first and your other hooks are kept. It can be removed at any time. Closing Agent
          Radar never affects Claude Code.
        </p>
        {chrome.isDesktop ? (
          <button className="button" disabled={busy || precise === null} onClick={() => void change(installed ? 'uninstall' : 'install')}>
            {installed ? 'Turn off Precise mode' : 'Turn on Precise mode'}
          </button>
        ) : (
          <p className="sources-note">Available in the desktop app.</p>
        )}
        {precise?.message && <p className="sources-result">{precise.message}</p>}
      </section>

      <footer className="sources-footer mono">Agent Radar {s.status?.appVersion ?? ''}</footer>
    </aside>
  );
}
