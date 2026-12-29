/**
 * Electron main process: one window, the engine, and the bridge between them.
 */

import { app, BrowserWindow, dialog, Menu, screen } from 'electron';
import path from 'node:path';
import type { EngineMode, PreciseState } from '../src/core/events';
import { createEngine } from '../src/engine/create';
import type { Engine } from '../src/engine/engine';
import { registerIpc } from './ipc';
import { isInside, lockDownDefaultSession, lockDownProcess } from './security';
import { minimumSize, placeWindow, readSaved, writeSaved, type Rect, type SavedWindow } from './window-state';

const APP_ID = 'dev.agentradar.app';
/** --titlebar-h, less the hairline under it, which then runs the full width. */
const CAPTION_HEIGHT = 39;
const INK = '#050d11';
const IVORY = '#ede4cf';
const PAGE_ROOT = path.join(__dirname, '..', 'dist');
/** How long closing may wait for the engine before the app exits anyway. */
const STOP_TIMEOUT_MS = 2000;

// Tests and screenshots point the app at a scratch data folder and a fixture
// sessions folder, so they never touch real settings or real sessions. This
// comes first: the single-instance lock belongs to the data folder.
if (process.env.RADAR_DATA_DIR) app.setPath('userData', path.resolve(process.env.RADAR_DATA_DIR));

let engine: Engine | null = null;
let win: BrowserWindow | null = null;

function initialMode(): EngineMode | undefined {
  if (process.argv.includes('--demo')) return 'demo';
  if (process.argv.includes('--live')) return 'live';
  return undefined;
}

type PreciseCommand = 'install' | 'uninstall' | 'status';

/**
 * Precise mode can also be changed from a command line or a shortcut:
 * `--precise-install`, `--precise-uninstall`, `--precise-status`.
 */
function preciseCommand(argv: readonly string[]): PreciseCommand | null {
  if (argv.includes('--precise-install')) return 'install';
  if (argv.includes('--precise-uninstall')) return 'uninstall';
  if (argv.includes('--precise-status')) return 'status';
  return null;
}

/** Run one Precise mode command and say what happened. The command is the user's own request. */
async function runPreciseCommand(e: Engine, command: PreciseCommand): Promise<void> {
  let state: PreciseState;
  try {
    state = command === 'status' ? await e.precise.state() : await e.precise[command]();
  } catch {
    state = { installed: false, message: 'Precise mode could not be changed.' };
  }
  const message = state.installed ? 'Precise mode is on.' : 'Precise mode is off.';
  // Tests set RADAR_QUIET so nothing waits on a button.
  if (process.env.RADAR_QUIET) {
    process.stdout.write(`${message} ${state.message ?? ''}\n`);
    return;
  }
  const options = { type: 'none' as const, title: 'Agent Radar', message, detail: state.message, buttons: ['OK'] };
  if (win) await dialog.showMessageBox(win, options);
  else await dialog.showMessageBox(options);
}

/** Saves bounds as they change, so even a killed app remembers where it was. */
function rememberWindow(w: BrowserWindow): void {
  let timer: NodeJS.Timeout | null = null;
  // While full screen Windows no longer says whether the window was maximised.
  let maximized = w.isMaximized();

  const save = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (w.isDestroyed()) return;
    if (!w.isFullScreen() && !w.isMinimized()) maximized = w.isMaximized();
    const state: SavedWindow = {
      bounds: w.getNormalBounds(),
      maximized,
      displayId: screen.getDisplayMatching(w.getBounds()).id,
    };
    writeSaved(app.getPath('userData'), state);
  };
  const soon = () => {
    timer ??= setTimeout(save, 500);
  };
  w.on('resize', soon);
  w.on('move', soon);
  w.on('maximize', soon);
  w.on('unmaximize', soon);
  w.on('close', save);
  w.on('session-end', save);
  w.on('closed', () => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * Puts the window at exactly these bounds. On a display scaled to 125% or 150%
 * Electron rounds outwards, so asking for a size gives one a pixel or three
 * larger, and a window restored that way would grow on every launch. Ask, look
 * at what came back, and correct for the difference.
 */
function settleBounds(w: BrowserWindow, want: Rect): void {
  const ask = { ...want };
  for (let i = 0; i < 4; i++) {
    const got = w.getBounds();
    if (got.x === want.x && got.y === want.y && got.width === want.width && got.height === want.height) return;
    ask.x += want.x - got.x;
    ask.y += want.y - got.y;
    ask.width += want.width - got.width;
    ask.height += want.height - got.height;
    w.setBounds(ask);
  }
}

/** Reload and developer tools, for unpackaged runs only. There is no menu to carry them. */
function addDeveloperKeys(w: BrowserWindow): void {
  w.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const key = input.key.toLowerCase();
    if (input.control && !input.shift && key === 'r') w.webContents.reload();
    else if (key === 'f12' || (input.control && input.shift && key === 'i')) w.webContents.toggleDevTools();
    else return;
    event.preventDefault();
  });
}

