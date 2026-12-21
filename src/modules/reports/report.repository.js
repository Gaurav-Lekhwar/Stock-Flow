export async function getSales(pool, { from, to, warehouseId }) {
  const result = await pool.query(`
    WITH daily_sales AS (
      SELECT (created_at AT TIME ZONE 'UTC')::date AS day,
             COUNT(*)::int AS orders, SUM(total_amount) AS revenue
      FROM orders
      WHERE status = 'CONFIRMED'
        AND created_at >= ($1::date::timestamp AT TIME ZONE 'UTC')
        AND created_at < ($2::date::timestamp AT TIME ZONE 'UTC')
        AND ($3::bigint IS NULL OR warehouse_id = $3)
      GROUP BY 1
    )
    SELECT to_char($1::date + n, 'YYYY-MM-DD') AS date,
           COALESCE(orders, 0) AS "orderCount",
           COALESCE(revenue, 0.00) AS revenue,
           COALESCE(SUM(revenue) OVER (), 0.00) AS "totalRevenue"
    FROM generate_series(0, $2::date - $1::date - 1) AS dates(n)
    LEFT JOIN daily_sales ON day = $1::date + n
    ORDER BY n
  `, [from, to, warehouseId]);

  const days = result.rows.map(({ date, orderCount, revenue }) => ({ date, orderCount, revenue }));
  return { days, totalRevenue: result.rows[0].totalRevenue };
}

export async function getTopProducts(pool, { from, to, warehouseId, limit }) {
  const result = await pool.query(`
    SELECT p.sku, p.name, SUM(i.quantity) AS units
    FROM orders o
    JOIN order_items i ON i.order_id = o.id
    JOIN products p ON p.id = i.product_id
    WHERE o.status = 'CONFIRMED'
      AND o.created_at >= ($1::date::timestamp AT TIME ZONE 'UTC')
      AND o.created_at < ($2::date::timestamp AT TIME ZONE 'UTC')
      AND ($3::bigint IS NULL OR o.warehouse_id = $3)
    GROUP BY p.id
    ORDER BY units DESC, p.sku COLLATE "C" ASC
    LIMIT $4
  `, [from, to, warehouseId, limit]);

  return result.rows.map(row => ({ ...row, units: Number(row.units) }));
}
