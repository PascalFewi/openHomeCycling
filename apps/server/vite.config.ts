import { defineConfig } from 'vite';

/**
 * Bundles the server and the workspace packages it uses into one file, dist/server.js, so the
 * Docker image needs no node_modules at all. Node's own modules stay external.
 */
export default defineConfig({
  build: {
    ssr: 'src/main.ts',
    outDir: 'dist',
    target: 'node26',
    minify: false,
    sourcemap: true,
    rolldownOptions: {
      output: { entryFileNames: 'server.js' },
    },
  },
  ssr: {
    target: 'node',
    noExternal: true,
  },
});
