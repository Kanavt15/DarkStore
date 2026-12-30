# Architecture

DarkStore OS runs a single 10-minute grocery store: customers order, pickers collect
the items, and a manager watches the floor. This document is the design the code
follows. The [README](../README.md) says what the platform does, how fast it is, and what is
missing. [Deployment](deployment.md) has its own guide.

## Processes

```
 Browser: customer / picker / manager
      │ HTTPS, httpOnly cookies        │ WebSocket
      ▼                                ▼
 ┌─────────────── one origin (Caddy in production) ──────────┐
 │  web: Next.js            api: Express + Socket.IO         │
 └────────────────────────────┬───────────────────▲──────────┘
                              │ transactions      │ "order X changed, v7"
                              ▼                   │
                         PostgreSQL            Redis: BullMQ, socket
                     (source of truth)         fan-out, rate limits
                              ▲                   ▲
                              └── worker process ─┘
                    outbox relay · event consumers · sweeps
                    (expiry, delivery simulation, refund retry,
                    rush hour, tidying up)

 Payments: PaymentProvider → Mock | Razorpay test mode
 Forecast: ForecastProvider → StockSense, falls back to MovingAverage
```

- The API and worker are one codebase with two entry points. They share domain logic
  but run and crash separately.
- Postgres holds all the truth. Expiry, delivery and refund retries are sweeps over
  database rows. While Redis is away, events wait in Postgres and pages poll instead.
- Socket messages say what changed: an order's ID, version and status. Clients refetch from
  the API, so a missed or repeated message is harmless.

## Checkout

1. One transaction locks the customer's row, so repeats of a request wait for the first
   and two tabs cannot order the same cart twice. If the idempotency key is already known,
   it returns the order made the first time.
2. It prices the cart from the database, then inserts the order, items, payment row and
   idempotency key.
3. Last, it locks the inventory rows in `product_id` order, checks them and reserves the
   stock. Popular products are where customers queue, so that lock is held briefly.
4. The payment provider is called after commit. A short lease on the payment row stops
   parallel retries from creating two provider orders.

Every flow takes locks in the same order: customer, order, pick batch, payment, then
inventory by product. That is what rules out deadlocks.

## Payment webhooks

1. Verify the HMAC signature on the raw body, then the amount and currency.
2. Insert the provider's event ID and apply the change in one transaction. A duplicate
   hits the unique constraint and does nothing.
3. Payment status only moves forward, so a late `failed` cannot undo `captured`.
4. Applying an event is itself repeatable, because resending one by hand gives it a new ID.

If money arrives after the reservation expired, the order takes the stock again if it
can, and is refunded if it cannot.

The browser also brings back signed proof of payment, which goes through the same code.
Whichever arrives first wins and the other changes nothing.

Refunds are rows that a worker sends. Taking one pushes its next attempt into the future,
which keeps other workers off it and spaces out retries. The refund's own ID is the
provider's idempotency key, so a retry after a lost reply cannot pay twice. A full refund
covers only what no earlier refund already does, sent or not.

## Outbox

The relay picks up unpublished rows with `FOR UPDATE SKIP LOCKED`, adds them to a BullMQ
queue, then marks them published, four times a second. A crash in between causes a repeat,
never a loss. If a worker dies while handling an event, another takes it over within about
eight seconds.

| Consumer   | What it does                            | Why a repeat is harmless                                             |
| ---------- | --------------------------------------- | -------------------------------------------------------------------- |
| `demand`   | Adds paid units to `hourly_demand`      | The event ID is saved in the same transaction as the count           |
| `realtime` | Tells open pages that something changed | It carries no data to apply; pages ask the API once more than needed |

Most events are about an order. Two are about the whole store: units arrived or were counted,
and a cancelled order's items are back on their shelves.

Redis writes each queued event to disk before confirming it (`appendfsync always`). With the
default of once a second, a power cut could lose events already marked as published.

## Live updates

- The browser connects to `/api/socket` on the same origin as everything else, so it sends
  the same cookie. Only the listed origins may connect.
- **Clients cannot ask for a room.** The server puts each socket into rooms from the
  signed-in user, and nothing listens for messages from clients. The rooms are defined next
  to `canViewOrder`, and a test checks that both give the same answer for every kind of user.
- Pickers only hear that the queue changed, because they may not see customers' orders.
- Managers also hear about every item that is checked, which moves pickers on the map.
  Customers do not, because a missing item is only certain once the order is packed.
