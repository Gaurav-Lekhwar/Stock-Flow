# StockFlow API

StockFlow will track stock and orders across warehouses for one store.
The project includes the Express server, two internal probes and PostgreSQL
migrations with sample categories and warehouses. Service authentication and
permissions protect the product, inventory, order, reporting and forecast endpoints.

## Run with Node.js

Use Node.js 22.13 or later and npm. Copy `.env.example` to `.env` if needed
and configure the three service tokens below before starting the API.

```sh
npm ci
npm test
npm run dev
```

Open [the health check](http://127.0.0.1:3000/health). Use `npm start` to
run without file watching. For a local PostgreSQL instance, set
`DATABASE_URL` in `.env` to a database you can access.
Without a URL, the PostgreSQL driver uses its standard PG environment variables
and defaults. The default tests use a simulated database connection and test tokens.

## Interactive API documentation

Start the API with `npm run dev` or Docker Compose, then open
[Swagger UI](http://127.0.0.1:3000/docs/). If you changed the port, use that
port in the URL. The documentation and health checks open without a token.

1. Expand **Health** and run `GET /health` with **Try it out** and **Execute**.
2. Select **Authorize** and paste a local service token without the `Bearer`
   prefix. Swagger UI adds the prefix. Each operation lists the role it needs.
3. Try `GET /api/v1/products` with the operations or checkout token. Use
   **Logout** in the authorization dialog before switching roles.

**Execute sends a real request to this API.** Use a disposable database for
writes. Replace example IDs with values from your database. For a new checkout,
choose a unique `Idempotency-Key` and `externalOrderId`. Keep both unchanged
when retrying the same order.

The [OpenAPI 3.0.3 source](src/docs/openapi.yaml) is also served as
[YAML](http://127.0.0.1:3000/openapi.yaml) and
[JSON](http://127.0.0.1:3000/openapi.json) for import into other tools.
Restart the server after editing the YAML file.

## Service authentication

Generate a different random token for each role. Run this command three times
and paste each result into the corresponding variable in your local `.env`.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

| Variable | Allowed actions |
| --- | --- |
| CHECKOUT_TOKEN | Read products and balances, place, read and cancel orders |
| OPS_TOKEN | Read and register products, read inventory and movements, restock |
| REPORT_TOKEN | Read reports and forecasts |

The server requires three distinct tokens of at least 32 characters.
Keep tokens on trusted servers. Send `Authorization: Bearer <service-token>`
over HTTPS outside local development. Never put tokens in URLs.
To rotate a token, move its old value to the matching variable ending in
`_PREVIOUS`, set the new value and restart the API. Once callers switch,
clear the old value and restart again.

All `/api/v1` requests require a token. Missing or invalid tokens return 401.
A valid token without permission returns 403. Both responses include a request
ID. Product, inventory, order, reporting and forecast endpoints are available.
The internal probes `/health` and `/ready` do not require credentials.

## Product APIs

Run migrations and seed the categories first. Use a category ID from the seed
output. Only operations can create products.

```http
POST /api/v1/products
Authorization: Bearer <operations-token>
Content-Type: application/json

{"sku":"KB-01","name":"USB Keyboard","categoryId":"1","price":"799.00"}
```

Success returns 201 with the product and its generated ID. IDs and INR prices
are returned as strings. Send positive prices with up to two decimal places.
SKUs allow 1–64 uppercase letters, digits, underscores or hyphens. Invalid input
returns 400, an unknown category returns 404 and duplicate SKUs return 409
with code `DUPLICATE_SKU`. If the response is lost, look up the exact SKU
with `GET /api/v1/products?sku=KB-01`.

Checkout and operations can list products.

```http
GET /api/v1/products?categoryId=1&name=keyboard&minPrice=500&maxPrice=1000&limit=25
Authorization: Bearer <checkout-token>
```

The name filter matches a case-insensitive substring. Price bounds are inclusive.
Results use ascending ID order with 25 products per page by default and at most
100. Keep the filters unchanged and pass the returned `nextCursor` as `afterId`
to get the next page. A null cursor means the list is complete.

```json
{
  "items": [
    {"id":"1","sku":"KB-01","name":"USB Keyboard","categoryId":"1","price":"799.00"}
  ],
  "nextCursor": null
}
```

## Inventory APIs

Use the warehouse ID from the seed output and a registered product SKU.
Checkout and operations can check a balance. Only operations can use the
other three inventory endpoints.

| Request | Result |
| --- | --- |
| `GET /api/v1/inventory?warehouseId=1&sku=KB-01` | Current quantity and last update time |
| `POST /api/v1/inventory/restock` | Receipt ID and balance after the delivery |
| `GET /api/v1/inventory/low-stock?warehouseId=1&threshold=5` | Products with five or fewer units |
| `GET /api/v1/inventory/movements?warehouseId=1&sku=KB-01` | Movement history for this product and warehouse |

Until the first receipt, a registered product has quantity zero and a null
`updatedAt`. It appears in low-stock results. Unknown warehouses or SKUs return
404. Both lists use `items`, `nextCursor`, `afterId` and `limit` like the products
endpoint. Low stock uses product IDs and movements use movement IDs.

Record one delivery line after the goods arrive. Use a unique, nonblank
reference of up to 128 characters and an integer quantity from 1 to 10,000.

```http
POST /api/v1/inventory/restock
Authorization: Bearer <operations-token>
Content-Type: application/json

{"receiptRef":"DEL-001-1","warehouseId":"1","sku":"KB-01","quantity":10}
```

The first request returns 201 with a response such as
`{"receiptId":"1","balanceAfter":10}`. If the response is lost, resend the
same body. A replay returns 200 with the original balance, even after later
deliveries. Reusing a reference for a different delivery returns 409
with code `RECEIPT_CONFLICT`.

## Order APIs

All three routes require the checkout token. The store authenticates shoppers,
checks order ownership and decides whether cancellation is allowed before dispatch.
StockFlow records merchandise totals in INR. The store handles payment and refunds.

### Place an order

Register and restock the products first. Save the request and its unique
idempotency key in the store before calling StockFlow.

```http
POST /api/v1/orders
Authorization: Bearer <checkout-token>
Idempotency-Key: shop-8401-attempt-1
Content-Type: application/json

{
  "externalOrderId": "shop-8401",
  "customerRef": "C-21",
  "warehouseId": "1",
  "items": [{"sku": "KB-01", "quantity": 2}]
}
```

Use one warehouse and 1–50 distinct SKUs, each with a quantity of 1–10,000.
References and keys must be nonblank and at most 128 characters. StockFlow
uses the registered prices, saves them on the order and calculates the total
in PostgreSQL. A new order returns 201 and immediately deducts stock.

```json
{
  "id": "731",
  "externalOrderId": "shop-8401",
  "customerRef": "C-21",
  "warehouseId": "1",
  "status": "CONFIRMED",
  "totalAmount": "1598.00",
  "items": [{"sku": "KB-01", "quantity": 2, "unitPrice": "799.00"}],
  "createdAt": "2026-12-21T08:00:00.000Z",
  "cancelledAt": null
}
```

If any item lacks stock, the entire checkout rolls back with 409
`INSUFFICIENT_STOCK`. An unknown warehouse or SKU returns 404.
If the response is lost, retry the same payload with the same key.
A matching retry returns 200 with the current order, including any cancellation.
Changing the order or reusing its external ID with another key returns 409
`KEY_CONFLICT`. Check the returned status before charging the customer.

### Retrieve or cancel

Use the returned StockFlow ID in `GET /api/v1/orders/731` to retrieve the
order and its original line prices. To cancel the entire order, send

```http
POST /api/v1/orders/731/cancel
Authorization: Bearer <checkout-token>
Content-Type: application/json

{}
```

Cancellation returns 200 with status `CANCELLED` and a cancellation timestamp.
It restores stock once. Retrying the cancellation returns the same result.

## Sales reports

Use the reporting token for both endpoints. Dates are UTC. The range includes
`from` and excludes `to`, so the example below covers December 1 and 2.
Request 1–90 days and omit `warehouseId` to include every warehouse.
Reports count confirmed orders by creation date. A later cancellation removes
the sale from its original date.

```http
GET /api/v1/reports/sales?from=2026-12-01&to=2026-12-03&warehouseId=1
Authorization: Bearer <reporting-token>
```

Each order contributes its merchandise total once. INR amounts are decimal
strings and days without sales appear with zero revenue.

```json
{
  "days": [
    {"date":"2026-12-01","orderCount":1,"revenue":"1598.00"},
    {"date":"2026-12-02","orderCount":0,"revenue":"0.00"}
  ],
  "totalRevenue":"1598.00"
}
```

```http
GET /api/v1/reports/top-products?from=2026-12-01&to=2026-12-03&limit=5
Authorization: Bearer <reporting-token>
```

The response contains `items` with `sku`, `name` and `units`. Products with
more units sold come first. Ties use ascending SKU order. The default limit
is 10 and the maximum is 50.

### Redis caching

Compose connects the API to its internal Redis service. When running Node
directly, set `REDIS_URL=redis://127.0.0.1:6379` for a local Redis server
or leave it blank to use PostgreSQL alone.

Only daily sales are cached. Entries expire after 30 seconds and are separate
for each date range and warehouse selection. Successful checkouts and
cancellations change the cache generation so the next read gets fresh totals.
Redis commands time out after 200 ms. If Redis is unavailable, reports use
PostgreSQL and checkout can continue. If invalidation fails, a cached result
can remain stale until it expires.

## Demand forecasting and restock recommendations

Use the reporting token to request a seven-day forecast for one warehouse
and SKU. The optional `safetyStock` buffer defaults to zero and accepts whole
numbers from 0 to 10,000.

```http
GET /api/v1/forecasts/restock?warehouseId=1&sku=KB-01&safetyStock=4
Authorization: Bearer <reporting-token>
```

For example, if 56 units sold in the last 14 days, the average is four per day.
Seven days of demand plus four buffer units minus 12 on hand gives 20 units
to restock.

```json
{
  "sku": "KB-01",
  "warehouseId": "1",
  "asOf": "2026-12-21T08:00:00.000Z",
  "historyDays": 28,
  "horizonDays": 7,
  "method": "BASELINE",
  "forecastUnits": 28,
  "onHand": 12,
  "safetyStock": 4,
  "suggestedUnits": 20,
  "baselineMae": null,
  "regressionMae": null,
  "explanation": "Expected sales of 28 plus 4 buffer units minus 12 available."
}
```

The API reads stock and gross units sold from one PostgreSQL snapshot. It
counts SALE movements, including sales later cancelled. Returns affect the
current balance separately. Days without sales count as zero. The first
receipt day and today are excluded. No customer details, Redis data or
external AI services are used.

| Complete UTC days | Method |
| --- | --- |
| 0–13 | `INSUFFICIENT_HISTORY` with null forecast and recommendation |
| 14–55 | `BASELINE` uses the last 14 days' average times seven |
| 56 or more | Compare both methods using the most recent 56 complete days |

Linear regression fits a straight line to the last 28 daily totals. It
predicts seven days, clips negative daily values to zero, then rounds the
weekly sum up. Both methods are tested at days 28, 35, 42 and 49, using only
earlier sales to predict the following week. Mean absolute error (MAE) is
the average number of units each prediction missed by. Regression must have
a lower MAE to win. Ties go to the baseline.

Synthetic examples from the tests

| Sales history | Baseline MAE | Regression MAE | Selected weekly forecast |
| --- | ---: | ---: | --- |
| 56 days at four units per day | 0 | 0 | Baseline, 28 units |
| 56 days rising from one to 56 units | 73 | 0 | Linear regression, 420 units |

A zero suggestion means stock covers demand and the buffer. A null suggestion
means more history is needed. Stockouts can hide demand and promotions can
distort short trends. Review incoming deliveries and lead times before buying.
The endpoint never orders goods or changes stock.

## Performance benchmarks

This local run used Node.js 22.23.2 and PostgreSQL 18 on Windows, with Redis
7.0.15 in Ubuntu on WSL. The [recorded results](benchmarks/results.json)
include all five SQL timings per variant and the median runs' query plans.
These measurements describe synthetic workloads on one machine.

### Customer order history

The benchmark generates 100,000 order headers across 100 customers and three
warehouses in a separate schema. It copies the orders table's indexes and
column definitions. PostgreSQL's LIKE does not copy foreign keys. After
ANALYZE and a warm-up, it times the following query five times with
EXPLAIN (ANALYZE, BUFFERS), adds the index and repeats. Both versions returned
the same 25 rows from 1,000 matches.

```sql
SELECT id, created_at FROM orders
WHERE customer_ref = 'C-21'
ORDER BY created_at DESC, id DESC LIMIT 25;

CREATE INDEX orders_customer_history
ON orders (customer_ref, created_at DESC, id DESC);
```

| Measurement | Existing indexes | With customer history index |
| --- | ---: | ---: |
| Median query execution | 11.546 ms | 0.029 ms |
| Plan | Sequential scan | Index only scan, 25 heap fetches |
| Sort | Top-N heapsort | None |
| Shared buffer hits / reads | 2,212 / 0 | 29 / 0 |
| Median insert time for 1,000 rows | 16.479 ms | 20.533 ms |

Insert timings used five successive batches on separate copies starting at
100,000 rows. They exclude commit time and the rest of checkout. The additional
index used 3.89 MiB and increased median batch time by 24.6%. No current API
queries customer history this way, so the index stays in the benchmark only.
Revisit it if customer history becomes a frequent read.

### Sales API with and without Redis

The benchmark makes authenticated HTTP requests to the Express app on loopback.
Four clients repeatedly request the same 90-day report for five seconds per
mode after warm-up. The client and server share a Node process. Every response
must match the initial 90-day report with INR 25,950,000.00 in sales.

| Measurement | PostgreSQL directly | Warm Redis cache |
| --- | ---: | ---: |
| Successful requests | 358 | 2,665 |
| Failed requests | 0 | 0 |
| Requests per second | 71 | 532 |
| Median response time | 53.24 ms | 6.32 ms |
| 95th percentile response time | 69.25 ms | 15.24 ms |
| Database queries during timed run | 358 | 0 |

This measures repeated reads within one 30-second cache lifetime. Different
date ranges, concurrent checkouts and cache misses can change the results.

### Repeat the benchmark

Use a separate PostgreSQL database named `stockflow_benchmark`. On a local
cluster with the StockFlow roles already provisioned, create the database
with `stockflow_migrator` as its owner. Run the following in a fresh
PowerShell session after replacing the password placeholder.

```powershell
createdb -U postgres -O stockflow_migrator stockflow_benchmark
$env:BENCHMARK_DATABASE_URL = 'postgresql://stockflow_migrator:YOUR_PASSWORD@127.0.0.1:5432/stockflow_benchmark'
$env:MIGRATION_DATABASE_URL = $env:BENCHMARK_DATABASE_URL
npm run db:migrate
$env:BENCHMARK_REDIS_URL = 'redis://127.0.0.1:6379/13'
npm run benchmark
```

Omit `BENCHMARK_REDIS_URL` for the SQL comparison alone. The runner checks
the database name ends in `_benchmark`, creates and drops its own schema and
uses a unique Redis key prefix. It prints JSON and leaves the recorded results
unchanged. The two benchmark URLs can also go in the ignored `.env.benchmark`
file for subsequent runs.

## Database relationships

```mermaid
erDiagram
    categories ||--o{ products : groups
    warehouses ||--o{ inventory : holds
    products ||--o{ inventory : tracks
    warehouses ||--o{ receipts : receives
    products ||--o{ receipts : identifies
    warehouses ||--o{ orders : fulfills
    orders ||--|{ order_items : contains
    products ||--o{ order_items : identifies
    products ||--o{ stock_movements : affects
    warehouses ||--o{ stock_movements : records
    receipts o|--|| stock_movements : restock
    orders o|--o{ stock_movements : sale_or_return
```

Inventory has one row per warehouse and product after the first receipt.
Each movement references either a receipt or an order. A cancellation restores
the original quantities without changing the saved line prices.

## Integration tests

### Local verification results

Verified with Node.js 22.24.0, PostgreSQL 17.12 and Redis 7.4.11 in Docker.
These results describe one isolated run with synthetic data.

| Check | Observed result |
| --- | --- |
| Automated suite | 122 tests passed across 13 files with no skips, including 9 integration tests |
| Live HTTP checkout | Stock went from 0 to 10 to 8 and back to 10. Retrying recovered the same order ID and repeating cancellation produced one return. |
| Concurrent checkout | 100 requests for 10 units produced 10 confirmations, 90 stock conflicts and 10 sale movements. |
| Redis outage | The live checkout, reports and cancellation passed with the Redis container stopped. |
| Restart | All three services restarted. Readiness returned 200 and rerunning migrations and seeds preserved the data. |
| Backup restore | All 188 rows in the eight business tables and migration history matched. Both databases reconciled with 30 orders, 20 receipts, 62 movements and 102 units on hand. |
| Runtime image | Health, Swagger and OpenAPI returned 200. A product request without a token returned 401. |

The store and payment failure are simulated. A real store must persist the
pending order and key before checkout, check shopper ownership, handle payments
and prevent dispatch while payment or cancellation is uncertain. Live store
credentials, payment webhooks and production infrastructure were outside this
run. A short synthetic test cannot establish production capacity.

### Run the integration suite

To run PostgreSQL integration tests with `npm test`, set `TEST_DATABASE_URL`
in the shell to the application connection for a disposable, migrated and
seeded database whose name ends in `_test`. The product test rolls back its
inserts. The inventory and order tests commit uniquely named test records to verify
concurrent writes across connections. Those records remain in the test database.
Set `TEST_REDIS_URL` as well to run the live cache test with a disposable Redis
instance. It creates a test product and orders, checks cache hits and invalidation,
then disconnects the Redis client to test PostgreSQL fallback.

### Verify the running stack

Use the following PowerShell commands from the project root with Docker Desktop
running. Configure the three database passwords and three service tokens in
`.env` first. Use alphanumeric passwords in the Compose connection URLs.
Choose a free port and keep the separate project name so that the tests use
their own containers and data volume.

```powershell
$env:PORT = '31746'
$stack = @('-p', 'stockflowcheck', '-f', 'compose.yaml', '-f', 'compose.test.yaml')
docker compose @stack up -d --wait postgres redis
docker compose @stack build migrate app
docker compose @stack run --rm migrate
docker compose @stack run --rm migrate npm run db:seed
docker compose @stack up -d app
docker compose @stack exec -T app npm run test:e2e
docker compose @stack exec -T app npm run test:integration
docker compose @stack exec -T app npm test
```

The test image includes Vitest and the tests. The normal runtime image keeps
production dependencies only. The integration command requires a database
ending in `_test`. The end-to-end command runs against the live server inside
the test container and expects `stockflow_test`. Run it without other writers
because it compares warehouse totals before and after checkout.

The simulated store registers a keyboard, receives ten units twice with one
receipt reference, orders two and discards the first response body. It retries
with the saved request, verifies the order ID, then simulates a payment decline
and repeats the cancellation. Stock should return from eight to ten with
exactly one SALE and one RETURN. The test also checks reporting and forecasts.

### Restart and restore drill

Continue with the same isolated project. The check below compares balances
with movement history, receipts with restocks, and orders with their items,
sales and returns. A mismatch stops the SQL script with an error.

```powershell
Get-Content -Raw tests/reconcile.sql | docker compose @stack exec -T postgres psql -v ON_ERROR_STOP=1 -U postgres -d stockflow_test
docker compose @stack restart postgres redis app
docker compose @stack up -d --wait postgres redis
docker compose @stack run --rm migrate
docker compose @stack run --rm migrate npm run db:seed
Invoke-RestMethod "http://127.0.0.1:$env:PORT/ready"
docker compose @stack exec -T postgres pg_dump -U postgres -Fc -f /tmp/stockflow.dump stockflow_test
docker compose @stack exec -T postgres createdb -U postgres stockflow_restore_test
docker compose @stack exec -T postgres pg_restore -U postgres --exit-on-error -d stockflow_restore_test /tmp/stockflow.dump
Get-Content -Raw tests/reconcile.sql | docker compose @stack exec -T postgres psql -v ON_ERROR_STOP=1 -U postgres -d stockflow_restore_test
```

Use a fresh restore database name on each run. Compare the two summaries.
The dump in the test container is temporary. For a real backup, store the
archive separately, restore into an empty database with the roles provisioned
and verify the results before switching traffic. Keep writes paused during
cutover and use a fresh Redis database to avoid serving pre-restore reports.
If verification fails, keep the original database and investigate the mismatch.

Stop the test stack with `docker compose @stack down`. This retains the test
volume. Close the PowerShell session to clear the temporary port setting.

## Run the local stack

With Docker Desktop running, copy `.env.example` to `.env` if needed.
Configure the three service tokens above and replace all three Compose password
placeholders with distinct long alphanumeric secrets.
Run these commands from the repository root with the Node development server stopped.

```sh
docker compose up -d postgres redis
docker compose run --rm --build migrate
docker compose run --rm migrate npm run db:seed
docker compose up -d --build app
docker compose ps
docker compose logs app
```

Only the API is published on the host, at `127.0.0.1:3000` by default.
Compose connects the app to PostgreSQL using the stockflow role and
`APP_DB_PASSWORD`. It ignores the host's `DATABASE_URL`. PostgreSQL runs
`database/init.sql` only when creating the volume. Editing passwords in
`.env` later does not change existing database credentials.

Run `docker compose down` to stop the stack and retain the database volume.

| Probe | Expected response |
| --- | --- |
| GET /health | 200 while the server is running |
| GET /ready | 200 when PostgreSQL answers a query, otherwise 503 |

Redis availability does not affect readiness.

## Database migrations

The Compose command above runs migrations in a separate container so the API
only receives the application credentials. Run it again after adding migrations.
The first migration creates categories, warehouses, products, inventory,
orders, order items, receipts and stock movements. It leaves all eight tables empty.

For a PostgreSQL installation outside Docker, create an empty database and set
`APP_DB_PASSWORD` and `MIGRATION_DB_PASSWORD` in your shell. Run
`psql -U postgres -d stockflow -v ON_ERROR_STOP=1 -f database/init.sql` once
to create the roles. Copy `.env.migration.example` to `.env.migration`, set
the migration URL, and run `npm run db:migrate`. Keep the application URL in
`.env` separate.

If an older setup already created the stockflow role, run only the last three
lines of `database/init.sql` in an administrator psql session connected to the
target database with `MIGRATION_DB_PASSWORD` set in its environment.

Add new SQL files under `database/migrations` using the next number, such as
`003_add_index.sql`. The runner locks the migration process, applies pending
files in filename order and records them in `schema_migrations`. A failure
rolls back the entire pending batch. Leave applied files unchanged.

### Test the schema

Use a separate, empty database named `stockflow_test`. Grant the existing
stockflow_migrator role CREATE on its public schema, point the migration URL
at that database and run the migrations. Then run

```sh
psql -U stockflow_migrator -d stockflow_test -v ON_ERROR_STOP=1 -f tests/schema.sql
```

The script checks constraints and permissions and rolls back the test rows.

## Seed categories and warehouses

After running migrations, use `npm run db:seed` locally with the same
`.env.migration` file. With Docker, run
`docker compose run --rm --build migrate npm run db:seed`.

The seed adds Keyboards, Mice, Monitors, Headphones and Cables, plus warehouses
in Delhi, Mumbai and Bengaluru. It skips existing names, preserves warehouse
locations and leaves inventory untouched. Both lists are saved together.

The command prints all categories and warehouses with their actual IDs.
Use these IDs for `categoryId` and `warehouseId` in API requests. To save
the lists as JSON for a local integration, run
`npm run --silent db:seed > .env.stockflow-ids.json`.
