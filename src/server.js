import pg from 'pg';
import pino from 'pino';
import { createApp } from './app.js';
import { env } from './config/env.js';

const logger = pino();
const pool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  connectionTimeoutMillis: 2000,
  query_timeout: 3000,
});
pool.on('error', (error) => {
  logger.error({ code: error.code }, 'Idle PostgreSQL connection failed');
});

const server = createApp(pool).listen(env.PORT, env.HOST, () => {
  logger.info({ host: env.HOST, port: env.PORT }, 'StockFlow listening');
});

function shutdown() {
  server.close(async () => {
    await pool.end();
    logger.info('StockFlow stopped');
  });
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
