// Nightly database backups using SQLite's online backup API, so the kiosk keeps running during the copy.
import fs from 'node:fs/promises';
import path from 'node:path';
import { backup } from 'node:sqlite';

const NAME = /^kiosk-(\d{8})-(\d{6})\.sqlite$/;

function stampParts(date, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
      .formatToParts(date).map((p) => [p.type, p.value]),
  );
  return { day: `${parts.year}${parts.month}${parts.day}`, time: `${parts.hour}${parts.minute}${parts.second}`, hour: Number(parts.hour) };
}

export function backupDir(config) {
  return config.backup.dir || path.join(config.paths.dataDir, 'backups');
}

export function createBackups({ db, config, logger = console }) {
  let running = null;

  async function list() {
    const dir = backupDir(config);
    let names = [];
    try {
      names = await fs.readdir(dir);
    } catch {
      return [];
    }
    const out = [];
    for (const name of names.filter((n) => NAME.test(n)).sort().reverse()) {
      const st = await fs.stat(path.join(dir, name)).catch(() => null);
      if (st) out.push({ name, bytes: st.size, createdAt: st.mtime.toISOString() });
    }
    return out;
  }

  async function prune() {
    const dir = backupDir(config);
    const all = await list();
    for (const b of all.slice(config.backup.keep)) await fs.rm(path.join(dir, b.name), { force: true });
  }

  async function runNow(now = new Date()) {
    if (running) return running;
    running = (async () => {
      const dir = backupDir(config);
      await fs.mkdir(dir, { recursive: true });
      const { day, time } = stampParts(now, config.shop.timeZone);
      const name = `kiosk-${day}-${time}.sqlite`;
      const tmp = path.join(dir, `${name}.part`);
      await fs.rm(tmp, { force: true });
      await backup(db, tmp);
      await fs.rename(tmp, path.join(dir, name));
      await prune();
      const st = await fs.stat(path.join(dir, name));
      logger.info?.(`[backup] saved ${name} (${Math.round(st.size / 1024)} KB)`);
      return { name, bytes: st.size, createdAt: st.mtime.toISOString() };
    })();
    try {
      return await running;
    } finally {
      running = null;
    }
  }

  return {
    list,
    runNow,
    // Called every few minutes: makes one backup per day once the configured hour has passed.
    async runIfDue(now = new Date()) {
      const { day, hour } = stampParts(now, config.shop.timeZone);
      if (hour < config.backup.hour) return null;
      const latest = (await list())[0];
      if (latest && NAME.exec(latest.name)[1] === day) return null;
      return runNow(now);
    },
  };
}