- One user can have 20 sockets on each API process. A 21st is refused with
  `TOO_MANY_CONNECTIONS`, and its page polls instead.
- However many messages arrive, a page refetches at most once a second.
- A socket is closed when its session expires. The page then renews the session and
  reconnects, so signing someone out reaches sockets as well as requests.
- On every connect, pages refetch what they show. If an API server loses Redis for a while,
  it tells its pages to do the same once it is back.
- After three seconds without a connection, pages fall back to polling.

## Access control

- Both tokens live in httpOnly cookies. The access token is a 10-minute JWT. The refresh
  token is random, stored only as a hash, and replaced every time it is used.
- Using a replaced refresh token again revokes that whole login. A 10-second grace window
  covers two tabs refreshing at once.
- Every route declares who may call it, and a test fails if a non-public route answers an
  anonymous request.
- One policy file decides who sees an order, both over HTTP and over a socket.
  People who may not see an order get a 404, so its existence is not revealed.

### Content policy

Every page is sent with a `Content-Security-Policy` of its own, written by
[`proxy.ts`](../apps/web/src/proxy.ts). Scripts need a random nonce that only the server knows,
so text that somebody smuggles into a page never runs as code. Pages also cannot be framed, or
send forms and requests anywhere but home and to Razorpay.

- The nonce is new for every request, so pages are rendered when they are asked for and not at
  build time. They are thin shells that load their data afterwards, so little is lost.
- Nothing allows `unsafe-inline` or `unsafe-eval` outside development. Every browser test
  fails if a page needs something the policy forbids.
- Razorpay's window opens under this policy. Only the styling of its loading spinner is refused.

## Picking routes

[`packages/routing`](../packages/routing/src) is plain functions without a database, so it is
tested on hundreds of random orders. The store is a grid of floor, shelves and walls.

1. Breadth-first search gives the walking distance between any two cells.
2. Items on the same shelf become one stop.
3. 2-opt improves several starting routes, and the shortest result wins. One comes from
   nearest-neighbour. The others are the cart order and, for several orders, their separate
   routes one after the other.

