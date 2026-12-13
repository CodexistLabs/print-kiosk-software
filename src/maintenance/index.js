// Background housekeeping: POPIA retention and nightly backups, plus a status summary for the admin screen.
import fs from 'node:fs';
import { tlsEnabled } from '../config.js';
import { createBackups } from './backup.js';
import { createRetention } from './retention.js';

const VERSION = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;
const TICK_MS = 10 * 60_000;
const RETENTION_EVERY_MS = 6 * 60 * 60_000;

export function createMaintenance({ db, config, logger = console }) {
  const retention = createRetention({ db, config, logger });
  const backups = createBackups({ db, config, logger });
  const getState = db.prepare("SELECT value FROM settings WHERE key = 'maintenance_state'");
  const putState = db.prepare("INSERT INTO settings (key, value) VALUES ('maintenance_state', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value");
  const counts = db.prepare("SELECT (SELECT COUNT(*) FROM photos) AS photos, (SELECT COUNT(*) FROM orders) AS orders, (SELECT COUNT(*) FROM orders WHERE anonymised_at IS NULL) AS ordersWithCustomer");
  let timer = null;
  let lastError = null;

  function state() {
    try {
      return JSON.parse(getState.get()?.value ?? '{}');
    } catch {
      return {};
    }
  }
  function save(patch) {
    putState.run(JSON.stringify({ ...state(), ...patch }));
  }

  async function runRetention(now = Date.now()) {
    const result = await retention.run(now);
    save({ lastRetention: result });
    return result;
  }

  async function backupNow() {
    const result = await backups.runNow();
    save({ lastBackup: result });
    return result;
  }

  async function tick() {
    try {
      const last = state().lastRetention?.at;
      if (!last || Date.now() - Date.parse(last) >= RETENTION_EVERY_MS) await runRetention();
      const made = await backups.runIfDue();
      if (made) save({ lastBackup: made });
      lastError = null;
    } catch (err) {
      lastError = { at: new Date().toISOString(), message: String(err.code ?? err.message).slice(0, 200) };
      logger.error?.(`[maintenance] ${err.message}`);
    }
  }

  return {
    runRetention,
    backupNow,
    tick,
    start() {
      tick();
      timer = setInterval(tick, TICK_MS);
      timer.unref();
    },
    stop() {
      clearInterval(timer);
    },
    async status() {
      let disk = null;
      try {
        const st = await fs.promises.statfs(config.paths.dataDir);
        disk = { freeBytes: st.bavail * st.bsize, totalBytes: st.blocks * st.bsize };
      } catch {
        // not available on this platform
      }
      const list = await backups.list();
      const s = state();
      return {
        version: VERSION,
        node: process.version,
        uptimeSeconds: Math.round(process.uptime()),
        https: tlsEnabled(config),
        disk,
        counts: { ...counts.get() },
        retention: { ...config.retention, last: s.lastRetention ?? null },
        backups: { latest: list[0] ?? null, count: list.length, keep: config.backup.keep, hour: config.backup.hour },
        lastError,
      };
    },
  };
}
