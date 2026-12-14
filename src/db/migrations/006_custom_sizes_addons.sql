-- Custom sizes: a per square metre rate per material. A material with a rate can be ordered at any size within its limits.
CREATE TABLE substrate_rates (
  substrate_id   INTEGER PRIMARY KEY REFERENCES substrates (id) ON DELETE CASCADE,
  per_sqm_cents  INTEGER NOT NULL CHECK (per_sqm_cents > 0),
  min_cents      INTEGER NOT NULL DEFAULT 0 CHECK (min_cents >= 0),
  max_short_mm   INTEGER NOT NULL DEFAULT 1300 CHECK (max_short_mm BETWEEN 100 AND 5000),
  max_long_mm    INTEGER NOT NULL DEFAULT 3000 CHECK (max_long_mm BETWEEN 100 AND 5000)
);

-- Frames (one per line) and extras (any number per line), priced per item, per metre of frame or per square metre.
CREATE TABLE addons (
  id           INTEGER PRIMARY KEY,
  code         TEXT    NOT NULL UNIQUE,
  kind         TEXT    NOT NULL CHECK (kind IN ('frame', 'extra')),
  name         TEXT    NOT NULL,
  description  TEXT,
  unit         TEXT    NOT NULL CHECK (unit IN ('item', 'metre', 'sqm')),
  price_cents  INTEGER NOT NULL CHECK (price_cents >= 0),
  needs_frame  INTEGER NOT NULL DEFAULT 0 CHECK (needs_frame IN (0, 1)),
  active       INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  sort_order   INTEGER NOT NULL DEFAULT 0
);

-- Snapshot of the frame and extras on an order line, e.g. "Frame: Lime; Clear glass".
ALTER TABLE order_lines ADD COLUMN addons TEXT NOT NULL DEFAULT '';
