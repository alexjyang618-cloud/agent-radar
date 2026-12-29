/**
 * The only bridge between the window and the main process. The window gets
 * the EngineApi and a little window chrome information. Nothing else: no
 * Node, no file system, no arbitrary IPC.
 */

import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { EngineApi, EngineMessage, EngineMode, PreciseState } from '../src/core/events';

const call = <T>(method: string, ...args: unknown[]): Promise<T> =>
  ipcRenderer.invoke('radar:call', method, args) as Promise<T>;

const api: EngineApi = {
  subscribe(listener: (message: EngineMessage) => void): () => void {
    const handler = (_event: IpcRendererEvent, message: EngineMessage) => listener(message);
    ipcRenderer.on('radar:message', handler);
    ipcRenderer.send('radar:subscribe');
    return () => {
      ipcRenderer.removeListener('radar:message', handler);
    };
  },
  setMode: (mode: EngineMode) => call<void>('setMode', mode),
  loadSince: (since: number) => call<void>('loadSince', since),
  getPref: <T>(key: string) => call<T | undefined>('getPref', key),
  setPref: (key: string, value: unknown) => call<void>('setPref', key, value),
  saveFile: (suggestedName: string, data: Uint8Array) => call<string | null>('saveFile', suggestedName, data),
  precise: {
    state: () => call<PreciseState>('precise.state'),
    install: () => call<PreciseState>('precise.install'),
    uninstall: () => call<PreciseState>('precise.uninstall'),
  },
};

contextBridge.exposeInMainWorld('radar', api);

/** Window chrome facts the title bar needs. */
contextBridge.exposeInMainWorld('radarWindow', {
  isDesktop: true,
  toggleFullScreen: () => call<void>('window.toggleFullScreen'),
  onFullScreen(listener: (full: boolean) => void): () => void {
    const handler = (_event: IpcRendererEvent, full: boolean) => listener(full);
    ipcRenderer.on('radar:fullscreen', handler);
    // The window may already be full screen, for example after a reload.
    void call<boolean>('window.isFullScreen').then(listener);
    return () => {
      ipcRenderer.removeListener('radar:fullscreen', handler);
    };
  },
});
