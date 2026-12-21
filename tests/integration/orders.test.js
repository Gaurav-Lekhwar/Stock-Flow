import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('Orders in PostgreSQL', () => {
  const pool = new pg.Pool({ connectionString: url });
  const app = createApp(pool, new Map([['store', 'checkout'], ['ops', 'operations']]));
  const path = '/api/v1/orders';
  let warehouseId;

  beforeAll(async () => {
    const db = await pool.query('SELECT current_database() AS name');
    expect(db.rows[0].name).toMatch(/_test$/);
    const warehouses = await pool.query('SELECT id FROM warehouses ORDER BY id LIMIT 1');
    warehouseId = warehouses.rows[0].id;
  });

  afterAll(async () => {
    await pool.end();
  });

  async function product(quantity, price = '10.25') {
    const sku = randomUUID().toUpperCase();
    const result = await pool.query(`
      INSERT INTO products (sku, name, category_id, price)
      SELECT $1, 'Test product', id, $2 FROM categories ORDER BY id LIMIT 1 RETURNING id
    `, [sku, price]);
    if (quantity > 0) {
      await request(app).post('/api/v1/inventory/restock').set('Authorization', 'Bearer ops')
        .send({ warehouseId, sku, quantity, receiptRef: randomUUID() }).expect(201);
    }
    return { id: result.rows[0].id, sku };
  }

  function checkout(items) {
    return { externalOrderId: randomUUID(), customerRef: 'C-21', warehouseId, items };
  }

  function place(body, key = body.externalOrderId) {
    return request(app).post(path).set('Authorization', 'Bearer store')
      .set('Idempotency-Key', key).send(body);
  }

  function cancel(id) {
    return request(app).post(path + '/' + id + '/cancel').set('Authorization', 'Bearer store').send({});
  }

  async function checkStock(productId, balance, sales, returns) {
    const stock = await pool.query('SELECT quantity FROM inventory WHERE product_id = $1 AND warehouse_id = $2',
      [productId, warehouseId]);
    expect(stock.rows[0].quantity).toBe(balance);
    const result = await pool.query(`
      SELECT type FROM stock_movements WHERE product_id = $1 AND warehouse_id = $2
    `, [productId, warehouseId]);
    expect(result.rows.filter(row => row.type === 'SALE')).toHaveLength(sales);
    expect(result.rows.filter(row => row.type === 'RETURN')).toHaveLength(returns);
  }

  it('confirms one checkout, saves prices and restores stock only once', async () => {
    const a = await product(10);
    const b = await product(5, '0.10');
    const items = [{ sku: a.sku, quantity: 2 }, { sku: b.sku, quantity: 3 }];
    const body = checkout(items);
    const responses = await Promise.all([place(body), place({ ...body, items: [...items].reverse() })]);
    expect(responses.map(r => r.status).sort()).toEqual([200, 201]);
    const order = responses[0].body;
    expect(responses[1].body).toEqual(order);
    expect(order).toEqual({
      ...body, id: expect.any(String), status: 'CONFIRMED', totalAmount: '20.80',
      createdAt: expect.any(String), cancelledAt: null,
      items: [{ ...items[0], unitPrice: '10.25' }, { ...items[1], unitPrice: '0.10' }]
    });
    await request(app).get(path + '/' + order.id).set('Authorization', 'Bearer store').expect(200, order);
    await checkStock(a.id, 8, 1, 0);
    await checkStock(b.id, 2, 1, 0);

    const conflict = await place({ ...body, items: [items[0]] }).expect(409);
    expect(conflict.body.error.code).toBe('KEY_CONFLICT');
    await place(body, randomUUID()).expect(409);
    await place({ ...body, externalOrderId: randomUUID() }, body.externalOrderId).expect(409);
    await place({ ...body, customerRef: 'C-22' }).expect(409);

    const cancellations = await Promise.all([cancel(order.id).expect(200), cancel(order.id).expect(200)]);
    const cancelled = cancellations[0].body;
    expect(cancelled).toEqual({ ...order, status: 'CANCELLED', cancelledAt: expect.any(String) });
    expect(cancellations[1].body).toEqual(cancelled);
    await place(body).expect(200, cancelled);
    await checkStock(a.id, 10, 1, 1);
    await checkStock(b.id, 5, 1, 1);
  }, 30000);

  it('rolls back the first deduction when a second SKU has no stock', async () => {
    const a = await product(3);
    const b = await product(0);
    const body = checkout([{ sku: a.sku, quantity: 2 }, { sku: b.sku, quantity: 1 }]);
    const response = await place(body).expect(409);
    expect(response.body.error.code).toBe('INSUFFICIENT_STOCK');
    await checkStock(a.id, 3, 0, 0);
    const orders = await pool.query('SELECT id FROM orders WHERE external_order_id = $1', [body.externalOrderId]);
    expect(orders.rowCount).toBe(0);
    const lines = await pool.query('SELECT * FROM order_items WHERE product_id = $1', [a.id]);
    expect(lines.rowCount).toBe(0);
  });

  it('limits 100 competing orders to 10 available units', async () => {
    const item = await product(10);
    const requests = Array.from({ length: 100 }, () => place(checkout([{ sku: item.sku, quantity: 1 }])));
    const responses = await Promise.all(requests);
    expect(responses.filter(r => r.status === 201)).toHaveLength(10);
    expect(responses.filter(r => r.status === 409 && r.body.error.code === 'INSUFFICIENT_STOCK')).toHaveLength(90);
    await checkStock(item.id, 0, 10, 0);
  }, 60000);

  it('recovers checkout and cancellation when the commit replies are lost', async () => {
    const item = await product(4);
    // Let PostgreSQL commit the transaction, then simulate a lost reply.
    const unreliablePool = {
      query: pool.query.bind(pool),
      async connect() {
        const client = await pool.connect();
        return {
          release: client.release.bind(client),
          async query(sql, values) {
            const result = await client.query(sql, values);
            if (sql === 'COMMIT') throw new Error('Connection terminated');
            return result;
          }
        };
      }
    };
    const api = createApp(unreliablePool, new Map([['store', 'checkout']]));
    const body = checkout([{ sku: item.sku, quantity: 2 }]);
    const result = await request(api).post(path).set('Authorization', 'Bearer store')
      .set('Idempotency-Key', body.externalOrderId).send(body).expect(200);
    expect(result.body.status).toBe('CONFIRMED');
    await place(body).expect(200, result.body);
    await checkStock(item.id, 2, 1, 0);

    const cancelled = await request(api).post(path + '/' + result.body.id + '/cancel')
      .set('Authorization', 'Bearer store').send({}).expect(200);
    expect(cancelled.body.status).toBe('CANCELLED');
    await checkStock(item.id, 4, 1, 1);
  }, 15000);
});
