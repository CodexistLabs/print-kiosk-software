-- POPIA retention: when an order's customer details were removed.
ALTER TABLE orders ADD COLUMN anonymised_at TEXT;
CREATE INDEX orders_anonymised ON orders (anonymised_at, created_at);
CREATE INDEX photos_created ON photos (created_at);
