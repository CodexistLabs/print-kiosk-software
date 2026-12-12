// Renders filtered previews and thumbnails on demand and caches them on disk.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { applyFilter } from './filters.js';

const inFlight = new Map();

export async function renderFiltered({ dirs, kind, filter, storedName, source }) {
  // storedName is a server-generated UUID file name and filter is whitelisted, so the path is safe.
  const dir = path.join(dirs.filtered, kind, filter);
  const target = path.join(dir, storedName);
  try {
    await fs.access(target);
    return target;
  } catch {
    // not cached yet
  }

  if (inFlight.has(target)) return inFlight.get(target);
  const job = (async () => {
    await fs.mkdir(dir, { recursive: true });
    const buf = await applyFilter(sharp(source), filter).jpeg({ quality: 82, mozjpeg: true }).toBuffer();
    const tmp = `${target}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    await fs.writeFile(tmp, buf, { flag: 'wx' });
    await fs.rename(tmp, target);
    return target;
  })().finally(() => inFlight.delete(target));
  inFlight.set(target, job);
  return job;
}
