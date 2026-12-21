-- Read-only verification. A mismatch raises an error for psql with ON_ERROR_STOP.
DO $$
BEGIN
  IF EXISTS (
    WITH balances AS (
      SELECT warehouse_id, product_id,
             SUM(CASE WHEN type = 'SALE' THEN -quantity ELSE quantity END) AS expected
      FROM stock_movements
      GROUP BY warehouse_id, product_id
    )
    SELECT 1 FROM inventory i
    FULL JOIN balances b USING (warehouse_id, product_id)
    WHERE i.quantity IS DISTINCT FROM b.expected
  ) THEN
    RAISE EXCEPTION 'Inventory does not match movement history';
  END IF;

  IF EXISTS (
    SELECT 1 FROM receipts r
    LEFT JOIN stock_movements m ON m.receipt_id = r.id
    WHERE m.id IS NULL OR m.quantity <> r.quantity
       OR m.warehouse_id <> r.warehouse_id OR m.product_id <> r.product_id
  ) THEN
    RAISE EXCEPTION 'Receipt does not match its restock movement';
  END IF;

  IF EXISTS (
    SELECT 1 FROM orders o
    LEFT JOIN order_items i ON i.order_id = o.id
    GROUP BY o.id
    HAVING o.total_amount IS DISTINCT FROM SUM(i.quantity * i.unit_price)
  ) THEN
    RAISE EXCEPTION 'Order total does not match its items';
  END IF;

  IF EXISTS (
    WITH expected AS (
      SELECT o.id AS order_id, o.warehouse_id, i.product_id, i.quantity, 'SALE' AS type
      FROM orders o JOIN order_items i ON i.order_id = o.id
      UNION ALL
      SELECT o.id, o.warehouse_id, i.product_id, i.quantity, 'RETURN'
      FROM orders o JOIN order_items i ON i.order_id = o.id
      WHERE o.status = 'CANCELLED'
    )
    SELECT 1 FROM expected e
    FULL JOIN (SELECT * FROM stock_movements WHERE order_id IS NOT NULL) m
      USING (order_id, warehouse_id, product_id, quantity, type)
    WHERE e.order_id IS NULL OR m.id IS NULL
  ) THEN
    RAISE EXCEPTION 'Sale or return does not match the order';
  END IF;
END $$;

SELECT (SELECT count(*) FROM orders) AS orders,
       (SELECT count(*) FROM receipts) AS receipts,
       (SELECT count(*) FROM stock_movements) AS movements,
       (SELECT sum(quantity) FROM inventory) AS units_on_hand;
