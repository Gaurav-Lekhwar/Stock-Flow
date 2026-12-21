import { Redis } from 'ioredis';

export function createRedis(url, logger, keyPrefix = '') {
  if (!url) return null;

  const redis = new Redis(url, {
    keyPrefix,
    connectTimeout: 1000,
    commandTimeout: 200,
    enableOfflineQueue: false,
    autoResendUnfulfilledCommands: false,
    retryStrategy: () => 5000
  });

  redis.on('error', error => {
    logger.warn({ code: error.code }, 'Redis unavailable, using PostgreSQL');
  });
  return redis;
}
