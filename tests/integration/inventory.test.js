import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import * as inventory from '../../src/modules/inventory/inventory.repository.js';
import { createApp } from '../../src/app.js';

const url = process.env.TEST_DATABASE_URL;

it.skipIf(!url)('records each delivery once across concurrent requests', async () => {
  const pool = new pg.Pool({ connectionString: url });
  const app = createApp(pool, new Map([['ops', 'operations'], ['store', 'checkout']]));
  const path = '/api/v1/inventory';
  const get = (route, query, token = 'ops') => request(app).get(path + route)
    .set('Authorization', 'Bearer ' + token).query(query);
  const post = body => request(app).post(path + '/restock')
    .set('Authorization', 'Bearer ops').send(body);

  try {
    const db = await pool.query('SELECT current_database() AS name');
    expect(db.rows[0].name).toMatch(/_test$/);
    const warehouses = await pool.query('SELECT id FROM warehouses ORDER BY id LIMIT 2');
    const warehouseId = warehouses.rows[0].id;
    const other = warehouses.rows[1].id;
    const sku = randomUUID().toUpperCase();
    const products = await pool.query(`
      INSERT INTO products (sku, name, category_id, price)
      SELECT $1, 'Keyboard', id, 799 FROM categories ORDER BY id LIMIT 1 RETURNING id
    `, [sku]);
    const productId = products.rows[0].id;
    const filters = { warehouseId, sku };
    const delivery = { ...filters, receiptRef: sku + '-A', quantity: 10 };
    const before = await get('', filters, 'store').expect(200);
    expect(before.body).toEqual({ ...filters, quantity: 0, updatedAt: null });
    const low = { warehouseId, threshold: 0, afterId: String(BigInt(productId) - 1n) };
    expect((await get('/low-stock', low)).body.items).toContainEqual({ sku, quantity: 0 });

    const concurrent = await Promise.all([post(delivery), post(delivery)]);
    expect(concurrent.map(r => r.status).sort()).toEqual([200, 201]);
    const original = concurrent[0].body;
    expect(original).toEqual({ receiptId: expect.any(String), balanceAfter: 10 });
    expect(concurrent[1].body).toEqual(original);

    const conflict = await post({ ...delivery, quantity: 3 }).expect(409);
    expect(conflict.body.error.code).toBe('RECEIPT_CONFLICT');
    await post({ ...delivery, warehouseId: other }).expect(409);
    await Promise.all([
      post({ ...delivery, receiptRef: sku + '-B', quantity: 2 }).expect(201),
      post({ ...delivery, receiptRef: sku + '-C', quantity: 5 }).expect(201)
    ]);
    await post({ ...delivery, warehouseId: Number(warehouseId) }).expect(200, original);
    const balance = await get('', filters).expect(200);
    expect(balance.body).toEqual({ ...filters, quantity: 17, updatedAt: expect.any(String) });
    expect((await get('', { warehouseId: other, sku })).body.quantity).toBe(0);
    expect((await get('/low-stock', low)).body.items).not.toContainEqual({ sku, quantity: 17 });
    const inclusive = await get('/low-stock', { ...low, threshold: 17 });
    expect(inclusive.body.items).toContainEqual({ sku, quantity: 17 });

    const first = await get('/movements', { ...filters, limit: 1 }).expect(200);
    const movement = first.body.items[0];
    expect(movement).toEqual({
      id: expect.any(String), createdAt: expect.any(String), type: 'RESTOCK',
      quantity: 10, receiptId: original.receiptId
    });
    expect(first.body.nextCursor).toBe(movement.id);
    const rest = await get('/movements', { ...filters, afterId: first.body.nextCursor });
    expect(rest.body.items.map(row => row.quantity).sort()).toEqual([2, 5]);
    expect(rest.body.nextCursor).toBeNull();

    // Fail after updating the balance to verify PostgreSQL rolls both writes back.
    vi.spyOn(inventory, 'finishReceipt').mockRejectedValueOnce(new Error('Test failure'));
    await post({ ...delivery, warehouseId: other, receiptRef: sku + '-D' }).expect(500);
    expect((await get('', { warehouseId: other, sku })).body.quantity).toBe(0);
    const receipts = await pool.query('SELECT quantity FROM receipts WHERE product_id = $1', [productId]);
    expect(receipts.rowCount).toBe(3);
    expect((await get('/movements', { warehouseId: other, sku })).body.items).toEqual([]);
  } finally {
    vi.restoreAllMocks();
    await pool.end();
  }
}, 30000);
