// Next.js fixes the API address at build time, so the tests need their own build.
import { spawnSync } from 'node:child_process';
import { API_PORT } from './ports.mjs';

const { status } = spawnSync('pnpm --filter @darkstore/web build', {
  shell: true,
  stdio: 'inherit',
  env: {
    ...process.env,
    API_URL: `http://localhost:${API_PORT}`,
    SHOW_DEMO_ACCOUNTS: 'true',
    NEXT_TELEMETRY_DISABLED: '1',
  },
});
process.exit(status ?? 1);
