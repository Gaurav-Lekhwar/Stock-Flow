import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';

const pool = { connect: vi.fn(), query: vi.fn() };
const tokens = new Map([['ops', 'operations'], ['store', 'checkout'], ['reports', 'reporting']]);
const app = createApp(pool, tokens);
const path = '/api/v1/orders';
const item = { sku: 'KB-01', quantity: 2 };
const order = { externalOrderId: 'shop-1', customerRef: 'C-1', warehouseId: '1', items: [item] };

beforeEach(() => {
  vi.resetAllMocks();
});

it.each(['ops', 'reports'])('denies all order routes to %s', async token => {
  const header = 'Bearer ' + token;
  await request(app).get(path + '/1').set('Authorization', header).expect(403);
  await request(app).post(path).set('Authorization', header).send(order).expect(403);
  await request(app).post(path + '/1/cancel').set('Authorization', header).send({}).expect(403);
  expect(pool.query).not.toHaveBeenCalled();
  expect(pool.connect).not.toHaveBeenCalled();
});

it.each([
  { items: [] }, { items: [item, item] }, { items: [{ ...item, quantity: 0 }] },
  { items: [{ ...item, quantity: 1.5 }] }, { items: [{ ...item, quantity: 10001 }] },
  { items: [{ ...item, unitPrice: '1.00' }] }, { items: [{ ...item, sku: 'lowercase' }] },
  { items: Array.from({ length: 51 }, (_, i) => ({ sku: 'SKU-' + i, quantity: 1 })) },
  { externalOrderId: '  ' }, { customerRef: 'a'.repeat(129) }, { warehouseId: -1 },
  { totalAmount: 0 }
])('rejects invalid checkout %# before any writes', async changes => {
  const response = await request(app).post(path).set('Authorization', 'Bearer store')
    .set('Idempotency-Key', 'key').send({ ...order, ...changes }).expect(400);
  expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
  expect(pool.connect).not.toHaveBeenCalled();
});

it('requires an idempotency key of at most 128 characters', async () => {
  await request(app).post(path).set('Authorization', 'Bearer store').send(order).expect(400);
  await request(app).post(path).set('Authorization', 'Bearer store')
    .set('Idempotency-Key', 'a'.repeat(129)).send(order).expect(400);
  expect(pool.connect).not.toHaveBeenCalled();
});

it('validates order IDs and requires an empty cancellation object', async () => {
  await request(app).get(path + '/-1').set('Authorization', 'Bearer store').expect(400);
  await request(app).post(path + '/1/cancel').set('Authorization', 'Bearer store')
    .send({ items: [item] }).expect(400);
  expect(pool.connect).not.toHaveBeenCalled();
});

it('returns 404 for a missing order', async () => {
  pool.query.mockResolvedValue({ rows: [] });
  const result = await request(app).get(path + '/1').set('Authorization', 'Bearer store').expect(404);
  expect(result.body.error.code).toBe('ORDER_NOT_FOUND');
});
