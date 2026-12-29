# DarkStore OS

An operations platform for a 10-minute grocery store: ordering, picking and store
management. It is a portfolio project, built in five phases, with the emphasis on
correctness under load.

The design is in [docs/architecture.md](docs/architecture.md).

## Status

| Phase | Scope                                                   | State |
| ----- | ------------------------------------------------------- | ----- |
| 1     | Setup, database schema, demo data, sign-in, roles       | Built |
| 2     | Catalogue, cart, stock reservation, checkout, payments  | Built |
| 3     | Order states, outbox, live updates, picker app          | Built |
| 4     | Route optimization, batching, manager dashboard, 3D map | Next  |
| 5     | Demand forecasts, observability, load tests, deployment | —     |

## Run it locally

You need Node.js 24, pnpm 11 and Docker.

```sh
pnpm bootstrap   # .env, dependencies, Postgres and Redis, migrations, demo data
pnpm dev         # http://localhost:3000
```

Postgres is published on port 5433 and Redis on 6380, so they do not clash with copies
you already run. `pnpm bootstrap` is safe to run again: it keeps your `.env` and stock.

Sign in with the `DEMO_PASSWORD` from `.env` (`darkstore-demo` unless you change it):

| Account                   | Lands on  |
| ------------------------- | --------- |
| `customer@darkstore.test` | `/shop`   |
| `picker@darkstore.test`   | `/pick`   |
| `manager@darkstore.test`  | `/manage` |

Product names are generic and prices are illustrative.

`pnpm dev` runs three processes: the web app, the API, and a worker that sends out events,
expires unpaid orders, sends refunds and simulates delivery.

To follow one order from both sides, sign in as the customer in one browser and as the
picker in another (or a private window). Pay for an order, pick it at `/pick`, and watch the
customer's page change by itself. Once packed, it is delivered after about a minute;
`DISPATCH_AFTER_SECONDS` and `DELIVER_AFTER_SECONDS` in `.env` control that.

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
```

Integration tests use real Postgres and Redis from Docker. Each test file gets its own
copy of a migrated database and its own Redis prefix, and development data is never touched.
One of them starts the real worker process and kills it three times while orders are being
paid, then checks that every event arrived and none was counted twice.

## Where things are

| Path                 | What it holds                                               |
| -------------------- | ----------------------------------------------------------- |
| `apps/api`           | Express API, Socket.IO server and worker                    |
| `apps/web`           | Next.js app for all three roles                             |
| `packages/contracts` | Schemas and types shared by the API and the web app         |
| `packages/db`        | Drizzle schema, migrations, demo data, test database helper |
| `tests/e2e`          | Playwright tests, run on desktop and phone sizes            |
