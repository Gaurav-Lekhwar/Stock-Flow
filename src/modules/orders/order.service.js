import { createHash } from 'node:crypto';
import { runTransaction } from '../../config/transaction.js';
import { ApiError } from '../../middleware/errors.js';
import { warehouseExists, addStock } from '../inventory/inventory.repository.js';
import * as orders from './order.repository.js';

export async function getOrder(db, orderId) {
  const order = await orders.findOrder(db, orderId);
  if (!order) throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found');

  const items = await orders.getItems(db, orderId);
  order.items = items.map(({ sku, quantity, unitPrice }) => ({ sku, quantity, unitPrice }));
  return order;
}

function requestHash(data) {
  // The same items in a different order are still the same checkout.
  const lines = data.items.map(item => [item.sku, item.quantity]);
  lines.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const fields = [data.externalOrderId, data.customerRef, data.warehouseId, lines];
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex');
}

async function saveOrder(client, data, key, hash) {
  const { warehouseId, items, externalOrderId } = data;
  if (!await warehouseExists(client, warehouseId)) {
    throw new ApiError(404, 'WAREHOUSE_NOT_FOUND', 'Warehouse not found');
  }

  const orderId = await orders.insertOrder(client, data, key, hash);
  if (!orderId) {
    const existingId = await orders.findMatchingOrder(client, key, externalOrderId, hash);
    if (!existingId) {
      throw new ApiError(409, 'KEY_CONFLICT', 'Order reference or key already used for another checkout');
    }
    return { order: await getOrder(client, existingId), created: false };
  }

  const products = await orders.getProducts(client, items.map(item => item.sku));
  if (products.length !== items.length) {
    throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
  }

  // Lock in product ID order even when two carts list the same SKUs in reverse.
  await orders.lockStock(client, warehouseId, products.map(product => product.id));
  for (const product of products) {
    const { quantity } = items.find(item => item.sku === product.sku);
    const deducted = await orders.deductStock(client, warehouseId, product.id, quantity);
    if (!deducted) throw new ApiError(409, 'INSUFFICIENT_STOCK', 'Stock too low');

    await orders.insertItem(client, orderId, product, quantity);
    await orders.recordMovement(client, orderId, warehouseId, product.id, quantity, 'SALE');
  }

  await orders.updateTotal(client, orderId);
  return { order: await getOrder(client, orderId), created: true };
}

export async function placeOrder(pool, data, key) {
  const hash = requestHash(data);
  const result = await runTransaction(pool, client => saveOrder(client, data, key, hash));
  if (result) return result;

  // A lost COMMIT response does not mean it is safe to deduct stock again.
  const existingId = await orders.findMatchingOrder(pool, key, data.externalOrderId, hash);
  if (!existingId) {
    throw new ApiError(503, 'ORDER_UNCONFIRMED', 'Retry the same order with the same key');
  }
  return { order: await getOrder(pool, existingId), created: false };
}

async function restoreStock(client, orderId) {
  const order = await orders.lockOrder(client, orderId);
  if (!order) throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found');
  if (order.status === 'CANCELLED') return getOrder(client, orderId);

  const items = await orders.getItems(client, orderId);
  await orders.lockStock(client, order.warehouseId, items.map(item => item.id));
  for (const item of items) {
    await addStock(client, order.warehouseId, item.id, item.quantity);
    await orders.recordMovement(client, orderId, order.warehouseId, item.id, item.quantity, 'RETURN');
  }
  await orders.markCancelled(client, orderId);
  return getOrder(client, orderId);
}

export async function cancelOrder(pool, orderId) {
  const result = await runTransaction(pool, client => restoreStock(client, orderId));
  if (result) return result;

  const order = await getOrder(pool, orderId);
  if (order.status === 'CANCELLED') return order;
  throw new ApiError(503, 'CANCELLATION_UNCONFIRMED', 'Retry cancellation for the same order');
}
