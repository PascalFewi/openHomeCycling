import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

/** The app on its own, as on GitHub Pages. */
const PORT = 4173;
/** The app served by the openHomeCycling server, with a fresh, empty database each run. */
const SERVER_PORT = 4174;
const isCI = Boolean(process.env.CI);
const dataDir = mkdtempSync(join(tmpdir(), 'ohc-e2e-'));

export default defineConfig({
  testDir: './e2e',
  testMatch: '*.e2e.ts',
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  reporter: 'list',
  use: {
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'browser-only',
      testIgnore: 'server.e2e.ts',
      use: { ...devices['Desktop Chrome'], baseURL: `http://localhost:${PORT}` },
    },
    {
      name: 'with-server',
      testMatch: 'server.e2e.ts',
      use: { ...devices['Desktop Chrome'], baseURL: `http://localhost:${SERVER_PORT}` },
    },
  ],
  webServer: [
    {
      command: `pnpm exec vite --port ${PORT} --strictPort`,
      url: `http://localhost:${PORT}`,
      reuseExistingServer: !isCI,
      // A small road dataset around Linthal; see e2e/roads.e2e.ts.
      env: { VITE_ROADS_URL: '/e2e/fixtures/roads-linthal.pmtiles' },
    },
    {
      // A production build, served the way the Docker image serves it.
      command: `pnpm exec vite build --outDir dist-e2e --emptyOutDir && node ../server/src/main.ts`,
      url: `http://localhost:${SERVER_PORT}/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        PORT: String(SERVER_PORT),
        OHC_DATA_DIR: dataDir,
        OHC_WEB_DIR: 'dist-e2e',
      },
    },
  ],
});
