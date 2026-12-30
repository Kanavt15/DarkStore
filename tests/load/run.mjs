// Starts the production stack in a Compose project of its own, puts load on it with k6, checks
// the books in the database afterwards, and removes everything again.
//   pnpm test:load     about five minutes; writes tests/load/results.json
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

/** Orders per second, with one API container and then with two. */
const RATES = { 1: [25, 50, 75, 100], 2: [100, 150] };
const SECONDS = 20;
const WARM_UP = { rate: 20, seconds: 10 };
const SOCKETS = 1_000;
const BUYERS = 200;
const PLENTY = 1_000_000;

const root = fileURLToPath(new URL('../..', import.meta.url));
const secret = randomBytes(32).toString('hex');
const env = {
  ...process.env,
  COMPOSE_PROJECT_NAME: 'darkstore-load',
  // Compose would otherwise read the development .env.
  COMPOSE_DISABLE_ENV_FILE: 'true',
  SITE_ADDRESS: 'localhost',
  WEB_ORIGIN: 'https://localhost',
  JWT_SECRET: secret,
  POSTGRES_PASSWORD: randomBytes(16).toString('hex'),
  DEMO_PASSWORD: randomBytes(16).toString('hex'),
  API_CONTAINERS: '1',
  PAYMENT_PROVIDER: 'mock',
  STOCKSENSE_URL: '',
  LOG_LEVEL: 'info',
};

function docker(args, { input, isQuiet = true, mayFail = false } = {}) {
  const result = spawnSync('docker', args, {
    cwd: root,
    env,
    input,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['pipe', 'pipe', isQuiet ? 'pipe' : 'inherit'],
  });
  if (result.status !== 0 && !mayFail) {
    throw new Error(`docker ${args.join(' ')}\n${result.stdout}\n${result.stderr ?? ''}`);
  }
  return result.stdout;
}
const compose = (args, options) =>
  docker(['compose', '-f', 'compose.prod.yml', '-f', 'tests/load/compose.yml', ...args], options);
const sql = (query) =>
  compose(
    [
      ...['exec', '-T', 'postgres', 'psql', '-U', 'darkstore', '-d', 'darkstore'],
      ...['-v', 'ON_ERROR_STOP=1', '-qAt'],
    ],
    { input: query },
  ).trim();

function k6(script, variables = {}) {
  const settings = { ORIGIN: 'https://localhost', JWT_SECRET: secret, ...variables };
  const output = compose(
    [
      ...['run', '--rm', '-T'],
      ...Object.entries(settings).flatMap(([name, value]) => ['-e', `${name}=${value}`]),
      ...['k6', 'run', '--quiet', `/load/${script}`],
    ],
    // A missed threshold is a result, and is reported with the others.
    { mayFail: true, isQuiet: true },
  );
  const summary = /^SUMMARY (.*)$/m.exec(output)?.[1];
  if (!summary) throw new Error(`k6 gave no results for ${script}:\n${output.slice(-3_000)}`);
  return JSON.parse(summary);
}

/** Seconds of processor time each container has used so far. */
function cpuSeconds() {
  const used = {};
  for (const service of ['api', 'worker', 'postgres', 'redis', 'caddy']) {
    const containers = compose(['ps', '-q', service]).trim().split('\n');
    used[service] = containers.reduce((total, id) => {
      const stat = docker(['exec', id, 'cat', '/sys/fs/cgroup/cpu.stat']);
      return total + Number(/usage_usec (\d+)/.exec(stat)[1]) / 1e6;
    }, 0);
  }
  return used;
}

const setStock = (units, where = 'true') =>
  sql(`
    WITH changed AS (
      SELECT store_id, product_id, ${units} - on_hand AS delta FROM inventory
      WHERE ${where} AND on_hand <> ${units}
    ), booked AS (
      INSERT INTO stock_movements (store_id, product_id, delta_on_hand, delta_reserved, reason)
      SELECT store_id, product_id, delta, 0, 'ADJUSTMENT' FROM changed
    )
    UPDATE inventory SET on_hand = ${units} WHERE ${where}`);

const round = (value) => Math.round(value * 10) / 10;
const times = ({ values }) => ({
  p50: round(values['p(50)']),
  p95: round(values['p(95)']),
  p99: round(values['p(99)']),
  max: round(values.max),
});

function contention() {
  const product = sql('SELECT product_id FROM inventory ORDER BY product_id LIMIT 1');
  setStock(20, `product_id = '${product}'`);
  const metrics = k6('contention.js', { CONTESTED_PRODUCT: product });
  const [onHand, reserved, held, orders] = sql(`
    SELECT on_hand, reserved,
      (SELECT coalesce(sum(qty), 0) FROM reservations r
        WHERE r.product_id = i.product_id AND r.status = 'HELD'),
      (SELECT count(*) FROM order_items o WHERE o.product_id = i.product_id)
    FROM inventory i WHERE product_id = '${product}'`)
    .split('|')
    .map(Number);
  return {
    buyers: BUYERS,
    units: 20,
    ordersReserved: metrics.orders_reserved?.values.count ?? 0,
    ordersSoldOut: metrics.orders_sold_out?.values.count ?? 0,
    inDatabase: { onHand, reserved, held, orders },
    checkoutMs: times(metrics['http_req_duration{name:checkout}']),
  };
}

