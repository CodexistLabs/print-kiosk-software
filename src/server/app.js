// HTTP application. No framework: the API surface is small and this keeps dependencies at zero.
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { FILTERS, isFilter } from '../images/filters.js';
import { renderFiltered } from '../images/filtered-cache.js';
import { libraryPaths } from '../ingest/importer.js';
import { createAuth } from './auth.js';
import { HttpError, parseId, readJson, sendJson, setSecurityHeaders } from './http-utils.js';
import { createStaffRoutes } from './staff-routes.js';

const PUBLIC_DIR = path.resolve(import.meta.dirname, '../../public');
const STATIC_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

// Only expose what the client screen needs. Internal file names and hashes stay server-side.
function publicPhoto(p) {
  return { id: p.id, width: p.width, height: p.height, takenAt: p.taken_at, thumbUrl: `/media/thumbs/${p.id}`, previewUrl: `/media/previews/${p.id}` };
}

function publicSession(s) {
  return s && { id: s.id, code: s.code, label: s.label, status: s.status, createdAt: s.created_at, closedAt: s.closed_at, photoCount: s.photo_count };
}

export function createApp(deps) {
  const { config, sessions, photos, catalog, pricing, orders, exporter, staff, ingestEvents, logger = console } = deps;
  const auth = createAuth({ config, staff });
  const dirs = libraryPaths(config.paths.dataDir);
  const sseClients = new Set();

  function broadcast(event, data) {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients) res.write(payload);
  }

  const staffRoutes = createStaffRoutes({ ...deps, auth, broadcast, publicSession, publicPhoto });

  ingestEvents?.on('imported', ({ photo, duplicate }) => {
    if (duplicate) return;
    const active = sessions.getActive();
    if (!active || photo.session_id !== active.id) return;
    broadcast('photo', publicPhoto(photo));
  });

  async function serveMedia(req, res, kind, idRaw, filter) {
    if (!isFilter(filter)) throw new HttpError(400, 'Invalid filter');
    const photo = photos.get(parseId(idRaw));
    if (!photo) throw new HttpError(404, 'Not found');
    const active = sessions.getActive();
    // Client screen can only see the active session. Staff can see anything.
    if (!active || photo.session_id !== active.id) auth.requireStaff(req);

    const source = path.join(kind === 'thumbs' ? dirs.thumbs : dirs.previews, photo.stored_name);
    const file = filter === 'none' ? source : await renderFiltered({ dirs, kind, filter, storedName: photo.stored_name, source });
    const stream = fs.createReadStream(file);
    stream.on('open', () => {
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600' });
      stream.pipe(res);
    });
    stream.on('error', () => {
      if (!res.headersSent) sendJson(res, 404, { error: 'Not found' });
      else res.destroy();
    });
  }

  function serveStatic(res, urlPath) {
    let rel;
    try {
      rel = urlPath === '/' ? 'index.html' : urlPath === '/admin' || urlPath === '/admin/' ? 'admin/index.html' : decodeURIComponent(urlPath).replace(/^\/+/, '');
    } catch {
      throw new HttpError(400, 'Bad path');
    }
    const file = path.resolve(PUBLIC_DIR, rel);
    if (!file.startsWith(PUBLIC_DIR + path.sep)) throw new HttpError(404, 'Not found');
    const type = STATIC_TYPES[path.extname(file).toLowerCase()];
    if (!type) throw new HttpError(404, 'Not found');
    const stream = fs.createReadStream(file);
    stream.on('open', () => {
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
      stream.pipe(res);
    });
    stream.on('error', () => {
      if (!res.headersSent) sendJson(res, 404, { error: 'Not found' });
      else res.destroy();
    });
  }

  function openEventStream(req, res) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write('retry: 3000\n\n');
    sseClients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    req.on('close', () => {
      clearInterval(ping);
      sseClients.delete(res);
    });
  }

  async function route(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    const m = req.method;
    let match;

    if (m === 'GET' && p === '/api/health') return sendJson(res, 200, { ok: true });

    // Client screen (no auth): only the active session is visible.
    if (m === 'GET' && p === '/api/gallery') {
      const active = sessions.getActive();
      return sendJson(res, 200, {
        session: active ? publicSession(active) : null,
        photos: active ? photos.listForSession(active.id).map(publicPhoto) : [],
      });
    }
    if (m === 'GET' && p === '/api/events') return openEventStream(req, res);
    if (m === 'GET' && (match = /^\/media\/(thumbs|previews)\/([^/]+)$/.exec(p))) return serveMedia(req, res, match[1], match[2], url.searchParams.get('filter') ?? 'none');

    if (m === 'GET' && p === '/api/catalog') {
      return sendJson(res, 200, { ...catalog.publicCatalog(), filters: FILTERS, shop: { name: config.shop.name, timeZone: config.shop.timeZone, pickupOpen: config.shop.pickupOpen, pickupClose: config.shop.pickupClose, pickupDays: config.shop.pickupDays } });
    }
    if (m === 'POST' && p === '/api/quote') {
      const active = sessions.getActive();
      if (!active) throw new HttpError(409, 'No active session');
      const body = await readJson(req, 64 * 1024);
      return sendJson(res, 200, { quote: pricing.quote(body.items, { sessionId: active.id }) });
    }
    if (m === 'POST' && p === '/api/orders') {
      const active = sessions.getActive();
      if (!active) throw new HttpError(409, 'No active session');
      const body = await readJson(req, 64 * 1024);
      const { order, created } = orders.create(body, { sessionId: active.id });
      if (created) exporter.enqueue(order.id);
      return sendJson(res, created ? 201 : 200, {
        order: { orderNumber: order.order_number, pickupAt: order.pickup_at, itemCount: order.item_count, totalCents: order.total_cents, vatCents: order.vat_cents },
      });
    }

    if (p.startsWith('/api/staff/') || p.startsWith('/api/admin/')) {
      const handled = await staffRoutes(req, res, url);
      if (handled !== false) return handled;
    }

    if (m === 'GET' && !p.startsWith('/api/') && !p.startsWith('/media/')) return serveStatic(res, p);
    throw new HttpError(404, 'Not found');
  }

  const handler = async (req, res) => {
    setSecurityHeaders(res);
    try {
      await route(req, res);
    } catch (err) {
      // Our own errors carry an HTTP status; anything else is an unexpected 500.
      const status = err instanceof HttpError || (Number.isInteger(err.status) && err.status >= 400 && err.status < 500) ? err.status : 500;
      if (status === 500) logger.error?.(`[http] ${req.method} ${req.url.split('?')[0]}: ${err.stack ?? err}`);
      // Never leak internals to clients.
      if (!res.headersSent) sendJson(res, status, { error: status === 500 ? 'Internal error' : err.message });
      else res.destroy();
    }
  };
  // tlsOptions (key/cert or pfx) switches the kiosk to HTTPS.
  const server = deps.tlsOptions ? https.createServer({ ...deps.tlsOptions, minVersion: 'TLSv1.2' }, handler) : http.createServer(handler);

  server.closeEventStreams = () => {
    for (const r of sseClients) r.end();
    sseClients.clear();
  };
  return server;
}
