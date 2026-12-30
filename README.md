# DarkStore OS

An operations platform for a 10-minute grocery store. Customers order, pickers collect the
items along an optimized route, and a manager watches the floor live. It is a portfolio
project, and its emphasis is on staying correct when many people buy the same thing at once.

![The manager's page during a simulated rush hour](docs/images/manager.png)

| Customer                                                   | Picker                                                                      | Manager                                                                  |
| ---------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| ![An order being followed](docs/images/order.png)          | ![A picking trip](docs/images/picker.png)                                   | ![Suggested restock quantities](docs/images/restock.png)                 |
| Browses, pays, and follows the order while it is prepared. | Gets one route for up to three orders, and a new one if an order drops out. | Sees orders, pickers and stock, and what to bring in before it runs out. |

## Run it locally

You need Node.js 24, pnpm 11 and Docker.

```sh
pnpm bootstrap   # .env, dependencies, Postgres and Redis, migrations, demo data
pnpm dev         # http://localhost:3000
```

Sign in with the `DEMO_PASSWORD` from `.env` (`darkstore-demo` unless you change it):

| Account                   | Lands on  |
| ------------------------- | --------- |
| `customer@darkstore.test` | `/shop`   |
| `picker@darkstore.test`   | `/pick`   |
| `manager@darkstore.test`  | `/manage` |

**For a quick look,** sign in as the manager and press "Simulate rush hour". For two minutes,
simulated customers order and simulated pickers collect, through the same code as everybody
else. Then open "Restock" to see what the store should bring in.

**To follow one order from all sides,** sign in as the customer in one browser, and as the
picker and the manager in private windows. Pay for an order, pick it at `/pick`, and watch the
customer's page change by itself. Once packed, it is delivered after about a minute. With two
or three small orders waiting, the picker is offered them as one trip.

Postgres is published on port 5433 and Redis on 6380, so they do not clash with copies you
already run. `pnpm bootstrap` is safe to run again: it keeps your `.env` and stock. Run it after
pulling changes too, because they may bring new migrations.

To put it on a server, follow [docs/deployment.md](docs/deployment.md). Every setting is
explained in [.env.example](.env.example).

## How it works

```mermaid
flowchart TB
  browser["Browser: customer, picker, manager"]
  subgraph origin["One HTTPS address (Caddy)"]
    web["Web app<br/>Next.js"]
    api["API<br/>Express, Socket.IO"]
  end
  worker["Worker<br/>outbox relay, event consumers, expiry,<br/>refunds, delivery, rush hour"]
  postgres[("PostgreSQL<br/>orders, stock, payments, outbox")]
  redis[("Redis<br/>event queue, socket messages, rate limits")]
  payments["Payments<br/>mock or Razorpay test mode"]
  forecast["StockSense, to be connected later<br/>falls back to a moving average"]

  browser -- pages --> web
  browser -- "requests, WebSocket" --> api
  api -- "one transaction:<br/>change and event" --> postgres
  postgres -- "unsent events" --> worker
  worker -- "event queue,<br/>order X changed" --> redis
  redis -- "to every API process" --> api
  api --> payments
  worker -- refunds --> payments
  api -. "hourly demand" .-> forecast
```

A checkout reserves stock in one database transaction, which locks the rows it needs in a
fixed order. The same transaction saves an event about it, so a crash can delay the news of an
order but not lose it. [docs/architecture.md](docs/architecture.md) explains the whole design.

### What must always hold

| Guarantee                                                          | Tested by                                                                                                        |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| 200 people buying the last 20 units get exactly 20 reservations    | [checkout.test.ts](apps/api/test/checkout.test.ts), and [k6](#under-load) over HTTPS                             |
| The same checkout sent 10 times makes one order and one payment    | [checkout.test.ts](apps/api/test/checkout.test.ts)                                                               |
| A payment webhook delivered twice changes nothing the second time  | [payments.test.ts](apps/api/test/payments.test.ts)                                                               |
| A crash between saving an order and announcing it loses no event   | [worker-crash.test.ts](apps/api/test/worker-crash.test.ts), which kills the real process                         |
| Customers cannot read each other's orders, by request or by socket | [orders-access.test.ts](apps/api/test/orders-access.test.ts), [realtime.test.ts](apps/api/test/realtime.test.ts) |

### Key trade-offs

- **Row locks instead of counters in Redis.** Stock lives only in Postgres, so it cannot
  disagree with the orders. The price is that buyers of one product queue for it.
- **An outbox instead of publishing directly.** News arrives a fraction of a second later, and
  sometimes twice, so every consumer has to cope with repeats. In return, none is lost.
- **Socket messages carry no data.** They say which order changed, and the page asks the API.
  That is one more request, but access rules exist in one place and a missed message is
  harmless.
- **Sweeps over rows instead of timers.** Expiry, refunds and deliveries are found by looking
  for rows that are due. They run up to two seconds late, and survive any restart.
- **A good route instead of the best one.** The time an exact answer takes explodes with the
  number of stops. This one is [close to the shortest possible](#picking-routes).
- **One server instead of a cluster.** It is cheap and easy to understand. More API processes
  can share the load, but the server itself remains a single point of failure.

## Under load

Measured with k6 on 30 December 2026 on a desktop with an Intel Core i5-14400F and 32 GB of
memory, running the production containers behind HTTPS. **k6, the store and its databases shared
that one machine,** so there was no real network in between. A server of another size will give
other numbers.

**200 customers buy the last 20 units at once.** Exactly 20 got a reservation and 180 were told
that it is sold out. The database agreed: 20 units reserved, 20 orders. Half of the answers took
up to 550 ms and the slowest 724 ms, because all 200 queue for the same row.

**Complete orders,** each of them 7 requests from browsing to paid, for 20 seconds per row:

| API processes | New orders per second | Paid           | Checkout, median | Checkout, 95% within | Whole order, 95% within |
| ------------- | --------------------- | -------------- | ---------------- | -------------------- | ----------------------- |
| 1             | 25                    | 501 of 501     | 14 ms            | 17 ms                | 46 ms                   |
| 1             | 50                    | 1,000 of 1,000 | 16 ms            | 20 ms                | 52 ms                   |
| 1             | 75                    | 1,501 of 1,501 | 20 ms            | 27 ms                | 69 ms                   |
| 1             | 100                   | 1,913 of 2,001 | 572 ms           | 765 ms               | 3,108 ms                |
| 2             | 100                   | 2,001 of 2,001 | 22 ms            | 265 ms               | 618 ms                  |
| 2             | 150                   | 2,925 of 3,001 | 366 ms           | 1,157 ms             | 3,231 ms                |

None of the 68,887 requests failed. The orders missing in two rows never began: k6 could not
start new customers fast enough while the earlier ones were still waiting. So one API process
keeps up with 75 orders a second, but not with 100. It then uses a whole processor core, and a
second process helps. Two keep up with 100, though with a longer tail, and not with 150.

**1,000 open live connections.** All of them joined and none was lost. Each customer placed one
order within half a minute, and all 1,000 heard that theirs was paid: half within 159 ms and the
slowest after 291 ms.

**The books afterwards.** With 11,042 paid orders, stock matched its ledger for every product,
each order had exactly one payment, every event had been sent, and the demand figures for the
forecast matched the units sold.

All figures are in [results.json](tests/load/results.json).

## Picking routes

Pickers get an optimized route, and small orders are picked together. This is what that
saves on the demo store's floor, as an average of 1,000 random orders for each row:

| Products in the order | In cart order | Optimized route | Shorter by | Shortest possible |
| --------------------- | ------------- | --------------- | ---------- | ----------------- |
| 2                     | 48 m          | 48 m            | 0%         | 48 m              |
| 4                     | 74 m          | 61 m            | 17%        | 61 m              |
| 6                     | 99 m          | 71 m            | 28%        | 71 m              |
| 8                     | 125 m         | 79 m            | 37%        | 79 m              |
| 10                    | 149 m         | 86 m            | 42%        | 85 m              |

| Orders of 3 products | One trip each | One trip together | Shorter by |
| -------------------- | ------------- | ----------------- | ---------- |
| 2                    | 111 m         | 71 m              | 36%        |
| 3                    | 166 m         | 82 m              | 50%        |

These are calculated distances and not measured walks. They assume that a grid cell is one
metre wide and that every shelf is equally likely to be needed. The route is a good one, not
always the shortest: with 10 products, it was the shortest possible for 81% of the orders.
`pnpm --filter @darkstore/routing compare` calculates the tables again.

## Payments

The default is a mock provider: paying opens a small window where you approve or decline.
No account is needed and no money moves.

To use Razorpay instead, set `PAYMENT_PROVIDER=razorpay` and the three `RAZORPAY_` values in
`.env`, using keys from the dashboard's Test Mode. Live keys are refused at startup. For
webhooks, point Razorpay at `/api/webhooks/razorpay` with the events `payment.captured`,
`payment.failed`, `refund.processed` and `refund.failed`. Without a public address they
cannot reach your machine; payments are then confirmed through the browser, and the worker
asks Razorpay about refunds.

The Razorpay client is tested against a local stand-in written from their documentation. It
has not been run against the real service yet.

## Test it

```sh
pnpm check       # formatting, lint, types, unit and integration tests
pnpm test:e2e    # browser tests; first run: pnpm --filter @darkstore/e2e exec playwright install chromium
pnpm test:load   # the numbers under "Under load"; five minutes with nothing else running
```

Integration tests use real Postgres and Redis from Docker. Each test file gets its own
copy of a migrated database and its own Redis prefix, and development data is never touched.
One of them starts the real worker process and kills it three times while orders are being
paid, then checks that every event arrived and none was counted twice.

CI runs the first two on every push. It also builds the production images, starts them, and
buys something over HTTPS.

## Known limitations

- **Simulated:** deliveries, and where pickers are between two shelves. The two weeks of sales
  that the first forecasts are made from are made up, and the page says so. Product names are
  generic and prices are illustrative.
- **Not tried against the real thing:** Razorpay and StockSense were tested with stand-ins
  written from Razorpay's documentation and [our own contract](docs/architecture.md#the-stocksense-contract).
  The deployment ran on one machine with a local certificate, not on a public server.
- **Forecasts are simple.** The moving average knows the time of day but not weekdays, holidays
  or trends. Its accuracy has not been measured, because there are no real sales to compare with.
- **Pickers** have to hand an order back themselves. If one simply leaves, the manager can only
  cancel the order, not give it to somebody else.
- **Managers** see at most 200 open orders at once. They can count a shelf only after a picker
  found something missing there.
- **Cancelled orders** go back on sale at once, also while their items are still in a bag. The
  next picker may be sent to a shelf that is not refilled yet.
- **Operations:** request IDs are not carried into the worker's logs. The limit on live
  connections is per user and API process, so it does not stop somebody with many accounts.

## Where things are

| Path                 | What it holds                                                  |
| -------------------- | -------------------------------------------------------------- |
| `apps/api`           | Express API, Socket.IO server and worker                       |
| `apps/web`           | Next.js app for all three roles                                |
| `packages/contracts` | Schemas and types shared by the API and the web app            |
| `packages/db`        | Drizzle schema, migrations, demo data, test database helper    |
| `packages/routing`   | Walking distances, route optimization and batching             |
| `tests/e2e`          | Playwright tests, run on desktop and phone sizes               |
| `tests/load`         | k6 tests against the production containers, and their results  |
| `compose.prod.yml`   | The production setup, with `Dockerfile` and `deploy/Caddyfile` |
