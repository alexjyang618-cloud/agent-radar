import { describe, expect, it } from 'vitest';
import { MIN_SIZE, parseSaved, placeWindow, type DisplayInfo, type SavedWindow } from '../electron/window-state';

const laptop: DisplayInfo = { id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
const wall: DisplayInfo = { id: 2, workArea: { x: 1920, y: -200, width: 2560, height: 1400 } };
const saved = (over: Partial<SavedWindow> = {}): SavedWindow => ({
  bounds: { x: 2100, y: 0, width: 1500, height: 900 },
  maximized: false,
  displayId: 2,
  ...over,
});

describe('placeWindow', () => {
  it('centres the default size on the primary display the first time', () => {
    expect(placeWindow(null, [laptop, wall], laptop)).toEqual({
      bounds: { x: 240, y: 70, width: 1440, height: 900 },
      maximized: false,
    });
  });

  it('opens maximised the first time on a screen the default size would fill', () => {
    const small: DisplayInfo = { id: 1, workArea: { x: 0, y: 0, width: 1280, height: 760 } };
    expect(placeWindow(null, [small], small)).toEqual({
      bounds: { x: 96, y: 57, width: 1088, height: 646 },
      maximized: true,
    });
  });

  it('puts the window back exactly where it was, on the second display', () => {
    const s = saved({ maximized: true });
    expect(placeWindow(s, [laptop, wall], laptop)).toEqual({ bounds: s.bounds, maximized: true });
  });

  it('comes back to the primary display when the saved one is unplugged', () => {
    const { bounds } = placeWindow(saved(), [laptop], laptop);
    expect(bounds).toEqual({ x: 210, y: 70, width: 1500, height: 900 });
  });

  it('recentres bounds that are off every screen', () => {
    const s = saved({ displayId: 1, bounds: { x: -9000, y: 50, width: 1000, height: 700 } });
    expect(placeWindow(s, [laptop], laptop).bounds).toEqual({ x: 460, y: 170, width: 1000, height: 700 });
  });

  it('recentres when the title bar is above the screen and cannot be reached', () => {
    const s = saved({ displayId: 1, bounds: { x: 100, y: -300, width: 1000, height: 700 } });
    expect(placeWindow(s, [laptop], laptop).bounds.y).toBeGreaterThanOrEqual(0);
  });

  it('keeps a maximised window on its own display when its normal bounds are elsewhere', () => {
    const s = saved({ maximized: true, bounds: { x: 100, y: 100, width: 1200, height: 800 } });
    const { bounds, maximized } = placeWindow(s, [laptop, wall], laptop);
    expect(maximized).toBe(true);
    expect(bounds.x).toBeGreaterThanOrEqual(wall.workArea.x);
  });

  it('never restores below the minimum size', () => {
    const s = saved({ displayId: 1, bounds: { x: 10, y: 10, width: 200, height: 50 } });
    expect(placeWindow(s, [laptop], laptop).bounds).toMatchObject(MIN_SIZE);
  });

  it('fits a screen that is smaller than the window', () => {
    const small: DisplayInfo = { id: 3, workArea: { x: 0, y: 0, width: 910, height: 480 } };
    expect(placeWindow(saved(), [small], small).bounds).toEqual({ x: 0, y: 0, width: 910, height: 480 });
  });
});

describe('parseSaved', () => {
  it('treats anything malformed as nothing saved', () => {
    for (const bad of [null, 3, 'x', {}, { bounds: {} }, { bounds: { x: 0, y: 0, width: 'a', height: 1 }, displayId: 1 }]) {
      expect(parseSaved(bad)).toBeNull();
    }
    expect(parseSaved(saved())).toEqual(saved());
  });
});
