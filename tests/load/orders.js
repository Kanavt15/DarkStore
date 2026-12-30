// Whole orders, from browsing to paid, at a fixed rate. New customers keep arriving at that
// rate however slowly the store answers, as they would in reality.
import { check } from 'k6';
import exec from 'k6/execution';
import { Counter, Trend } from 'k6/metrics';
import { call, checkout, cookieFor, pay } from './shop.js';

export { handleSummary } from './shop.js';

const RATE = Number(__ENV.RATE);
const FIRST_CUSTOMER = Number(__ENV.FIRST_CUSTOMER);

const wholeOrder = new Trend('whole_order', true);
const completed = new Counter('orders_completed');

export const options = {
  insecureSkipTLSVerify: true,
  scenarios: {
    orders: {
      executor: 'constant-arrival-rate',
      rate: RATE,
      duration: `${__ENV.SECONDS}s`,
      preAllocatedVUs: RATE * 2,
      maxVUs: RATE * 10,
      gracefulStop: '15s',
    },
  },
  // k6 reports one kind of request apart from the others only if a threshold asks about it.
  thresholds: { 'http_req_duration{name:checkout}': ['max>=0'] },
  summaryTrendStats: ['avg', 'p(50)', 'p(95)', 'p(99)', 'max'],
};

const pick = (list) => list[Math.floor(Math.random() * list.length)];

export default function () {
  // Nobody orders twice, so carts never get in each other's way.
  const number = FIRST_CUSTOMER + exec.scenario.iterationInTest;
  const cookie = cookieFor(number);
  const started = Date.now();

  const page = 1 + Math.floor(Math.random() * 5);
  const { products } = call('GET', `/api/catalog/products?page=${page}`, 'browse').json();
  for (const product of [pick(products), pick(products)]) {
    call('PUT', `/api/cart/items/${product.id}`, 'fill cart', { cookie, body: { qty: 1 } });
  }
  const { totalPaise } = call('GET', '/api/cart', 'read cart', { cookie }).json();
  const response = checkout(cookie, totalPaise);
  if (!check(response, { 'order placed': ({ status }) => status === 201 })) return;
  const orderId = response.json('orderId');
  pay(cookie, orderId);
  const order = call('GET', `/api/orders/${orderId}`, 'read order', { cookie });
  if (!check(order, { 'order is paid': (seen) => seen.json('status') === 'PAID' })) return;
  wholeOrder.add(Date.now() - started);
  completed.add(1);
}
