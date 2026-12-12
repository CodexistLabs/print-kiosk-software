import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { loadConfig } from '../src/config.js';
import { openDatabase } from '../src/db/index.js';
import { seedCatalog } from '../src/db/seed.js';
import { createCatalogService } from '../src/services/catalog.js';
import { createPricingService } from '../src/services/pricing.js';
import { ensureLibrary } from '../src/ingest/importer.js';
import { createPhotoService } from '../src/services/photos.js';
import { createSessionService } from '../src/services/sessions.js';

export const silentLogger = { info() {}, warn() {}, error() {} };

export async function makeEnv() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'kiosk-test-'));
  const config = loadConfig({
    file: path.join(root, 'none.json'),
    env: { KIOSK_STAFF_TOKEN: 'test-token' },
    overrides: {
      paths: { hotFolder: path.join(root, 'hot'), dataDir: path.join(root, 'data') },
      ingest: { stableChecks: 1, stableIntervalMs: 50 },
    },
  });
  await fs.mkdir(config.paths.hotFolder, { recursive: true });
  await ensureLibrary(config.paths.dataDir);
  const db = openDatabase(':memory:');
  seedCatalog(db);
  const photos = createPhotoService(db);
  const catalog = createCatalogService(db);
  return {
    catalog,
    pricing: createPricingService({ catalog, photos }),
    root,
    config,
    db,
    sessions: createSessionService(db),
    photos,
    async cleanup() {
      db.close();
      await fs.rm(root, { recursive: true, force: true });
    },
  };
}

export function makeJpeg(width = 640, height = 480, color = { r: 200, g: 120, b: 40 }) {
  return sharp({ create: { width, height, channels: 3, background: color } }).jpeg().toBuffer();
}
