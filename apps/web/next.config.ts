import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

const root = fileURLToPath(new URL('../..', import.meta.url));
if (existsSync(`${root}.env`)) process.loadEnvFile(`${root}.env`);

const config: NextConfig = {
  transpilePackages: ['@darkstore/contracts'],
  turbopack: { root },
  // For the container image: a server with only the files it needs.
  output: process.env.STANDALONE ? 'standalone' : undefined,
  outputFileTracingRoot: root,
  poweredByHeader: false,
  // The browser only ever talks to one origin, so session cookies stay first-party.
  rewrites: () =>
    Promise.resolve([
      {
        source: '/api/:path*',
        destination: `${process.env.API_URL ?? 'http://localhost:4000'}/api/:path*`,
      },
    ]),
  headers: () =>
    Promise.resolve([
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
    ]),
};

export default config;
