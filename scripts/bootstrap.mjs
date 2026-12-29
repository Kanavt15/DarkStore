// One-command local setup: .env, containers, migrations, demo data.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const envPath = `${root}.env`;

function step(title, command) {
  console.log(`\n> ${title}`);
  // One fixed string through the shell, because pnpm and docker are .cmd shims on Windows.
  const result = spawnSync(command, { cwd: root, stdio: 'inherit', shell: true });
  if (result.status !== 0) {
    console.error(`\nFailed at "${title}" (${command}).`);
    process.exit(result.status ?? 1);
  }
}

if (existsSync(envPath)) {
  console.log('> Keeping your existing .env');
} else {
  const example = readFileSync(`${root}.env.example`, 'utf8');
  const secret = randomBytes(48).toString('base64url');
  writeFileSync(envPath, example.replace(/^JWT_SECRET=$/m, `JWT_SECRET=${secret}`));
  console.log('> Created .env with a generated JWT_SECRET');
}

step('Installing dependencies', 'pnpm install');
step('Starting Postgres and Redis', 'docker compose up -d --wait');
step('Applying migrations', 'pnpm db:migrate');
step('Loading demo data', 'pnpm db:seed');

console.log('\nReady. Run `pnpm dev`, then open http://localhost:3000');
