// Photo records. File handling lives in ingest/importer.js.
export function createPhotoService(db) {
  const q = {
    bySha: db.prepare('SELECT * FROM photos WHERE sha256 = ?'),
    byId: db.prepare('SELECT * FROM photos WHERE id = ?'),
    insert: db.prepare(`INSERT INTO photos (session_id, original_name, stored_name, sha256, width, height, bytes, taken_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`),
    forSession: db.prepare('SELECT * FROM photos WHERE session_id = ? ORDER BY created_at, id'),
    unassigned: db.prepare('SELECT * FROM photos WHERE session_id IS NULL ORDER BY created_at, id'),
    assign: db.prepare('UPDATE photos SET session_id = ? WHERE id = ?'),
  };

  return {
    findBySha(sha) {
      return q.bySha.get(sha) ?? null;
    },
    get(id) {
      return q.byId.get(id) ?? null;
    },
    insert(p) {
      const { lastInsertRowid } = q.insert.run(
        p.sessionId ?? null, p.originalName, p.storedName, p.sha256, p.width, p.height, p.bytes, p.takenAt ?? null,
      );
      return q.byId.get(lastInsertRowid);
    },
    listForSession(sessionId) {
      return sessionId === null ? q.unassigned.all() : q.forSession.all(sessionId);
    },
    assign(photoId, sessionId) {
      return q.assign.run(sessionId, photoId).changes === 1;
    },
  };
}
