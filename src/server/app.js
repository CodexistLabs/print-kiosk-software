// HTTP application. No framework: the API surface is small and this keeps dependencies at zero.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { FILTERS, isFilter } from '../images/filters.js';
import { renderFiltered } from '../images/filtered-cache.js';
import { libraryPaths } from '../ingest/importer.js';
import { QuoteError } from '../services/pricing.js';
import { SessionError } from '../services/sessions.js';
import { HttpError, parseId, readJson, requireStaff, sendJson, setSecurityHeaders } from './http-utils.js';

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

export function createApp({ config, sessions, photos, catalog, pricing, ingestEvents, logger = console }) {
  const dirs = libraryPaths(config.paths.dataDir);
  const sseClients = new Set();

  function broadcast(event, data) {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients) res.write(payload);
  }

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
    if (!active || photo.session_id !== active.id) requireStaff(req, config.staffToken);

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
      rel = urlPath === '/' ? 'index.html' : decodeURIComponent(urlPath).replace(/^\/+/, '');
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
      return sendJson(res, 200, { ...catalog.publicCatalog(), filters: FILTERS });
    }
    if (m === 'POST' && p === '/api/quote') {
      const active = sessions.getActive();
      if (!active) throw new HttpError(409, 'No active session');
      const body = await readJson(req, 64 * 1024);
      return sendJson(res, 200, { quote: pricing.quote(body.items, { sessionId: active.id }) });
    }

    // Staff API.
    if (p.startsWith('/api/staff/')) {
      requireStaff(req, config.staffToken);

      if (m === 'GET' && p === '/api/staff/sessions') {
        const limit = Number.parseInt(url.searchParams.get('limit') ?? '50', 10) || 50;
        return sendJson(res, 200, { sessions: sessions.list(limit).map(publicSession) });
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
        const raw = match[1];
        const sessionId = raw === 'unassigned' ? null : parseId(raw);
        if (sessionId !== null && !sessions.get(sessionId)) throw new HttpError(404, 'Session not found');
        return sendJson(res, 200, { photos: photos.listForSession(sessionId).map(publicPhoto) });
      }
      if (m === 'POST' && (match = /^\/api\/staff\/photos\/([^/]+)\/assign$/.exec(p))) {
        const photoId = parseId(match[1]);
        const body = await readJson(req);
        const sessionId = parseId(String(body.sessionId ?? ''));
        if (!sessions.get(sessionId)) throw new HttpError(404, 'Session not found');
        if (!photos.assign(photoId, sessionId)) throw new HttpError(404, 'Photo not found');
        broadcast('session', { id: sessionId });
        return sendJson(res, 200, { photo: publicPhoto(photos.get(photoId)) });
      }
      throw new HttpError(404, 'Not found');
    }

    if (m === 'GET' && !p.startsWith('/api/') && !p.startsWith('/media/')) return serveStatic(res, p);
    throw new HttpError(404, 'Not found');
  }

  const server = http.createServer(async (req, res) => {
    setSecurityHeaders(res);
    try {
      await route(req, res);
    } catch (err) {
      const status = err instanceof HttpError || err instanceof SessionError || err instanceof QuoteError ? err.status : 500;
      if (status === 500) logger.error?.(`[http] ${req.method} ${req.url}: ${err.stack ?? err}`);
      // Never leak internals to clients.
      if (!res.headersSent) sendJson(res, status, { error: status === 500 ? 'Internal error' : err.message });
      else res.destroy();
    }
  });

  server.closeEventStreams = () => {
    for (const r of sseClients) r.end();
    sseClients.clear();
  };
  return server;
}
