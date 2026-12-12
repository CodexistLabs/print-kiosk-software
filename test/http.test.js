import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createImporter } from '../src/ingest/importer.js';
import { createApp } from '../src/server/app.js';
import { makeEnv, makeJpeg, silentLogger } from './helpers.js';

let env;
let server;
let base;
let importFile;
const staff = { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' };

before(async () => {
  env = await makeEnv();
  importFile = createImporter({ config: env.config, photos: env.photos, sessions: env.sessions, logger: silentLogger });
  server = createApp({ config: env.config, sessions: env.sessions, photos: env.photos, catalog: env.catalog, pricing: env.pricing, logger: silentLogger });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.closeEventStreams();
  await new Promise((r) => server.close(r));
  await env.cleanup();
});

async function drop(name) {
  const src = path.join(env.config.paths.hotFolder, name);
  await fs.writeFile(src, await makeJpeg(800, 600, { r: Math.floor(Math.random() * 255), g: 10, b: 10 }));
  return (await importFile(src)).photo;
}

test('security headers are set', async () => {
  const res = await fetch(`${base}/api/health`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
});

test('staff routes require the token', async () => {
  assert.equal((await fetch(`${base}/api/staff/sessions`)).status, 401);
  const bad = await fetch(`${base}/api/staff/sessions`, { headers: { Authorization: 'Bearer nope' } });
  assert.equal(bad.status, 401);
});

test('staff can start a session and the gallery shows only its photos', async () => {
  const res = await fetch(`${base}/api/staff/sessions`, { method: 'POST', headers: staff, body: JSON.stringify({ label: 'Walk-in' }) });
  assert.equal(res.status, 201);
  const { session } = await res.json();
  const photo = await drop('one.jpg');

  const gallery = await (await fetch(`${base}/api/gallery`)).json();
  assert.equal(gallery.session.id, session.id);
  assert.deepEqual(gallery.photos.map((p) => p.id), [photo.id]);
  assert.equal(gallery.photos[0].storedName, undefined, 'internal file names are not exposed');

  const thumb = await fetch(`${base}${gallery.photos[0].thumbUrl}`);
  assert.equal(thumb.status, 200);
  assert.equal(thumb.headers.get('content-type'), 'image/jpeg');
});

test('photos from closed sessions need staff auth', async () => {
  const { photos: [photo] } = await (await fetch(`${base}/api/gallery`)).json();
  const { session } = await (await fetch(`${base}/api/gallery`)).json();
  await fetch(`${base}/api/staff/sessions/${session.id}/close`, { method: 'POST', headers: staff });
  assert.equal((await fetch(`${base}/media/previews/${photo.id}`)).status, 401);
  assert.equal((await fetch(`${base}/media/previews/${photo.id}`, { headers: staff })).status, 200);
});

test('invalid ids, bad JSON and traversal are rejected', async () => {
  assert.equal((await fetch(`${base}/media/thumbs/abc`)).status, 400);
  assert.equal((await fetch(`${base}/media/thumbs/0`)).status, 400);
  const badJson = await fetch(`${base}/api/staff/sessions`, { method: 'POST', headers: staff, body: '{nope' });
  assert.equal(badJson.status, 400);
  const wrongType = await fetch(`${base}/api/staff/sessions`, { method: 'POST', headers: { Authorization: staff.Authorization }, body: '{}' });
  assert.equal(wrongType.status, 415);
  assert.equal((await fetch(`${base}/..%2Fpackage.json`)).status, 404);
  assert.equal((await fetch(`${base}/%2e%2e/%2e%2e/etc/passwd`)).status, 404);
});

test('unassigned photos can be moved into a session', async () => {
  const orphan = await drop('orphan.jpg');
  assert.equal(orphan.session_id, null);
  const { session } = await (await fetch(`${base}/api/staff/sessions`, { method: 'POST', headers: staff, body: '{}' })).json();
  const res = await fetch(`${base}/api/staff/photos/${orphan.id}/assign`, { method: 'POST', headers: staff, body: JSON.stringify({ sessionId: session.id }) });
  assert.equal(res.status, 200);
  const gallery = await (await fetch(`${base}/api/gallery`)).json();
  assert.ok(gallery.photos.some((p) => p.id === orphan.id));
});

test('static client page is served', async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Instant Print Kiosk/);
});

test('catalog and quote endpoints', async () => {
  const cat = await (await fetch(`${base}/api/catalog`)).json();
  assert.ok(cat.products.length > 0);
  assert.ok(cat.filters.some((f) => f.code === 'sepia'));

  const { session } = await (await fetch(`${base}/api/staff/sessions`, { method: 'POST', headers: staff, body: '{}' })).json();
  const photo = await drop('quote.jpg');
  const a4 = cat.products.find((p) => p.code === 'a4');
  const res = await fetch(`${base}/api/quote`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items: [{ photoId: photo.id, productId: a4.id, substrateId: a4.prices[0].substrateId, quantity: 2 }] }),
  });
  assert.equal(res.status, 200);
  const { quote } = await res.json();
  assert.equal(quote.totalCents, a4.prices[0].priceCents * 2);

  const bad = await fetch(`${base}/api/quote`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: [{ photoId: photo.id }] }) });
  assert.equal(bad.status, 400);
  assert.ok(session.id);
});

test('filtered previews are rendered and cached; bad filters rejected', async () => {
  const { photos: [photo] } = await (await fetch(`${base}/api/gallery`)).json();
  const first = await fetch(`${base}${photo.previewUrl}?filter=sepia`);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('content-type'), 'image/jpeg');
  const again = await fetch(`${base}${photo.thumbUrl}?filter=sepia`);
  assert.equal(again.status, 200);
  assert.equal((await fetch(`${base}${photo.previewUrl}?filter=../../x`)).status, 400);
});
