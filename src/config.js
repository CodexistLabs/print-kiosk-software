// Loads and validates kiosk configuration.
// Order of precedence: built-in defaults < config file < environment variables.
import fs from 'node:fs';
import path from 'node:path';

const DEFAULTS = Object.freeze({
  server: { host: '127.0.0.1', port: 8080, tls: { pfxFile: '', certFile: '', keyFile: '' } },
  paths: { hotFolder: './data/hotfolder', dataDir: './data' },
  ingest: { stableChecks: 3, stableIntervalMs: 500, maxFileBytes: 100 * 1024 * 1024 },
  images: { previewLongEdge: 1600, thumbLongEdge: 400, maxInputPixels: 100_000_000 },
  shop: { name: 'Instant Print', timeZone: 'Africa/Johannesburg', pickupOpen: '08:00', pickupClose: '17:00', pickupDays: 7 },
  render: { standardDpi: 300, largeFormatDpi: 150 },
  export: { sharePath: '' },
  sai: { hotFolder: '' },
  ticketPrinter: { enabled: false, host: '', port: 9100, copies: 1 },
  photoPrinter: { enabled: false, host: '', port: 9100 },
  // POPIA: customer details are removed after customerDays, photos after photoDays (unless an order still needs them).
  retention: { customerDays: 90, photoDays: 30 },
  backup: { dir: '', keep: 14, hour: 2 },
  logging: { keepDays: 14 },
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

function assertOptionalString(name, value) {
  if (typeof value !== 'string' || value.length > 500) throw new Error(`Config "${name}" must be a string`);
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
  assertString('shop.name', cfg.shop.name);
  try {
    new Intl.DateTimeFormat('en-ZA', { timeZone: cfg.shop.timeZone });
  } catch {
    throw new Error('Config "shop.timeZone" is not a valid IANA time zone');
  }
  for (const key of ['pickupOpen', 'pickupClose']) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(cfg.shop[key])) throw new Error(`Config "shop.${key}" must be HH:MM`);
  }
  if (cfg.shop.pickupOpen >= cfg.shop.pickupClose) throw new Error('Config "shop.pickupOpen" must be before "shop.pickupClose"');
  assertInt('shop.pickupDays', cfg.shop.pickupDays, 1, 60);
  assertInt('render.standardDpi', cfg.render.standardDpi, 72, 600);
  assertInt('render.largeFormatDpi', cfg.render.largeFormatDpi, 72, 600);
  assertOptionalString('export.sharePath', cfg.export.sharePath);
  assertOptionalString('sai.hotFolder', cfg.sai.hotFolder);
  if (typeof cfg.ticketPrinter.enabled !== 'boolean') throw new Error('Config "ticketPrinter.enabled" must be true or false');
  assertOptionalString('ticketPrinter.host', cfg.ticketPrinter.host);
  if (cfg.ticketPrinter.enabled) assertString('ticketPrinter.host', cfg.ticketPrinter.host);
  assertInt('ticketPrinter.port', cfg.ticketPrinter.port, 1, 65535);
  assertInt('ticketPrinter.copies', cfg.ticketPrinter.copies, 1, 5);
  if (typeof cfg.photoPrinter.enabled !== 'boolean') throw new Error('Config "photoPrinter.enabled" must be true or false');
  assertOptionalString('photoPrinter.host', cfg.photoPrinter.host);
  if (cfg.photoPrinter.enabled) assertString('photoPrinter.host', cfg.photoPrinter.host);
  assertInt('photoPrinter.port', cfg.photoPrinter.port, 1, 65535);
  for (const key of ['ticketPrinter.host', 'photoPrinter.host']) {
    const [section, k] = key.split('.');
    if (cfg[section][k] && !/^[A-Za-z0-9.-]{1,253}$/.test(cfg[section][k])) throw new Error(`Config "${key}" must be a host name or IP address`);
  }
  for (const key of ['pfxFile', 'certFile', 'keyFile']) assertOptionalString(`server.tls.${key}`, cfg.server.tls[key]);
  if (cfg.server.tls.pfxFile && (cfg.server.tls.certFile || cfg.server.tls.keyFile)) throw new Error('Config "server.tls": use pfxFile or certFile + keyFile, not both');
  if (Boolean(cfg.server.tls.certFile) !== Boolean(cfg.server.tls.keyFile)) throw new Error('Config "server.tls": certFile and keyFile go together');
  assertInt('retention.customerDays', cfg.retention.customerDays, 1, 3650);
  assertInt('retention.photoDays', cfg.retention.photoDays, 1, 3650);
  assertOptionalString('backup.dir', cfg.backup.dir);
  assertInt('backup.keep', cfg.backup.keep, 1, 365);
  assertInt('backup.hour', cfg.backup.hour, 0, 23);
  assertInt('logging.keepDays', cfg.logging.keepDays, 1, 365);
  return cfg;
}

export function tlsEnabled(cfg) {
  return Boolean(cfg.server.tls.pfxFile || cfg.server.tls.certFile);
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
  cfg.tlsPassphrase = env.KIOSK_TLS_PASSPHRASE ?? '';

  return validateConfig(cfg);
}
