/**
 * How the window reaches the engine.
 *
 * In the desktop app the preload script provides `window.radar` over IPC.
 * In a plain browser tab during development, the same API is spoken over the
 * Vite dev server on 127.0.0.1. The rest of the interface cannot tell which.
 */

import type { EngineApi, EngineMessage, PreciseState } from '../../core/events';

export interface WindowChrome {
  isDesktop: boolean;
  toggleFullScreen(): Promise<void>;
  onFullScreen(listener: (full: boolean) => void): () => void;
}

declare global {
  interface Window {
    radar?: EngineApi;
    radarWindow?: WindowChrome;
  }
}

function httpBridge(): EngineApi {
  const call = async <T,>(method: string, ...args: unknown[]): Promise<T> => {
    const res = await fetch('/__radar/call', { method: 'POST', body: JSON.stringify({ method, args }) });
    const body = (await res.json()) as { result: T };
    return body.result;
  };
  return {
    subscribe(listener: (message: EngineMessage) => void): () => void {
      const stream = new EventSource('/__radar/stream');
      stream.onmessage = (event) => listener(JSON.parse(event.data as string) as EngineMessage);
      return () => stream.close();
    },
    setMode: (mode) => call<void>('setMode', mode),
    loadSince: (since) => call<void>('loadSince', since),
    getPref: async <T,>(key: string) => (await call<T | null>('getPref', key)) ?? undefined,
    setPref: (key, value) => call<void>('setPref', key, value),
    async saveFile(suggestedName: string, data: Uint8Array): Promise<string | null> {
      const url = URL.createObjectURL(new Blob([data as BlobPart]));
      const a = document.createElement('a');
      a.href = url;
      a.download = suggestedName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      return suggestedName;
    },
    precise: {
      state: () => call<PreciseState>('precise.state').then((s) => s ?? { installed: false }),
      install: async () => ({ installed: false, message: 'Precise mode can only be changed from the desktop app.' }),
      uninstall: async () => ({ installed: false, message: 'Precise mode can only be changed from the desktop app.' }),
    },
  };
}

export const engine: EngineApi = window.radar ?? httpBridge();

export const chrome: WindowChrome = window.radarWindow ?? {
  isDesktop: false,
  toggleFullScreen: async () => {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  },
  onFullScreen(listener) {
    const handler = () => listener(document.fullscreenElement !== null);
    document.addEventListener('fullscreenchange', handler);
    return () => document.removeEventListener('fullscreenchange', handler);
  },
};
