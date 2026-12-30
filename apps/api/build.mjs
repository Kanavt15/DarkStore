// Bundles the API, the worker and the database commands into dist/. Code of this repository
// goes in; packages from npm stay outside and are installed next to it (see the Dockerfile).
import { build } from 'esbuild';

await build({
  entryPoints: {
    server: 'src/server.ts',
    worker: 'src/worker.ts',
    db: '../../packages/db/src/cli.ts',
  },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  sourcemap: true,
  logLevel: 'info',
  plugins: [
    {
      name: 'npm-packages-stay-outside',
      setup: ({ onResolve }) =>
        onResolve({ filter: /^[^./]/ }, ({ path, kind }) =>
          kind === 'entry-point' || path.startsWith('@darkstore/')
            ? undefined
            : { path, external: true },
        ),
    },
  ],
});
