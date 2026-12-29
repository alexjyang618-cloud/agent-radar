/**
 * Where the window was, and where to put it next time.
 *
 * `placeWindow` is a pure function so the awkward cases (a monitor that was
 * unplugged, bounds saved off-screen, a screen smaller than the window) can be
 * tested without owning the monitors.
 */

import fs from 'node:fs';
import path from 'node:path';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DisplayInfo {
  id: number;
  /** Usable area, without the taskbar, in device-independent pixels. */
  workArea: Rect;
}

export interface SavedWindow {
  /** Bounds when neither maximised nor full screen. */
  bounds: Rect;
  maximized: boolean;
  displayId: number;
}

export interface Placement {
  bounds: Rect;
  maximized: boolean;
}

export interface Size {
  width: number;
  height: number;
}

export const DEFAULT_SIZE: Size = { width: 1440, height: 900 };
export const MIN_SIZE: Size = { width: 960, height: 600 };

/** At least this much of the title bar must be on a screen, or the window cannot be dragged back. */
const GRAB_WIDTH = 160;
const GRAB_HEIGHT = 40;

/** The minimum size, reduced on a screen too small to hold it. */
export function minimumSize(workArea: Rect): Size {
  return {
    width: Math.min(MIN_SIZE.width, workArea.width),
    height: Math.min(MIN_SIZE.height, workArea.height),
  };
}

function clampSize(size: Size, area: Rect): Size {
  const min = minimumSize(area);
  return {
    width: Math.round(Math.max(min.width, Math.min(size.width, area.width))),
    height: Math.round(Math.max(min.height, Math.min(size.height, area.height))),
  };
}

function centred(size: Size, area: Rect): Rect {
  const { width, height } = clampSize(size, area);
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height,
  };
}

/** True when enough of the window's top edge is on this display to take hold of. */
function canGrab(bounds: Rect, area: Rect): boolean {
  const left = Math.max(bounds.x, area.x);
  const right = Math.min(bounds.x + bounds.width, area.x + area.width);
  const top = bounds.y >= area.y - 1 && bounds.y + GRAB_HEIGHT <= area.y + area.height;
  return top && right - left >= GRAB_WIDTH;
}

export function placeWindow(saved: SavedWindow | null, displays: DisplayInfo[], primary: DisplayInfo): Placement {
  if (!saved) {
    const { width, height } = primary.workArea;
    if (width > DEFAULT_SIZE.width && height > DEFAULT_SIZE.height) {
      return { bounds: centred(DEFAULT_SIZE, primary.workArea), maximized: false };
    }
    // A small screen: use all of it, with a smaller window underneath.
    return { bounds: centred({ width: width * 0.85, height: height * 0.85 }, primary.workArea), maximized: true };
  }

  const display = displays.find((d) => d.id === saved.displayId);
  // The monitor is gone. Keep the size the user chose, on a screen that exists.
  if (!display) return { bounds: centred(saved.bounds, primary.workArea), maximized: saved.maximized };

  const size = clampSize(saved.bounds, display.workArea);
  const bounds: Rect = { x: Math.round(saved.bounds.x), y: Math.round(saved.bounds.y), ...size };
  // Maximising follows the window's own bounds, so they must be on the saved
  // display even if Windows moved the maximised window there by itself.
  if (!canGrab(bounds, display.workArea)) {
    return { bounds: centred(size, display.workArea), maximized: saved.maximized };
  }
  return { bounds, maximized: saved.maximized };
}

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Reads saved state from untrusted JSON. Anything malformed counts as nothing saved. */
export function parseSaved(value: unknown): SavedWindow | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as { bounds?: unknown; maximized?: unknown; displayId?: unknown };
  if (!v.bounds || typeof v.bounds !== 'object') return null;
  const b = v.bounds as Record<string, unknown>;
  if (!isNumber(b.x) || !isNumber(b.y) || !isNumber(b.width) || !isNumber(b.height)) return null;
  if (!isNumber(v.displayId)) return null;
  return {
    bounds: { x: b.x, y: b.y, width: b.width, height: b.height },
    maximized: v.maximized === true,
    displayId: v.displayId,
  };
}

const FILE = 'window.json';

export function readSaved(dataDir: string): SavedWindow | null {
  try {
    return parseSaved(JSON.parse(fs.readFileSync(path.join(dataDir, FILE), 'utf8')));
  } catch {
    return null;
  }
}

export function writeSaved(dataDir: string, state: SavedWindow): void {
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    const file = path.join(dataDir, FILE);
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(state));
    fs.renameSync(`${file}.tmp`, file);
  } catch {
    // Forgetting where the window was is not worth interrupting anyone for.
  }
}
