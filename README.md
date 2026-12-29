# DarkStore OS

An operations platform for a 10-minute grocery store: ordering, picking and store
management. It is a portfolio project, built in five phases, with the emphasis on
correctness under load.

The design is in [docs/architecture.md](docs/architecture.md).

## Status

| Phase | Scope                                                   | State |
| ----- | ------------------------------------------------------- | ----- |
| 1     | Setup, database schema, demo data, sign-in, roles       | Built |
| 2     | Catalogue, cart, stock reservation, checkout, payments  | Next  |
| 3     | Order states, outbox, live updates, picker app          | —     |
| 4     | Route optimization, batching, manager dashboard, 3D map | —     |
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

## Test it

```sh
pnpm check       # formatting, lint, types, unit and integration tests
pnpm test:e2e    # browser tests; first run: pnpm --filter @darkstore/e2e exec playwright install chromium
```

Integration tests use real Postgres and Redis from Docker. Each test file gets its own
copy of a migrated database, and the development database is never touched.

## Where things are

| Path                 | What it holds                                               |
| -------------------- | ----------------------------------------------------------- |
| `apps/api`           | Express API                                                 |
| `apps/web`           | Next.js app for all three roles                             |
| `packages/contracts` | Schemas and types shared by the API and the web app         |
| `packages/db`        | Drizzle schema, migrations, demo data, test database helper |
| `tests/e2e`          | Playwright tests, run on desktop and phone sizes            |
