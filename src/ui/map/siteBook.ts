/**
 * Remembers which site each airport was given, across launches. Demo airports
 * are kept apart so that they never use up a real project's place.
 */

import { assignSites, fieldFor, SITES, type Field, type SiteMap } from '../../core/chart';
import type { History } from '../../core/world';
import { engine } from '../app/bridge';

const PREF = 'sites';
type Scope = 'live' | 'demo';
type Saved = Record<Scope, SiteMap>;

const book: Saved = { live: {}, demo: {} };
let loading: Promise<void> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function clean(value: unknown): SiteMap {
  const out: SiteMap = {};
  if (typeof value !== 'object' || value === null) return out;
  for (const [id, site] of Object.entries(value)) {
    if (typeof site === 'number' && Number.isInteger(site) && site >= 0) out[id] = site;
  }
  return out;
}

/** Read the saved places. Wait for this before the first frame. */
export function loadSites(): Promise<void> {
  loading ??= engine
    .getPref<Partial<Saved>>(PREF)
    .then((saved) => {
      book.live = { ...book.live, ...clean(saved?.live) };
      book.demo = { ...book.demo, ...clean(saved?.demo) };
    })
    .catch(() => undefined);
  return loading;
}

export function isDemo(h: History): boolean {
  for (const f of h.flights.values()) return f.source === 'demo';
  return false;
}

export interface Sites {
  field(id: string): Field;
  used(): ReadonlySet<number>;
}

const views = new WeakMap<History, Sites>();

/** Sites for one history. Airports seen for the first time are placed on demand. */
export function sitesFor(h: History): Sites {
  const known = views.get(h);
  if (known) return known;
  const fields = new Map<string, Field>();
  let used = new Set<number>();
  let count = -1;
  const place = () => {
    const map = book[isDemo(h) ? 'demo' : 'live'];
    if (assignSites(map, h.airports.values())) {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => void engine.setPref(PREF, book).catch(() => undefined), 400);
    }
    return map;
  };
  const sites: Sites = {
    field(id) {
      let f = fields.get(id);
      if (!f) {
        const site = place()[id];
        if (site === undefined) return fieldFor(id, 0);
        f = fieldFor(id, site);
        fields.set(id, f);
      }
      return f;
    },
    used() {
      if (count !== h.airports.size) {
        count = h.airports.size;
        const map = place();
        used = new Set([...h.airports.keys()].map((id) => (map[id] ?? -1) % SITES.length));
      }
      return used;
    },
  };
  views.set(h, sites);
  return sites;
}
