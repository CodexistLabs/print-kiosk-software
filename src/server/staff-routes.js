// Staff and admin API routes. Returns true when a route handled the request.
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { ImportSkipped } from '../ingest/importer.js';
import { printStandardLines } from '../orders/photo-print.js';
import { sendRaw } from '../orders/printer.js';
import { buildTicketPdf } from '../orders/ticket.js';
import { isLoopback } from './auth.js';
import { HttpError, intField, parseId, readJson, sendJson } from './http-utils.js';

export function staffOrder(o) {
  return o && {
    id: o.id, orderNumber: o.order_number, customerName: o.customer_name, contactNumber: o.contact_number, pickupAt: o.pickup_at,
    status: o.status, itemCount: o.item_count, totalCents: o.total_cents, vatCents: o.vat_cents, exportStatus: o.export_status,
    exportError: o.export_error, exportPath: o.export_path, ticketPrinted: Boolean(o.ticket_printed), createdAt: o.created_at,
  };
}

function staffLine(l) {
  return {
    lineNo: l.line_no, photoId: l.photo_id, photoName: l.photo_name, productName: l.product_name, category: l.category,
    substrateName: l.substrate_name, filter: l.filter, fit: l.fit, quantity: l.quantity, unitCents: l.unit_cents, lineCents: l.line_cents,
    widthMm: l.width_mm, heightMm: l.height_mm, addons: l.addons,
    thumbUrl: l.photo_id ? `/media/thumbs/${l.photo_id}?filter=${l.filter}` : null,
  };
}

// Streams a request body to disk with a hard size cap.
async function saveUpload(req, file, maxBytes) {
  const declared = Number(req.headers['content-length'] ?? 0);
  if (declared > maxBytes) throw new HttpError(413, 'File is too large');
  let size = 0;
  const limiter = new Transform({
    transform(chunk, _enc, cb) {
      size += chunk.length;
      if (size > maxBytes) cb(new HttpError(413, 'File is too large'));
      else cb(null, chunk);
    },
  });
  try {
    await pipeline(req, limiter, fs.createWriteStream(file, { flags: 'wx' }));
  } catch (err) {
    await fsp.rm(file, { force: true });
    throw err;
  }
}

