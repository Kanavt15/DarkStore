import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Loads the repository's .env if there is one. Variables already set win. */
export function loadRootEnv(): void {
  const path = fileURLToPath(new URL('../../../.env', import.meta.url));
  if (existsSync(path)) process.loadEnvFile(path);
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Run "pnpm bootstrap" or see .env.example.`);
  return value;
}
