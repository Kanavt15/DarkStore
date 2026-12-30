// Checks a running deployment from the outside, the way a browser would use it:
//   DEMO_PASSWORD=... node scripts/smoke.mjs https://store.example.com
// It needs the demo data. It buys one item with the mock payment and starts a rush hour.
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const origin = process.argv[2]?.replace(/\/$/, '');
const password = process.env.DEMO_PASSWORD;
if (!origin || !password) {
  console.error('Usage: DEMO_PASSWORD=... node scripts/smoke.mjs <address>');
  process.exit(2);
}

async function check(name, run) {
  const started = Date.now();
  try {
    const result = await run();
    console.log(`ok    ${name} (${Date.now() - started} ms)`);
    return result;
  } catch (error) {
    console.error(`FAIL  ${name}\n      ${error.message}`);
    process.exit(1);
  }
}
function expect(condition, message) {
  if (!condition) throw new Error(message);
}
async function until(what, probe, seconds = 30) {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    const result = await probe();
    if (result) return result;
    await sleep(500);
  }
  throw new Error(`Still waiting for ${what} after ${seconds} seconds`);
}

async function call(path, { method = 'GET', cookie, body, headers } = {}) {
  const response = await fetch(origin + path, {
    method,
    headers: { origin, ...(body && { 'content-type': 'application/json' }), cookie, ...headers },
    body: body && JSON.stringify(body),
  });
  const text = await response.text();
  expect(response.ok, `${method} ${path} answered ${response.status}: ${text.slice(0, 200)}`);
  return { response, json: () => JSON.parse(text), text };
}
async function signIn(role) {
  const email = `${role}@darkstore.test`;
  const { response } = await call('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  const cookies = response.headers.getSetCookie();
  if (origin.startsWith('https:')) {
    expect(
      cookies.every((cookie) => /; *secure/i.test(cookie)),
      'A session cookie is not Secure',
    );
  }
  return cookies.map((cookie) => cookie.split(';')[0]).join('; ');
}

await check('the web app answers', async () => {
  const { text } = await call('/login');
  expect(text.includes('DarkStore OS'), 'This is not DarkStore OS');
});
await check('the API reaches Postgres and Redis', async () => {
  const health = (await call('/health/ready')).json();
  expect(health.postgres === 'up' && health.redis === 'up', JSON.stringify(health));
});
await check('metrics are not public', async () => {
  const response = await fetch(`${origin}/metrics`);
  expect(response.status === 404, `/metrics answered ${response.status}`);
});

const customer = await check('a customer signs in', () => signIn('customer'));
/** Speaks just enough Socket.IO to join and listen. */
const events = [];
const socket = await check('a live connection opens', async () => {
  const address = `${origin.replace(/^http/, 'ws')}/api/socket?EIO=4&transport=websocket`;
  const opened = new WebSocket(address, { headers: { origin, cookie: customer } });
  let isJoined = false;
  let problem;
  opened.addEventListener('open', () => opened.send('40'));
  opened.addEventListener('error', (event) => (problem = event.message ?? 'refused'));
  opened.addEventListener('message', ({ data }) => {
    if (data === '2') opened.send('3');
    else if (data.startsWith('40')) isJoined = true;
    else if (data.startsWith('42')) events.push(JSON.parse(data.slice(2)));
    else if (data.startsWith('44')) problem = data;
  });
  await until('the connection', () => {
    expect(!problem, `The live connection failed: ${problem}`);
    return isJoined;
  });
  return opened;
});

const orderId = await check('the customer orders and pays', async () => {
  const { products } = (await call('/api/catalog/products?q=milk')).json();
  const product = products.find((candidate) => candidate.maxQty > 0);
  expect(product, 'All the milk is sold out');
  await call(`/api/cart/items/${product.id}`, {
    method: 'PUT',
    cookie: customer,
    body: { qty: 1 },
  });
  const cart = (await call('/api/cart', { cookie: customer })).json();
  const address = {
    name: 'Smoke test',
    phone: '9876543210',
    line1: 'Not a real delivery',
    pincode: '560038',
  };
  const order = (
    await call('/api/checkout', {
      method: 'POST',
      cookie: customer,
      headers: { 'idempotency-key': randomUUID() },
      body: { address, expectedTotalPaise: cart.totalPaise },
    })
  ).json();
  const { proof } = (
    await call(`/api/mock-gateway/orders/${order.orderId}/pay`, {
      method: 'POST',
      cookie: customer,
      body: { outcome: 'success' },
    })
  ).json();
  await call(`/api/orders/${order.orderId}/payment/confirm`, {
    method: 'POST',
    cookie: customer,
    body: proof,
  });
  return order.orderId;
});
await check('the worker announces it live', () =>
  until('news of the order', () => events.some((event) => JSON.stringify(event).includes(orderId))),
);
socket.close();

const manager = await check('a manager signs in', () => signIn('manager'));
await check('the manager sees the order and a forecast', async () => {
  const overview = (await call('/api/manager/overview', { cookie: manager })).json();
  expect(
    overview.orders.some((order) => order.id === orderId),
    'The order is not on the board',
  );
  const plan = (await call('/api/manager/restock', { cookie: manager })).json();
  expect(plan.forecast.hourlyUnits.length === 24, 'The forecast is not for a day');
});
await check('a rush hour starts and is picked', async () => {
  await call('/api/manager/rush-hour', { method: 'POST', cookie: manager });
  await until('a simulated picker', async () => {
    const { trips } = (await call('/api/manager/overview', { cookie: manager })).json();
    return trips.some((trip) => trip.pickerName.endsWith('(simulated)'));
  });
  await call('/api/manager/rush-hour/stop', { method: 'POST', cookie: manager });
});
console.log(`\n${origin} works.`);
