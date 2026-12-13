// Sends an order's standard prints to the Konica Minolta C558 as a PDF, one page per print at exact size.
// Staff trigger this from the order screen once the right paper is loaded.
import path from 'node:path';
import sharp from 'sharp';
import { libraryPaths } from '../ingest/importer.js';
import { buildImagePdf } from './pdf.js';
import { sendRaw } from './printer.js';
import { renderLine } from './render.js';

const MM_TO_PT = 72 / 25.4;

export async function buildPrintPdf({ config, photos, lines }) {
  const dirs = libraryPaths(config.paths.dataDir);
  const pages = [];
  for (const line of lines) {
    const photo = line.photo_id ? photos.get(line.photo_id) : null;
    if (!photo) throw new Error(`Photo for line ${line.line_no} is missing`);
    const jpeg = await renderLine({
      originalPath: path.join(dirs.originals, photo.stored_name), line, photo, dpi: config.render.standardDpi, maxInputPixels: config.images.maxInputPixels,
    });
    const meta = await sharp(jpeg).metadata();
    const landscape = meta.width >= meta.height;
    const longPt = Math.max(line.width_mm, line.height_mm) * MM_TO_PT;
    const shortPt = Math.min(line.width_mm, line.height_mm) * MM_TO_PT;
    pages.push({
      jpeg, pxWidth: meta.width, pxHeight: meta.height, copies: line.quantity,
      widthPt: landscape ? longPt : shortPt, heightPt: landscape ? shortPt : longPt,
    });
  }
  return buildImagePdf(pages);
}

export async function printStandardLines({ config, photos, lines }) {
  if (!config.photoPrinter.enabled) throw Object.assign(new Error('Photo printer is not configured'), { status: 409 });
  const standard = lines.filter((l) => l.category === 'standard');
  if (standard.length === 0) throw Object.assign(new Error('This order has no standard prints'), { status: 409 });
  const pdf = await buildPrintPdf({ config, photos, lines: standard });
  await sendRaw({ host: config.photoPrinter.host, port: config.photoPrinter.port, data: pdf, timeoutMs: 60_000 });
  return { pages: standard.reduce((n, l) => n + l.quantity, 0) };
}
