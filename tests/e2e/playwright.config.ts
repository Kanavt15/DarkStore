import { defineConfig, devices } from '@playwright/test';
import { API_PORT, WEB_PORT } from './ports.mjs';

const isCI = Boolean(process.env.CI);
const QUIET = 'quiet-store.spec.ts';

export default defineConfig({
  testDir: './specs',
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  reporter: isCI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'retain-on-failure',
    // Lets machines without a graphics card, such as CI, draw the 3D map in software.
    launchOptions: { args: ['--enable-unsafe-swiftshader'] },
  },
  projects: [
    { name: 'desktop', testIgnore: QUIET, use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', testIgnore: QUIET, use: { ...devices['Pixel 7'] } },
    {
      name: 'quiet store',
      testMatch: QUIET,
      use: { ...devices['Desktop Chrome'] },
      // Which orders are picked together depends on every order waiting, so this goes last.
      dependencies: ['desktop', 'phone'],
    },
  ],
  webServer: [
    {
      command: 'pnpm exec tsx start-api.ts',
      url: `http://localhost:${API_PORT}/health/ready`,
      stdout: 'pipe',
    },
    {
      command: `pnpm --filter @darkstore/web start --port ${WEB_PORT}`,
      url: `http://localhost:${WEB_PORT}/login`,
    },
  ],
});
