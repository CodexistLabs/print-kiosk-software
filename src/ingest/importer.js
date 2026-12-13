// Imports a single finished JPEG from the hot folder into the photo library.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

export const ACCEPTED_EXTENSIONS = new Set(['.jpg', '.jpeg']);

export class ImportSkipped extends Error {}

export function libraryPaths(dataDir) {
  return {
    originals: path.join(dataDir, 'library', 'originals'),
    previews: path.join(dataDir, 'library', 'previews'),
    thumbs: path.join(dataDir, 'library', 'thumbs'),
    filtered: path.join(dataDir, 'library', 'filtered'),
    rejected: path.join(dataDir, 'rejected'),
  };
}

export async function ensureLibrary(dataDir) {
  const dirs = libraryPaths(dataDir);
  await Promise.all(Object.values(dirs).map((d) => fs.mkdir(d, { recursive: true })));
  return dirs;
}

function isJpegBuffer(buf) {
  return buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

// Write atomically: temp file in the same directory, then rename.
async function writeAtomic(target, data) {
  const tmp = `${target}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  await fs.writeFile(tmp, data, { flag: 'wx' });
  await fs.rename(tmp, target);
}

async function moveToRejected(filePath, rejectedDir) {
  const dest = path.join(rejectedDir, `${Date.now()}-${path.basename(filePath)}`);
  try {
    await fs.rename(filePath, dest);
  } catch {
    await fs.copyFile(filePath, dest);
    await fs.unlink(filePath);
  }
}

export function createImporter({ config, photos, sessions, logger = console }) {
  const dirs = libraryPaths(config.paths.dataDir);
  const { previewLongEdge, thumbLongEdge, maxInputPixels } = config.images;

  return async function importFile(filePath, { originalName } = {}) {
    const ext = path.extname(originalName ?? filePath).toLowerCase();
    if (!ACCEPTED_EXTENSIONS.has(ext)) throw new ImportSkipped(`Unsupported file type: ${ext || 'none'}`);

    const stat = await fs.lstat(filePath);
    if (!stat.isFile()) throw new ImportSkipped('Not a regular file');
    if (stat.size > config.ingest.maxFileBytes) {
      await moveToRejected(filePath, dirs.rejected);
      throw new ImportSkipped('File exceeds size limit');
    }

    const buf = await fs.readFile(filePath);
    if (!isJpegBuffer(buf)) {
      await moveToRejected(filePath, dirs.rejected);
      throw new ImportSkipped('File is not a valid JPEG');
    }

    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    const existing = photos.findBySha(sha256);
    if (existing) {
      await fs.unlink(filePath);
      return { photo: existing, duplicate: true };
    }

    let meta;
    try {
      meta = await sharp(buf, { limitInputPixels: maxInputPixels }).metadata();
    } catch {
      await moveToRejected(filePath, dirs.rejected);
      throw new ImportSkipped('JPEG could not be decoded');
    }

    // EXIF orientations 5 to 8 swap width and height.
    const rotated = (meta.orientation ?? 1) >= 5;
    const width = rotated ? meta.height : meta.width;
    const height = rotated ? meta.width : meta.height;

    const storedName = `${crypto.randomUUID()}.jpg`;
    const base = sharp(buf, { limitInputPixels: maxInputPixels }).rotate();
    const [preview, thumb] = await Promise.all([
      base.clone().resize(previewLongEdge, previewLongEdge, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 82, mozjpeg: true }).toBuffer(),
      base.clone().resize(thumbLongEdge, thumbLongEdge, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 75, mozjpeg: true }).toBuffer(),
    ]);

    await writeAtomic(path.join(dirs.originals, storedName), buf);
    await writeAtomic(path.join(dirs.previews, storedName), preview);
    await writeAtomic(path.join(dirs.thumbs, storedName), thumb);

    const active = sessions.getActive();
    const photo = photos.insert({
      sessionId: active?.id ?? null,
      originalName: path.basename(originalName ?? filePath).slice(0, 255),
      storedName,
      sha256,
      width,
      height,
      bytes: buf.length,
      takenAt: stat.mtime.toISOString(),
    });

    await fs.unlink(filePath);
    logger.info?.(`[ingest] imported ${photo.original_name} as photo ${photo.id}`);
    return { photo, duplicate: false };
  };
}
