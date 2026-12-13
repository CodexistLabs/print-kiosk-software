// Request authentication: staff login cookie, or the optional bearer token for automation.
import crypto from 'node:crypto';
import { tlsEnabled } from '../config.js';
import { HttpError } from './http-utils.js';

export const COOKIE = 'kiosk_staff';
const FAIL_WINDOW_MS = 10 * 60_000;
const FAILS_PER_WINDOW = 20;

export function parseCookies(header) {
  const out = {};
  for (const part of String(header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

function digest(v) {
  return crypto.createHash('sha256').update(v).digest();
}

export function isLoopback(req) {
  const a = req.socket.remoteAddress ?? '';
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}

export function createAuth({ config, staff }) {
  const failures = new Map(); // ip -> { count, resetAt }

  function identify(req) {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (token) {
      const user = staff.userForToken(token);
      if (user) return { ...user, via: 'cookie', token };
    }
    const bearer = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? '');
    if (bearer && config.staffToken && crypto.timingSafeEqual(digest(bearer[1]), digest(config.staffToken))) {
      return { id: 0, name: 'API token', role: 'admin', via: 'bearer' };
    }
    return null;
  }

  return {
    identify,
    requireStaff(req) {
      const user = identify(req);
      if (!user) throw new HttpError(401, 'Please log in');
      // Cookie-authenticated writes must carry a custom header. Browsers cannot add it cross-site
      // without a CORS preflight, which this server never grants, so this blocks CSRF.
      if (user.via === 'cookie' && !['GET', 'HEAD'].includes(req.method) && req.headers['x-kiosk-request'] !== '1') {
        throw new HttpError(403, 'Missing request header');
      }
      return user;
    },
    requireAdmin(req) {
      const user = this.requireStaff(req);
      if (user.role !== 'admin') throw new HttpError(403, 'Admins only');
      return user;
    },
    throttle(req) {
      const ip = req.socket.remoteAddress ?? 'unknown';
      const now = Date.now();
      const entry = failures.get(ip);
      if (entry && entry.resetAt > now && entry.count >= FAILS_PER_WINDOW) throw new HttpError(429, 'Too many attempts. Try again later.');
    },
    recordFailure(req) {
      const ip = req.socket.remoteAddress ?? 'unknown';
      const now = Date.now();
      const entry = failures.get(ip);
      if (!entry || entry.resetAt <= now) failures.set(ip, { count: 1, resetAt: now + FAIL_WINDOW_MS });
      else entry.count += 1;
      if (failures.size > 1000) for (const [k, v] of failures) if (v.resetAt <= now) failures.delete(k);
    },
    cookieHeader(token, expires) {
      return `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/;${tlsEnabled(config) ? ' Secure;' : ''} Expires=${expires.toUTCString()}`;
    },
    clearCookieHeader: () => `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/;${tlsEnabled(config) ? ' Secure;' : ''} Max-Age=0`,
  };
}
