// Staff accounts with PIN login. PINs are hashed with scrypt; login tokens are random and stored hashed.
import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);
const SESSION_HOURS = 12;
const MAX_FAILED = 5;
const LOCK_MINUTES = 5;
const KEYLEN = 32;

export class AuthError extends Error {
  constructor(message, status = 401) {
    super(message);
    this.status = status;
  }
}

export function cleanStaffName(raw) {
  if (typeof raw !== 'string') throw new AuthError('Name is required', 400);
  const name = raw.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim();
  if (name.length < 2 || name.length > 40 || !/^[\p{L}\p{M}\p{N}' .-]+$/u.test(name)) throw new AuthError('Name must be 2 to 40 letters', 400);
  return name;
}

export function checkPin(pin) {
  if (typeof pin !== 'string' || !/^\d{4,8}$/.test(pin)) throw new AuthError('PIN must be 4 to 8 digits', 400);
  if (/^(\d)\1+$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) throw new AuthError('PIN is too easy to guess', 400);
  return pin;
}

export async function hashPin(pin) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(pin, salt, KEYLEN);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export async function verifyPin(pin, stored) {
  const [scheme, saltHex, hashHex] = String(stored).split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const hash = await scrypt(String(pin), Buffer.from(saltHex, 'hex'), KEYLEN);
  const expected = Buffer.from(hashHex, 'hex');
  return expected.length === hash.length && crypto.timingSafeEqual(hash, expected);
}

const tokenHash = (token) => crypto.createHash('sha256').update(token).digest('hex');

// A dummy hash so unknown names take as long as wrong PINs.
const DUMMY_HASH = `scrypt$${'00'.repeat(16)}$${'00'.repeat(KEYLEN)}`;

export function createStaffService(db) {
  const q = {
    count: db.prepare('SELECT COUNT(*) AS n FROM staff_users'),
    activeAdmins: db.prepare("SELECT COUNT(*) AS n FROM staff_users WHERE role = 'admin' AND active = 1"),
    byName: db.prepare('SELECT * FROM staff_users WHERE name = ?'),
    byId: db.prepare('SELECT * FROM staff_users WHERE id = ?'),
    list: db.prepare('SELECT id, name, role, active, created_at FROM staff_users ORDER BY name'),
    activeNames: db.prepare('SELECT name FROM staff_users WHERE active = 1 ORDER BY name'),
    insert: db.prepare('INSERT INTO staff_users (name, role, pin_hash) VALUES (?, ?, ?)'),
    fail: db.prepare('UPDATE staff_users SET failed_attempts = failed_attempts + 1, locked_until = CASE WHEN failed_attempts + 1 >= ? THEN ? ELSE locked_until END WHERE id = ?'),
    ok: db.prepare('UPDATE staff_users SET failed_attempts = 0, locked_until = NULL WHERE id = ?'),
    setPin: db.prepare('UPDATE staff_users SET pin_hash = ?, failed_attempts = 0, locked_until = NULL WHERE id = ?'),
    setActive: db.prepare('UPDATE staff_users SET active = ? WHERE id = ?'),
    setRole: db.prepare('UPDATE staff_users SET role = ? WHERE id = ?'),
    newSession: db.prepare('INSERT INTO staff_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)'),
    session: db.prepare(`SELECT u.id, u.name, u.role FROM staff_sessions s JOIN staff_users u ON u.id = s.user_id
                         WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`),
    endSession: db.prepare('DELETE FROM staff_sessions WHERE token_hash = ?'),
    endUserSessions: db.prepare('DELETE FROM staff_sessions WHERE user_id = ?'),
    purge: db.prepare('DELETE FROM staff_sessions WHERE expires_at <= ?'),
  };

  return {
    hasUsers: () => q.count.get().n > 0,
    list: () => q.list.all().map((u) => ({ id: u.id, name: u.name, role: u.role, active: Boolean(u.active), createdAt: u.created_at })),
    loginNames: () => q.activeNames.all().map((u) => u.name),

    async create({ name, pin, role = 'staff' }) {
      const clean = cleanStaffName(name);
      checkPin(pin);
      if (!['admin', 'staff'].includes(role)) throw new AuthError('Invalid role', 400);
      if (q.byName.get(clean)) throw new AuthError('That name is already used', 409);
      const { lastInsertRowid } = q.insert.run(clean, role, await hashPin(pin));
      return { id: Number(lastInsertRowid), name: clean, role };
    },

    async login(name, pin, now = new Date()) {
      const user = typeof name === 'string' ? q.byName.get(name.trim()) : null;
      const ok = await verifyPin(String(pin ?? ''), user?.pin_hash ?? DUMMY_HASH);
      if (!user || !user.active) throw new AuthError('Name or PIN is incorrect');
      if (user.locked_until && new Date(user.locked_until) > now) throw new AuthError('Too many attempts. Try again in a few minutes.', 429);
      if (!ok) {
        q.fail.run(MAX_FAILED, new Date(now.getTime() + LOCK_MINUTES * 60_000).toISOString(), user.id);
        throw new AuthError('Name or PIN is incorrect');
      }
      q.ok.run(user.id);
      q.purge.run(now.toISOString());
      const token = crypto.randomBytes(32).toString('base64url');
      const expires = new Date(now.getTime() + SESSION_HOURS * 3_600_000);
      q.newSession.run(tokenHash(token), user.id, expires.toISOString());
      return { token, expires, user: { id: user.id, name: user.name, role: user.role } };
    },

    userForToken(token, now = new Date()) {
      if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
      return q.session.get(tokenHash(token), now.toISOString()) ?? null;
    },

    logout(token) {
      if (typeof token === 'string') q.endSession.run(tokenHash(token));
    },

    async resetPin(id, pin) {
      checkPin(pin);
      if (!q.byId.get(id)) throw new AuthError('User not found', 404);
      q.setPin.run(await hashPin(pin), id);
      q.endUserSessions.run(id);
    },

    update(id, { active, role }) {
      const user = q.byId.get(id);
      if (!user) throw new AuthError('User not found', 404);
      const willBeAdmin = (role ?? user.role) === 'admin' && (active ?? Boolean(user.active));
      if (user.role === 'admin' && user.active && !willBeAdmin && q.activeAdmins.get().n <= 1) {
        throw new AuthError('There must always be at least one active admin', 409);
      }
      if (role !== undefined) {
        if (!['admin', 'staff'].includes(role)) throw new AuthError('Invalid role', 400);
        q.setRole.run(role, id);
      }
      if (active !== undefined) {
        if (typeof active !== 'boolean') throw new AuthError('Invalid value', 400);
        q.setActive.run(active ? 1 : 0, id);
        if (!active) q.endUserSessions.run(id);
      }
      const u = q.byId.get(id);
      return { id: u.id, name: u.name, role: u.role, active: Boolean(u.active) };
    },
  };
}
