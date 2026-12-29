/**
 * Electron main process. Minimal working shell: one window, the engine, and
 * the IPC bridge. Window state, icon, single-instance, navigation lock and
 * packaging details are layered on top of this.
 */

import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { EngineMode } from '../src/core/events';
import { createEngine } from '../src/engine/create';
import type { Engine } from '../src/engine/engine';

const TITLEBAR_HEIGHT = 40;
const INK = '#050d11';
const IVORY = '#ede4cf';

// Tests and screenshots point the app at a scratch data folder and a fixture
// sessions folder, so they never touch real settings or real sessions.
if (process.env.RADAR_DATA_DIR) app.setPath('userData', path.resolve(process.env.RADAR_DATA_DIR));

let engine: Engine | null = null;
let win: BrowserWindow | null = null;

function initialMode(): EngineMode | undefined {
  if (process.argv.includes('--demo')) return 'demo';
  if (process.argv.includes('--live')) return 'live';
  return undefined;
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: INK,
    title: 'Agent Radar',
    show: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: INK, symbolColor: IVORY, height: TITLEBAR_HEIGHT },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.once('ready-to-show', () => win?.show());
  win.on('enter-full-screen', () => win?.webContents.send('radar:fullscreen', true));
  win.on('leave-full-screen', () => win?.webContents.send('radar:fullscreen', false));
  win.on('closed', () => {
    win = null;
  });
  void win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

function registerIpc(e: Engine): void {
  const unsubscribers = new Map<number, () => void>();

  ipcMain.on('radar:subscribe', (event) => {
    const sender = event.sender;
    unsubscribers.get(sender.id)?.();
    const off = e.subscribe((message) => {
      if (!sender.isDestroyed()) sender.send('radar:message', message);
    });
    unsubscribers.set(sender.id, off);
    sender.once('destroyed', () => {
      off();
      unsubscribers.delete(sender.id);
    });
  });

  ipcMain.handle('radar:call', async (event, method: string, args: unknown[]) => {
    switch (method) {
      case 'setMode':
        return e.setMode(args[0] === 'demo' ? 'demo' : 'live');
      case 'loadSince':
        return typeof args[0] === 'number' ? e.loadSince(args[0]) : undefined;
      case 'getPref':
        return typeof args[0] === 'string' ? e.getPref(args[0]) : undefined;
      case 'setPref':
        if (typeof args[0] === 'string') e.setPref(args[0], args[1]);
        return undefined;
      case 'saveFile': {
        const name = typeof args[0] === 'string' ? path.basename(args[0]) : 'agent-radar.mp4';
        const data = args[1];
        if (!(data instanceof Uint8Array)) return false;
        const owner = BrowserWindow.fromWebContents(event.sender);
        const options = { defaultPath: path.join(app.getPath('videos'), name) };
        const result = owner ? await dialog.showSaveDialog(owner, options) : await dialog.showSaveDialog(options);
        if (result.canceled || !result.filePath) return false;
        await fs.promises.writeFile(result.filePath, data);
        return true;
      }
      case 'precise.state':
        return e.precise.state();
      case 'precise.install':
        return e.precise.install();
      case 'precise.uninstall':
        return e.precise.uninstall();
      case 'window.toggleFullScreen': {
        const owner = BrowserWindow.fromWebContents(event.sender);
        owner?.setFullScreen(!owner.isFullScreen());
        return undefined;
      }
      default:
        return undefined;
    }
  });
}

app.whenReady().then(async () => {
  engine = createEngine({
    dataDir: app.getPath('userData'),
    appVersion: app.getVersion(),
    initialMode: initialMode(),
    claudeDir: process.env.RADAR_CLAUDE_DIR || undefined,
  });
  registerIpc(engine);
  createWindow();
  await engine.start();
});

app.on('window-all-closed', () => {
  void engine?.stop().finally(() => app.quit());
});
