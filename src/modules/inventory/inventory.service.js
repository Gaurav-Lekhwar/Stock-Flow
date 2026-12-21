import { createHash } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { ApiError } from '../../middleware/errors.js';
import * as inventory from './inventory.repository.js';

async function checkWarehouse(db, warehouseId) {
  if (!await inventory.warehouseExists(db, warehouseId)) {
    throw new ApiError(404, 'WAREHOUSE_NOT_FOUND', 'Warehouse not found');
  }
}

async function findProduct(db, warehouseId, sku) {
  await checkWarehouse(db, warehouseId);
  const product = await inventory.getBalance(db, warehouseId, sku);
  if (!product) {
    throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
  }
  return product;
}

export async function getBalance(pool, { warehouseId, sku }) {
  const { quantity, updatedAt } = await findProduct(pool, warehouseId, sku);
  return { warehouseId, sku, quantity, updatedAt };
}

function makePage(rows, limit) {
  if (rows.length <= limit) return { items: rows, nextCursor: null };
  return { items: rows.slice(0, limit), nextCursor: rows[limit - 1].id };
}

export async function getLowStock(pool, filters) {
  await checkWarehouse(pool, filters.warehouseId);
  const rows = await inventory.getLowStock(pool, filters);
  const page = makePage(rows, filters.limit);
  page.items = page.items.map(({ sku, quantity }) => ({ sku, quantity }));
  return page;
}

export async function getMovements(pool, filters) {
  const product = await findProduct(pool, filters.warehouseId, filters.sku);
  const rows = await inventory.getMovements(pool, product.id, filters);
  const page = makePage(rows, filters.limit);
  for (const item of page.items) {
    if (item.receiptId === null) delete item.receiptId;
    if (item.orderId === null) delete item.orderId;
  }
  return page;
}

function replay(receipt, hash) {
  if (receipt.hash !== hash) {
    throw new ApiError(409, 'RECEIPT_CONFLICT', 'Receipt reference already used for a different delivery');
  }
  return { receiptId: receipt.receiptId, balanceAfter: receipt.balanceAfter, created: false };
}

async function receive(client, data, hash) {
  const { warehouseId, sku, quantity, receiptRef } = data;
  const product = await findProduct(client, warehouseId, sku);
  const receiptId = await inventory.insertReceipt(client, data, product.id, hash);

  if (!receiptId) {
    // A separate query sees the receipt committed by a competing request.
    const receipt = await inventory.findReceipt(client, receiptRef);
    return replay(receipt, hash);
  }

  const balanceAfter = await inventory.addStock(client, warehouseId, product.id, quantity);
  await inventory.finishReceipt(client, receiptId, balanceAfter);
  return { receiptId, balanceAfter, created: true };
}

async function saveReceipt(pool, data, hash) {
  const client = await pool.connect();
  let committing = false;
  let discard = false;

  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    const result = await receive(client, data, hash);
    committing = true;
    await client.query('COMMIT');
    return result;
  } catch (error) {
    // A dropped connection during COMMIT can leave the outcome unknown.
    if (committing && !canRetry(error)) {
      discard = true;
      return null;
    }

    try {
      await client.query('ROLLBACK');
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}

function canRetry(error) {
  // PostgreSQL deadlock or serialization failure.
  return error.code === '40P01' || error.code === '40001';
}

export async function restock(pool, data) {
  const fields = [data.receiptRef, data.warehouseId, data.sku, data.quantity];
  const hash = createHash('sha256').update(JSON.stringify(fields)).digest('hex');

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const result = await saveReceipt(pool, data, hash);
      if (result) return result;

      const receipt = await inventory.findReceipt(pool, data.receiptRef);
      if (receipt) return replay(receipt, hash);
      throw new ApiError(503, 'RECEIPT_UNCONFIRMED', 'Retry with the same receipt reference');
    } catch (error) {
      if (!canRetry(error) || attempt === 3) throw error;
      await wait(10 + Math.random() * 40);
    }
  }
}
