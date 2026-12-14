import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { after, before, test } from 'node:test';
import sharp from 'sharp';
import { createImporter } from '../src/ingest/importer.js';
import { createExporter } from '../src/orders/exporter.js';
import { printPixels, renderLine } from '../src/orders/render.js';
import { buildTicketPdf, formatRand } from '../src/orders/ticket.js';
import { cleanName, cleanPhone, cleanPickup } from '../src/orders/validate.js';
import { writeZip } from '../src/orders/zip.js';
import { futureIso, makeEnv, makeJpeg, readZip, silentLogger } from './helpers.js';

test('customer name validation', () => {
  assert.equal(cleanName('  Thandi   van der Merwe '), 'Thandi van der Merwe');
  assert.equal(cleanName("Zoë O'Neil-Smith"), "Zoë O'Neil-Smith");
  assert.throws(() => cleanName('<script>'));
  assert.throws(() => cleanName('A'));
  assert.throws(() => cleanName(42));
});

test('South African phone numbers are normalised', () => {
  assert.equal(cleanPhone('082 555 1234'), '0825551234');
  assert.equal(cleanPhone('+27 82 555 1234'), '0825551234');
  assert.equal(cleanPhone('(021) 555-1234'), '0215551234');
  assert.throws(() => cleanPhone('12345'));
  assert.throws(() => cleanPhone('0925551234'));
});

test('pickup time must be 15 minutes to 60 days ahead', () => {
  const now = new Date('2026-12-12T10:00:00Z');
  assert.equal(cleanPickup('2026-12-12T14:00:00+02:00', now), '2026-12-12T12:00:00.000Z');
  assert.throws(() => cleanPickup('2026-12-12T10:05:00Z', now), /15 minutes/);
  assert.throws(() => cleanPickup('2027-03-01T10:00:00Z', now), /60 days/);
  assert.throws(() => cleanPickup('tomorrow', now));
});

test('zip writer output is readable with correct CRCs', async () => {
  const env = await makeEnv();
  const file = path.join(env.root, 'a.zip');
  await writeZip(file, [{ name: 'prints/a.jpg', data: Buffer.from('hello') }, { name: 'b.txt', data: Buffer.alloc(0) }]);
  const entries = await readZip(file);
  assert.equal(entries['prints/a.jpg'].toString(), 'hello');
  assert.equal(entries['b.txt'].length, 0);
  await assert.rejects(writeZip(path.join(env.root, 'b.zip'), [{ name: '../evil', data: Buffer.from('x') }]), /Unsafe/);
  await env.cleanup();
});

test('render produces exact print size for fill and border', async () => {
  const env = await makeEnv();
  const src = path.join(env.root, 'src.jpg');
  await fs.writeFile(src, await makeJpeg(1200, 800));
  const line = { width_mm: 210, height_mm: 297, fit: 'fill', filter: 'bw' };
  const photo = { width: 1200, height: 800 };
  const expected = printPixels(line, photo, 100);
  assert.ok(expected.width > expected.height, 'landscape photo gives landscape print');
  for (const fit of ['fill', 'fit']) {
    const out = await renderLine({ originalPath: src, line: { ...line, fit }, photo, dpi: 100, maxInputPixels: 1e8 });
    const meta = await sharp(out).metadata();
    assert.equal(meta.width, expected.width);
    assert.equal(meta.height, expected.height);
    assert.equal(meta.density, 100);
  }
  await env.cleanup();
});

