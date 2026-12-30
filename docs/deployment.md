# Deployment

This puts the whole platform on one server: Caddy, the web app, the API, the worker, Postgres
and Redis, each in a container, described by [`compose.prod.yml`](../compose.prod.yml).

```
Internet ──443──► Caddy ──► web      pages
                    └─────► api      /api, /health, and the WebSocket at /api/socket
                             │
                 worker ─────┼────► Postgres, Redis     (not reachable from outside)
```

Any host works that runs containers all the time and lets a WebSocket stay open: a virtual
machine from any provider, or a server at home with ports forwarded. Platforms that only run
code while a request is being answered do not fit, because live updates need an open
connection and the worker never stops.

> **What has been tried:** everything below except the domain, on one machine with
> `SITE_ADDRESS=localhost` and a certificate that Caddy made itself. CI repeats the installation
> and the smoke test on every push. It has not run on a public server yet.

## What you need

- A Linux server with [Docker Engine and Compose](https://docs.docker.com/engine/install/)
  (tried with Compose 5.8), and Git. The six containers together used about 500 MB of memory
  during the load test. Building the images takes more; if a small server runs out, add swap.
- A domain or subdomain with an A record that points at the server.
- Ports 80 and 443 open. Caddy uses both to get its certificate and renews it by itself.

## Install

```sh
git clone https://github.com/Kanavt15/DarkStore.git && cd DarkStore
cp .env.production.example .env.production && chmod 600 .env.production
```

Fill in `.env.production`. Three values have to be secret, and `openssl rand -hex 32` makes a
good one: `POSTGRES_PASSWORD`, `JWT_SECRET` and `DEMO_PASSWORD`. The Postgres password is only
read the first time the database starts, so changing it later means changing it in Postgres too.

The commands below are long, so give them a short name first:

```sh
alias store='docker compose -f compose.prod.yml --env-file .env.production'

store up -d --build --wait      # builds, migrates the database, waits until all is healthy
store run --rm seed             # demo store, products and accounts; safe to repeat
```

Then check it from your own computer. This signs in, buys something with the mock payment,
waits for the live update, and starts a rush hour:

```sh
DEMO_PASSWORD=… node scripts/smoke.mjs https://store.example.com
```

## Before you share the address

- **Mock payments let anybody approve their own.** That is fine for a demo, and the only other
  choice is Razorpay's Test Mode. No real money can be taken: live keys are refused at startup.
- `SHOW_DEMO_ACCOUNTS=true` lists the demo accounts on the sign-in page. They share one
  password, and one of them is a manager who can cancel orders and add stock.
- For Razorpay, point its webhook at `https://store.example.com/api/webhooks/razorpay`. The
  [README](../README.md#payments) lists the events and the settings.

## Update

```sh
git pull
store up -d --build --wait
```

The new version is built while the old one serves. Then the API and the worker stop, the
migrations run, and the new version starts. Caddy holds requests back in the meantime, and open
pages reconnect by themselves. In a trial with 20 orders a second coming in, three updates in a
row failed none of 6,629 requests, and the slowest took 5.4 seconds.

Caddy gives up after 15 seconds, so visitors see errors during a migration that takes longer.

To go back, check out the earlier commit and run the same command. That does not undo
migrations, so make a backup before an update that has any.

## Back up and restore

Everything that matters is in Postgres. Redis holds events on their way to the consumers.

```sh
store exec -T postgres pg_dump -U darkstore -Fc darkstore > darkstore-$(date +%F).dump
```

Run it every night with cron and copy the file to another machine. To restore:

```sh
store stop api worker
store exec -T postgres pg_restore -U darkstore -d postgres --clean --if-exists --create < darkstore-2026-12-30.dump
store up -d --wait
```

## Watch it

`https://store.example.com/health/ready` answers 200 when the API can reach its database. Point
an uptime monitor at it.

The API and the worker offer [Prometheus metrics](architecture.md#watching-it-run) inside the
Compose network only. To collect them, run Prometheus in the same network
(`darkstore-prod_default`) with:

```yaml
scrape_configs:
  - job_name: darkstore
    dns_sd_configs:
      - names: [api]
        type: A
        port: 4001
      - names: [worker]
        type: A
        port: 4002
```

Worth an alert: `outbox_oldest_event_seconds` above 60, `postgres_connections{state="waiting"}`
above 0 for minutes, and any increase in `events_handled_total{result="failed"}` or in
`sweep_duration_seconds_count{result="failed"}`.

`store logs -f api worker` shows the logs. Docker keeps the last 50 MB of each container.

## Grow

One API process uses one processor core. To share the load between two, set `API_CONTAINERS=2` in
`.env.production` and run `store up -d --wait`. Caddy finds the new one within seconds. Live updates
reach every page, whichever process it is connected to, because they travel through Redis. The
[README](../README.md#under-load) shows what a second process gained.

After that, the next step is a database server of its own. Set `DATABASE_URL` in
`compose.prod.yml` to it.

## Known limits

- One server means that when it is down, the store is down.
- Sign-in and checkout are limited per address and per customer. Docker can hide the addresses
  of IPv6 visitors behind its own, which would make them share one limit. Leave out the AAAA
  record, or turn on IPv6 for the Docker network.
