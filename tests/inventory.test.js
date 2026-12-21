import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';

const pool = { query: vi.fn(), connect: vi.fn() };
const tokens = new Map([['ops', 'operations'], ['store', 'checkout'], ['reports', 'reporting']]);
const app = createApp(pool, tokens);
const path = '/api/v1/inventory';
const filters = { warehouseId: '1', sku: 'KB-01' };
const delivery = { ...filters, receiptRef: 'R1', quantity: 10 };

beforeEach(() => {
  vi.resetAllMocks();
});

it('rolls back a deadlock and stops after two retries', async () => {
  const client = { query: vi.fn(), release: vi.fn() };
  pool.connect.mockResolvedValue(client);
  client.query.mockImplementation(async sql => {
    if (sql.includes('FROM warehouses')) {
      throw Object.assign(new Error('Deadlock'), { code: '40P01' });
    }
  });
  await request(app).post(path + '/restock').set('Authorization', 'Bearer ops')
    .send(delivery).expect(500);
  expect(client.query).toHaveBeenCalledWith('ROLLBACK');
  expect(pool.connect).toHaveBeenCalledTimes(3);
  expect(client.release).toHaveBeenCalledTimes(3);
});

it('checks the receipt on a fresh connection if the commit response is lost', async () => {
  const client = { query: vi.fn(), release: vi.fn() };
  pool.connect.mockResolvedValue(client);
  let hash;
  client.query.mockImplementation(async (sql, values) => {
    if (sql.includes('FROM warehouses')) return { rowCount: 1 };
    if (sql.includes('FROM products')) return { rows: [{ id: '2' }] };
    if (sql.includes('INSERT INTO receipts')) {
      hash = values[1];
      return { rows: [{ id: '7' }] };
    }
    if (sql.includes('INSERT INTO inventory')) return { rows: [{ quantity: 10 }] };
    if (sql === 'COMMIT') throw new Error('Connection terminated');
  });
  pool.query.mockImplementation(async () => ({
    rows: [{ receiptId: '7', balanceAfter: 10, hash }]
  }));
  await request(app).post(path + '/restock').set('Authorization', 'Bearer ops')
    .send(delivery).expect(200, { receiptId: '7', balanceAfter: 10 });
  expect(client.release).toHaveBeenCalledWith(true);
  expect(pool.query).toHaveBeenCalledWith(expect.stringContaining('FROM receipts'), ['R1']);
});

it.each([
  { quantity: -1 }, { quantity: 0 }, { quantity: 1.5 }, { quantity: 10001 },
  { quantity: '1' }, { sku: 'kb' }, { receiptRef: ' ' }, { receiptRef: 'a'.repeat(129) },
  { warehouseId: '0' }, { extra: true }
])('rejects invalid delivery %j before connecting', async changes => {
  const result = await request(app).post(path + '/restock').set('Authorization', 'Bearer ops')
    .send({ ...delivery, ...changes }).expect(400);
  expect(result.body.error.requestId).toBe(result.headers['x-request-id']);
  expect(pool.connect).not.toHaveBeenCalled();
});

it.each([
  ['', { sku: 'KB-01' }], ['', { ...filters, limit: 1 }],
  ['/low-stock', { warehouseId: '1' }], ['/low-stock', { warehouseId: '1', threshold: -1 }],
  ['/movements', { ...filters, afterId: '-1' }], ['/movements', { ...filters, limit: 101 }]
])('rejects invalid query on %s %j', async (route, query) => {
  await request(app).get(path + route).set('Authorization', 'Bearer ops').query(query).expect(400);
  expect(pool.query).not.toHaveBeenCalled();
});

it.each(['store', 'reports'])('blocks privileged inventory actions for %s', async token => {
  const auth = 'Bearer ' + token;
  await request(app).post(path + '/restock').set('Authorization', auth).send(delivery).expect(403);
  for (const route of ['/low-stock', '/movements']) {
    await request(app).get(path + route).set('Authorization', auth).expect(403);
  }
  if (token === 'reports') await request(app).get(path).set('Authorization', auth).expect(403);
  expect(pool.query).not.toHaveBeenCalled();
  expect(pool.connect).not.toHaveBeenCalled();
});

it('distinguishes a missing warehouse from a missing product', async () => {
  pool.query.mockResolvedValueOnce({ rowCount: 0 })
    .mockResolvedValueOnce({ rowCount: 1 }).mockResolvedValueOnce({ rows: [] });
  for (const code of ['WAREHOUSE_NOT_FOUND', 'PRODUCT_NOT_FOUND']) {
    const response = await request(app).get(path).set('Authorization', 'Bearer store')
      .query(filters).expect(404);
    expect(response.body.error.code).toBe(code);
  }
});

it('paginates low stock by product ID without exposing the extra row', async () => {
  pool.query.mockResolvedValueOnce({ rowCount: 1 }).mockResolvedValueOnce({ rows: [
    { id: '42', sku: 'KB-01', quantity: 0 }, { id: '57', sku: 'KB-02', quantity: 1 }
  ] });
  await request(app).get(path + '/low-stock').set('Authorization', 'Bearer ops')
    .query({ warehouseId: '1', threshold: 1, limit: 1 })
    .expect(200, { items: [{ sku: 'KB-01', quantity: 0 }], nextCursor: '42' });
});
