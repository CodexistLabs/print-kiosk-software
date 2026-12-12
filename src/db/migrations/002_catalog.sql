-- Print products (sizes), substrates and the VAT-inclusive price matrix.
CREATE TABLE products (
  id          INTEGER PRIMARY KEY,
  code        TEXT    NOT NULL UNIQUE,
  category    TEXT    NOT NULL CHECK (category IN ('standard', 'large_format')),
  name        TEXT    NOT NULL,
  width_mm    INTEGER NOT NULL CHECK (width_mm > 0),
  height_mm   INTEGER NOT NULL CHECK (height_mm > 0),
  active      INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  sort_order  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE substrates (
  id           INTEGER PRIMARY KEY,
  code         TEXT    NOT NULL UNIQUE,
  name         TEXT    NOT NULL,
  description  TEXT,
  active       INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  sort_order   INTEGER NOT NULL DEFAULT 0
);

-- One row per sellable combination. Standard prints use the photo paper substrate.
-- price_cents is the retail unit price in ZAR cents, VAT inclusive.
CREATE TABLE prices (
  product_id    INTEGER NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  substrate_id  INTEGER NOT NULL REFERENCES substrates (id) ON DELETE CASCADE,
  price_cents   INTEGER NOT NULL CHECK (price_cents >= 0),
  PRIMARY KEY (product_id, substrate_id)
);

CREATE TABLE settings (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);
