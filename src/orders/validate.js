// Customer detail validation for checkout.
export class CheckoutError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

const NAME_MIN = 2;
const NAME_MAX = 80;
const MIN_LEAD_MS = 15 * 60 * 1000;
const MAX_AHEAD_MS = 60 * 24 * 60 * 60 * 1000;

export function cleanName(raw) {
  if (typeof raw !== 'string') throw new CheckoutError('Please enter your name');
  const name = raw.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim();
  if (name.length < NAME_MIN || name.length > NAME_MAX) throw new CheckoutError('Please enter your name');
  if (!/^[\p{L}\p{M}' .-]+$/u.test(name)) throw new CheckoutError('Name can only contain letters, spaces, apostrophes and hyphens');
  return name;
}

// South African numbers: 0XX XXX XXXX or +27 XX XXX XXXX. Stored as 0XXXXXXXXX.
export function cleanPhone(raw) {
  if (typeof raw !== 'string') throw new CheckoutError('Please enter a contact number');
  const compact = raw.replace(/[\s().-]/g, '');
  const m = /^(?:\+27|0027|0)([1-8]\d{8})$/.exec(compact);
  if (!m) throw new CheckoutError('Please enter a valid South African contact number');
  return `0${m[1]}`;
}

export function cleanPickup(raw, now = new Date()) {
  if (typeof raw !== 'string' || raw.length > 40) throw new CheckoutError('Please choose a pickup time');
  const when = new Date(raw);
  if (Number.isNaN(when.getTime())) throw new CheckoutError('Please choose a pickup time');
  if (when.getTime() < now.getTime() + MIN_LEAD_MS) throw new CheckoutError('Pickup time must be at least 15 minutes from now');
  if (when.getTime() > now.getTime() + MAX_AHEAD_MS) throw new CheckoutError('Pickup time must be within the next 60 days');
  return when.toISOString();
}

export function cleanRequestId(raw) {
  if (typeof raw !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(raw)) throw new CheckoutError('Invalid request');
  return raw;
}
