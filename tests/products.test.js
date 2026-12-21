import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';

const pool = { query: vi.fn() };
const tokens = new Map([['ops', 'operations'], ['store', 'checkout'], ['reports', 'reporting']]);
const app = createApp(pool, tokens);
const path = '/api/v1/products';
const product = { sku: 'KB-01', name: 'Keyboard', price: '799.00', categoryId: '1' };

beforeEach(() => {
  pool.query.mockReset();
});

it.each(['ops', 'store'])('allows %s to list products with a default page size of 25', async token => {
  const rows = Array.from({ length: 26 }, (_, i) => ({ id: String(i + 1) }));
  pool.query.mockResolvedValue({ rows });
  const result = await request(app).get(path).auth(token, { type: 'bearer' }).expect(200);
  expect(result.body.items).toHaveLength(25);
  expect(result.body.nextCursor).toBe('25');
});

it('blocks reporting reads and writes and checkout writes', async () => {
  await request(app).get(path).set('Authorization', 'Bearer reports').expect(403);
  for (const token of ['store', 'reports']) {
    await request(app).post(path).set('Authorization', 'Bearer ' + token).send(product).expect(403);
  }
  expect(pool.query).not.toHaveBeenCalled();
});

it.each([
  { sku: 'kb' }, { sku: 'A'.repeat(65) }, { name: '  ' }, { categoryId: '0' },
  { categoryId: '9223372036854775808' }, { price: 0 }, { price: -1 },
  { price: '1.234' }, { price: '10000000000' }, { extra: 'field' }
])('rejects invalid product %j before writing', async changes => {
  const result = await request(app).post(path).set('Authorization', 'Bearer ops')
    .send({ ...product, ...changes }).expect(400);
  expect(result.body.error.requestId).toBe(result.headers['x-request-id']);
  expect(pool.query).not.toHaveBeenCalled();
});

it.each([
  { limit: 0 }, { limit: 101 }, { limit: '2.5' }, { afterId: '-1' },
  { minPrice: '10', maxPrice: '9' }, { sort: 'name' }, { sku: ['A', 'B'] }
])('rejects invalid filters %j', async query => {
  await request(app).get(path).set('Authorization', 'Bearer store').query(query).expect(400);
  expect(pool.query).not.toHaveBeenCalled();
});

it('rejects malformed and oversized JSON', async () => {
  await request(app).post(path).set('Authorization', 'Bearer ops').type('json').send('{').expect(400);
  await request(app).post(path).set('Authorization', 'Bearer ops')
    .send({ ...product, name: 'a'.repeat(65536) }).expect(413);
  expect(pool.query).not.toHaveBeenCalled();
});

it('hides database errors', async () => {
  pool.query.mockRejectedValue({ code: 'ECONNREFUSED', message: 'private details' });
  const result = await request(app).get(path).set('Authorization', 'Bearer ops').expect(503);
  expect(result.text).not.toContain('private details');
});
