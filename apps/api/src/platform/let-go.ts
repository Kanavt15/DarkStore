import type { Server } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

const GOODBYE_MS = 1_000;

/**
 * Await this before closing a server that sits behind a proxy. A proxy keeps connections and
 * uses them again, so closing them at once would cut off a request that is just on its way.
 * For a second, requests are still answered, but each answer ends its connection.
 */
export async function letGoOfConnections(server: Server): Promise<void> {
  server.prependListener('request', (_req, res) => {
    res.setHeader('Connection', 'close');
  });
  await sleep(GOODBYE_MS);
  // Closing the server ends the idle ones. These are still busy with an earlier request, and
  // would otherwise stay open after it.
  setInterval(() => server.closeIdleConnections(), 500).unref();
}
