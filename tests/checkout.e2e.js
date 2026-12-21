// Run inside the test app container. All requests go to its running API.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const base = 'http://127.0.0.1:3000';
const { OPS_TOKEN, CHECKOUT_TOKEN, REPORT_TOKEN } = process.env;
const sku = 'KB-' + randomUUID().toUpperCase();

async function call(path, token, data, status = 200) {
  const response = await fetch(base + path, {
    method: data ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(10000)
  });
  assert.equal(response.status, status, path);
  return response.json();
}

async function checkCheckout(db) {
  assert.equal(process.env.PGDATABASE, 'stockflow_test');
  assert.equal((await db.query('SELECT current_database() AS name')).rows[0].name, 'stockflow_test');
  assert.equal((await call('/health', OPS_TOKEN)).status, 'ok');
  assert.equal((await call('/ready', OPS_TOKEN)).status, 'ready');

  const categoryId = (await db.query('SELECT min(id) AS id FROM categories')).rows[0].id;
  const warehouseId = (await db.query('SELECT min(id) AS id FROM warehouses')).rows[0].id;
  const inventory = '/api/v1/inventory';
  const filters = '?warehouseId=' + warehouseId + '&sku=' + sku;
  const balance = () => call(inventory + filters, CHECKOUT_TOKEN);
  const movements = () => call(inventory + '/movements' + filters, OPS_TOKEN);
  const product = { sku, name: 'USB Keyboard', categoryId, price: '799.00' };

  await call('/api/v1/products', OPS_TOKEN, product, 201);
  const found = await call('/api/v1/products?sku=' + sku, CHECKOUT_TOKEN);
  assert.equal(found.items[0].price, product.price);
  assert.equal((await balance()).quantity, 0);
  const low = await call(inventory + '/low-stock?warehouseId=' + warehouseId +
    '&threshold=0&afterId=' + (BigInt(found.items[0].id) - 1n), OPS_TOKEN);
  assert.equal(low.items[0].sku, sku);

  const receipt = { sku, warehouseId, quantity: 10, receiptRef: randomUUID() };
  const received = await call(inventory + '/restock', OPS_TOKEN, receipt, 201);
  assert.deepEqual(await call(inventory + '/restock', OPS_TOKEN, receipt), received);
  assert.equal((await balance()).quantity, 10);
  assert.equal((await movements()).items.length, 1);

  const day = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const range = '?warehouseId=' + warehouseId + '&from=' + day + '&to=' + tomorrow;
  const sales = () => call('/api/v1/reports/sales' + range, REPORT_TOKEN);
  const before = await sales();

  // The store keeps this record until it knows the outcome.
  const pending = {
    key: randomUUID(),
    body: { externalOrderId: randomUUID(), customerRef: 'C-21', warehouseId, items: [{ sku, quantity: 2 }] }
  };
  const place = () => fetch(base + '/api/v1/orders', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + CHECKOUT_TOKEN,
      'Idempotency-Key': pending.key,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(pending.body),
    signal: AbortSignal.timeout(10000)
  });

  // Discard the first response body after commit, before the store sees the ID.
  const lost = await place();
  assert.equal(lost.status, 201);
  await lost.body.cancel();
  const retry = await place();
  assert.equal(retry.status, 200);
  const order = await retry.json();
  const saved = await db.query('SELECT id FROM orders WHERE external_order_id = $1', [pending.body.externalOrderId]);
  assert.deepEqual(saved.rows, [{ id: order.id }]);
  assert.equal(order.status, 'CONFIRMED');
  assert.equal(order.totalAmount, '1598.00');
  assert.equal((await balance()).quantity, 8);
  const path = '/api/v1/orders/' + order.id;
  assert.deepEqual(await call(path, CHECKOUT_TOKEN), order);
  const during = await sales();
  assert.equal(during.days[0].orderCount, before.days[0].orderCount + 1);
  assert.equal(Number(during.totalRevenue), Number(before.totalRevenue) + 1598);
  const top = await call('/api/v1/reports/top-products' + range, REPORT_TOKEN);
  assert.ok(top.items.length > 0);
  const forecast = await call('/api/v1/forecasts/restock' + filters, REPORT_TOKEN);
  assert.equal(forecast.method, 'INSUFFICIENT_HISTORY');
  assert.equal(forecast.onHand, 8);

  // Simulate a declined payment before dispatch and a repeated cancellation.
  const cancel = () => call(path + '/cancel', CHECKOUT_TOKEN, {});
  const cancelled = await cancel();
  assert.equal(cancelled.status, 'CANCELLED');
  assert.deepEqual(await cancel(), cancelled);
  assert.deepEqual(await (await place()).json(), cancelled);
  assert.equal((await balance()).quantity, 10);
  assert.deepEqual(await sales(), before);
  const history = await movements();
  assert.deepEqual(history.items.map(row => [row.type, row.quantity]), [
    ['RESTOCK', 10], ['SALE', 2], ['RETURN', 2]
  ]);
  console.log('Checkout passed. Stock 0 → 10 → 8 → 10. One order, one sale, one return.');
}

const db = new pg.Client();
await db.connect();
try {
  await checkCheckout(db);
} finally {
  await db.end();
}