let nextCustomer = BUYERS + SOCKETS + 1;
function orders(rate, seconds) {
  const before = cpuSeconds();
  const metrics = k6('orders.js', { RATE: rate, SECONDS: seconds, FIRST_CUSTOMER: nextCustomer });
  const after = cpuSeconds();
  const running = compose(['ps', '-q', 'api']).trim().split('\n').length;
  if (running !== Number(env.API_CONTAINERS))
    throw new Error(`${running} API containers are running`);
  nextCustomer += rate * seconds + rate;
  const completed = metrics.orders_completed?.values.count ?? 0;
  return {
    ordersPerSecondOffered: rate,
    seconds,
    ordersCompleted: completed,
    ordersNotStarted: metrics.dropped_iterations?.values.count ?? 0,
    requests: metrics.http_reqs.values.count,
    failedRequests: metrics.http_req_failed.values.passes,
    anyRequestMs: times(metrics.http_req_duration),
    checkoutMs: times(metrics['http_req_duration{name:checkout}']),
    wholeOrderMs: times(metrics.whole_order),
    // Per order, because this does not depend on how long k6 took to start and stop.
    cpuMsPerOrder: Object.fromEntries(
      Object.keys(after).map((service) => [
        service,
        round(((after[service] - before[service]) * 1000) / completed),
      ]),
    ),
  };
}

function live() {
  const metrics = k6('live.js', { SOCKETS });
  return {
    sockets: SOCKETS,
    joined: metrics.sockets_joined?.values.count ?? 0,
    lost: metrics.sockets_lost?.values.count ?? 0,
    ordersPaid: SOCKETS,
    ordersHeard: metrics.orders_heard?.values.count ?? 0,
    newsAfterPaymentMs: times(metrics.news_delay),
  };
}

/** Each of these has to be zero. */
async function checkBooks() {
  for (let i = 0; i < 60; i++) {
    if (sql('SELECT count(*) FROM outbox WHERE published_at IS NULL') === '0') break;
    await sleep(500);
  }
  await sleep(2_000);
  const zero = {
    productsWhoseStockDisagreesWithTheLedger: `
      SELECT count(*) FROM inventory i JOIN (
        SELECT product_id, sum(delta_on_hand) AS on_hand, sum(delta_reserved) AS reserved
        FROM stock_movements GROUP BY product_id
      ) l USING (product_id) WHERE i.on_hand <> l.on_hand OR i.reserved <> l.reserved`,
    productsReservedBeyondTheirStock: 'SELECT count(*) FROM inventory WHERE reserved > on_hand',
    paidOrdersWithoutExactlyOnePayment: `
      SELECT count(*) FROM orders o WHERE o.status = 'PAID' AND (
        SELECT count(*) FROM payments p WHERE p.order_id = o.id AND p.status = 'CAPTURED') <> 1`,
    eventsNeverSent: 'SELECT count(*) FROM outbox WHERE published_at IS NULL',
    unitsSoldButNotInTheDemandFigures: `
      SELECT (SELECT coalesce(sum(qty), 0) FROM order_items JOIN orders o ON o.id = order_id
          WHERE o.status = 'PAID')
        - (SELECT coalesce(sum(units), 0) FROM hourly_demand WHERE source = 'ORDERS')`,
  };
  const found = Object.fromEntries(
    Object.entries(zero).map(([name, query]) => [name, Number(sql(query))]),
  );
  const paidOrders = Number(sql("SELECT count(*) FROM orders WHERE status = 'PAID'"));
  return { paidOrders, ...found };
}

const say = (title, result) => console.log(`\n${title}\n${JSON.stringify(result, null, 2)}`);

console.log('Building and starting the production stack. The first time takes a few minutes.');
try {
  compose(['up', '-d', '--build', '--wait'], { isQuiet: true });
  compose(['run', '--rm', '-T', 'seed']);
  const [processors, memory, version] = docker([
    ...['info', '--format', '{{.NCPU}}|{{.MemTotal}}|{{.ServerVersion}}'],
  ])
    .trim()
    .split('|');
  const gigabytes = (bytes) => `${Math.round(Number(bytes) / 2 ** 30)} GB`;

  const total = BUYERS + SOCKETS + 50_000;
  sql(`
    INSERT INTO users (id, email, name, role, password_hash)
    SELECT ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
      'load-' || n || '@load.invalid', 'Load test', 'CUSTOMER', 'nobody can sign in with this'
    FROM generate_series(1, ${total}) n`);

  const results = {
    ranAt: new Date().toISOString(),
    machine: {
      processor: cpus()[0].model.trim(),
      memory: gigabytes(totalmem()),
      docker: `${version}, with ${processors} processors and ${gigabytes(memory)}`,
      note: 'k6, the store and its databases shared this one machine',
    },
    contention: contention(),
    orders: [],
  };
  say('200 customers, 20 units', results.contention);

  setStock(PLENTY);
  orders(WARM_UP.rate, WARM_UP.seconds);
  for (const [apiContainers, rates] of Object.entries(RATES)) {
    env.API_CONTAINERS = apiContainers;
    compose(['up', '-d', '--wait']);
    // Until Caddy has noticed.
    await sleep(5_000);
    for (const rate of rates) {
      results.orders.push({ apiContainers: Number(apiContainers), ...orders(rate, SECONDS) });
      say(`${rate} orders per second`, results.orders.at(-1));
    }
  }
  // Still two API containers, so half the news has to reach a socket held by the other one.
  results.live = live();
  say('Live connections', results.live);
  results.books = await checkBooks();
  say('The books afterwards', results.books);
  writeFileSync(
    fileURLToPath(new URL('results.json', import.meta.url)),
    `${JSON.stringify(results, null, 2)}\n`,
  );
} finally {
  compose(['--profile', 'load', '--profile', 'seed', 'down', '--volumes'], { mayFail: true });
}
