CREATE TABLE categories (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE warehouses (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  location TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE products (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sku VARCHAR(64) NOT NULL UNIQUE CHECK (sku ~ '^[A-Z0-9_-]+$'),
  name TEXT NOT NULL,
  category_id BIGINT NOT NULL REFERENCES categories(id),
  price NUMERIC(12,2) NOT NULL CHECK (price > 0 AND price <> 'NaN'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE inventory (
  warehouse_id BIGINT NOT NULL REFERENCES warehouses(id),
  product_id BIGINT NOT NULL REFERENCES products(id),
  quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (warehouse_id, product_id)
);

CREATE TABLE orders (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  external_order_id VARCHAR(128) NOT NULL UNIQUE,
  customer_ref VARCHAR(128) NOT NULL,
  warehouse_id BIGINT NOT NULL REFERENCES warehouses(id),
  idempotency_key VARCHAR(128) NOT NULL UNIQUE,
  request_hash TEXT NOT NULL,
  status TEXT NOT NULL,
  total_amount NUMERIC(20,2) NOT NULL CHECK (total_amount >= 0 AND total_amount <> 'NaN'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  cancelled_at TIMESTAMPTZ,
  CHECK (
    (status = 'CONFIRMED' AND cancelled_at IS NULL) OR
    (status = 'CANCELLED' AND cancelled_at IS NOT NULL)
  )
);

CREATE TABLE order_items (
  order_id BIGINT NOT NULL REFERENCES orders(id),
  product_id BIGINT NOT NULL REFERENCES products(id),
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 10000),
  unit_price NUMERIC(12,2) NOT NULL CHECK (unit_price > 0 AND unit_price <> 'NaN'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (order_id, product_id)
);

CREATE TABLE receipts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  receipt_ref VARCHAR(128) NOT NULL UNIQUE,
  request_hash TEXT NOT NULL,
  warehouse_id BIGINT NOT NULL REFERENCES warehouses(id),
  product_id BIGINT NOT NULL REFERENCES products(id),
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 10000),
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE stock_movements (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  warehouse_id BIGINT NOT NULL REFERENCES warehouses(id),
  product_id BIGINT NOT NULL REFERENCES products(id),
  type TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  order_id BIGINT REFERENCES orders(id),
  receipt_id BIGINT UNIQUE REFERENCES receipts(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (order_id, product_id, type),
  CHECK (
    (type = 'RESTOCK' AND receipt_id IS NOT NULL AND order_id IS NULL) OR
    (type IN ('SALE', 'RETURN') AND order_id IS NOT NULL AND receipt_id IS NULL)
  )
);

GRANT SELECT ON categories, warehouses TO stockflow;
GRANT SELECT, INSERT ON products, order_items, stock_movements TO stockflow;
GRANT SELECT, INSERT, UPDATE ON inventory, orders, receipts TO stockflow;
