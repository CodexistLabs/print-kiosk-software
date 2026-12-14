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
const incl = (exCents) => Math.round(exCents * 1.15); // seeded prices are ex VAT

before(async () => {
  env = await makeEnv();
  session = env.sessions.start();
  photo = env.photos.insert({ sessionId: session.id, originalName: 'a.jpg', storedName: 'a.jpg', sha256: 'x', width: 6000, height: 4000, bytes: 1 });
  catalog = env.catalog.publicCatalog();
});
after(async () => { await env.cleanup(); });

test('catalog follows the EMK Links price list, shown including VAT', () => {
  const standard = catalog.products.filter((p) => p.category === 'standard').map((p) => p.code);
  assert.deepEqual(standard, ['jumbo', 'a5', 'a4', 'a3'], 'sizes not on the board are hidden');
  const price = (code, s) => byCode(code)?.prices.find((p) => p.substrateId === sub(s)?.id)?.priceCents ?? null;
  assert.equal(price('a5', 'photo_paper'), incl(35000));
  assert.equal(price('a4', 'photo_paper'), incl(45000));
  assert.equal(price('a3', 'photo_paper'), incl(65000));
  assert.equal(price('lf_a2', 'photo_paper'), incl(75000));
  assert.equal(price('lf_a1', 'photo_paper'), incl(90000));
  assert.equal(price('lf_a0', 'photo_paper'), incl(150000));
  assert.deepEqual(['lf_a5', 'lf_a4', 'lf_a3', 'lf_a2', 'lf_a1', 'lf_a0'].map((c) => price(c, 'canvas')), [65000, 85000, 110000, 130000, 205000, 350000].map(incl));
  assert.equal(price('lf_a3', 'photo_paper'), null, 'A3 to A5 photo prints are standard prints');
  assert.deepEqual(catalog.substrates.map((s) => s.code), ['photo_paper', 'canvas', 'glass'], 'unpriced materials are hidden');
  assert.equal(byCode('lf_60x90'), undefined);
  assert.equal(catalog.vatRatePercent, 15);
  assert.deepEqual(catalog.frames.map((f) => f.name), ['Lime', 'Pink', 'Purple', 'Blue', 'Green', 'Red']);
  assert.equal(catalog.frames[0].priceCents, incl(130000));
  assert.deepEqual(catalog.extras.map((x) => x.code), ['clear_glass', 'art_glass']);
  assert.deepEqual(catalog.customRates.map((r) => r.perSqmCents), [incl(150000), incl(250000), incl(1250000)]);
});

