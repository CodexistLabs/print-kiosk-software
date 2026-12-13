import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { createImporter, libraryPaths } from '../src/ingest/importer.js';
import { installFileLogging } from '../src/logger.js';
import { createBackups } from '../src/maintenance/backup.js';
import { createMaintenance } from '../src/maintenance/index.js';
import { REMOVED_NAME, createRetention } from '../src/maintenance/retention.js';
import { futureIso, makeEnv, makeJpeg, silentLogger } from './helpers.js';

const DAY = 86_400_000;
let env;
let photoA;
let photoB;

before(async () => {
  env = await makeEnv();
  env.sessions.start('Naidoo family');
  const importFile = createImporter({ config: env.config, photos: env.photos, sessions: env.sessions, logger: silentLogger });
  for (const name of ['A.JPG', 'B.JPG']) {
    const f = path.join(env.config.paths.hotFolder, name);
    await fs.writeFile(f, await makeJpeg(800, 600, { r: name.charCodeAt(0), g: 50, b: 50 }));
    await importFile(f);
  }
  [photoA, photoB] = env.photos.listForSession(env.sessions.getActive().id);
});
after(() => env.cleanup());

function a4Item(photoId) {
  const a4 = env.catalog.publicCatalog().products.find((p) => p.code === 'a4');
  return { photoId, productId: a4.id, substrateId: a4.prices[0].substrateId, quantity: 1, filter: 'none', fit: 'fill' };
}

test('retention keeps everything that is still recent', async () => {
  const retention = createRetention({ db: env.db, config: env.config, logger: silentLogger });
  const r = await retention.run(Date.now());
  assert.deepEqual([r.orders, r.sessions, r.photos], [0, 0, 0]);
});

test('retention removes customer details and photos once they are old, but keeps photos for open orders', async () => {
  const sessionId = env.sessions.getActive().id;
  const { order } = env.orders.create({ requestId: 'ret-0001-abcdef', customer: { name: 'Priya Naidoo', phone: '0825550000', pickupAt: futureIso() }, items: [a4Item(photoA.id)] }, { sessionId });
  env.sessions.close(sessionId);
  const outbox = path.join(env.config.paths.dataDir, 'outbox');
  await fs.mkdir(outbox, { recursive: true });
  await fs.writeFile(path.join(outbox, `${order.order_number}.zip`), 'zip');
  const dirs = libraryPaths(env.config.paths.dataDir);

  const retention = createRetention({ db: env.db, config: env.config, logger: silentLogger });
  // 40 days on: photos are past 30 days, customer details are not yet past 90.
  let r = await retention.run(Date.now() + 40 * DAY);
  assert.equal(r.photos, 1, 'only the photo without an open order goes');
  assert.ok(!env.photos.get(photoB.id));
  await assert.rejects(fs.access(path.join(dirs.originals, photoB.stored_name)));
  assert.ok(env.photos.get(photoA.id), 'photo for an uncollected order is kept');
  assert.equal(env.orders.get(order.id).customer_name, 'Priya Naidoo');

  // Collected, and 100 days on: everything personal goes.
  env.orders.setStatus(order.id, 'collected');
  r = await retention.run(Date.now() + 100 * DAY);
  assert.equal(r.orders, 1);
  assert.equal(r.sessions, 1);
  assert.equal(r.photos, 1);
  const o = env.orders.get(order.id);
  assert.equal(o.customer_name, REMOVED_NAME);
  assert.equal(o.contact_number, '');
  assert.ok(o.anonymised_at);
  assert.equal(o.total_cents > 0, true, 'sales figures stay for the books');
  await assert.rejects(fs.access(path.join(outbox, `${order.order_number}.zip`)));
  assert.equal(env.db.prepare('SELECT label FROM sessions WHERE id = ?').get(sessionId).label, null);

  r = await retention.run(Date.now() + 101 * DAY);
  assert.deepEqual([r.orders, r.sessions, r.photos], [0, 0, 0], 'second run has nothing left to do');
});

test('backups are valid databases, one per day, pruned to the keep count', async () => {
  const config = { ...env.config, backup: { dir: path.join(env.root, 'backups'), keep: 2, hour: 2 } };
  const backups = createBackups({ db: env.db, config, logger: silentLogger });
  const early = new Date('2026-12-13T23:30:00Z'); // 01:30 in Johannesburg: before the backup hour
  assert.equal(await backups.runIfDue(early), null);
  const first = await backups.runIfDue(new Date('2026-12-14T01:00:00Z'));
  assert.match(first.name, /^kiosk-20261214-030000\.sqlite$/);
  assert.equal(await backups.runIfDue(new Date('2026-12-14T05:00:00Z')), null, 'only one per day');
  await backups.runNow(new Date('2026-12-15T01:00:00Z'));
  await backups.runNow(new Date('2026-12-16T01:00:00Z'));
  const list = await backups.list();
  assert.deepEqual(list.map((b) => b.name), ['kiosk-20261216-030000.sqlite', 'kiosk-20261215-030000.sqlite']);
  const copy = new DatabaseSync(path.join(config.backup.dir, list[0].name), { readOnly: true });
  assert.ok(copy.prepare('SELECT COUNT(*) AS n FROM orders').get().n >= 1);
  copy.close();
});

test('maintenance status reports version, counts and last runs', async () => {
  const m = createMaintenance({ db: env.db, config: env.config, logger: silentLogger });
  await m.runRetention();
  await m.backupNow();
  const s = await m.status();
  assert.match(s.version, /^\d+\.\d+\.\d+/);
  assert.equal(s.https, false);
  assert.ok(s.retention.last.at);
  assert.equal(s.backups.count, 1);
  assert.equal(typeof s.counts.orders, 'number');
});

test('file logging writes one line per entry and drops old files', async () => {
  const dir = path.join(env.root, 'logs');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'kiosk-2000-01-01.log'), 'old');
  const target = { info() {}, warn() {}, error() {} };
  const logs = installFileLogging({ dir, keepDays: 14, target });
  target.info('[test] hello\nFAKE ERROR line');
  logs.close();
  await new Promise((r) => setTimeout(r, 50));
  const files = await fs.readdir(dir);
  assert.ok(!files.includes('kiosk-2000-01-01.log'));
  const today = files.find((f) => /^kiosk-\d{4}-\d{2}-\d{2}\.log$/.test(f));
  const text = await fs.readFile(path.join(dir, today), 'utf8');
  assert.equal(text.trim().split('\n').length, 1);
  assert.match(text, /INFO \[test\] hello \| FAKE ERROR line/);
});
