INSERT INTO categories (name) VALUES
  ('Keyboards'),
  ('Mice'),
  ('Monitors'),
  ('Headphones'),
  ('Cables')
ON CONFLICT (name) DO NOTHING;

INSERT INTO warehouses (name, location) VALUES
  ('Delhi Warehouse', 'New Delhi, Delhi'),
  ('Mumbai Warehouse', 'Mumbai, Maharashtra'),
  ('Bengaluru Warehouse', 'Bengaluru, Karnataka')
ON CONFLICT (name) DO NOTHING;
