import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { devEngine } from './scripts/dev-engine';

/**
 * The built page loads from disk and may use nothing remote. `blob:` is for the
 * video exporter's workers and media. Build only: the dev server needs more.
 */
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' blob: data:",
  "media-src 'self' blob:",
  "connect-src 'self' blob: data:",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

function contentSecurityPolicy(): Plugin {
  return {
    name: 'agent-radar-csp',
    apply: 'build',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' },
    ],
  };
}

export default defineConfig({
  // Relative asset paths so the built page loads from disk inside the app.
  base: './',
  // Kept inside the checkout so worktrees sharing node_modules do not collide.
  cacheDir: 'tmp/vite-cache',
  plugins: [react(), devEngine(), contentSecurityPolicy()],
  server: {
    host: '127.0.0.1',
    port: 5199,
    strictPort: false,
  },
  build: {
    outDir: 'dist',
    target: 'chrome130',
    sourcemap: false,
    assetsInlineLimit: 0,
  },
});
