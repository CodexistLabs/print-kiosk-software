CREATE TABLE sessions (
  id          INTEGER PRIMARY KEY,
  code        TEXT    NOT NULL UNIQUE,
  label       TEXT,
  status      TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  closed_at   TEXT
);

-- Only one capture session may be active at a time.
CREATE UNIQUE INDEX sessions_one_active ON sessions (status) WHERE status = 'active';

CREATE TABLE photos (
  id             INTEGER PRIMARY KEY,
  session_id     INTEGER REFERENCES sessions (id) ON DELETE SET NULL,
  original_name  TEXT    NOT NULL,
  stored_name    TEXT    NOT NULL UNIQUE,
  sha256         TEXT    NOT NULL UNIQUE,
  width          INTEGER NOT NULL,
  height         INTEGER NOT NULL,
  bytes          INTEGER NOT NULL,
  taken_at       TEXT,
  created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX photos_session ON photos (session_id, created_at);
