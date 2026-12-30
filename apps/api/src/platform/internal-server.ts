import { createServer, type Server } from 'node:http';
import type { Logger } from 'pino';
import type { Metrics } from './metrics';

/**
 * Metrics, and whether this process is ready, for the people who run it. It has a port of
 * its own that is never published, so nothing here depends on a password or a proxy rule.
 */
export function startInternalServer(options: {
  port: number;
  logger: Logger;
  metrics: Metrics;
  isReady: () => Promise<boolean>;
}): Server {
  const { port, logger, metrics, isReady } = options;
  const server = createServer((req, res) => {
    const answer = (status: number, body: string, type = 'text/plain') => {
      res.writeHead(status, { 'content-type': type }).end(body);
    };
    if (req.url === '/metrics') {
      metrics.registry.metrics().then(
        (text) => answer(200, text, metrics.registry.contentType),
        (error: unknown) => {
          logger.error({ err: error }, 'Metrics could not be collected');
          answer(500, 'Metrics could not be collected');
        },
      );
    } else if (req.url === '/ready') {
      isReady().then(
        (ready) => answer(ready ? 200 : 503, ready ? 'ready' : 'not ready'),
        () => answer(503, 'not ready'),
      );
    } else {
      answer(404, 'There is only /metrics and /ready here');
    }
  });
  server.listen(port, () => logger.info({ address: server.address() }, 'Internal server ready'));
  return server;
}
