// Watches the hot folder and imports each file once it has finished writing.
// fs.watch can miss events (network drives, bursts), so a periodic rescan backs it up.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { ACCEPTED_EXTENSIONS, ImportSkipped } from './importer.js';

export function createHotFolderWatcher({ hotFolder, importFile, stableChecks, stableIntervalMs, rescanMs = 30_000, logger = console }) {
  const events = new EventEmitter();
  const pending = new Set();
  const skipped = new Set(); // files we already decided to leave alone (e.g. RAW)
  let queue = Promise.resolve();
  let watcher = null;
  let rescanTimer = null;
  let stopped = false;

  async function waitUntilStable(filePath) {
    let last = null;
    let stableCount = 0;
    while (!stopped && stableCount < stableChecks) {
      let stat;
      try {
        stat = await fsp.stat(filePath);
      } catch {
        return false; // file vanished
      }
      const sig = `${stat.size}:${stat.mtimeMs}`;
      stableCount = sig === last && stat.size > 0 ? stableCount + 1 : 0;
      last = sig;
      await sleep(stableIntervalMs);
    }
    return !stopped;
  }

  function consider(name) {
    if (stopped || !name) return;
    const base = path.basename(name);
    if (base.startsWith('.') || base.endsWith('.tmp')) return;
    const filePath = path.join(hotFolder, base);
    if (pending.has(filePath) || skipped.has(filePath)) return;

    if (!ACCEPTED_EXTENSIONS.has(path.extname(base).toLowerCase())) {
      skipped.add(filePath);
      return;
    }

    pending.add(filePath);
    waitUntilStable(filePath).then((ok) => {
      if (!ok) {
        pending.delete(filePath);
        return;
      }
      // Imports run one at a time to keep CPU and DB writes predictable.
      queue = queue.then(async () => {
        try {
          const result = await importFile(filePath);
          events.emit('imported', result);
        } catch (err) {
          if (err instanceof ImportSkipped) {
            logger.warn?.(`[ingest] skipped ${base}: ${err.message}`);
            skipped.add(filePath);
          } else if (err.code !== 'ENOENT') {
            logger.error?.(`[ingest] failed ${base}: ${err.message}`);
            events.emit('error', err);
          }
        } finally {
          pending.delete(filePath);
        }
      });
    });
  }

  async function scan() {
    try {
      const entries = await fsp.readdir(hotFolder, { withFileTypes: true });
      const present = new Set();
      for (const e of entries) {
        if (!e.isFile()) continue;
        present.add(path.join(hotFolder, e.name));
        consider(e.name);
      }
      // Forget skipped files that are no longer there so the set cannot grow forever.
      for (const f of skipped) if (!present.has(f)) skipped.delete(f);
    } catch (err) {
      logger.error?.(`[ingest] cannot read hot folder: ${err.message}`);
    }
  }

  return {
    events,
    async start() {
      await fsp.mkdir(hotFolder, { recursive: true });
      watcher = fs.watch(hotFolder, { persistent: true }, (_type, name) => consider(name?.toString()));
      watcher.on('error', (err) => logger.error?.(`[ingest] watcher error: ${err.message}`));
      await scan();
      rescanTimer = setInterval(scan, rescanMs);
      rescanTimer.unref();
    },
    async stop() {
      stopped = true;
      watcher?.close();
      clearInterval(rescanTimer);
      await queue;
    },
    // Resolves once nothing is pending; used by tests and graceful shutdown.
    async idle() {
      while (pending.size > 0) await sleep(20);
      await queue;
    },
  };
}
