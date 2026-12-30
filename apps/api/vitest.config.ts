import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Meant to catch tests that hang. A busy machine alone can take one past the usual 5 seconds.
    testTimeout: 20_000,
    hookTimeout: 20_000,
    globalSetup: ['@darkstore/db/testing'],
  },
});
