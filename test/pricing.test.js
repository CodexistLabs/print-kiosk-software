import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import sharp from 'sharp';
import { applyFilter, FILTERS } from '../src/images/filters.js';
import { effectiveDpi, vatPortion } from '../src/services/pricing.js';
import { makeEnv, makeJpeg } from './helpers.js';

let env;
let session;
let photo;
let catalog;
const byCode = (code) => catalog.products.find((p) => p.code === code);
const sub = (code) => catalog.substrates.find((s) => s.code === code);

before(async () => {
  env = await makeEnv();
  session = env.sessions.start();
  photo = env.photos.insert({ sessionId: session.id, originalName: 'a.jpg', storedName: 'a.jpg', sha256: 'x', width: 6000, height: 4000, bytes: 1 });
  catalog = env.catalog.publicCatalog();
});
after(async () => { await env.cleanup(); });

test('placeholder catalog has standard sizes jumbo to A3 and large format substrates', () => {
  const standard = catalog.products.filter((p) => p.category === 'standard').map((p) => p.code);
  assert.equal(standard[0], 'jumbo');
  assert.equal(standard.at(-1), 'a3');
  const a1 = byCode('lf_a1');
  const names = a1.prices.map((p) => catalog.substrates.find((s) => s.id === p.substrateId).code);
  for (const code of ['canvas', 'glass', 'metal', 'textured_wallpaper']) assert.ok(names.includes(code), code);
  assert.equal(catalog.vatRatePercent, 15);
});

test('quote totals lines and splits out VAT', () => {
  const q = env.pricing.quote([
    { photoId: photo.id, productId: byCode('jumbo').id, substrateId: sub('photo_paper').id, quantity: 3 },
    { photoId: photo.id, productId: byCode('a4').id, substrateId: sub('photo_paper').id, quantity: 1, filter: 'bw', fit: 'fit' },
  ], { sessionId: session.id });
  assert.equal(q.totalCents, 3 * 800 + 4500);
  assert.equal(q.itemCount, 4);
  assert.equal(q.vatCents, vatPortion(6900, 15));
  assert.equal(q.vatCents + q.exVatCents, q.totalCents);
  assert.equal(q.lines[1].filter, 'bw');
});

test('VAT portion of a VAT-inclusive total', () => {
  assert.equal(vatPortion(11500, 15), 1500);
  assert.equal(vatPortion(0, 15), 0);
});

test('large format quotes use the substrate price', () => {
  const product = byCode('lf_a0');
  const canvas = sub('canvas');
  const expected = product.prices.find((p) => p.substrateId === canvas.id).priceCents;
  const q = env.pricing.quote([{ photoId: photo.id, productId: product.id, substrateId: canvas.id, quantity: 2 }], { sessionId: session.id });
  assert.equal(q.totalCents, expected * 2);
});

test('standard sizes cannot be ordered on large format substrates', () => {
  assert.throws(() => env.pricing.quote([{ photoId: photo.id, productId: byCode('a4').id, substrateId: sub('glass').id, quantity: 1 }], { sessionId: session.id }), /not available/);
});

test('invalid input is rejected', () => {
  const base = { photoId: photo.id, productId: byCode('a4').id, substrateId: sub('photo_paper').id, quantity: 1 };
  const bad = [
    { ...base, quantity: 0 }, { ...base, quantity: 100 }, { ...base, quantity: 1.5 }, { ...base, quantity: '2' },
    { ...base, filter: 'evil' }, { ...base, fit: 'stretch' }, { ...base, photoId: 9999 }, null,
  ];
  for (const line of bad) assert.throws(() => env.pricing.quote([line], { sessionId: session.id }), { status: 400 });
  assert.throws(() => env.pricing.quote('nope', { sessionId: session.id }), { status: 400 });
});

test('photos from another session cannot be quoted', () => {
  const other = env.sessions.start();
  assert.throws(() => env.pricing.quote([{ photoId: photo.id, productId: byCode('a4').id, substrateId: sub('photo_paper').id, quantity: 1 }], { sessionId: other.id }), /not part/);
});

test('effective DPI flags big prints from small files', () => {
  const a4 = { width_mm: 210, height_mm: 297 };
  const a0 = { width_mm: 841, height_mm: 1189 };
  assert.ok(effectiveDpi({ width: 6000, height: 4000 }, a4) > 300);
  assert.ok(effectiveDpi({ width: 6000, height: 4000 }, a0) < 150);
  assert.equal(effectiveDpi({ width: 4000, height: 6000 }, a4), effectiveDpi({ width: 6000, height: 4000 }, a4));
});

test('every filter renders', async () => {
  const input = await makeJpeg(64, 48);
  for (const { code } of FILTERS) {
    const out = await applyFilter(sharp(input), code).jpeg().toBuffer();
    const meta = await sharp(out).metadata();
    assert.equal(meta.width, 64, code);
  }
  assert.throws(() => applyFilter(sharp(input), 'nope'));
});

test('black and white output has no colour', async () => {
  const input = await makeJpeg(32, 32, { r: 255, g: 0, b: 0 });
  const { data } = await applyFilter(sharp(input), 'bw').raw().toBuffer({ resolveWithObject: true });
  assert.ok(Math.abs(data[0] - data[1]) <= 2 && Math.abs(data[1] - data[2]) <= 2);
});
