// Mirrors console output into daily log files (data/logs/kiosk-YYYY-MM-DD.log) and deletes old ones.
// Callers must not log personal information; the kiosk logs order numbers and counts only.
import fs from 'node:fs';
import path from 'node:path';
import { format } from 'node:util';

const NAME = /^kiosk-(\d{4}-\d{2}-\d{2})\.log$/;

export function installFileLogging({ dir, keepDays, target = console }) {
  fs.mkdirSync(dir, { recursive: true });
  let day = '';
  let stream = null;

  function prune() {
    const cutoff = new Date(Date.now() - keepDays * 86_400_000).toISOString().slice(0, 10);
    for (const name of fs.readdirSync(dir)) {
      const m = NAME.exec(name);
      if (m && m[1] < cutoff) fs.rmSync(path.join(dir, name), { force: true });
    }
  }

  function write(level, args) {
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    if (today !== day) {
      stream?.end();
      day = today;
      stream = fs.createWriteStream(path.join(dir, `kiosk-${today}.log`), { flags: 'a' });
      stream.on('error', () => {}); // never crash the kiosk because the log disk is full
      try {
        prune();
      } catch {
        // ignore
      }
    }
    // One line per entry so a crafted value cannot fake extra log lines.
    stream.write(`${now.toISOString()} ${level} ${format(...args).replace(/[\r\n]+/g, ' | ')}\n`);
  }

  for (const level of ['info', 'warn', 'error']) {
    const original = target[level].bind(target);
    target[level] = (...args) => {
      original(...args);
      write(level.toUpperCase(), args);
    };
  }
  return { dir, close: () => stream?.end() };
}
