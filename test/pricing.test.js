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

test('catalog follows the EMK Links price list', () => {
  const standard = catalog.products.filter((p) => p.category === 'standard').map((p) => p.code);
  assert.deepEqual(standard, ['jumbo', 'a5', 'a4', 'a3'], 'sizes not on the board are hidden');
  const price = (code, s) => byCode(code)?.prices.find((p) => p.substrateId === sub(s)?.id)?.priceCents ?? null;
  assert.equal(price('a5', 'photo_paper'), 35000);
  assert.equal(price('a4', 'photo_paper'), 45000);
  assert.equal(price('a3', 'photo_paper'), 65000);
  assert.equal(price('lf_a2', 'photo_paper'), 75000);
  assert.equal(price('lf_a1', 'photo_paper'), 90000);
  assert.equal(price('lf_a0', 'photo_paper'), 150000);
  assert.deepEqual(['lf_a5', 'lf_a4', 'lf_a3', 'lf_a2', 'lf_a1', 'lf_a0'].map((c) => price(c, 'canvas')), [65000, 85000, 110000, 130000, 205000, 350000]);
  assert.equal(price('lf_a3', 'photo_paper'), null, 'A3 to A5 photo prints are standard prints');
  assert.deepEqual(catalog.substrates.map((s) => s.code), ['photo_paper', 'canvas'], 'unpriced materials are hidden');
  assert.equal(byCode('lf_60x90'), undefined);
  assert.equal(catalog.vatRatePercent, 15);
});

test('quote totals lines and splits out VAT', () => {
  const q = env.pricing.quote([
    { photoId: photo.id, productId: byCode('jumbo').id, substrateId: sub('photo_paper').id, quantity: 3 },
    { photoId: photo.id, productId: byCode('a4').id, substrateId: sub('photo_paper').id, quantity: 1, filter: 'bw', fit: 'fit' },
  ], { sessionId: session.id });
  assert.equal(q.totalCents, 3 * 800 + 45000);
  assert.equal(q.itemCount, 4);
  assert.equal(q.vatCents, vatPortion(47400, 15));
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
  assert.throws(() => env.pricing.quote([{ photoId: photo.id, productId: byCode('a4').id, substrateId: sub('canvas').id, quantity: 1 }], { sessionId: session.id }), /not available/);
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
