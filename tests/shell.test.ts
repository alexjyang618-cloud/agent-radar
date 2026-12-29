import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({}));
const { isPrefKey, safeFileName, toPrefValue } = await import('../electron/ipc');
const { isInside } = await import('../electron/security');

describe('requests from the window', () => {
  it('reduces a suggested file name to a plain name', () => {
    expect(safeFileName('morning.mp4')).toBe('morning.mp4');
    expect(safeFileName('../../up/clip.mp4')).toBe('clip.mp4');
    expect(safeFileName('clip.mp4:stream')).toBe('clip.mp4-stream');
    for (const bad of [undefined, 7, '', '..', 'NUL.mp4', 'con']) expect(safeFileName(bad)).toBe('agent-radar.mp4');
  });

  it('accepts only plain preference keys and small JSON values', () => {
    expect(isPrefKey('map.sites')).toBe(true);
    for (const bad of ['__proto__', 'constructor', '', '../x', 3, 'a'.repeat(65)]) expect(isPrefKey(bad)).toBe(false);
    expect(toPrefValue({ a: [1] })).toEqual({ value: { a: [1] } });
    expect(toPrefValue(1n)).toBeNull();
    expect(toPrefValue('x'.repeat(1_000_001))).toBeNull();
  });
});

describe('isInside', () => {
  const root = path.resolve('dist');
  it('accepts only files under the page folder', () => {
    expect(isInside(root, `${pathToFileURL(path.join(root, 'index.html'))}?a#b`)).toBe(true);
    expect(isInside(root, pathToFileURL(path.resolve('package.json')).href)).toBe(false);
    expect(isInside(root, pathToFileURL(path.resolve('dist-electron/main.cjs')).href)).toBe(false);
    for (const url of ['https://example.com/', 'file://server/share/x', 'nonsense']) expect(isInside(root, url)).toBe(false);
  });
});