test('ticket PDF is well formed and has both copies', () => {
  const order = {
    order_number: '261212-001', customer_name: 'Zoë Smith', contact_number: '0825551234', pickup_at: '2026-12-12T14:00:00.000Z',
    created_at: '2026-12-12T12:00:00.000Z', item_count: 2, total_cents: 123456, vat_cents: 16103, vat_rate: 15,
  };
  const lines = [{ line_no: 1, quantity: 2, product_name: 'A4', category: 'standard', substrate_name: 'Photo paper', filter: 'sepia', fit: 'fill', line_cents: 9000, photo_name: 'DSC_0001.JPG' }];
  const pdf = buildTicketPdf(order, lines, { shopName: 'Studio (Test)', timeZone: 'Africa/Johannesburg' }).toString('latin1');
  assert.ok(pdf.startsWith('%PDF-1.4'));
  assert.ok(pdf.trimEnd().endsWith('%%EOF'));
  assert.match(pdf, /\/Count 2/);
  assert.match(pdf, /261212-001/);
  assert.match(pdf, /Studio \\\(Test\\\)/, 'parentheses are escaped');
  assert.match(pdf, /16:00/, 'pickup shown in shop time zone');
  // xref offset points at the xref table.
  const startxref = Number(/startxref\n(\d+)/.exec(pdf)[1]);
  assert.equal(pdf.slice(startxref, startxref + 4), 'xref');
  assert.equal(formatRand(123456), 'R 1 234.56');
});

// ---------- end to end: order -> renders -> zip on share -> SAi -> ticket printer ----------

let env;
let photoA;
let photoB;
let printed;
let printerServer;

before(async () => {
  printed = [];
  printerServer = net.createServer((sock) => {
    const chunks = [];
    sock.on('data', (c) => chunks.push(c));
    sock.on('end', () => printed.push(Buffer.concat(chunks)));
  });
  await new Promise((r) => printerServer.listen(0, '127.0.0.1', r));
  env = await makeEnv({ ticketPrinter: { enabled: true, host: '127.0.0.1', port: printerServer.address().port, copies: 1 } });
  env.sessions.start('Smith');
  const importFile = createImporter({ config: env.config, photos: env.photos, sessions: env.sessions, logger: silentLogger });
  for (const [name, w, h] of [['DSC_1.JPG', 1200, 800], ['DSC_2.JPG', 800, 1200]]) {
    const f = path.join(env.config.paths.hotFolder, name);
    await fs.writeFile(f, await makeJpeg(w, h, { r: w % 255, g: 90, b: 140 }));
    await importFile(f);
  }
  [photoA, photoB] = env.photos.listForSession(env.sessions.getActive().id);
});
after(async () => {
  printerServer.close();
  await env.cleanup();
});

function items() {
  const cat = env.catalog.publicCatalog();
  const a4 = cat.products.find((p) => p.code === 'a4');
  const a1 = cat.products.find((p) => p.code === 'lf_a1');
  const canvas = cat.substrates.find((s) => s.code === 'canvas');
  return [
    { photoId: photoA.id, productId: a4.id, substrateId: a4.prices[0].substrateId, quantity: 2, filter: 'sepia', fit: 'fill' },
    { photoId: photoB.id, productId: a1.id, substrateId: canvas.id, quantity: 1, filter: 'none', fit: 'fit' },
  ];
}

test('placing an order exports a verified zip, SAi job and ticket', async () => {
  const sessionId = env.sessions.getActive().id;
  const now = new Date();
  const { order, created } = env.orders.create({
    requestId: 'req-0001-abcdef', customer: { name: 'Jane Smith', phone: '082 555 1234', pickupAt: futureIso() }, items: items(),
  }, { sessionId, now });
  assert.equal(created, true);
  assert.match(order.order_number, /^\d{6}-001$/);
  assert.equal(order.contact_number, '0825551234');

  const exporter = createExporter({ config: env.config, orders: env.orders, photos: env.photos, logger: silentLogger });
  await exporter.enqueue(order.id);

  const saved = env.orders.get(order.id);
  assert.equal(saved.export_status, 'saved', saved.export_error ?? '');
  assert.equal(saved.export_path, path.join(env.config.export.sharePath, `${order.order_number}.zip`));
  assert.equal(saved.ticket_printed, 1);

  const entries = await readZip(saved.export_path);
  const names = Object.keys(entries).sort();
  assert.equal(names.length, 4);
  assert.ok(names.some((n) => n.startsWith('prints/') && n.endsWith('_a4_photo_paper_x2.jpg')));
  assert.ok(names.some((n) => n.startsWith('large-format/') && n.includes('_lf_a1_canvas_x1')));
  assert.match(entries[`${order.order_number}_order.txt`].toString(), /Jane Smith/);
  assert.ok(entries[`${order.order_number}_ticket.pdf`].toString('latin1').startsWith('%PDF'));

  const sai = await fs.readdir(env.config.sai.hotFolder);
  assert.equal(sai.length, 1);
  assert.ok(sai[0].includes('lf_a1_canvas'));
  assert.ok(!(await fs.readdir(env.config.export.sharePath)).some((f) => f.endsWith('.part')));

  await new Promise((r) => setTimeout(r, 50));
  assert.equal(printed.length, 1);
  assert.ok(printed[0].toString('latin1').startsWith('%PDF'));
});

