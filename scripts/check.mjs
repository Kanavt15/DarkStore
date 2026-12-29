// Runs every static check and the unit/integration tests side by side.
import { spawn } from 'node:child_process';

const tasks = ['format:check', 'lint', 'typecheck', 'test'];

const results = await Promise.all(
  tasks.map(
    (task) =>
      new Promise((resolve) => {
        const started = Date.now();
        let output = '';
        const child = spawn(`pnpm run ${task}`, { shell: true });
        child.stdout.on('data', (chunk) => (output += chunk));
        child.stderr.on('data', (chunk) => (output += chunk));
        child.on('close', (code) => {
          const seconds = ((Date.now() - started) / 1000).toFixed(1);
          console.log(`${code === 0 ? 'pass' : 'FAIL'}  ${task} (${seconds}s)`);
          resolve({ task, code, output });
        });
      }),
  ),
);

const failed = results.filter((result) => result.code !== 0);
for (const { task, output } of failed) console.log(`\n--- ${task} ---\n${output}`);
process.exit(failed.length > 0 ? 1 : 0);
