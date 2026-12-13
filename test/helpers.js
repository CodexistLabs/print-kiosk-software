import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { loadConfig } from '../src/config.js';
import { openDatabase } from '../src/db/index.js';
import { seedCatalog } from '../src/db/seed.js';
import { createCatalogService } from '../src/services/catalog.js';
import { createPricingService } from '../src/services/pricing.js';
import { createOrderService } from '../src/orders/service.js';
import { createStaffService } from '../src/auth/staff.js';
import { createSettingsService } from '../src/admin/settings.js';
import { createCatalogAdmin } from '../src/admin/catalog-admin.js';
import { ensureLibrary } from '../src/ingest/importer.js';
import { createPhotoService } from '../src/services/photos.js';
import { createSessionService } from '../src/services/sessions.js';

export const silentLogger = { info() {}, warn() {}, error() {} };

export async function makeEnv(extraOverrides = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'kiosk-test-'));
  const config = loadConfig({
    file: path.join(root, 'none.json'),
    env: { KIOSK_STAFF_TOKEN: 'test-token' },
    overrides: {
      paths: { hotFolder: path.join(root, 'hot'), dataDir: path.join(root, 'data') },
      ingest: { stableChecks: 1, stableIntervalMs: 50 },
      export: { sharePath: path.join(root, 'share') },
      sai: { hotFolder: path.join(root, 'sai') },
      render: { standardDpi: 100, largeFormatDpi: 72 },
      ...extraOverrides,
    },
  });
  await fs.mkdir(config.paths.hotFolder, { recursive: true });
  await ensureLibrary(config.paths.dataDir);
  const db = openDatabase(':memory:');
  seedCatalog(db);
  const photos = createPhotoService(db);
  const catalog = createCatalogService(db);
  const pricing = createPricingService({ catalog, photos });
  return {
    catalog,
    pricing,
    staff: createStaffService(db),
    settings: createSettingsService({ db, config }),
    catalogAdmin: createCatalogAdmin(db),
    orders: createOrderService({ db, pricing, catalog, photos }),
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

// Reads a stored ZIP and checks every CRC. Returns { name: Buffer }.
export async function readZip(file) {
  const zlib = await import('node:zlib');
  const buf = await fs.readFile(file);
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('no EOCD');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = {};
  for (let i = 0; i < count; i += 1) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central header');
    const crc = buf.readUInt32LE(p + 16);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    const dataStart = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(dataStart, dataStart + size);
    if (zlib.crc32(data) !== crc) throw new Error(`crc mismatch ${name}`);
    out[name] = data;
    p += 46 + nameLen;
  }
  return out;
}

export function futureIso(minutes = 120) {
  return new Date(Date.now() + minutes * 60_000).toISOString();
}
