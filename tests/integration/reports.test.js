import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import pg from 'pg';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { createRedis } from '../../src/config/redis.js';

const url = process.env.TEST_DATABASE_URL;
const redisUrl = process.env.TEST_REDIS_URL;
const tokens = new Map([['reports', 'reporting'], ['store', 'checkout'], ['ops', 'operations']]);

it.skipIf(!url)('groups confirmed sales by UTC day and breaks unit ties by SKU', async () => {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const app = createApp(client, tokens);
  const dates = { from: '2001-06-01', to: '2001-06-04' };
  const report = (name, filters = {}) => request(app).get('/api/v1/reports/' + name)
    .set('Authorization', 'Bearer reports').query({ ...dates, ...filters }).expect(200);

  try {
    expect((await client.query('SELECT current_database() AS name')).rows[0].name).toMatch(/_test$/);
    await client.query('BEGIN');
    await client.query("SET LOCAL TIME ZONE 'Asia/Kolkata'");
    const warehouses = await client.query('SELECT id FROM warehouses ORDER BY id LIMIT 2');
    const [first, second] = warehouses.rows;
    const tag = randomUUID().toUpperCase();
    const products = await client.query(`
      INSERT INTO products (sku, name, category_id, price)
      SELECT $1 || letter, letter, (SELECT min(id) FROM categories), 1.25
      FROM (VALUES ('A'), ('B')) AS names(letter) RETURNING id, name
    `, [tag]);
    const [a, b] = products.rows;

    async function order(warehouse, time, total, cancelled = false) {
      const result = await client.query(`
        INSERT INTO orders (external_order_id, customer_ref, warehouse_id, idempotency_key,
          request_hash, status, total_amount, created_at, cancelled_at)
        VALUES ($1, 'customer', $2, $1, 'hash', $3, $4, $5, $6) RETURNING id
      `, [randomUUID(), warehouse.id, cancelled ? 'CANCELLED' : 'CONFIRMED',
        total, time, cancelled ? '2001-07-01T00:00:00Z' : null]);
      return result.rows[0].id;
    }

    const start = await order(first, '2001-06-01T00:00:00Z', '3.75');
    const end = await order(second, '2001-06-03T23:59:59.999Z', '1.25');
    const cancelled = await order(first, '2001-06-02T12:00:00Z', '12.50', true);
    await order(first, '2001-06-04T00:00:00Z', '99.00');
    await order(first, '2001-05-31T23:59:59Z', '99.00');
    await client.query(`
      INSERT INTO order_items (order_id, product_id, quantity, unit_price)
      VALUES ($1,$4,1,1.25), ($1,$5,2,1.25), ($2,$4,1,1.25), ($3,$5,10,1.25)
    `, [start, end, cancelled, a.id, b.id]);

    expect((await report('sales')).body).toEqual({
      days: [
        { date: '2001-06-01', orderCount: 1, revenue: '3.75' },
        { date: '2001-06-02', orderCount: 0, revenue: '0.00' },
        { date: '2001-06-03', orderCount: 1, revenue: '1.25' }
      ],
      totalRevenue: '5.00'
    });
    expect((await report('sales', { warehouseId: first.id })).body.totalRevenue).toBe('3.75');
    expect((await report('top-products')).body.items).toEqual([
      { sku: tag + 'A', name: 'A', units: 2 }, { sku: tag + 'B', name: 'B', units: 2 }
    ]);
    const ranked = await report('top-products', { warehouseId: first.id, limit: 1 });
    expect(ranked.body.items).toEqual([{ sku: tag + 'B', name: 'B', units: 2 }]);
  } finally {
    await client.query('ROLLBACK');
    await client.end();
  }
}, 15000);

it.skipIf(!url || !redisUrl)('refreshes Redis after checkout and cancellation and tolerates an outage', async () => {
  const redis = createRedis(redisUrl, { warn: vi.fn() }, 'test:' + randomUUID() + ':');
  const pool = new pg.Pool({ connectionString: url });
  const app = createApp(pool, tokens, null, redis);
  const sku = randomUUID().toUpperCase();
  try {
    await once(redis, 'ready');
    expect((await pool.query('SELECT current_database() AS name')).rows[0].name).toMatch(/_test$/);
    const warehouseId = (await pool.query('SELECT max(id) AS id FROM warehouses')).rows[0].id;
    await pool.query(`
      INSERT INTO products (sku, name, category_id, price)
      SELECT $1, 'Redis test', min(id), 7.25 FROM categories
    `, [sku]);
    await request(app).post('/api/v1/inventory/restock').set('Authorization', 'Bearer ops')
      .send({ warehouseId, sku, receiptRef: sku, quantity: 3 }).expect(201);
    const today = new Date().toISOString().slice(0, 10);
    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const sales = () => request(app).get('/api/v1/reports/sales').set('Authorization', 'Bearer reports')
      .query({ from: today, to: tomorrow, warehouseId }).expect(200);
    const place = key => request(app).post('/api/v1/orders').set('Authorization', 'Bearer store')
      .set('Idempotency-Key', key)
      .send({ warehouseId, customerRef: 'test', externalOrderId: key, items: [{ sku, quantity: 1 }] }).expect(201);

    const before = (await sales()).body;
    const generation = await redis.get('stockflow:sales:generation');
    const key = `stockflow:sales:${generation}:${warehouseId}:${today}:${tomorrow}`;
    expect(await redis.ttl(key)).toBeGreaterThan(0);
    expect(await redis.ttl(key)).toBeLessThanOrEqual(30);
    const query = vi.spyOn(pool, 'query');
    expect((await sales()).body).toEqual(before);
    expect(query).not.toHaveBeenCalled();
    query.mockRestore();

    const order = await place(randomUUID());
    expect(Number((await sales()).body.totalRevenue)).toBeCloseTo(Number(before.totalRevenue) + 7.25);
    await request(app).post('/api/v1/orders/' + order.body.id + '/cancel')
      .set('Authorization', 'Bearer store').send({}).expect(200);
    expect((await sales()).body).toEqual(before);

    await redis.del('stockflow:sales:generation');
    redis.disconnect();
    await place(randomUUID());
    expect(Number((await sales()).body.totalRevenue)).toBeCloseTo(Number(before.totalRevenue) + 7.25);
  } finally {
    redis.disconnect();
    await pool.end();
  }
}, 20000);
