import { once } from 'node:events';
import { Agent, createServer, get, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, expect, it } from 'vitest';
import { letGoOfConnections } from '../src/platform/let-go';

/** One connection that is kept and used again, like the ones a proxy holds. */
let agent: Agent;
afterEach(() => agent.destroy());

async function startServer(answerAfterMs: number) {
  agent = new Agent({ keepAlive: true, maxSockets: 1 });
  const server = createServer((_req, res) => {
    setTimeout(() => res.end('done'), answerAfterMs);
  });
  server.keepAliveTimeout = 60_000;
  server.listen(0);
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  const ask = async () => {
    const [response] = (await once(get({ port, agent }), 'response')) as [IncomingMessage];
    response.resume();
    await once(response, 'end');
    return response.headers.connection;
  };
  return { server, ask };
}

it('goes on answering for a moment, and ends each connection with the answer', async () => {
  const { server, ask } = await startServer(20);
  const first = ask();
  await once(server, 'request');
  const saidGoodbye = letGoOfConnections(server);
  expect(await first).toBe('keep-alive');
  expect(await ask()).toBe('close');
  // Over a new connection, because the last one is gone.
  expect(await ask()).toBe('close');

  await saidGoodbye;
  const closed = once(server, 'close');
  server.close();
  await closed;
  await expect(ask()).rejects.toMatchObject({ code: 'ECONNREFUSED' });
});

it('ends a connection that was busy all along, once it is answered', async () => {
  const { server, ask } = await startServer(1_500);
  const slow = ask();
  await once(server, 'request');
  await letGoOfConnections(server);
  const closed = once(server, 'close').then(() => 'closed');
  server.close();
  expect(await slow).toBe('keep-alive');
  expect(await Promise.race([closed, sleep(5_000, 'still open')])).toBe('closed');
});
