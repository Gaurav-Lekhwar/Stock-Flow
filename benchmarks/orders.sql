-- 100 customers, 3 warehouses and 90 days of sales starting January 1.
INSERT INTO orders (external_order_id, customer_ref, warehouse_id, idempotency_key,
                    request_hash, status, total_amount, created_at)
SELECT 'order-' || n, 'C-' || (n % 100), 1 + n % 3, 'key-' || n,
       repeat('a', 64), 'CONFIRMED', 10.00 + n % 500,
       TIMESTAMPTZ '2026-01-01 00:00:00+00' + (n % 7776) * INTERVAL '1000 seconds'
FROM generate_series($1::integer, $2::integer) AS data(n);
