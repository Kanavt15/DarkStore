# DarkStore OS

An operations platform for a 10-minute grocery store: ordering, picking and store
management. It is a portfolio project, built in five phases with an emphasis on
correctness under load.

The design is in [docs/architecture.md](docs/architecture.md).

## Run it locally

You need Node.js 24, pnpm 11 and Docker.

```sh
pnpm bootstrap   # creates .env, starts Postgres and Redis, migrates, loads demo data
```

Postgres is published on port 5433 and Redis on 6380, so they do not clash with copies
you already run.
