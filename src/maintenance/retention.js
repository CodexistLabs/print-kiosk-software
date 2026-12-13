// POPIA retention. Removes customer details from old orders and deletes old photos.
// Only counts are logged, never names or phone numbers.
import fs from 'node:fs/promises';
import path from 'node:path';
import { libraryPaths } from '../ingest/importer.js';
import { FILTERS } from '../images/filters.js';

const DAY_MS = 86_400_000;
export const REMOVED_NAME = 'Removed (POPIA)';
// Orders in these states may still need their photos (production, reprint before collection).
const OPEN_STATUSES = ['new', 'printing', 'ready'];

function iso(ms) {
  return new Date(ms).toISOString();
}

export function createRetention({ db, config, logger = console }) {
  const dirs = libraryPaths(config.paths.dataDir);
  const outbox = path.join(config.paths.dataDir, 'outbox');

  const oldOrders = db.prepare('SELECT id, order_number FROM orders WHERE anonymised_at IS NULL AND created_at < ?');
  const anonymise = db.prepare("UPDATE orders SET customer_name = ?, contact_number = '', anonymised_at = ? WHERE id = ?");
  const oldLabels = db.prepare("UPDATE sessions SET label = NULL WHERE label IS NOT NULL AND status = 'closed' AND created_at < ?");
  const oldPhotos = db.prepare(`
    SELECT p.id, p.stored_name FROM photos p
    LEFT JOIN sessions s ON s.id = p.session_id
    WHERE p.created_at < ?
      AND (s.id IS NULL OR s.status = 'closed')
      AND NOT EXISTS (
        SELECT 1 FROM order_lines l JOIN orders o ON o.id = l.order_id
        WHERE l.photo_id = p.id AND o.status IN (${OPEN_STATUSES.map(() => '?').join(', ')})
      )
    LIMIT 500`);
  const deletePhoto = db.prepare('DELETE FROM photos WHERE id = ?');

  async function removePhotoFiles(storedName) {
    const files = [
      path.join(dirs.originals, storedName),
      path.join(dirs.previews, storedName),
      path.join(dirs.thumbs, storedName),
    ];
    for (const kind of ['thumbs', 'previews']) {
      for (const f of FILTERS) if (f.code !== 'none') files.push(path.join(dirs.filtered, kind, f.code, storedName));
    }
    await Promise.all(files.map((f) => fs.rm(f, { force: true })));
  }

  return {
    async run(now = Date.now()) {
      const { customerDays, photoDays } = config.retention;
      const customerCutoff = iso(now - customerDays * DAY_MS);
      const photoCutoff = iso(now - photoDays * DAY_MS);
      const stamp = iso(now);

      let orders = 0;
      for (const o of oldOrders.all(customerCutoff)) {
        anonymise.run(REMOVED_NAME, stamp, o.id);
        // Local copies of the zip and ticket carry the customer's details too.
        await fs.rm(path.join(outbox, `${o.order_number}.zip`), { force: true });
        await fs.rm(path.join(outbox, `${o.order_number}_ticket.pdf`), { force: true });
        orders += 1;
      }
      const sessions = Number(oldLabels.run(customerCutoff).changes);

      let photos = 0;
      for (;;) {
        const batch = oldPhotos.all(photoCutoff, ...OPEN_STATUSES);
        if (batch.length === 0) break;
        for (const p of batch) {
          await removePhotoFiles(p.stored_name);
          deletePhoto.run(p.id);
          photos += 1;
        }
      }

      const result = { at: stamp, orders, sessions, photos };
      if (orders || sessions || photos) logger.info?.(`[retention] removed customer details from ${orders} orders, ${sessions} session labels; deleted ${photos} photos`);
      return result;
    },
  };
}
