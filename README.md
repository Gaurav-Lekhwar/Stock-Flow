# StockFlow API

StockFlow will track stock and orders across warehouses for one store.
This first setup includes the Express server and two internal probes.
Business routes, migrations, and authentication are still to come.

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
Replace both Compose password placeholders with distinct local secrets.
Run these commands from the repository root with the Node development server stopped.

```sh
docker compose up -d --build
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
