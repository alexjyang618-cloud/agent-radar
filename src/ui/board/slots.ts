/**
 * Which flight sits on which row.
 *
 * Every row that moves has to turn all its flaps, so rows are not packed on
 * each update. A flight keeps its row until the next page turn. Until then a
 * flight that leaves leaves its row blank, and a new one takes a blank row.
 * Only a newly holding or failed flight, which belongs at the top, lays the
 * board out again early.
 */

import { paginate, type BoardRow, type BoardRows } from './rows';

export interface Plan {
  capacity: number;
  /** Row ids by page. Null is a blank row. The first `pinned` are the same on every page. */
  pages: Array<Array<string | null>>;
  pinned: number;
  /** The flights that were urgent when this was laid out, or have been since. */
  top: ReadonlySet<string>;
}

export function layOut(rows: BoardRows, capacity: number): Plan {
  const pages = paginate(rows, capacity);
  const top = new Set(rows.urgent.map((r) => r.id));
  const pinned = pages.length > 1 && pages.every((p) => p[0]?.id === rows.urgent[0]?.id) ? rows.urgent.length : 0;
  return { capacity, pages: pages.map((p) => p.map((r) => r.id)), pinned, top };
}

/** Carry a plan forward to the current flights, moving as little as possible. */
export function keepPlaces(plan: Plan, rows: BoardRows): Plan {
  if (rows.urgent.some((r) => !plan.top.has(r.id))) return layOut(rows, plan.capacity);

  const live = new Map([...rows.urgent, ...rows.rest].map((r) => [r.id, r]));
  const pages = plan.pages.map((p) => p.map((id) => (id !== null && live.has(id) ? id : null)));
  const placed = new Set(pages.flat());

  for (const row of live.values()) {
    if (placed.has(row.id)) continue;
    // Beside its own family if there is room there, otherwise wherever there is.
    const family = pages.findIndex((p) => p.some((id) => id !== null && live.get(id)!.block === row.block));
    const order = [...(family >= 0 ? [family] : []), ...pages.keys()];
    let done = false;
    for (const i of order) {
      const page = pages[i]!;
      const kin = page.findLastIndex((id) => id !== null && live.get(id)!.block === row.block);
      let at = page.findIndex((id, k) => id === null && k >= plan.pinned && k > kin);
      if (at < 0) at = page.findIndex((id, k) => id === null && k >= plan.pinned);
      if (at < 0 && page.length < plan.capacity) at = page.length;
      if (at < 0) continue;
      page[at] = row.id;
      done = true;
      break;
    }
    if (!done) pages.push([...pages[0]!.slice(0, plan.pinned), row.id]);
  }
  return { ...plan, pages };
}

/** The rows of one page, blanks included. */
export function pageRows(plan: Plan, page: number, rows: BoardRows): Array<BoardRow | null> {
  const live = new Map([...rows.urgent, ...rows.rest].map((r) => [r.id, r]));
  return (plan.pages[page] ?? []).map((id) => (id === null ? null : (live.get(id) ?? null)));
}

/** Whether a page has blank rows between flights, or a calm flight above one that is urgent. */
export function untidy(plan: Plan, urgent: ReadonlySet<string>): boolean {
  return plan.pages.some((page) => {
    const end = page.findLastIndex((id) => id !== null);
    const lastUrgent = page.findLastIndex((id) => id !== null && urgent.has(id));
    return page.some((id, i) => (id === null && i < end) || (id !== null && !urgent.has(id) && i < lastUrgent));
  });
}
