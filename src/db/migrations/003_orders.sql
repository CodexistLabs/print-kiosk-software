CREATE TABLE orders (
  id              INTEGER PRIMARY KEY,
  order_number    TEXT    NOT NULL UNIQUE,
  request_id      TEXT    NOT NULL UNIQUE,      -- client idempotency key, stops double submits
  session_id      INTEGER REFERENCES sessions (id) ON DELETE SET NULL,
  customer_name   TEXT    NOT NULL,
  contact_number  TEXT    NOT NULL,
  pickup_at       TEXT    NOT NULL,             -- ISO 8601 UTC
  status          TEXT    NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'printing', 'ready', 'collected', 'cancelled')),
  item_count      INTEGER NOT NULL,
  total_cents     INTEGER NOT NULL,
  vat_cents       INTEGER NOT NULL,
  vat_rate        REAL    NOT NULL,
  export_status   TEXT    NOT NULL DEFAULT 'pending' CHECK (export_status IN ('pending', 'processing', 'saved', 'failed')),
  export_error    TEXT,
  export_path     TEXT,
  ticket_printed  INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX orders_created ON orders (created_at);
CREATE INDEX orders_export ON orders (export_status);

-- Lines keep a snapshot of names, sizes and prices so later catalog edits never change an order.
CREATE TABLE order_lines (
  id              INTEGER PRIMARY KEY,
  order_id        INTEGER NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  line_no         INTEGER NOT NULL,
  photo_id        INTEGER REFERENCES photos (id) ON DELETE SET NULL,
  photo_name      TEXT    NOT NULL,
  product_code    TEXT    NOT NULL,
  product_name    TEXT    NOT NULL,
  category        TEXT    NOT NULL,
  width_mm        INTEGER NOT NULL,
  height_mm       INTEGER NOT NULL,
  substrate_code  TEXT    NOT NULL,
  substrate_name  TEXT    NOT NULL,
  filter          TEXT    NOT NULL,
  fit             TEXT    NOT NULL,
  quantity        INTEGER NOT NULL,
  unit_cents      INTEGER NOT NULL,
  line_cents      INTEGER NOT NULL,
  UNIQUE (order_id, line_no)
);
