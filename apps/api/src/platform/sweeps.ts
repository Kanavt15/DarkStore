import type { Logger } from 'pino';

/**
 * Runs a job over and over, waiting between runs so they never overlap. A
 * failed run is logged and the next one goes ahead.
 */
export function startSweep(
  logger: Logger,
  options: { name: string; everyMs: number; run: () => Promise<number> },
): { stop: () => Promise<void> } {
  const { name, everyMs, run } = options;
  let isStopping = false;
  let wake: () => void = () => {};

  const loop = (async () => {
    while (!isStopping) {
      try {
        const handled = await run();
        if (handled > 0) logger.info({ sweep: name, handled }, 'Sweep finished');
      } catch (error) {
        logger.error({ err: error, sweep: name }, 'Sweep failed');
      }
      if (isStopping) break;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, everyMs);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
  })();

  return {
    async stop() {
      isStopping = true;
      wake();
      await loop;
    },
  };
}