test('quote totals lines and splits out VAT', () => {
  const q = env.pricing.quote([
    { photoId: photo.id, productId: byCode('jumbo').id, substrateId: sub('photo_paper').id, quantity: 3 },
    { photoId: photo.id, productId: byCode('a4').id, substrateId: sub('photo_paper').id, quantity: 1, filter: 'bw', fit: 'fit' },
  ], { sessionId: session.id });
  assert.equal(q.totalCents, 3 * incl(800) + incl(45000));
  assert.equal(q.itemCount, 4);
  assert.equal(q.vatCents, vatPortion(3 * incl(800) + incl(45000), 15));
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

const line = (extra) => ({ photoId: photo.id, substrateId: sub('canvas').id, quantity: 1, ...extra });
const quoteOne = (extra) => env.pricing.quote([line(extra)], { sessionId: session.id }).lines[0];

test('custom sizes use the per m2 rate', () => {
  const l = quoteOne({ custom: { widthMm: 1100, heightMm: 1200 } });
  assert.equal(l.unitCents, Math.ceil((1.32 * incl(250000)) / 100) * 100);
  assert.equal(l.productName, 'Custom 110 x 120 cm');
  assert.equal(l.productCode, 'custom');
  assert.equal(l.category, 'large_format');
});

test('a custom size never costs less than the fixed size it fits inside', () => {
  const l = quoteOne({ custom: { widthMm: 400, heightMm: 500 } });
  assert.equal(l.unitCents, incl(130000), 'charged as canvas A2');
});

test('custom sizes outside the limits, or on materials without a rate, are refused', () => {
  assert.throws(() => quoteOne({ custom: { widthMm: 1400, heightMm: 1400 } }), /largest custom size/);
  assert.throws(() => quoteOne({ custom: { widthMm: 50, heightMm: 400 } }), /smallest custom side/);
  assert.throws(() => quoteOne({ custom: { widthMm: 400.5, heightMm: 400 } }), /whole millimetres/);
  assert.throws(() => quoteOne({ productId: byCode('lf_a1').id, custom: { widthMm: 400, heightMm: 400 } }), /not both/);
  env.db.prepare('DELETE FROM substrate_rates WHERE substrate_id = ?').run(sub('canvas').id);
  try {
    assert.throws(() => quoteOne({ custom: { widthMm: 400, heightMm: 500 } }), /not available/);
  } finally {
    env.db.prepare('INSERT INTO substrate_rates (substrate_id, per_sqm_cents) VALUES (?, 250000)').run(sub('canvas').id);
  }
});

test('frames are charged per metre of perimeter, extras per m2', () => {
  const a4 = byCode('a4');
  const lime = catalog.frames.find((f) => f.name === 'Lime');
  const glass = catalog.extras.find((x) => x.code === 'clear_glass');
  const roundUp = (c) => Math.ceil(c / 100 - 1e-9) * 100;
  const frameCents = roundUp(incl(130000) * 1.014); // 2 x (210 + 297) mm
  const glassCents = roundUp(incl(160000) * 0.06237); // 210 x 297 mm
  const l = env.pricing.quote([{ photoId: photo.id, productId: a4.id, substrateId: sub('photo_paper').id, quantity: 2, frameId: lime.id, extraIds: [glass.id] }], { sessionId: session.id }).lines[0];
  assert.equal(l.frameCents, frameCents);
  assert.equal(l.extrasCents, glassCents);
  assert.equal(l.unitCents, incl(45000) + frameCents + glassCents);
  assert.equal(l.lineCents, l.unitCents * 2);
  assert.equal(l.addons, 'Frame: Lime; Clear glass');
});

test('frame and extra rules are enforced', () => {
  const a4 = { productId: byCode('a4').id, substrateId: sub('photo_paper').id };
  const glass = catalog.extras.find((x) => x.code === 'clear_glass');
  assert.throws(() => quoteOne({ ...a4, extraIds: [glass.id] }), /needs a frame/);
  assert.throws(() => quoteOne({ ...a4, frameId: glass.id }), /frame is not available/);
  assert.throws(() => quoteOne({ ...a4, frameId: catalog.frames[0].id, extraIds: [glass.id, glass.id] }), /duplicates/);
  assert.throws(() => quoteOne({ ...a4, extraIds: [999] }), /not available/);
  assert.throws(() => quoteOne({ ...a4, extraIds: 'x' }), /extraIds is invalid/);
});

test('prices entered including VAT are shown as entered', () => {
  env.db.prepare("UPDATE settings SET value = '1' WHERE key = 'prices_include_vat'").run();
  try {
    const a4 = env.catalog.publicCatalog().products.find((p) => p.code === 'a4');
    assert.equal(a4.prices[0].priceCents, 45000);
  } finally {
    env.db.prepare("UPDATE settings SET value = '0' WHERE key = 'prices_include_vat'").run();
  }
});

test('glass print is sold in custom sizes at R12,500 per m2 ex VAT', () => {
  const glass = sub('glass');
  assert.equal(glass.name, 'Glass print');
  assert.ok(!catalog.products.some((p) => p.prices.some((x) => x.substrateId === glass.id)), 'no fixed glass sizes');
  const l = env.pricing.quote([{ photoId: photo.id, substrateId: glass.id, custom: { widthMm: 600, heightMm: 900 }, quantity: 1 }], { sessionId: session.id }).lines[0];
  assert.equal(l.unitCents, Math.ceil((0.54 * incl(1250000)) / 100) * 100);
});
