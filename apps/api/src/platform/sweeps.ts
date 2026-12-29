import type { Logger } from 'pino';

/**
 * Runs a job over and over, waiting between runs so they never overlap. A
 * failed run is logged and the next one goes ahead.
 */
export function startSweep(
  logger: Logger,
  options: {
    name: string;
    everyMs: number;
    /** Returns how many things it handled. */
    run: () => Promise<number>;
    /** Lower this for sweeps that do something on almost every run. */
    logLevel?: 'info' | 'debug';
  },
): { stop: () => Promise<void> } {
  const { name, everyMs, run, logLevel = 'info' } = options;
  let isStopping = false;
  let wake: () => void = () => {};

  const loop = (async () => {
    while (!isStopping) {
      try {
        const handled = await run();
        if (handled > 0) logger[logLevel]({ sweep: name, handled }, 'Sweep finished');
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
