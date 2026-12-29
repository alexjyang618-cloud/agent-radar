import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { devEngine } from './scripts/dev-engine';

export default defineConfig({
  // Relative asset paths so the built page loads from disk inside the app.
  base: './',
  // Kept inside the checkout so worktrees sharing node_modules do not collide.
  cacheDir: 'tmp/vite-cache',
  plugins: [react(), devEngine()],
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
