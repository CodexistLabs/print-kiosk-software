// Loads and validates kiosk configuration.
// Order of precedence: built-in defaults < config file < environment variables.
import fs from 'node:fs';
import path from 'node:path';

const DEFAULTS = Object.freeze({
  server: { host: '127.0.0.1', port: 8080 },
  paths: { hotFolder: './data/hotfolder', dataDir: './data' },
  ingest: { stableChecks: 3, stableIntervalMs: 500, maxFileBytes: 100 * 1024 * 1024 },
  images: { previewLongEdge: 1600, thumbLongEdge: 400, maxInputPixels: 100_000_000 },
});

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function merge(base, override) {
  const out = { ...base };
  for (const [key, value] of Object.entries(override ?? {})) {
    if (!(key in base)) continue; // ignore unknown keys rather than trusting them
    out[key] = isPlainObject(base[key]) && isPlainObject(value) ? merge(base[key], value) : value;
  }
  return out;
}

function assertInt(name, value, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Config "${name}" must be an integer between ${min} and ${max}`);
  }
}

function assertString(name, value) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`Config "${name}" must be a non-empty string`);
  }
}

export function validateConfig(cfg) {
  assertString('server.host', cfg.server.host);
  assertInt('server.port', cfg.server.port, 1, 65535);
  assertString('paths.hotFolder', cfg.paths.hotFolder);
  assertString('paths.dataDir', cfg.paths.dataDir);
  assertInt('ingest.stableChecks', cfg.ingest.stableChecks, 1, 50);
  assertInt('ingest.stableIntervalMs', cfg.ingest.stableIntervalMs, 50, 10_000);
  assertInt('ingest.maxFileBytes', cfg.ingest.maxFileBytes, 1024, 1024 ** 3);
  assertInt('images.previewLongEdge', cfg.images.previewLongEdge, 200, 8000);
  assertInt('images.thumbLongEdge', cfg.images.thumbLongEdge, 50, 2000);
  assertInt('images.maxInputPixels', cfg.images.maxInputPixels, 1_000_000, 1_000_000_000);
  return cfg;
}

export function loadConfig({ file, env = process.env, overrides } = {}) {
  let fromFile = {};
  const configPath = file ?? env.KIOSK_CONFIG ?? path.resolve('config/kiosk.config.json');
  if (fs.existsSync(configPath)) {
    fromFile = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  }

  let cfg = merge(DEFAULTS, fromFile);
  if (overrides) cfg = merge(cfg, overrides);

  if (env.KIOSK_HOST) cfg.server.host = env.KIOSK_HOST;
  if (env.KIOSK_PORT) cfg.server.port = Number.parseInt(env.KIOSK_PORT, 10);

  cfg.paths.hotFolder = path.resolve(cfg.paths.hotFolder);
  cfg.paths.dataDir = path.resolve(cfg.paths.dataDir);
  cfg.staffToken = env.KIOSK_STAFF_TOKEN ?? '';

  return validateConfig(cfg);
}
