-- Find the first receipt without scanning the entire receipt history.
CREATE INDEX receipts_warehouse_product_created
ON receipts (warehouse_id, product_id, created_at);

-- The forecast reads only sales for one warehouse and product.
CREATE INDEX sales_warehouse_product_created
ON stock_movements (warehouse_id, product_id, created_at)
WHERE type = 'SALE';
