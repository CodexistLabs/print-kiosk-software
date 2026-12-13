// Staff-editable settings. Stored in the database and layered over the config file at runtime.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { validateConfig } from '../config.js';

// Only these keys can be changed from the admin screen. Paths for data and the hot folder stay in the config file.
export const EDITABLE = Object.freeze({
  shop: ['name', 'pickupOpen', 'pickupClose', 'pickupDays'],
  render: ['standardDpi', 'largeFormatDpi'],
  export: ['sharePath'],
  sai: ['hotFolder'],
  ticketPrinter: ['enabled', 'host', 'port', 'copies'],
  photoPrinter: ['enabled', 'host', 'port'],
  retention: ['customerDays', 'photoDays'],
  backup: ['dir', 'keep', 'hour'],
});

export class SettingsError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

function pick(config) {
  const out = {};
  for (const [section, keys] of Object.entries(EDITABLE)) {
    out[section] = {};
    for (const k of keys) out[section][k] = config[section][k];
  }
  return out;
}

export function createSettingsService({ db, config }) {
  const get = db.prepare("SELECT value FROM settings WHERE key = 'config_overrides'");
  const put = db.prepare("INSERT INTO settings (key, value) VALUES ('config_overrides', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value");

  function applyTo(target, patch) {
    for (const [section, values] of Object.entries(patch ?? {})) {
      if (!EDITABLE[section] || values === null || typeof values !== 'object') continue;
      for (const [k, v] of Object.entries(values)) if (EDITABLE[section].includes(k)) target[section][k] = v;
    }
  }

  return {
    // Load stored overrides on start-up. Bad stored values are ignored rather than stopping the kiosk.
    load() {
      const row = get.get();
      if (!row) return;
      try {
        const candidate = structuredClone(config);
        applyTo(candidate, JSON.parse(row.value));
        validateConfig(candidate);
        applyTo(config, JSON.parse(row.value));
      } catch {
        // keep file config
      }
    },
    current: () => pick(config),
    update(patch) {
      if (!patch || typeof patch !== 'object') throw new SettingsError('Invalid settings');
      const candidate = structuredClone(config);
      applyTo(candidate, patch);
      for (const p of [candidate.export.sharePath, candidate.sai.hotFolder, candidate.backup.dir]) {
        if (p && !path.isAbsolute(p)) throw new SettingsError('Folder paths must be full paths, e.g. \\\\SERVER\\Orders');
      }
      try {
        validateConfig(candidate);
      } catch (err) {
        throw new SettingsError(err.message.replace(/^Config /, 'Setting '));
      }
      applyTo(config, patch);
      put.run(JSON.stringify(pick(config)));
      return pick(config);
    },
    // Writes and removes a small file to prove the kiosk can write to a folder.
    async testFolder(dir) {
      if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw new SettingsError('Enter a full folder path');
      const probe = path.join(dir, `.kiosk-write-test-${crypto.randomBytes(4).toString('hex')}`);
      try {
        await fs.writeFile(probe, 'ok', { flag: 'wx' });
        await fs.rm(probe, { force: true });
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err.code ?? 'Cannot write to folder' };
      }
    },
  };
}