The result is a good route, not a guaranteed shortest one. Tests compare it with an exact
solver on small orders. Because cart order and separate trips are among the starting routes,
it is never longer than either, and those are the two distances it is compared with. The
[README](../README.md#picking-routes) has the numbers.

The route and all three distances are saved when the trip starts.

### When an order leaves a trip

An order leaves early when it is cancelled or when its picker hands it back. The rest is then
planned again, from where the picker is to the packing station. That position is worked out
the same way the map does it, from the last item they checked and the time since. The order
planned before is one of the starting routes, so the new one is never longer than skipping the
stops would have been. The distances planned at the start are kept, because those are what the
trip is judged by.

**Handing back** puts an order in the queue where it was, with its promise unchanged. Whatever
the picker has answered for stays answered, and the bag waits at the packing station. Every trip
begins there, so the next picker takes the bag along and is only led to what is left.

**Putting back:** when an order is cancelled with something in its bag, those items go on a list
that every picker of the store sees, until one of them says they are on their shelves. The units
are on sale from the moment of the cancellation, as before, because that is when the store can
promise them again.

### Batching

Every trip is a batch, even when it covers a single order. A trip holds up to three orders
of at most six units each, twelve units in total. A larger order is picked alone. The
suggested trip always starts with the oldest order, so batching never makes one wait for a
better match.

Each order has its own numbered bag, whatever happens to the others, and is packed as soon as
its items are done. The picker
sends the list of orders to start. The API locks them in ID order, so overlapping requests
cannot deadlock, and leaves out any that were taken or cancelled in the meantime. If none
are left, the picker is told so.

## Manager's view

- The board shows open orders with the earliest promise first. An order is delayed when its
  promised time has passed.
- A picker's position is **simulated**. The server knows only which item was checked last and
  when. From there, the page moves the picker along the planned route at 1.4 metres a second
  and stops at the next shelf until its item is checked.
- The 3D map is loaded only where it is shown and redrawn only when something changes. The
  same information is on a flat plan, which people can choose and which replaces the 3D map
  if WebGL is missing, its code cannot be loaded, or the graphics context is lost.

## Forecasts and restocking

The `demand` consumer adds every paid unit to `hourly_demand`. From the last 14 days of it, a
`ForecastProvider` predicts the units each product sells in each of the next 24 hours:

- **`MovingAverage`** expects each hour to be like the same hour of the earlier days, on
  average. Groceries sell in daily waves, and an average over all hours would miss the peaks.
- **`StockSense`** asks a separate service. It is used when `STOCKSENSE_URL` is set.

If the service is down, slow (3 seconds), or answers with anything incomplete, the moving
average answers instead, and the page says which of the two it shows. The service is then left
alone for a minute. Good answers are kept for five minutes or until the hour ends.

The suggested quantity covers the expected sales and leaves the product just above its alert
level. The plan also says when each shelf will be empty, and lists the earliest first.

A delivery carries an ID chosen by the manager's browser, which is a primary key in the
database. If the reply is lost and the manager presses the button again, nothing is added
twice. Each unit goes through the stock ledger like every other change.

### The StockSense contract

```
POST {STOCKSENSE_URL}/forecast
{
  "from": "2026-12-16T10:00:00.000Z",   the hour of the first number below
  "hours": 24,                          how many hours to predict
  "products": [{ "productId": "…", "units": [0, 2, 1, …] }]
}

200 OK
{ "products": [{ "productId": "…", "units": [0.4, 1.9, …] }] }
```

The history is part of the request, so the service needs no access to this database. Its
last number is for the most recent hour that is over, and the prediction starts with the hour
after that. The answer needs exactly `hours` numbers, none below zero, for every product that
was sent. Products that never sold are not sent.

The service does not exist yet. The client is tested against a small stand-in server.

## Counting shelves

When an order is packed with items missing, the books were wrong, and only somebody who looks
can say by how much. Those shelves are marked until a manager has counted them. A miss from
before the last count does not mark a shelf again.

The manager types in what is on the shelf. Three things are not on it but are on the books, so
the server adds them:

- what pickers have in their bags for orders that are not packed yet
- what they reported missing on those orders. Packing takes that off the books, so it has to
  stay on until then
- what is in the bags of cancelled orders, until it is put back

The correction locks the product's row like a sale does, and goes into the ledger as an
`ADJUSTMENT`. If fewer units are left than customers have ordered, the promised ones stay on the
books and the manager is told how many are not there. Pickers then report them missing, which
refunds the customers. A count carries an ID chosen by the browser, so repeating it after a lost
reply cannot undo what was sold since.

## Rush hour

A manager can start a two-minute demo in which 12 simulated customers place 40 orders and
four simulated pickers collect them. They use the same functions as real requests for carts,
checkout, payment, picking and packing, so locks, stock and events all behave as they
otherwise would. Only HTTP and sign-in are left out.

- The worker runs it from rows in the database, so a restart continues where it stopped.
- Each order is counted before it is placed. A crash in between costs the demo one order and
  never doubles one.
- It always pays with the mock provider, even when Razorpay is configured.
- Simulated orders are marked on the board and left out of `hourly_demand`. Their pickers take
  only simulated orders, and nobody can sign in as a simulated person.
- It takes real units from the demo store's shelves. The restock page is the way to refill.

## Watching it run

Each process serves `/metrics` for Prometheus and `/ready` on a port of its own, 4001 for the
API and 4002 for the worker. Those ports are never published, so they need no password.

| Metric                          | What it answers                                              |
| ------------------------------- | ------------------------------------------------------------ |
| `http_request_duration_seconds` | How many requests, how fast, by route pattern and status     |
| `http_errors_total`             | Why requests were refused: `OUT_OF_STOCK`, `RATE_LIMITED`, … |
| `outbox_waiting_events`         | Is the relay keeping up?                                     |
| `outbox_oldest_event_seconds`   | How far behind are screens and forecasts?                    |
| `events_handled_total`          | How many events were handled, and how many failed            |
| `sweep_duration_seconds`        | Does each background sweep still run, how long, any failures |
| `postgres_connections`          | Busy, idle, and requests waiting for a connection            |
| `socket_connections`            | Open live connections                                        |

Node's own figures (memory, event loop delay, garbage collection) are there as well.

Logs are JSON, one line for each request, with a request ID that is also sent back in the
`X-Request-Id` header and in the body of every error. `/health/live` says that the API is up.
`/health/ready` also asks Postgres and answers 503 without it. It reports whether Redis is
there but does not insist, because customers can still order without it.

Once an hour the worker deletes rows that only guard against repeats, long after a repeat
could still come: sent events after 7 days, idempotency keys after 7, handled event IDs after
30, and expired refresh tokens after one. Orders, stock movements and payments are kept.

## Order state machine

```
                    ┌────────┐ handed back
                    ▼        │
PENDING_PAYMENT ─► PAID ─► PICKING ─► PACKED ─► OUT_FOR_DELIVERY ─► DELIVERED
   │       │        ▲ │       │          │
   │       ▼        │ └───────┴──────────┴──► CANCELLED ─► REFUNDED
   │    EXPIRED ────┘                          ▲              ▲
   │       └───────────────────────────────────┼──────────────┘
   └───────────────────────────────────────────┘
```

| From → To                             | Trigger                                    | Stock effect                     |
| ------------------------------------- | ------------------------------------------ | -------------------------------- |
| new → PENDING_PAYMENT                 | Customer checks out                        | `reserved += q`                  |
| PENDING_PAYMENT → PAID                | Payment captured                           | None; the hold no longer expires |
| PENDING_PAYMENT → EXPIRED             | 10-minute sweep                            | `reserved -= q`                  |
| EXPIRED → PAID                        | Late payment, stock available              | `reserved += q`                  |
| EXPIRED → REFUNDED                    | Late payment, stock gone, refund completed | None                             |
| PAID → PICKING                        | Picker starts a trip with it               | None                             |
| _(item found or missing)_             | Picker; can be corrected until packed      | None                             |
| PICKING → PAID                        | Picker hands it back                       | None                             |
| PICKING → PACKED                      | Picker, once every item is resolved        | `on_hand -= q`, `reserved -= q`  |
| PACKED → OUT_FOR_DELIVERY → DELIVERED | Simulated                                  | None                             |
| PENDING_PAYMENT or PAID → CANCELLED   | Customer or manager                        | Release the hold                 |
| PICKING → CANCELLED                   | Manager                                    | Release the hold                 |
| PICKING → CANCELLED                   | Picker, when every item is missing         | `on_hand -= q`, `reserved -= q`  |
| PACKED → CANCELLED                    | Manager                                    | `on_hand += picked`              |
| CANCELLED → REFUNDED                  | Refund completed, if the order was paid    | None                             |

One function makes every change. In a single transaction it locks the order, checks the
transition, raises `version`, and writes the `order_events` and `outbox` rows.

Stock leaves the books once, when the order is packed, and not item by item. What customers
can buy is the same either way, because the units stay reserved, and it lets a picker correct
a mistake without a trail of reversals. Missing units are taken off too, logged as
`PICK_MISSING`, because the shelf turned out not to have them.

An order that is handed back becomes `PAID` a second time. The event says what it was before, so
its units are not counted as demand twice.

## Product rules

- **Missing items:** the order continues and the customer gets a partial refund. If
  everything is missing, the order is cancelled and refunded.
- **Cancelling:** customers can cancel until picking starts, and again if the order is handed
  back. Managers can until dispatch.
  There are no refunds after delivery.
- **`REFUNDED` means the refund has completed.** Until then the order stays `CANCELLED` or
  `EXPIRED` with a refund pending.
- **Browsing is public; the cart needs a login.** Prices include tax. A flat delivery fee
  applies below a set order value.
- **Rush hour always uses the mock payment provider.** Its orders are flagged as simulated
  and left out of demand data.

## Data model

The schema lives in [`packages/db/src/schema`](../packages/db/src/schema). Money is integer
paise and times are `timestamptz`.

| Area           | Tables                                                                               |
| -------------- | ------------------------------------------------------------------------------------ |
| Store, people  | `stores`, `shelves`, `users`, `refresh_tokens`                                       |
| Catalog, stock | `categories`, `products`, `inventory`, `stock_movements`, `restocks`, `stock_counts` |
| Orders         | `cart_items`, `orders`, `order_items`, `reservations`, `order_events`                |
| Payments       | `idempotency_keys`, `payments`, `refunds`, `webhook_events`                          |
| Picking        | `pick_batches`, `put_backs`                                                          |
| Events, demand | `outbox`, `processed_events`, `hourly_demand`                                        |
| Demo           | `rush_hours`                                                                         |

- Sellable stock is `on_hand - reserved`. Check constraints keep both non-negative and
  `reserved` within `on_hand`, as a backstop if application code is ever wrong.
- `stock_movements` is an append-only ledger. Its sums must reproduce `inventory`, which
  gives the load tests something exact to verify.
- Low stock, delayed orders and picker positions are computed, not stored, so they cannot
  go stale.
- Demand history created by the seed is marked `SEED`, so it never passes for real data.
