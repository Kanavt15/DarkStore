import type { DatabasePool } from '@darkstore/db';
import type { RequestHandler } from 'express';
import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client';

/** From a cached read to a checkout stuck behind a queue. */
const REQUEST_SECONDS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

/**
 * What a process measures about itself, for Prometheus to collect. Each process has its
 * own registry, passed around rather than global, so several can run in one test.
 */
export function createMetrics(process: 'api' | 'worker') {
  const registry = new Registry();
  registry.setDefaultLabels({ process });
  collectDefaultMetrics({ register: registry });
  const registers = [registry];

  return {
    registry,
    requests: new Histogram({
      name: 'http_request_duration_seconds',
      help: 'Time to answer HTTP requests',
      labelNames: ['method', 'route', 'status'],
      buckets: REQUEST_SECONDS,
      registers,
    }),
    errors: new Counter({
      name: 'http_errors_total',
      help: 'Requests refused or failed, by error code, such as OUT_OF_STOCK or RATE_LIMITED',
      labelNames: ['code'],
      registers,
    }),
    sweeps: new Histogram({
      name: 'sweep_duration_seconds',
      help: 'Time taken by each run of a background sweep',
      labelNames: ['sweep', 'result'],
      buckets: REQUEST_SECONDS,
      registers,
    }),
    events: new Counter({
      name: 'events_handled_total',
      help: 'Store events the consumers worked through; failed ones are tried again',
      labelNames: ['type', 'result'],
      registers,
    }),
    /** A value read from somewhere else each time the metrics are collected. */
    watch(name: string, help: string, read: () => number | Promise<number>): void {
      new Gauge({
        name,
        help,
        registers,
        async collect() {
          this.set(await read());
        },
      });
    },
    watchPool(pool: DatabasePool): void {
      const connections = new Gauge({
        name: 'postgres_connections',
        help: 'Connections of this process, and requests waiting for one',
        labelNames: ['state'],
        registers,
        collect() {
          connections.set({ state: 'busy' }, pool.totalCount - pool.idleCount);
          connections.set({ state: 'idle' }, pool.idleCount);
          connections.set({ state: 'waiting' }, pool.waitingCount);
        },
      });
    },
  };
}
export type Metrics = ReturnType<typeof createMetrics>;

/** Times every request under its route pattern. Real paths hold IDs and would never repeat. */
export function measureRequests({ requests }: Metrics): RequestHandler {
  return (req, res, next) => {
    const stop = requests.startTimer({ method: req.method });
    res.on('finish', () => {
      const route = (req.route as { path: string } | undefined)?.path ?? 'unmatched';
      stop({ route, status: res.statusCode });
    });
    next();
  };
}
