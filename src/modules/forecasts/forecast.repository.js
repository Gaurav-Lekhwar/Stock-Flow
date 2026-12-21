// One query keeps the stock balance and sales history on the same snapshot.
export async function getHistory(pool, warehouseId, sku) {
  const result = await pool.query(`
    WITH snapshot AS (
      SELECT statement_timestamp() AS "asOf",
             (statement_timestamp() AT TIME ZONE 'UTC')::date AS today,
             w.id AS warehouse_id, p.id AS product_id,
             COALESCE(i.quantity, 0) AS "onHand",
             (SELECT MIN(r.created_at) FROM receipts r
              WHERE r.warehouse_id = w.id AND r.product_id = p.id) AS first_receipt
      FROM (SELECT 1) AS base
      LEFT JOIN warehouses w ON w.id = $1
      LEFT JOIN products p ON p.sku = $2
      LEFT JOIN inventory i ON i.warehouse_id = w.id AND i.product_id = p.id
    ),
    daily_sales AS (
      SELECT (m.created_at AT TIME ZONE 'UTC')::date AS day, SUM(m.quantity) AS units
      FROM stock_movements m
      JOIN snapshot s ON m.warehouse_id = s.warehouse_id AND m.product_id = s.product_id
      WHERE m.type = 'SALE'
        AND m.created_at >= ((s.today - 56)::timestamp AT TIME ZONE 'UTC')
        AND m.created_at < (s.today::timestamp AT TIME ZONE 'UTC')
      GROUP BY 1
    )
    SELECT s."asOf", s."onHand", s.warehouse_id, s.product_id,
           ARRAY(
             SELECT COALESCE(d.units, 0)
             FROM generate_series(56, 1, -1) AS days(ago)
             LEFT JOIN daily_sales d ON d.day = s.today - ago
             WHERE s.today - ago > (s.first_receipt AT TIME ZONE 'UTC')::date
             ORDER BY ago DESC
           ) AS sales
    FROM snapshot s
  `, [warehouseId, sku]);

  const history = result.rows[0];
  history.sales = history.sales.map(Number);
  return history;
}
