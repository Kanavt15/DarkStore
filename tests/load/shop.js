// What every load test needs: customers that are signed in, and the API of the shop.
import encoding from 'k6/encoding';
import { hmac } from 'k6/crypto';
import http from 'k6/http';
import { check } from 'k6';

export const ORIGIN = __ENV.ORIGIN;
const ADDRESS = {
  name: 'Load test',
  phone: '9876543210',
  line1: 'Not a real delivery',
  pincode: '560038',
};

/** The runner puts these customers into the database. */
export const customerId = (number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;

/**
 * Signs the session itself. Hundreds of logins would measure password hashing, which is slow
 * on purpose, and run into the login limit, which is there to stop exactly that.
 */
export function cookieFor(number) {
  const encode = (value) => encoding.b64encode(JSON.stringify(value), 'rawurl');
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: 'darkstore',
    sub: customerId(number),
    role: 'CUSTOMER',
    storeId: null,
    iat: now,
    exp: now + 600,
  };
  const body = `${encode({ alg: 'HS256' })}.${encode(claims)}`;
  return `ds_access=${body}.${hmac('sha256', __ENV.JWT_SECRET, body, 'base64rawurl')}`;
}

export function call(method, path, name, { cookie, body, headers } = {}) {
  return http.request(method, ORIGIN + path, body ? JSON.stringify(body) : null, {
    headers: { origin: ORIGIN, 'content-type': 'application/json', cookie, ...headers },
    tags: { name },
  });
}

export const checkout = (cookie, expectedTotalPaise) =>
  call('POST', '/api/checkout', 'checkout', {
    cookie,
    headers: { 'idempotency-key': crypto.randomUUID() },
    body: { address: ADDRESS, expectedTotalPaise },
  });

/** Pays with the mock gateway, which confirms with a webhook like a real one. */
export function pay(cookie, orderId) {
  const paid = call('POST', `/api/mock-gateway/orders/${orderId}/pay`, 'pay', {
    cookie,
    body: { outcome: 'success' },
  });
  check(paid, { 'payment accepted': (response) => response.status === 200 });
  return paid;
}

/** Hands the numbers to the runner instead of printing k6's own table. */
export const handleSummary = ({ metrics }) => ({
  stdout: `\nSUMMARY ${JSON.stringify(metrics)}\n`,
});