/** A crashed page on an unattended screen comes back by itself, but not in a loop. */
function reloadAfterCrash(w: BrowserWindow): void {
  let last = 0;
  w.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit' || w.isDestroyed() || Date.now() - last < 30_000) return;
    last = Date.now();
    w.webContents.reload();
  });
}

function createWindow(): void {
  const placement = placeWindow(readSaved(app.getPath('userData')), screen.getAllDisplays(), screen.getPrimaryDisplay());
  const min = minimumSize(screen.getDisplayMatching(placement.bounds).workArea);
  const w = new BrowserWindow({
    ...placement.bounds,
    minWidth: min.width,
    minHeight: min.height,
    backgroundColor: INK,
    title: 'Agent Radar',
    show: false,
    // The packaged app takes its icon from the executable.
    icon: app.isPackaged ? undefined : path.join(__dirname, '..', 'build', 'icon.ico'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: INK, symbolColor: IVORY, height: CAPTION_HEIGHT },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false,
    },
  });
  win = w;
  settleBounds(w, placement.bounds);

  // The portable .exe runs from a temporary folder. A taskbar pin must point at
  // the file the user downloaded, not at a copy that is deleted on exit.
  const portable = process.env.PORTABLE_EXECUTABLE_FILE;
  if (app.isPackaged && portable) {
    w.setAppDetails({
      appId: APP_ID,
      appIconPath: portable,
      appIconIndex: 0,
      relaunchCommand: `"${portable}"`,
      relaunchDisplayName: 'Agent Radar',
    });
  }

  w.once('ready-to-show', () => {
    if (placement.maximized) w.maximize();
    w.show();
    rememberWindow(w);
  });
  w.on('enter-full-screen', () => w.webContents.send('radar:fullscreen', true));
  w.on('leave-full-screen', () => w.webContents.send('radar:fullscreen', false));
  w.on('closed', () => {
    win = null;
  });
  reloadAfterCrash(w);
  if (!app.isPackaged) addDeveloperKeys(w);
  void w.loadFile(path.join(PAGE_ROOT, 'index.html'));
}

function focusWindow(): void {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function start(): void {
  app.setAppUserModelId(APP_ID);
  Menu.setApplicationMenu(null);
  lockDownProcess();

  // A second launch hands its command line to this one and exits.
  app.on('second-instance', (_event, argv) => {
    const command = preciseCommand(argv);
    if (command && engine) void runPreciseCommand(engine, command);
    else focusWindow();
  });
  app.on('window-all-closed', () => app.quit());

  // Let the engine release its watchers and write preferences, then leave.
  // Nothing here waits on Claude Code, and nothing outlives the window.
  let stopped = false;
  app.on('will-quit', (event) => {
    if (stopped || !engine) return;
    event.preventDefault();
    const timeout = new Promise<void>((resolve) => setTimeout(resolve, STOP_TIMEOUT_MS));
    void Promise.race([engine.stop().catch(() => undefined), timeout]).then(() => {
      stopped = true;
      app.exit(0);
    });
  });

  void app.whenReady().then(async () => {
    lockDownDefaultSession(PAGE_ROOT);
    engine = createEngine({
      dataDir: app.getPath('userData'),
      appVersion: app.getVersion(),
      initialMode: initialMode(),
      claudeDir: process.env.RADAR_CLAUDE_DIR || undefined,
    });
    // A Precise mode command with no window open: do it, say so, and leave.
    const command = preciseCommand(process.argv);
    if (command) {
      await runPreciseCommand(engine, command);
      engine = null;
      app.exit(0);
      return;
    }
    registerIpc(engine, () => win, (url) => isInside(PAGE_ROOT, url));
    createWindow();
    await engine.start();
  });
}

if (app.requestSingleInstanceLock()) start();
else app.quit();
