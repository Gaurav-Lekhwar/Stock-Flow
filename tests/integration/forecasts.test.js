import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { getHistory } from '../../src/modules/forecasts/forecast.repository.js';

const url = process.env.TEST_DATABASE_URL;

it.skipIf(!url)('uses complete UTC days and leaves inventory unchanged', async () => {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const app = createApp(client, new Map([['reports', 'reporting']]));
  const sku = randomUUID().toUpperCase();
  const get = warehouseId => request(app).get('/api/v1/forecasts/restock')
    .set('Authorization', 'Bearer reports').query({ warehouseId, sku });

  try {
    expect((await client.query('SELECT current_database() AS name')).rows[0].name).toMatch(/_test$/);
    await client.query('BEGIN');
    await client.query("SET LOCAL TIME ZONE 'Asia/Kolkata'");
    const warehouses = await client.query('SELECT id FROM warehouses ORDER BY id LIMIT 2');
    const warehouseId = warehouses.rows[0].id;
    const other = warehouses.rows[1].id;
    await get(warehouseId).expect(404);

    const product = await client.query(`
      INSERT INTO products (sku, name, category_id, price)
      SELECT $1, 'Forecast test', min(id), 1 FROM categories RETURNING id
    `, [sku]);
    const productId = product.rows[0].id;
    await get('9223372036854775807').expect(404);
    const empty = await get(warehouseId).expect(200);
    expect(empty.body).toMatchObject({ historyDays: 0, onHand: 0, suggestedUnits: null });

    const today = new Date().toISOString().slice(0, 10) + 'T00:00:00Z';
    await client.query(`
      INSERT INTO receipts (receipt_ref, request_hash, warehouse_id, product_id, quantity, balance_after, created_at)
      VALUES ($1, 'test', $2, $3, 100, 100, $4::timestamptz - interval '15 days')
    `, [sku, warehouseId, productId, today]);
    await client.query('INSERT INTO inventory (warehouse_id, product_id, quantity) VALUES ($1, $2, 2)',
      [warehouseId, productId]);

    async function sale(daysAgo, quantity, warehouse = warehouseId, cancelled = false) {
      const order = await client.query(`
        INSERT INTO orders (external_order_id, customer_ref, warehouse_id, idempotency_key,
                            request_hash, status, total_amount, cancelled_at)
        VALUES ($1, 'test', $2, $1, 'test', $3, $4, $5) RETURNING id
      `, [randomUUID(), warehouse, cancelled ? 'CANCELLED' : 'CONFIRMED', quantity, cancelled ? today : null]);
      await client.query(`
        INSERT INTO stock_movements (warehouse_id, product_id, type, quantity, order_id, created_at)
        VALUES ($1, $2, 'SALE', $3, $4, $5::timestamptz - $6 * interval '24 hours')
      `, [warehouse, productId, quantity, order.rows[0].id, today, daysAgo]);
      if (cancelled) {
        await client.query(`
          INSERT INTO stock_movements (warehouse_id, product_id, type, quantity, order_id, created_at)
          VALUES ($1, $2, 'RETURN', $3, $4, $5::timestamptz - interval '1 day')
        `, [warehouse, productId, quantity, order.rows[0].id, today]);
      }
    }

    await sale(15, 50); // Receipt day
    await sale(14, 3);
    await sale(14, 5, warehouseId, true);
    await sale(1 / 24, 2); // Yesterday at 23:00 UTC
    await sale(1, 70, other);
    await sale(0, 80); // Today
    await sale(-1, 90); // Future

    const history = await getHistory(client, warehouseId, sku);
    expect(history.sales).toEqual([8, ...Array(12).fill(0), 2]);
    const result = await get(warehouseId).expect(200);
    expect(result.body).toMatchObject({
      historyDays: 14, method: 'BASELINE', forecastUnits: 5, onHand: 2, suggestedUnits: 3
    });
    expect((await get(other)).body.historyDays).toBe(0);

    await client.query("UPDATE receipts SET created_at = created_at - interval '90 days' WHERE receipt_ref = $1", [sku]);
    await sale(57, 1000);
    const longer = await getHistory(client, warehouseId, sku);
    expect(longer.sales).toHaveLength(56);
    expect(longer.sales.reduce((sum, value) => sum + value, 0)).toBe(60);
    const stock = await client.query('SELECT quantity FROM inventory WHERE product_id = $1', [productId]);
    expect(stock.rows).toEqual([{ quantity: 2 }]);
  } finally {
    await client.query('ROLLBACK');
    await client.end();
  }
}, 15000);
