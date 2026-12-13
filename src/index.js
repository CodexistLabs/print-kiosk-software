// Entry point: load config, open DB, start hot folder ingest and the HTTP server.
import fs from 'node:fs';
import path from 'node:path';
import { createCatalogAdmin } from './admin/catalog-admin.js';
import { createSettingsService } from './admin/settings.js';
import { createStaffService } from './auth/staff.js';
import { loadConfig } from './config.js';
import { openDatabase } from './db/index.js';
import { seedCatalog } from './db/seed.js';
import { createImporter, ensureLibrary } from './ingest/importer.js';
import { createHotFolderWatcher } from './ingest/watcher.js';
import { createExporter } from './orders/exporter.js';
import { createOrderService } from './orders/service.js';
import { createApp } from './server/app.js';
import { createCatalogService } from './services/catalog.js';
import { createPhotoService } from './services/photos.js';
import { createPricingService } from './services/pricing.js';
import { createSessionService } from './services/sessions.js';

if (fs.existsSync('.env')) process.loadEnvFile('.env');

const config = loadConfig();
await ensureLibrary(config.paths.dataDir);

const db = openDatabase(path.join(config.paths.dataDir, 'kiosk.sqlite'));
const settings = createSettingsService({ db, config });
settings.load(); // staff-edited settings override the config file
const staff = createStaffService(db);
const catalogAdmin = createCatalogAdmin(db);
const sessions = createSessionService(db);
const photos = createPhotoService(db);
if (seedCatalog(db)) console.info('[kiosk] placeholder catalog and prices created');
const catalog = createCatalogService(db);
const pricing = createPricingService({ catalog, photos });
const orders = createOrderService({ db, pricing, catalog, photos });
const exporter = createExporter({ config, orders, photos });
exporter.resumePending(); // finish anything interrupted by a restart

const importFile = createImporter({ config, photos, sessions });
const watcher = createHotFolderWatcher({
  hotFolder: config.paths.hotFolder,
  importFile,
  stableChecks: config.ingest.stableChecks,
  stableIntervalMs: config.ingest.stableIntervalMs,
});
watcher.events.on('error', () => {}); // already logged by the watcher
await watcher.start();

const server = createApp({ config, sessions, photos, catalog, pricing, orders, exporter, staff, settings, catalogAdmin, importFile, ingestEvents: watcher.events });
server.listen(config.server.port, config.server.host, () => {
  console.info(`[kiosk] listening on http://${config.server.host}:${config.server.port}`);
  console.info(`[kiosk] watching hot folder ${config.paths.hotFolder}`);
  if (!staff.hasUsers()) console.warn(`[kiosk] no staff accounts yet: open http://127.0.0.1:${config.server.port}/admin on this PC to create the first admin`);
});

async function shutdown(signal) {
  console.info(`[kiosk] ${signal} received, shutting down`);
  server.closeEventStreams();
  server.close();
  await watcher.stop();
  await exporter.idle();
  db.close();
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