test('the same request id never creates a second order', () => {
  const sessionId = env.sessions.getActive().id;
  const body = { requestId: 'req-0001-abcdef', customer: { name: 'Jane Smith', phone: '0825551234', pickupAt: futureIso() }, items: items() };
  const again = env.orders.create(body, { sessionId });
  assert.equal(again.created, false);
  assert.equal(env.orders.list().length, 1);
});

test('order numbers count up per day', () => {
  const sessionId = env.sessions.getActive().id;
  const { order } = env.orders.create({ requestId: 'req-0002-abcdef', customer: { name: 'Sam Lee', phone: '0821112222', pickupAt: futureIso() }, items: items() }, { sessionId });
  assert.match(order.order_number, /-002$/);
});

test('custom sizes, frames and extras are kept on the order line', () => {
  const sessionId = env.sessions.getActive().id;
  const cat = env.catalog.publicCatalog();
  const canvas = cat.substrates.find((s) => s.code === 'canvas');
  const glass = cat.extras.find((x) => x.code === 'clear_glass');
  const { order } = env.orders.create({
    requestId: 'req-0009-abcdef', customer: { name: 'Sam Lee', phone: '0821112222', pickupAt: futureIso() },
    items: [{ photoId: photoA.id, custom: { widthMm: 1100, heightMm: 1200 }, substrateId: canvas.id, frameId: cat.frames[0].id, extraIds: [glass.id], quantity: 1, filter: 'none', fit: 'fill' }],
  }, { sessionId });
  const [l] = env.orders.lines(order.id);
  assert.equal(l.product_code, 'custom');
  assert.equal(l.product_name, 'Custom 110 x 120 cm');
  assert.equal(l.width_mm, 1100);
  assert.equal(l.height_mm, 1200);
  assert.equal(l.substrate_code, 'canvas');
  assert.equal(l.addons, 'Frame: Lime; Clear glass');
  assert.equal(order.total_cents, l.line_cents);
});

test('an unreachable share marks the export failed without losing the order', async () => {
  const blocked = path.join(env.root, 'blocked');
  await fs.writeFile(blocked, 'not a directory');
  const config = { ...env.config, export: { sharePath: path.join(blocked, 'orders') }, ticketPrinter: { ...env.config.ticketPrinter, enabled: false } };
  const sessionId = env.sessions.getActive().id;
  const { order } = env.orders.create({ requestId: 'req-0003-abcdef', customer: { name: 'Sam Lee', phone: '0821112222', pickupAt: futureIso() }, items: items() }, { sessionId });
  const exporter = createExporter({ config, orders: env.orders, photos: env.photos, logger: silentLogger });
  await exporter.enqueue(order.id);
  const failed = env.orders.get(order.id);
  assert.equal(failed.export_status, 'failed');
  assert.ok(failed.export_error);
  // Local zip is kept for a retry.
  await fs.access(path.join(exporter.outbox, `${order.order_number}.zip`));
});
