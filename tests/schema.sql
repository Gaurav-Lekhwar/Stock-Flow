-- Run as stockflow_migrator against an empty, migrated test database.
BEGIN;

DO $$
BEGIN
  ASSERT current_database() LIKE '%\_test', 'Use a test database';
  ASSERT (SELECT count(*) FROM schema_migrations WHERE filename = '001_initial_schema.sql') = 1;
  ASSERT NOT has_table_privilege('stockflow', 'schema_migrations', 'INSERT');
  ASSERT NOT has_table_privilege('stockflow', 'stock_movements', 'UPDATE');
END $$;

-- Explicit fixture IDs keep tests independent of sequence counters after rollback.
INSERT INTO categories (id, name) OVERRIDING SYSTEM VALUE VALUES (1, 'Keyboards');
INSERT INTO warehouses (id, name, location) OVERRIDING SYSTEM VALUE VALUES (1, 'Main', 'Delhi');
INSERT INTO products (id, sku, name, category_id, price) OVERRIDING SYSTEM VALUE VALUES (1, 'KB01', 'Keyboard', 1, 500);
INSERT INTO receipts (id, receipt_ref, request_hash, warehouse_id, product_id, quantity, balance_after)
OVERRIDING SYSTEM VALUE VALUES (1, 'R1', 'hash', 1, 1, 10, 10);
INSERT INTO inventory (warehouse_id, product_id, quantity) VALUES (1, 1, 10);
INSERT INTO orders (id, external_order_id, customer_ref, warehouse_id, idempotency_key, request_hash, status, total_amount)
OVERRIDING SYSTEM VALUE VALUES (1, 'O1', 'C1', 1, 'key', 'hash', 'CONFIRMED', 1000);
INSERT INTO order_items (order_id, product_id, quantity, unit_price) VALUES (1, 1, 2, 500);
INSERT INTO stock_movements (warehouse_id, product_id, type, quantity, receipt_id, order_id)
VALUES (1, 1, 'RESTOCK', 10, 1, NULL), (1, 1, 'SALE', 2, NULL, 1), (1, 1, 'RETURN', 2, NULL, 1);

DO $$
BEGIN
  BEGIN
    UPDATE inventory SET quantity = -1;
    RAISE EXCEPTION 'Accepted negative stock';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    UPDATE orders SET status = 'CANCELLED';
    RAISE EXCEPTION 'Accepted cancellation without a timestamp';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO stock_movements (warehouse_id, product_id, type, quantity, order_id)
    VALUES (1, 1, 'SALE', 2, 1);
    RAISE EXCEPTION 'Accepted duplicate sale';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO stock_movements (warehouse_id, product_id, type, quantity, order_id)
    VALUES (1, 1, 'RESTOCK', 2, 1);
    RAISE EXCEPTION 'Accepted restock without a receipt';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;

ROLLBACK;
