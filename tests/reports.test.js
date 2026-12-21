import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';

const pool = { query: vi.fn() };
const redis = { get: vi.fn(), set: vi.fn() };
const tokens = new Map([['report', 'reporting'], ['ops', 'operations'], ['store', 'checkout']]);
const app = createApp(pool, tokens, null, redis);
const dates = { from: '2026-01-01', to: '2026-01-02' };
const row = { date: dates.from, orderCount: 0, revenue: '0.00', totalRevenue: '0.00' };
const get = (route, query = dates, token = 'report') => request(app)
  .get('/api/v1/reports/' + route).set('Authorization', 'Bearer ' + token).query(query);

beforeEach(() => {
  vi.resetAllMocks();
  redis.set.mockResolvedValue('OK');
  pool.query.mockResolvedValue({ rows: [row] });
});

it.each(['sales', 'top-products'])('only reporting can read %s', async route => {
  await get(route, dates, 'ops').expect(403);
  await get(route, dates, 'store').expect(403);
  expect(pool.query).not.toHaveBeenCalled();
  expect(redis.get).not.toHaveBeenCalled();
});

it.each([
  {}, { from: '2026-01-01' }, { ...dates, from: '2025-02-29' },
  { ...dates, from: dates.to }, { ...dates, to: '2025-12-31' },
  { ...dates, to: '2026-04-02' }, { ...dates, warehouseId: '0' }, { ...dates, extra: 1 }
])('rejects invalid report filters %#', async filters => {
  await get('sales', filters).expect(400);
  await get('top-products', filters).expect(400);
  expect(pool.query).not.toHaveBeenCalled();
  expect(redis.get).not.toHaveBeenCalled();
});

it('accepts 90 days and never caches top products', async () => {
  pool.query.mockResolvedValue({ rows: [] });
  await get('top-products', { ...dates, to: '2026-04-01' }).expect(200, { items: [] });
  expect(pool.query.mock.calls[0][1][3]).toBe(10);
  await get('top-products', { ...dates, limit: 50 }).expect(200);
  await get('top-products', { ...dates, limit: 51 }).expect(400);
  await get('sales', { ...dates, limit: 1 }).expect(400);
  expect(redis.get).not.toHaveBeenCalled();
  expect(redis.set).not.toHaveBeenCalled();
});

it('uses the original generation even when it changes during a report', async () => {
  redis.get.mockResolvedValueOnce('old').mockResolvedValueOnce(null).mockResolvedValue('new');
  const result = await get('sales').expect(200);
  expect(redis.set).toHaveBeenCalledWith('stockflow:sales:old:all:2026-01-01:2026-01-02',
    JSON.stringify(result.body), 'EX', 30);
});

it('skips cache writes if Redis cannot supply a generation', async () => {
  redis.get.mockRejectedValue(new Error('Timeout'));
  const result = await get('sales').expect(200);
  expect(result.body.totalRevenue).toBe('0.00');
  expect(redis.set).not.toHaveBeenCalled();
});

it('still serves the report when a cache write fails', async () => {
  redis.get.mockResolvedValueOnce('generation').mockResolvedValueOnce(null);
  redis.set.mockRejectedValue(new Error('Timeout'));
  await get('sales').expect(200);
});

it('rejects unknown warehouses without storing an empty report', async () => {
  redis.get.mockResolvedValueOnce('generation').mockResolvedValueOnce(null);
  pool.query.mockResolvedValue({ rowCount: 0 });
  await get('sales', { ...dates, warehouseId: 99 }).expect(404);
  await get('top-products', { ...dates, warehouseId: 99 }).expect(404);
  expect(redis.set).not.toHaveBeenCalled();
});