export function createStaffRoutes(ctx) {
  const { config, auth, staff, sessions, photos, orders, exporter, importFile, settings, catalogAdmin, broadcast, publicSession, publicPhoto } = ctx;
  const ticketPdf = (order) => buildTicketPdf(order, orders.lines(order.id), { shopName: config.shop.name, timeZone: config.shop.timeZone });

  return async function handle(req, res, url) {
    const p = url.pathname;
    const m = req.method;
    let match;

    // ---------- login and first-time setup (no login needed) ----------
    if (m === 'GET' && p === '/api/staff/setup') {
      return sendJson(res, 200, { needed: !staff.hasUsers(), allowedHere: isLoopback(req) });
    }
    if (m === 'POST' && p === '/api/staff/setup') {
      if (staff.hasUsers()) throw new HttpError(409, 'Setup is already done');
      if (!isLoopback(req)) throw new HttpError(403, 'Create the first admin on the kiosk PC itself');
      const body = await readJson(req);
      const user = await staff.create({ name: body.name, pin: body.pin, role: 'admin' });
      return sendJson(res, 201, { user });
    }
    if (m === 'POST' && p === '/api/staff/login') {
      auth.throttle(req);
      const body = await readJson(req);
      try {
        const { token, expires, user } = await staff.login(body.name, body.pin);
        res.setHeader('Set-Cookie', auth.cookieHeader(token, expires));
        return sendJson(res, 200, { user });
      } catch (err) {
        auth.recordFailure(req);
        throw err;
      }
    }
    if (m === 'POST' && p === '/api/staff/logout') {
      const user = auth.identify(req);
      if (user?.via === 'cookie') staff.logout(user.token);
      res.setHeader('Set-Cookie', auth.clearCookieHeader());
      return sendJson(res, 200, { ok: true });
    }

    // ---------- staff ----------
    if (p.startsWith('/api/staff/')) {
      const user = auth.requireStaff(req);

      if (m === 'GET' && p === '/api/staff/me') return sendJson(res, 200, { user: { id: user.id, name: user.name, role: user.role } });

      if (m === 'GET' && p === '/api/staff/sessions') {
        const limit = Number.parseInt(url.searchParams.get('limit') ?? '50', 10) || 50;
        return sendJson(res, 200, { sessions: sessions.list(limit).map(publicSession), active: publicSession(sessions.getActive()) });
      }
      if (m === 'POST' && p === '/api/staff/sessions') {
        const body = await readJson(req);
        const session = publicSession(sessions.start(body.label));
        broadcast('session', { id: session.id });
        return sendJson(res, 201, { session });
      }
      if (m === 'POST' && (match = /^\/api\/staff\/sessions\/([^/]+)\/close$/.exec(p))) {
        const session = publicSession(sessions.close(parseId(match[1])));
        broadcast('session', { id: session.id });
        return sendJson(res, 200, { session });
      }
      if (m === 'GET' && (match = /^\/api\/staff\/sessions\/([^/]+)\/photos$/.exec(p))) {
        const sessionId = match[1] === 'unassigned' ? null : parseId(match[1]);
        if (sessionId !== null && !sessions.get(sessionId)) throw new HttpError(404, 'Session not found');
        return sendJson(res, 200, { photos: photos.listForSession(sessionId).map(publicPhoto) });
      }
      if (m === 'POST' && (match = /^\/api\/staff\/photos\/([^/]+)\/assign$/.exec(p))) {
        const photoId = parseId(match[1]);
        const sessionId = intField(await readJson(req), 'sessionId');
        if (!sessions.get(sessionId)) throw new HttpError(404, 'Session not found');
        if (!photos.assign(photoId, sessionId)) throw new HttpError(404, 'Photo not found');
        broadcast('session', { id: sessionId });
        return sendJson(res, 200, { photo: publicPhoto(photos.get(photoId)) });
      }

      // SD card import: the admin screen uploads each JPEG as a raw request body.
      if (m === 'POST' && p === '/api/staff/import') {
        const type = (req.headers['content-type'] ?? '').toLowerCase();
        if (!type.startsWith('image/jpeg')) throw new HttpError(415, 'Only JPEG files can be imported');
        const name = (url.searchParams.get('name') ?? 'import.jpg').replace(/[^\w .()-]/g, '_').slice(0, 120);
        if (!/\.jpe?g$/i.test(name)) throw new HttpError(415, 'Only JPEG files can be imported');
        const tmpDir = path.join(config.paths.dataDir, 'import-tmp');
        await fsp.mkdir(tmpDir, { recursive: true });
        const tmp = path.join(tmpDir, `${crypto.randomUUID()}.jpg`);
        await saveUpload(req, tmp, config.ingest.maxFileBytes);
        try {
          const { photo, duplicate } = await importFile(tmp, { originalName: name });
          if (!duplicate && photo.session_id && photo.session_id === sessions.getActive()?.id) broadcast('photo', publicPhoto(photo));
          return sendJson(res, duplicate ? 200 : 201, { photo: publicPhoto(photo), duplicate });
        } catch (err) {
          if (err instanceof ImportSkipped) throw new HttpError(422, err.message);
          throw err;
        } finally {
          await fsp.rm(tmp, { force: true });
        }
      }

      if (m === 'GET' && p === '/api/staff/orders') {
        const limit = Number.parseInt(url.searchParams.get('limit') ?? '50', 10) || 50;
        const list = orders.list(limit, { status: url.searchParams.get('status') || undefined, search: url.searchParams.get('q') || undefined });
        return sendJson(res, 200, { orders: list.map(staffOrder) });
      }
      if ((match = /^\/api\/staff\/orders\/([^/]+)(\/[a-z.-]+)?$/.exec(p))) {
        const order = orders.get(parseId(match[1]));
        if (!order) throw new HttpError(404, 'Order not found');
        const action = match[2] ?? '';
        if (m === 'GET' && action === '') return sendJson(res, 200, { order: staffOrder(order), lines: orders.lines(order.id).map(staffLine) });
        if (m === 'GET' && action === '/ticket.pdf') {
          const pdf = ticketPdf(order);
          res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': pdf.length, 'Content-Disposition': `inline; filename="${order.order_number}_ticket.pdf"`, 'Cache-Control': 'no-store' });
          return res.end(pdf);
        }
        if (m === 'POST' && action === '/status') {
          const body = await readJson(req);
          return sendJson(res, 200, { order: staffOrder(orders.setStatus(order.id, body.status)) });
        }
        if (m === 'POST' && action === '/retry-export') {
          if (order.export_status !== 'failed') throw new HttpError(409, 'Only failed exports can be retried');
          orders.setExport(order.id, 'pending');
          exporter.enqueue(order.id);
          return sendJson(res, 202, { order: staffOrder(orders.get(order.id)) });
        }
        if (m === 'POST' && action === '/print-ticket') {
          if (!config.ticketPrinter.enabled) throw new HttpError(409, 'Ticket printer is not set up. Add it under Settings.');
          try {
            await sendRaw({ host: config.ticketPrinter.host, port: config.ticketPrinter.port, data: ticketPdf(order) });
          } catch {
            throw new HttpError(502, 'Could not reach the ticket printer');
          }
          orders.markTicketPrinted(order.id);
          return sendJson(res, 200, { ok: true });
        }
        if (m === 'POST' && action === '/print-prints') {
          let result;
          try {
            result = await printStandardLines({ config, photos, lines: orders.lines(order.id) });
          } catch (err) {
            if (err.status) throw new HttpError(err.status, err.message);
            throw new HttpError(502, 'Could not reach the photo printer');
          }
          if (order.status === 'new') orders.setStatus(order.id, 'printing');
          return sendJson(res, 200, result);
        }
      }

      throw new HttpError(404, 'Not found');
    }

    // ---------- admin ----------
    if (p.startsWith('/api/admin/')) {
      const user = auth.requireAdmin(req);

      if (m === 'GET' && p === '/api/admin/settings') return sendJson(res, 200, { settings: settings.current() });
      if (m === 'PUT' && p === '/api/admin/settings') return sendJson(res, 200, { settings: settings.update(await readJson(req)) });
      if (m === 'POST' && p === '/api/admin/settings/test-folder') {
        const body = await readJson(req);
        return sendJson(res, 200, await settings.testFolder(body.path));
      }

      if (m === 'GET' && p === '/api/admin/system') return sendJson(res, 200, { system: await ctx.maintenance.status() });
      if (m === 'POST' && p === '/api/admin/backup') {
        try {
          return sendJson(res, 201, { backup: await ctx.maintenance.backupNow() });
        } catch (err) {
          throw new HttpError(409, `Backup failed: ${String(err.code ?? 'cannot write to backup folder')}`);
        }
      }
      if (m === 'POST' && p === '/api/admin/retention/run') return sendJson(res, 200, { result: await ctx.maintenance.runRetention() });

      if (m === 'GET' && p === '/api/admin/catalog') return sendJson(res, 200, { ...catalogAdmin.all(), vatRatePercent: ctx.catalog.vatRatePercent(), pricesIncludeVat: ctx.catalog.pricesIncludeVat() });
      if (m === 'POST' && p === '/api/admin/products') return sendJson(res, 201, { product: catalogAdmin.createProduct(await readJson(req)) });
      if (m === 'PUT' && (match = /^\/api\/admin\/products\/([^/]+)$/.exec(p))) {
        return sendJson(res, 200, { product: catalogAdmin.updateProduct(parseId(match[1]), await readJson(req)) });
      }
      if (m === 'POST' && p === '/api/admin/substrates') return sendJson(res, 201, { substrate: catalogAdmin.createSubstrate(await readJson(req)) });
      if (m === 'PUT' && (match = /^\/api\/admin\/substrates\/([^/]+)$/.exec(p))) {
        return sendJson(res, 200, { substrate: catalogAdmin.updateSubstrate(parseId(match[1]), await readJson(req)) });
      }
      if (m === 'PUT' && p === '/api/admin/prices') {
        const body = await readJson(req);
        return sendJson(res, 200, { price: catalogAdmin.setPrice({ productId: intField(body, 'productId'), substrateId: intField(body, 'substrateId'), priceCents: body.priceCents }) });
      }
      if (m === 'PUT' && p === '/api/admin/vat') {
        const body = await readJson(req);
        if (body.vatRatePercent !== undefined) catalogAdmin.setVatRate(body.vatRatePercent);
        if (body.pricesIncludeVat !== undefined) catalogAdmin.setPricesIncludeVat(body.pricesIncludeVat);
        return sendJson(res, 200, { vatRatePercent: ctx.catalog.vatRatePercent(), pricesIncludeVat: ctx.catalog.pricesIncludeVat() });
      }
      if (m === 'PUT' && p === '/api/admin/rates') {
        const body = await readJson(req);
        return sendJson(res, 200, { rate: catalogAdmin.setRate({ ...body, substrateId: intField(body, 'substrateId') }) });
      }
      if (m === 'POST' && p === '/api/admin/addons') return sendJson(res, 201, { addon: catalogAdmin.createAddon(await readJson(req)) });
      if (m === 'PUT' && (match = /^\/api\/admin\/addons\/([^/]+)$/.exec(p))) {
        return sendJson(res, 200, { addon: catalogAdmin.updateAddon(parseId(match[1]), await readJson(req)) });
      }

      if (m === 'GET' && p === '/api/admin/users') return sendJson(res, 200, { users: staff.list() });
      if (m === 'POST' && p === '/api/admin/users') {
        const body = await readJson(req);
        return sendJson(res, 201, { user: await staff.create({ name: body.name, pin: body.pin, role: body.role }) });
      }
      if ((match = /^\/api\/admin\/users\/([^/]+)(\/pin)?$/.exec(p))) {
        const id = parseId(match[1]);
        const body = await readJson(req);
        if (m === 'PUT' && match[2] === '/pin') {
          await staff.resetPin(id, body.pin);
          return sendJson(res, 200, { ok: true });
        }
        if (m === 'PUT' && !match[2]) {
          if (id === user.id && body.active === false) throw new HttpError(409, 'You cannot deactivate yourself');
          return sendJson(res, 200, { user: staff.update(id, { active: body.active, role: body.role }) });
        }
      }
      throw new HttpError(404, 'Not found');
    }
    return false;
  };
}
