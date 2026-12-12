// Creates orders from a validated quote and tracks their export state.
import { cleanName, cleanPhone, cleanPickup, cleanRequestId, CheckoutError } from './validate.js';

function dayStamp(now) {
  const y = String(now.getFullYear()).slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

export function createOrderService({ db, pricing, catalog, photos }) {
  const q = {
    byId: db.prepare('SELECT * FROM orders WHERE id = ?'),
    byRequest: db.prepare('SELECT * FROM orders WHERE request_id = ?'),
    countDay: db.prepare('SELECT COUNT(*) AS n FROM orders WHERE order_number LIKE ?'),
    insert: db.prepare(`INSERT INTO orders (order_number, request_id, session_id, customer_name, contact_number, pickup_at,
                          item_count, total_cents, vat_cents, vat_rate)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    insertLine: db.prepare(`INSERT INTO order_lines (order_id, line_no, photo_id, photo_name, product_code, product_name, category,
                              width_mm, height_mm, substrate_code, substrate_name, filter, fit, quantity, unit_cents, line_cents)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    lines: db.prepare('SELECT * FROM order_lines WHERE order_id = ? ORDER BY line_no'),
    setExport: db.prepare('UPDATE orders SET export_status = ?, export_error = ?, export_path = COALESCE(?, export_path) WHERE id = ?'),
    pendingExports: db.prepare("SELECT id FROM orders WHERE export_status IN ('pending', 'processing') ORDER BY id"),
    list: db.prepare('SELECT * FROM orders ORDER BY id DESC LIMIT ?'),
    markTicket: db.prepare('UPDATE orders SET ticket_printed = 1 WHERE id = ?'),
    setStatus: db.prepare('UPDATE orders SET status = ? WHERE id = ?'),
    byStatus: db.prepare('SELECT * FROM orders WHERE status = ? ORDER BY id DESC LIMIT ?'),
    search: db.prepare(`SELECT * FROM orders WHERE order_number LIKE ? ESCAPE '\\' OR customer_name LIKE ? ESCAPE '\\' OR contact_number LIKE ? ESCAPE '\\'
                        ORDER BY id DESC LIMIT ?`),
  };

  const STATUSES = ['new', 'printing', 'ready', 'collected', 'cancelled'];

  return {
    get: (id) => q.byId.get(id) ?? null,
    lines: (orderId) => q.lines.all(orderId),
    list(limit = 50, { status, search } = {}) {
      const n = Math.min(Math.max(limit, 1), 200);
      if (typeof search === 'string' && search.trim()) {
        const like = `%${search.trim().slice(0, 40).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
        return q.search.all(like, like, like, n);
      }
      if (status) {
        if (!STATUSES.includes(status)) throw new CheckoutError('Unknown status');
        return q.byStatus.all(status, n);
      }
      return q.list.all(n);
    },
    setStatus(id, status) {
      if (!STATUSES.includes(status)) throw new CheckoutError('Unknown status');
      if (q.setStatus.run(status, id).changes === 0) throw Object.assign(new CheckoutError('Order not found'), { status: 404 });
      return q.byId.get(id);
    },
    pendingExportIds: () => q.pendingExports.all().map((r) => r.id),
    setExport(id, status, { error = null, path = null } = {}) {
      q.setExport.run(status, error, path, id);
    },
    markTicketPrinted: (id) => q.markTicket.run(id),

    // Returns { order, created }. A repeated request_id returns the original order.
    create({ requestId, customer, items }, { sessionId, now = new Date() }) {
      const rid = cleanRequestId(requestId);
      const existing = q.byRequest.get(rid);
      if (existing) return { order: existing, created: false };
      if (!customer || typeof customer !== 'object') throw new CheckoutError('Customer details are required');

      const name = cleanName(customer.name);
      const phone = cleanPhone(customer.phone);
      const pickup = cleanPickup(customer.pickupAt, now);
      if (!Array.isArray(items) || items.length === 0) throw new CheckoutError('Your order is empty');

      const quote = pricing.quote(items, { sessionId }); // throws on any invalid line

      db.exec('BEGIN IMMEDIATE');
      try {
        const stamp = dayStamp(now);
        const { n } = q.countDay.get(`${stamp}-%`);
        const orderNumber = `${stamp}-${String(n + 1).padStart(3, '0')}`;
        const { lastInsertRowid } = q.insert.run(orderNumber, rid, sessionId, name, phone, pickup,
          quote.itemCount, quote.totalCents, quote.vatCents, quote.vatRatePercent);
        const orderId = Number(lastInsertRowid);

        quote.lines.forEach((l, i) => {
          const product = catalog.product(l.productId);
          const substrate = catalog.substrate(l.substrateId);
          const photo = photos.get(l.photoId);
          q.insertLine.run(orderId, i + 1, l.photoId, photo.original_name, product.code, product.name, product.category,
            product.width_mm, product.height_mm, substrate.code, substrate.name, l.filter, l.fit, l.quantity, l.unitCents, l.lineCents);
        });
        db.exec('COMMIT');
        return { order: q.byId.get(orderId), created: true };
      } catch (err) {
        db.exec('ROLLBACK');
        // Two identical submits racing: the loser returns the winner's order.
        const raced = q.byRequest.get(rid);
        if (raced) return { order: raced, created: false };
        throw err;
      }
    },
  };
}
