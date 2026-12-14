import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import net from 'node:net';
import { after, before, test } from 'node:test';
import { checkPin, hashPin, verifyPin } from '../src/auth/staff.js';
import { createImporter } from '../src/ingest/importer.js';
import { createMaintenance } from '../src/maintenance/index.js';
import { createExporter } from '../src/orders/exporter.js';
import { createApp } from '../src/server/app.js';
import { futureIso, makeEnv, makeJpeg, silentLogger } from './helpers.js';

let env;
let server;
let base;
let printerServer;
const printed = [];
const jar = { admin: '', staff: '' };

const W = { 'Content-Type': 'application/json', 'X-Kiosk-Request': '1' };
async function call(method, path, { who, body, headers = {} } = {}) {
  const h = { ...headers };
  if (body !== undefined) Object.assign(h, W);
  else if (method !== 'GET') h['X-Kiosk-Request'] = '1';
  if (who) h.Cookie = jar[who];
  const res = await fetch(`${base}${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const ct = res.headers.get('content-type') ?? '';
  return { status: res.status, headers: res.headers, json: ct.includes('json') ? await res.json() : null };
}

async function login(name, pin) {
  const r = await call('POST', '/api/staff/login', { body: { name, pin } });
  const cookie = r.headers.get('set-cookie');
  return { ...r, cookie: cookie ? cookie.split(';')[0] : '' };
}

before(async () => {
  printerServer = net.createServer((sock) => {
    const chunks = [];
    sock.on('data', (c) => chunks.push(c));
    sock.on('end', () => printed.push(Buffer.concat(chunks)));
  });
  await new Promise((r) => printerServer.listen(0, '127.0.0.1', r));
  env = await makeEnv({ photoPrinter: { enabled: true, host: '127.0.0.1', port: printerServer.address().port } });
  env.config.staffToken = ''; // cookie login only in these tests
  const importFile = createImporter({ config: env.config, photos: env.photos, sessions: env.sessions, logger: silentLogger });
  const exporter = createExporter({ config: env.config, orders: env.orders, photos: env.photos, logger: silentLogger });
  const maintenance = createMaintenance({ db: env.db, config: env.config, logger: silentLogger });
  server = createApp({ ...env, exporter, importFile, maintenance, logger: silentLogger });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.closeEventStreams();
  await new Promise((r) => server.close(r));
  printerServer.close();
  await env.cleanup();
});

test('PIN rules and hashing', async () => {
  assert.throws(() => checkPin('1111'));
  assert.throws(() => checkPin('1234'));
  assert.throws(() => checkPin('12a4'));
  assert.equal(checkPin('4821'), '4821');
  const h = await hashPin('4821');
  assert.ok(h.startsWith('scrypt$'));
  assert.equal(await verifyPin('4821', h), true);
  assert.equal(await verifyPin('4822', h), false);
});

test('first admin is created once, from the kiosk PC only', async () => {
  assert.deepEqual((await call('GET', '/api/staff/setup')).json, { needed: true, allowedHere: true });
  assert.equal((await call('POST', '/api/staff/setup', { body: { name: 'Kabba', pin: '1111' } })).status, 400);
  assert.equal((await call('POST', '/api/staff/setup', { body: { name: 'Kabba', pin: '4821' } })).status, 201);
  assert.equal((await call('POST', '/api/staff/setup', { body: { name: 'Eve', pin: '4821' } })).status, 409);
});

test('login sets an HttpOnly SameSite cookie and protects staff routes', async () => {
  assert.equal((await call('GET', '/api/staff/me')).status, 401);
  const bad = await login('Kabba', '0000');
  assert.equal(bad.status, 401);
  const ok = await login('kabba', '4821'); // names are case-insensitive
  assert.equal(ok.status, 200);
  const raw = ok.headers.get('set-cookie');
  assert.match(raw, /HttpOnly/);
  assert.match(raw, /SameSite=Strict/);
  jar.admin = ok.cookie;
  const me = await call('GET', '/api/staff/me', { who: 'admin' });
  assert.equal(me.json.user.role, 'admin');
});

test('cookie writes without the request header are refused (CSRF)', async () => {
  const res = await fetch(`${base}/api/staff/sessions`, { method: 'POST', headers: { Cookie: jar.admin, 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(res.status, 403);
});

test('admin manages users; staff cannot reach admin routes; last admin is protected', async () => {
  const created = await call('POST', '/api/admin/users', { who: 'admin', body: { name: 'Thabo', pin: '5937', role: 'staff' } });
  assert.equal(created.status, 201);
  assert.equal((await call('POST', '/api/admin/users', { who: 'admin', body: { name: 'thabo', pin: '5937' } })).status, 409);
  jar.staff = (await login('Thabo', '5937')).cookie;
  assert.equal((await call('GET', '/api/staff/me', { who: 'staff' })).json.user.role, 'staff');
  assert.equal((await call('GET', '/api/admin/settings', { who: 'staff' })).status, 403);

  const me = (await call('GET', '/api/staff/me', { who: 'admin' })).json.user;
  assert.equal((await call('PUT', `/api/admin/users/${me.id}`, { who: 'admin', body: { role: 'staff' } })).status, 409);
  assert.equal((await call('PUT', `/api/admin/users/${me.id}`, { who: 'admin', body: { active: false } })).status, 409);
});

test('five wrong PINs lock the account', async () => {
  await call('POST', '/api/admin/users', { who: 'admin', body: { name: 'Lindi', pin: '7342' } });
  for (let i = 0; i < 5; i += 1) assert.equal((await login('Lindi', '9999')).status, 401);
  assert.equal((await login('Lindi', '7342')).status, 429);
});

test('deactivating a user ends their sessions', async () => {
  const users = (await call('GET', '/api/admin/users', { who: 'admin' })).json.users;
  const thabo = users.find((u) => u.name === 'Thabo');
  await call('PUT', `/api/admin/users/${thabo.id}`, { who: 'admin', body: { active: false } });
  assert.equal((await call('GET', '/api/staff/me', { who: 'staff' })).status, 401);
});

test('logout ends the session', async () => {
  const c = (await login('Kabba', '4821')).cookie;
  await fetch(`${base}/api/staff/logout`, { method: 'POST', headers: { Cookie: c } });
  const res = await fetch(`${base}/api/staff/me`, { headers: { Cookie: c } });
  assert.equal(res.status, 401);
});

test('settings are validated, applied live and folders can be tested', async () => {
  const bad = await call('PUT', '/api/admin/settings', { who: 'admin', body: { shop: { pickupOpen: '25:00' } } });
  assert.equal(bad.status, 400);
  const rel = await call('PUT', '/api/admin/settings', { who: 'admin', body: { export: { sharePath: 'relative/path' } } });
  assert.equal(rel.status, 400);
  const host = await call('PUT', '/api/admin/settings', { who: 'admin', body: { ticketPrinter: { host: 'bad host;rm' } } });
  assert.equal(host.status, 400);
  const ok = await call('PUT', '/api/admin/settings', { who: 'admin', body: { shop: { name: 'EMK Studio', pickupClose: '18:00' }, paths: { dataDir: '/etc' } } });
  assert.equal(ok.status, 200);
  assert.equal(env.config.shop.name, 'EMK Studio');
  assert.notEqual(env.config.paths.dataDir, '/etc', 'non-editable keys are ignored');
  const cat = (await call('GET', '/api/catalog')).json;
  assert.equal(cat.shop.pickupClose, '18:00');

  await fs.mkdir(env.config.export.sharePath, { recursive: true });
  const good = await call('POST', '/api/admin/settings/test-folder', { who: 'admin', body: { path: env.config.export.sharePath } });
  assert.equal(good.json.ok, true);
  const missing = await call('POST', '/api/admin/settings/test-folder', { who: 'admin', body: { path: '/nonexistent/share' } });
  assert.equal(missing.json.ok, false);
});

test('prices, sizes and materials can be edited and show on the client', async () => {
  const all = (await call('GET', '/api/admin/catalog', { who: 'admin' })).json;
  const a4 = all.products.find((p) => p.code === 'a4');
  const paper = all.substrates.find((s) => s.code === 'photo_paper');
  assert.equal((await call('PUT', '/api/admin/prices', { who: 'admin', body: { productId: a4.id, substrateId: paper.id, priceCents: 5500 } })).status, 200);
  assert.equal((await call('PUT', '/api/admin/prices', { who: 'admin', body: { productId: a4.id, substrateId: paper.id, priceCents: -1 } })).status, 400);

  const created = await call('POST', '/api/admin/products', { who: 'admin', body: { code: 'square_20', category: 'standard', name: '20 x 20 cm', widthMm: 200, heightMm: 200 } });
  assert.equal(created.status, 201);
  await call('PUT', '/api/admin/prices', { who: 'admin', body: { productId: created.json.product.id, substrateId: paper.id, priceCents: 4200 } });
  assert.equal((await call('POST', '/api/admin/products', { who: 'admin', body: { code: 'BAD CODE', category: 'standard', name: 'x', widthMm: 1, heightMm: 1 } })).status, 400);

  const acrylic = await call('POST', '/api/admin/substrates', { who: 'admin', body: { code: 'acrylic', name: 'Acrylic', description: 'Face-mounted acrylic' } });
  assert.equal(acrylic.status, 201);
  const lfA1 = all.products.find((p) => p.code === 'lf_a1');
  await call('PUT', '/api/admin/prices', { who: 'admin', body: { productId: lfA1.id, substrateId: acrylic.json.substrate.id, priceCents: 180000 } });

  await call('PUT', `/api/admin/products/${all.products.find((p) => p.code === 'jumbo').id}`, { who: 'admin', body: { active: false } });

  const pub = (await call('GET', '/api/catalog')).json;
  assert.equal(pub.products.find((p) => p.code === 'a4').prices[0].priceCents, 6325, 'ex VAT price plus 15%');
  assert.ok(pub.products.some((p) => p.code === 'square_20'));
  assert.ok(!pub.products.some((p) => p.code === 'jumbo'), 'inactive sizes are hidden');
  assert.ok(pub.substrates.some((s) => s.code === 'acrylic'));

  assert.equal((await call('PUT', '/api/admin/prices', { who: 'admin', body: { productId: a4.id, substrateId: paper.id, priceCents: null } })).status, 200);
  assert.ok(!(await call('GET', '/api/catalog')).json.products.some((p) => p.code === 'a4'), 'removing the only price hides the size');
  await call('PUT', '/api/admin/prices', { who: 'admin', body: { productId: a4.id, substrateId: paper.id, priceCents: 5500 } });

  assert.equal((await call('PUT', '/api/admin/vat', { who: 'admin', body: { pricesIncludeVat: true } })).status, 200);
  assert.equal((await call('GET', '/api/catalog')).json.products.find((p) => p.code === 'a4').prices[0].priceCents, 5500, 'shown as entered');
  assert.equal((await call('PUT', '/api/admin/vat', { who: 'admin', body: { pricesIncludeVat: 'yes' } })).status, 400);
  assert.equal((await call('PUT', '/api/admin/vat', { who: 'admin', body: { pricesIncludeVat: false } })).json.pricesIncludeVat, false);
  assert.equal((await call('PUT', '/api/admin/vat', { who: 'admin', body: { vatRatePercent: 15 } })).status, 200);
  assert.equal((await call('PUT', '/api/admin/vat', { who: 'admin', body: { vatRatePercent: 'x' } })).status, 400);
});

test('custom size rates, frames and extras can be edited by admins only', async () => {
  const all = (await call('GET', '/api/admin/catalog', { who: 'admin' })).json;
  const canvas = all.substrates.find((s) => s.code === 'canvas');
  assert.equal(all.pricesIncludeVat, false);
  assert.ok(all.customRates.some((r) => r.substrateId === canvas.id));

  assert.ok([401, 403].includes((await call('PUT', '/api/admin/rates', { who: 'staff', body: { substrateId: canvas.id, perSqmCents: 1 } })).status));
  assert.equal((await call('PUT', '/api/admin/rates', { body: { substrateId: canvas.id, perSqmCents: 1 } })).status, 401);
  assert.equal((await call('PUT', '/api/admin/rates', { who: 'admin', body: { substrateId: canvas.id, perSqmCents: 300000, minCents: 50000, maxShortMm: 1000, maxLongMm: 900 } })).status, 400);
  const saved = await call('PUT', '/api/admin/rates', { who: 'admin', body: { substrateId: canvas.id, perSqmCents: 300000, minCents: 50000, maxShortMm: 1000, maxLongMm: 2000 } });
  assert.equal(saved.status, 200);
  let pub = (await call('GET', '/api/catalog')).json;
  assert.deepEqual(pub.customRates.find((r) => r.substrateId === canvas.id), { substrateId: canvas.id, perSqmCents: 345000, minCents: 57500, maxShortMm: 1000, maxLongMm: 2000 });

  await call('PUT', '/api/admin/rates', { who: 'admin', body: { substrateId: canvas.id, perSqmCents: null } });
  pub = (await call('GET', '/api/catalog')).json;
  assert.ok(!pub.customRates.some((r) => r.substrateId === canvas.id), 'custom sizes switched off');
  await call('PUT', '/api/admin/rates', { who: 'admin', body: { substrateId: canvas.id, perSqmCents: 250000 } });

  const created = await call('POST', '/api/admin/addons', { who: 'admin', body: { kind: 'frame', code: 'frame_black', name: 'Black', unit: 'metre', priceCents: 99000 } });
  assert.equal(created.status, 201);
  assert.equal((await call('POST', '/api/admin/addons', { who: 'admin', body: { kind: 'frame', code: 'frame_black', name: 'x', unit: 'metre', priceCents: 1 } })).status, 409);
  assert.equal((await call('POST', '/api/admin/addons', { who: 'admin', body: { kind: 'other', code: 'zz', name: 'x', unit: 'metre', priceCents: 1 } })).status, 400);
  assert.equal((await call('POST', '/api/admin/addons', { who: 'admin', body: { kind: 'extra', code: 'zz', name: 'x', unit: 'yard', priceCents: 1 } })).status, 400);
  const id = created.json.addon.id;
  assert.equal((await call('PUT', `/api/admin/addons/${id}`, { who: 'admin', body: { priceCents: 120000, unit: 'item' } })).json.addon.priceCents, 120000);
  pub = (await call('GET', '/api/catalog')).json;
  assert.equal(pub.frames.find((f) => f.id === id).priceCents, 138000);
  await call('PUT', `/api/admin/addons/${id}`, { who: 'admin', body: { active: false } });
  pub = (await call('GET', '/api/catalog')).json;
  assert.ok(!pub.frames.some((f) => f.id === id), 'hidden frames are not offered');
});

test('SD card import by upload goes into the active session', async () => {
  await call('POST', '/api/staff/sessions', { who: 'admin', body: { label: 'Walk-in' } });
  const jpeg = await makeJpeg(1200, 800, { r: 10, g: 200, b: 30 });
  const up = (name, body, type = 'image/jpeg') => fetch(`${base}/api/staff/import?name=${encodeURIComponent(name)}`, {
    method: 'POST', headers: { Cookie: jar.admin, 'X-Kiosk-Request': '1', 'Content-Type': type }, body,
  });
  const first = await up('DSC_9001.JPG', jpeg);
  assert.equal(first.status, 201);
  assert.equal((await up('DSC_9001.JPG', jpeg)).status, 200, 'duplicates are recognised');
  assert.equal((await up('notes.txt', Buffer.from('x'), 'text/plain')).status, 415);
  assert.equal((await up('fake.jpg', Buffer.from('<?php'))).status, 422);
  const gallery = (await call('GET', '/api/gallery')).json;
  assert.equal(gallery.photos.length, 1);
});

test('order status, search and sending standard prints to the C558', async () => {
  const cat = (await call('GET', '/api/catalog')).json;
  const { photos: [photo] } = (await call('GET', '/api/gallery')).json;
  const a4 = cat.products.find((p) => p.code === 'a4');
  const placed = await call('POST', '/api/orders', { body: {
    requestId: 'admin-test-0001', customer: { name: 'Naledi Khumalo', phone: '0831234567', pickupAt: futureIso(240) },
    items: [{ photoId: photo.id, productId: a4.id, substrateId: a4.prices[0].substrateId, quantity: 3 }],
  } });
  assert.equal(placed.status, 201);
  const found = (await call('GET', '/api/staff/orders?q=naledi', { who: 'admin' })).json.orders;
  assert.equal(found.length, 1);
  const id = found[0].id;

  const detail = (await call('GET', `/api/staff/orders/${id}`, { who: 'admin' })).json;
  assert.equal(detail.lines[0].quantity, 3);

  const pr = await call('POST', `/api/staff/orders/${id}/print-prints`, { who: 'admin' });
  assert.equal(pr.status, 200, JSON.stringify(pr.json));
  assert.equal(pr.json.pages, 3);
  await new Promise((r) => setTimeout(r, 100));
  const pdf = printed.at(-1).toString('latin1');
  assert.ok(pdf.startsWith('%PDF'));
  assert.match(pdf, /\/Count 3/);
  assert.match(pdf, /\/DCTDecode/);
  assert.equal((await call('GET', `/api/staff/orders/${id}`, { who: 'admin' })).json.order.status, 'printing');

  assert.equal((await call('POST', `/api/staff/orders/${id}/status`, { who: 'admin', body: { status: 'ready' } })).json.order.status, 'ready');
  assert.equal((await call('POST', `/api/staff/orders/${id}/status`, { who: 'admin', body: { status: 'shipped' } })).status, 400);
  assert.equal((await call('GET', '/api/staff/orders?status=ready', { who: 'admin' })).json.orders.length, 1);
});

test('system status, backup now and retention settings are admin only', async () => {
  const c = (await login('Kabba', '4821')).cookie;
  jar.admin = c;
  const sys = await call('GET', '/api/admin/system', { who: 'admin' });
  assert.equal(sys.status, 200);
  assert.equal(sys.json.system.https, false);
  assert.equal(sys.json.system.retention.customerDays, 90);
  const b = await call('POST', '/api/admin/backup', { who: 'admin' });
  assert.equal(b.status, 201);
  assert.match(b.json.backup.name, /^kiosk-\d{8}-\d{6}\.sqlite$/);
  assert.equal((await call('POST', '/api/admin/retention/run', { who: 'admin' })).status, 200);
  assert.equal((await call('GET', '/api/admin/system')).status, 401);
  assert.equal((await call('PUT', '/api/admin/settings', { who: 'admin', body: { retention: { customerDays: 0 } } })).status, 400);
  assert.equal((await call('PUT', '/api/admin/settings', { who: 'admin', body: { backup: { dir: 'relative/path' } } })).status, 400);
  const ok = await call('PUT', '/api/admin/settings', { who: 'admin', body: { retention: { customerDays: 60, photoDays: 14 } } });
  assert.equal(ok.json.settings.retention.customerDays, 60);
  assert.equal(env.config.retention.photoDays, 14);
});
