/**
 * The requests the window may make. Every argument is checked here, because
 * the main process can touch the disk and the window cannot.
 */

import { app, BrowserWindow, dialog, ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { Engine } from '../src/engine/engine';

const PREF_KEY = /^[A-Za-z][\w.:-]{0,63}$/;
const FORBIDDEN_KEYS = new Set(['constructor', 'prototype']);
/** Preferences are small by design. This is far above any real use. */
const MAX_PREF_CHARS = 1_000_000;

export function isPrefKey(value: unknown): value is string {
  return typeof value === 'string' && PREF_KEY.test(value) && !FORBIDDEN_KEYS.has(value);
}

/** A JSON copy of the value, or nothing if it cannot be stored. */
export function toPrefValue(value: unknown): { value: unknown } | null {
  try {
    const text = JSON.stringify(value);
    if (text === undefined) return { value: undefined };
    return text.length <= MAX_PREF_CHARS ? { value: JSON.parse(text) as unknown } : null;
  } catch {
    return null;
  }
}

/** A plain file name with nothing Windows would read as a path, device or stream. */
export function safeFileName(value: unknown): string {
  const fallback = 'agent-radar.mp4';
  if (typeof value !== 'string') return fallback;
  const base = path.win32
    .basename(value)
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/[. ]+$/, '')
    .slice(0, 120);
  if (!base || /^\.*$/.test(base) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(base)) return fallback;
  return base;
}

function toBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return null;
}

async function saveFile(owner: BrowserWindow, name: unknown, data: unknown): Promise<string | null> {
  const bytes = toBytes(data);
  if (!bytes) return null;
  const fileName = safeFileName(name);
  const extension = path.extname(fileName).slice(1);
  const result = await dialog.showSaveDialog(owner, {
    defaultPath: path.join(app.getPath('videos'), fileName),
    filters: extension ? [{ name: extension.toUpperCase(), extensions: [extension] }] : [],
  });
  if (result.canceled || !result.filePath) return null;
  // The dialog's answer is the only path this app ever writes outside its own folder.
  await fs.promises.writeFile(result.filePath, bytes);
  // Only the name goes back to the window, never the folder it is in.
  return path.basename(result.filePath);
}

export function registerIpc(engine: Engine, getWindow: () => BrowserWindow | null, isAppPage: (url: string) => boolean): void {
  /** The app's own window, if this message came from its own page. */
  const senderWindow = (event: IpcMainEvent | IpcMainInvokeEvent): BrowserWindow | null => {
    const win = getWindow();
    if (!win || win.isDestroyed() || event.sender !== win.webContents) return null;
    if (event.senderFrame !== win.webContents.mainFrame || !isAppPage(event.senderFrame.url)) return null;
    return win;
  };

  let unsubscribe: (() => void) | null = null;

  ipcMain.on('radar:subscribe', (event) => {
    const win = senderWindow(event);
    if (!win) return;
    // A reloaded page subscribes again. Only the newest subscription counts.
    unsubscribe?.();
    const sender = event.sender;
    const off = engine.subscribe((message) => {
      if (!sender.isDestroyed()) sender.send('radar:message', message);
    });
    unsubscribe = off;
    win.once('closed', off);
  });

  ipcMain.handle('radar:call', async (event, method: unknown, rawArgs: unknown): Promise<unknown> => {
    const win = senderWindow(event);
    if (!win) throw new Error('Not allowed.');
    const args: unknown[] = Array.isArray(rawArgs) ? rawArgs : [];
    switch (method) {
      case 'setMode':
        if (args[0] !== 'demo' && args[0] !== 'live') return undefined;
        return engine.setMode(args[0]);
      case 'loadSince': {
        const since = args[0];
        if (typeof since !== 'number' || !Number.isFinite(since) || since < 0 || since > Date.now()) return undefined;
        return engine.loadSince(since);
      }
      case 'getPref':
        return isPrefKey(args[0]) ? engine.getPref(args[0]) : undefined;
      case 'setPref': {
        const pref = toPrefValue(args[1]);
        if (isPrefKey(args[0]) && pref) engine.setPref(args[0], pref.value);
        return undefined;
      }
      case 'saveFile':
        return saveFile(win, args[0], args[1]);
      case 'precise.state':
        return engine.precise.state();
      case 'precise.install':
        return engine.precise.install();
      case 'precise.uninstall':
        return engine.precise.uninstall();
      case 'window.toggleFullScreen':
        win.setFullScreen(!win.isFullScreen());
        return undefined;
      case 'window.isFullScreen':
        return win.isFullScreen();
      default:
        return undefined;
    }
  });
}
