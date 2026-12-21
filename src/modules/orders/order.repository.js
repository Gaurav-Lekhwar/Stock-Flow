export async function insertOrder(client, data, key, hash) {
  const result = await client.query(`
    INSERT INTO orders (external_order_id, customer_ref, warehouse_id, idempotency_key,
                        request_hash, status, total_amount)
    VALUES ($1, $2, $3, $4, $5, 'CONFIRMED', 0)
    ON CONFLICT DO NOTHING
    RETURNING id
  `, [data.externalOrderId, data.customerRef, data.warehouseId, key, hash]);
  return result.rows[0]?.id;
}

export async function findMatchingOrder(db, key, externalOrderId, hash) {
  const result = await db.query(`
    SELECT id FROM orders
    WHERE idempotency_key = $1 AND external_order_id = $2 AND request_hash = $3
  `, [key, externalOrderId, hash]);
  return result.rows[0]?.id;
}

export async function getProducts(client, skus) {
  const result = await client.query(`
    SELECT id, sku, price FROM products WHERE sku = ANY($1::text[]) ORDER BY id
  `, [skus]);
  return result.rows;
}

export async function lockStock(client, warehouseId, productIds) {
  await client.query(`
    SELECT product_id FROM inventory
    WHERE warehouse_id = $1 AND product_id = ANY($2::bigint[])
    ORDER BY product_id FOR UPDATE
  `, [warehouseId, productIds]);
}

export async function deductStock(client, warehouseId, productId, quantity) {
  const result = await client.query(`
    UPDATE inventory SET quantity = quantity - $3, updated_at = clock_timestamp()
    WHERE warehouse_id = $1 AND product_id = $2 AND quantity >= $3
  `, [warehouseId, productId, quantity]);
  return result.rowCount === 1;
}

export async function insertItem(client, orderId, product, quantity) {
  await client.query(`
    INSERT INTO order_items (order_id, product_id, quantity, unit_price)
    VALUES ($1, $2, $3, $4)
  `, [orderId, product.id, quantity, product.price]);
}

export async function recordMovement(client, orderId, warehouseId, productId, quantity, type) {
  await client.query(`
    INSERT INTO stock_movements (order_id, warehouse_id, product_id, quantity, type)
    VALUES ($1, $2, $3, $4, $5)
  `, [orderId, warehouseId, productId, quantity, type]);
}

export async function updateTotal(client, orderId) {
  await client.query(`
    UPDATE orders SET total_amount = (
      SELECT SUM(quantity * unit_price) FROM order_items WHERE order_id = $1
    ) WHERE id = $1
  `, [orderId]);
}

export async function findOrder(db, orderId) {
  const result = await db.query(`
    SELECT id, external_order_id AS "externalOrderId", customer_ref AS "customerRef",
           warehouse_id AS "warehouseId", status, total_amount AS "totalAmount",
           created_at AS "createdAt", cancelled_at AS "cancelledAt"
    FROM orders WHERE id = $1
  `, [orderId]);
  return result.rows[0];
}

export async function getItems(db, orderId) {
  const result = await db.query(`
    SELECT p.id, p.sku, i.quantity, i.unit_price AS "unitPrice"
    FROM order_items i JOIN products p ON p.id = i.product_id
    WHERE i.order_id = $1 ORDER BY p.id
  `, [orderId]);
  return result.rows;
}

export async function lockOrder(client, orderId) {
  const result = await client.query(`
    SELECT warehouse_id AS "warehouseId", status FROM orders WHERE id = $1 FOR UPDATE
  `, [orderId]);
  return result.rows[0];
}

export async function markCancelled(client, orderId) {
  await client.query(`
    UPDATE orders SET status = 'CANCELLED', cancelled_at = clock_timestamp() WHERE id = $1
  `, [orderId]);
}
