// Capture sessions: one active session receives every new photo from the hot folder.
const LABEL_MAX = 80;

export class SessionError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function localDateStamp(now) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

export function sanitizeLabel(label) {
  if (label === undefined || label === null) return null;
  if (typeof label !== 'string') throw new SessionError('label must be a string');
  // Strip control characters, collapse whitespace, cap length.
  const clean = label.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, LABEL_MAX);
  return clean === '' ? null : clean;
}

export function createSessionService(db) {
  const q = {
    active: db.prepare("SELECT * FROM sessions WHERE status = 'active'"),
    byId: db.prepare('SELECT * FROM sessions WHERE id = ?'),
    countForDay: db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE code LIKE ?'),
    insert: db.prepare("INSERT INTO sessions (code, label, status) VALUES (?, ?, 'active')"),
    close: db.prepare("UPDATE sessions SET status = 'closed', closed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND status = 'active'"),
    list: db.prepare(`SELECT s.*, (SELECT COUNT(*) FROM photos p WHERE p.session_id = s.id) AS photo_count
                      FROM sessions s ORDER BY s.id DESC LIMIT ?`),
  };

  return {
    getActive() {
      return q.active.get() ?? null;
    },

    get(id) {
      return q.byId.get(id) ?? null;
    },

    list(limit = 50) {
      return q.list.all(Math.min(Math.max(limit, 1), 200));
    },

    // Starts a new session, closing any currently active one in the same transaction.
    start(label, now = new Date()) {
      const cleanLabel = sanitizeLabel(label);
      db.exec('BEGIN IMMEDIATE');
      try {
        const current = q.active.get();
        if (current) q.close.run(current.id);
        const stamp = localDateStamp(now);
        const { n } = q.countForDay.get(`S${stamp}-%`);
        const code = `S${stamp}-${String(n + 1).padStart(3, '0')}`;
        const { lastInsertRowid } = q.insert.run(code, cleanLabel);
        db.exec('COMMIT');
        return q.byId.get(lastInsertRowid);
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },

    close(id) {
      const result = q.close.run(id);
      if (result.changes === 0) throw new SessionError('Session not found or already closed', 404);
      return q.byId.get(id);
    },
  };
}
