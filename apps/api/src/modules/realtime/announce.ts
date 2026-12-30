import type { OrderStatus, ServerToClientEvents } from '@darkstore/contracts';
import { Emitter } from '@socket.io/redis-emitter';
import type { Redis } from 'ioredis';
import type { Consumer } from '../events/queue';
import { managerRoom, orderRooms, pickerRoom } from '../orders/policy';

/** Shared by the servers holding the sockets and the workers sending to them. */
export const socketKey = (prefix: string) => `${prefix}:socket`;

type Announce = <Name extends keyof ServerToClientEvents>(
  rooms: string[],
  name: Name,
  ...message: Parameters<ServerToClientEvents[Name]>
) => Promise<void>;

/** Sends to sockets on every API server, through Redis. */
export function createAnnouncer(redis: Redis, prefix: string): Announce {
  return async (rooms, name, ...message) => {
    // The emitter ignores whether publishing worked, so its result is picked up here.
    let publishing: Promise<unknown> = Promise.resolve();
    const client = {
      publish: (channel: string, data: Buffer) => {
        publishing = redis.publish(channel, data);
      },
    };
    new Emitter(client, { key: socketKey(prefix) }).to(rooms).emit(name, ...message);
    await publishing;
  };
}

/** Statuses that change what some picker sees: the queue, or their own trip. */
const PICKER_STATUSES: readonly OrderStatus[] = ['PAID', 'PICKING', 'PACKED', 'CANCELLED'];

/** Tells open screens about a change. A repeat only makes them ask the API once more. */
export const realtimeConsumer =
  (announce: Announce): Consumer =>
  async (event) => {
    const { storeId } = event.payload;
    if (event.type === 'stock.changed') {
      await announce([managerRoom(storeId)], 'floor.changed');
      return;
    }
    if (event.type === 'put_back.done') {
      await announce([pickerRoom(storeId)], 'queue.changed');
      return;
    }
    const { orderId, version, status } = event.payload;
    if (event.type === 'order.item_checked') {
      // The customer hears about missing items once the order is packed and it is certain.
      await announce([managerRoom(storeId)], 'floor.changed');
      return;
    }
    await announce(orderRooms(event.payload), 'order.changed', { orderId, version, status });
    if (event.type === 'order.status_changed' && PICKER_STATUSES.includes(status)) {
      await announce([pickerRoom(storeId)], 'queue.changed');
    }
  };
