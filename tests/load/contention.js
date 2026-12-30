// 200 customers with the same last 20 units in their carts all check out at once.
import { sleep } from 'k6';
import exec from 'k6/execution';
import http from 'k6/http';
import { Counter } from 'k6/metrics';
import { call, checkout, cookieFor } from './shop.js';

export { handleSummary } from './shop.js';

const BUYERS = 200;
const UNITS = 20;
const PRODUCT = __ENV.CONTESTED_PRODUCT;

const reserved = new Counter('orders_reserved');
const soldOut = new Counter('orders_sold_out');

http.setResponseCallback(http.expectedStatuses(200, 201, 409));
export const options = {
  insecureSkipTLSVerify: true,
  scenarios: { rush: { executor: 'per-vu-iterations', vus: BUYERS, iterations: 1 } },
  thresholds: {
    orders_reserved: [`count==${UNITS}`],
    orders_sold_out: [`count==${BUYERS - UNITS}`],
    http_req_failed: ['rate==0'],
    'http_req_duration{name:checkout}': ['max>=0'],
  },
  summaryTrendStats: ['avg', 'p(50)', 'p(95)', 'p(99)', 'max'],
};

export const setup = () => ({ startAt: Date.now() + 8_000 });

export default function ({ startAt }) {
  const number = exec.vu.idInTest;
  const cookie = cookieFor(number);
  call('PUT', `/api/cart/items/${PRODUCT}`, 'fill cart', { cookie, body: { qty: 1 } });
  const { totalPaise } = call('GET', '/api/cart', 'read cart', { cookie }).json();
  // Everybody is connected and ready before the first one buys.
  sleep(Math.max(0, startAt - Date.now()) / 1000);

  const response = checkout(cookie, totalPaise);
  if (response.status === 201) reserved.add(1);
  else if (response.json('error.code') === 'OUT_OF_STOCK') soldOut.add(1);
  else console.error(`Checkout answered ${response.status}: ${response.body}`);
}
