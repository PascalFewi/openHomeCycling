import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  // GitHub Pages serves the app under /openHomeCycling/; the deploy workflow sets this.
  base: process.env.VITE_BASE ?? '/',
  plugins: [react()],
  build: {
    // MapLibre is about 1.1 MB minified. It is loaded only when the ride screen opens.
    chunkSizeWarningLimit: 1200,
  },
});
