# StockFlow API

StockFlow will track stock and orders across warehouses for one store.
The project includes the Express server, two internal probes and PostgreSQL
migrations with sample categories and warehouses. Business routes and authentication
are still to come.

## Run with Node.js

Use Node.js 22.13 or later and npm. From the repository root, run

```sh
npm ci
npm test
npm run dev
```

Open [the health check](http://127.0.0.1:3000/health). Use `npm start` to
run without file watching. For a local PostgreSQL instance, copy
`.env.example` to `.env` and set `DATABASE_URL` to a database you can access.
Without a URL, the PostgreSQL driver uses its standard PG environment variables
and defaults. The tests use a simulated database connection.

## Run the local stack

With Docker Desktop running, copy `.env.example` to `.env` if needed.
Replace all three Compose password placeholders with distinct long alphanumeric secrets.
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

Redis is reserved for future reporting and has no effect on readiness.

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
`002_add_index.sql`. The runner locks the migration process, applies pending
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
