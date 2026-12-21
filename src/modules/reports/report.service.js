import { randomUUID } from 'node:crypto';
import { ApiError } from '../../middleware/errors.js';
import { warehouseExists } from '../inventory/inventory.repository.js';
import * as reports from './report.repository.js';

const generationKey = 'stockflow:sales:generation';

async function checkWarehouse(pool, warehouseId) {
  if (warehouseId && !await warehouseExists(pool, warehouseId)) {
    throw new ApiError(404, 'WAREHOUSE_NOT_FOUND', 'Warehouse not found');
  }
}

async function getCacheKey(redis, filters) {
  let generation = await redis.get(generationKey);
  if (!generation) {
    // Another request may have initialized the key at the same time.
    await redis.set(generationKey, randomUUID(), 'NX');
    generation = await redis.get(generationKey);
  }
  if (!generation) return null;
  const { warehouseId, from, to } = filters;
  return `stockflow:sales:${generation}:${warehouseId || 'all'}:${from}:${to}`;
}

export async function getSales(pool, redis, filters) {
  let key;
  if (redis) {
    try {
      key = await getCacheKey(redis, filters);
      if (key) {
        const cached = await redis.get(key);
        if (cached) return JSON.parse(cached);
      }
    } catch {
      key = null;
    }
  }

  await checkWarehouse(pool, filters.warehouseId);
  const report = await reports.getSales(pool, filters);
  if (key) {
    // Keep the original key so a concurrent checkout cannot cache stale totals.
    await redis.set(key, JSON.stringify(report), 'EX', 30).catch(() => {});
  }
  return report;
}

export async function invalidateSales(redis) {
  if (redis) {
    // A cache failure must not turn a committed order into a failed checkout.
    await redis.set(generationKey, randomUUID()).catch(() => {});
  }
}

export async function getTopProducts(pool, filters) {
  await checkWarehouse(pool, filters.warehouseId);
  const items = await reports.getTopProducts(pool, filters);
  return { items };
}
