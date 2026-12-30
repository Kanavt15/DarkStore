// A thousand customers keep a live connection open. Each places one order at some moment,
// and measures how long after paying the news of it arrives.
import exec from 'k6/execution';
import { Counter, Trend } from 'k6/metrics';
import { WebSocket } from 'k6/websockets';
import { call, checkout, cookieFor, ORIGIN, pay } from './shop.js';

export { handleSummary } from './shop.js';

const SOCKETS = Number(__ENV.SOCKETS);
const CONNECT_MS = 10_000;
const ORDER_MS = 30_000;
const END_MS = 50_000;

const joined = new Counter('sockets_joined');
const lost = new Counter('sockets_lost');
const heard = new Counter('orders_heard');
const delay = new Trend('news_delay', true);

export const options = {
  insecureSkipTLSVerify: true,
  scenarios: {
    live: { executor: 'per-vu-iterations', vus: SOCKETS, iterations: 1, maxDuration: '90s' },
  },
  thresholds: {
    sockets_joined: [`count==${SOCKETS}`],
    sockets_lost: ['count==0'],
    orders_heard: [`count==${SOCKETS}`],
    http_req_failed: ['rate==0'],
  },
  summaryTrendStats: ['avg', 'p(50)', 'p(95)', 'p(99)', 'max'],
};

export const setup = () => ({ startedAt: Date.now() });

export default function ({ startedAt }) {
  const number = exec.vu.idInTest;
  const cookie = cookieFor(number);
  const at = (ms) => Math.max(0, startedAt + ms - Date.now());
  let paidAt;
  let orderId;
  let hasEnded = false;

  setTimeout(
    () => {
      const address = `${ORIGIN.replace('https', 'wss')}/api/socket?EIO=4&transport=websocket`;
      const socket = new WebSocket(address, null, { headers: { cookie, origin: ORIGIN } });
      socket.onopen = () => socket.send('40');
      socket.onmessage = ({ data }) => {
        if (data === '2') socket.send('3');
        else if (data.startsWith('40')) joined.add(1);
        else if (data.startsWith('42') && data.includes('"PAID"') && data.includes(orderId)) {
          delay.add(Date.now() - paidAt);
          heard.add(1);
        }
      };
      socket.onclose = () => {
        if (!hasEnded) lost.add(1);
      };
      setTimeout(() => {
        hasEnded = true;
        socket.close();
      }, at(END_MS));
    },
    at(Math.random() * CONNECT_MS),
  );

  setTimeout(
    () => {
      const { products } = call('GET', '/api/catalog/products', 'browse').json();
      const product = products[number % products.length];
      call('PUT', `/api/cart/items/${product.id}`, 'fill cart', { cookie, body: { qty: 1 } });
      const { totalPaise } = call('GET', '/api/cart', 'read cart', { cookie }).json();
      orderId = checkout(cookie, totalPaise).json('orderId');
      // Counted from the moment the payment is saved, which is when it is answered.
      pay(cookie, orderId);
      paidAt = Date.now();
    },
    at(CONNECT_MS + 2_000 + Math.random() * ORDER_MS),
  );
}
