import pg from 'pg';
import pino from 'pino';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { loadTokens } from './config/tokens.js';
import { createRedis } from './config/redis.js';

const tokens = loadTokens(process.env);
const logger = pino({ redact: ['req.headers.authorization', 'headers.authorization'] });
const pool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  connectionTimeoutMillis: 2000,
  query_timeout: 3000,
});
pool.on('error', (error) => {
  logger.error({ code: error.code }, 'Idle PostgreSQL connection failed');
});

const redis = createRedis(env.REDIS_URL, logger);
const server = createApp(pool, tokens, logger, redis).listen(env.PORT, env.HOST, () => {
  logger.info({ host: env.HOST, port: env.PORT }, 'StockFlow listening');
});

function shutdown() {
  server.close(async () => {
    redis?.disconnect();
    await pool.end();
    logger.info('StockFlow stopped');
  });
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
