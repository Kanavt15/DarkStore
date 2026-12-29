import { defineConfig, devices } from '@playwright/test';
import { API_PORT, WEB_PORT } from './ports.mjs';

const isCI = Boolean(process.env.CI);

export default defineConfig({
  testDir: './specs',
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  reporter: isCI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: `http://localhost:${WEB_PORT}`, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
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
