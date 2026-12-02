import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  // GitHub Pages serves the app under /openHomeCycling/; the deploy workflow sets this.
  base: process.env.VITE_BASE ?? '/',
  plugins: [react()],
  // With OHC_API_PROXY=http://localhost:3000 the dev server passes API calls to a local
  // openHomeCycling server (pnpm dev:server). Without it the app runs as on GitHub Pages.
  server: process.env.OHC_API_PROXY
    ? { proxy: { '/api': { target: process.env.OHC_API_PROXY, changeOrigin: false } } }
    : {},
  build: {
    // MapLibre is about 1.1 MB minified. It is loaded only when the ride screen opens.
    chunkSizeWarningLimit: 1200,
  },
});
