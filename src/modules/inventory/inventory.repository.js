export async function warehouseExists(db, warehouseId) {
  const result = await db.query('SELECT id FROM warehouses WHERE id = $1', [warehouseId]);
  return result.rowCount > 0;
}

export async function getBalance(db, warehouseId, sku) {
  const result = await db.query(`
    SELECT p.id, COALESCE(i.quantity, 0) AS quantity, i.updated_at AS "updatedAt"
    FROM products p
    LEFT JOIN inventory i ON i.product_id = p.id AND i.warehouse_id = $1
    WHERE p.sku = $2
  `, [warehouseId, sku]);
  return result.rows[0];
}

export async function getLowStock(db, filters) {
  const { warehouseId, threshold, afterId, limit } = filters;
  const result = await db.query(`
    SELECT p.id, p.sku, COALESCE(i.quantity, 0) AS quantity
    FROM products p
    LEFT JOIN inventory i ON i.product_id = p.id AND i.warehouse_id = $1
    WHERE p.id > $2 AND COALESCE(i.quantity, 0) <= $3
    ORDER BY p.id
    LIMIT $4
  `, [warehouseId, afterId, threshold, limit + 1]);
  return result.rows;
}

export async function getMovements(db, productId, filters) {
  const { warehouseId, afterId, limit } = filters;
  const result = await db.query(`
    SELECT id, type, quantity, created_at AS "createdAt",
           receipt_id AS "receiptId", order_id AS "orderId"
    FROM stock_movements
    WHERE warehouse_id = $1 AND product_id = $2 AND id > $3
    ORDER BY id
    LIMIT $4
  `, [warehouseId, productId, afterId, limit + 1]);
  return result.rows;
}

export async function insertReceipt(client, data, productId, hash) {
  const result = await client.query(`
    INSERT INTO receipts (receipt_ref, request_hash, warehouse_id, product_id, quantity, balance_after)
    VALUES ($1, $2, $3, $4, $5, 0)
    ON CONFLICT (receipt_ref) DO NOTHING
    RETURNING id
  `, [data.receiptRef, hash, data.warehouseId, productId, data.quantity]);
  return result.rows[0]?.id;
}

export async function findReceipt(db, receiptRef) {
  const result = await db.query(`
    SELECT id AS "receiptId", request_hash AS hash, balance_after AS "balanceAfter"
    FROM receipts WHERE receipt_ref = $1
  `, [receiptRef]);
  return result.rows[0];
}

export async function addStock(client, warehouseId, productId, quantity) {
  const result = await client.query(`
    INSERT INTO inventory (warehouse_id, product_id, quantity)
    VALUES ($1, $2, $3)
    ON CONFLICT (warehouse_id, product_id) DO UPDATE
    SET quantity = inventory.quantity + EXCLUDED.quantity, updated_at = clock_timestamp()
    RETURNING quantity
  `, [warehouseId, productId, quantity]);
  return result.rows[0].quantity;
}

export async function finishReceipt(client, receiptId, balanceAfter) {
  await client.query('UPDATE receipts SET balance_after = $1 WHERE id = $2', [balanceAfter, receiptId]);
  await client.query(`
    INSERT INTO stock_movements (warehouse_id, product_id, type, quantity, receipt_id)
    SELECT warehouse_id, product_id, 'RESTOCK', quantity, id
    FROM receipts WHERE id = $1
  `, [receiptId]);
}
