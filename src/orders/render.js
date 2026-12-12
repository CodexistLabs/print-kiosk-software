// Renders one order line to a print-ready JPEG at the exact print size.
import sharp from 'sharp';
import { applyFilter } from '../images/filters.js';

const BORDER_RATIO = 0.04; // matches the white border shown on the client screen

export function printPixels(line, photo, dpi) {
  const longMm = Math.max(line.width_mm, line.height_mm);
  const shortMm = Math.min(line.width_mm, line.height_mm);
  const longPx = Math.round((longMm / 25.4) * dpi);
  const shortPx = Math.round((shortMm / 25.4) * dpi);
  const landscape = photo.width >= photo.height;
  return landscape ? { width: longPx, height: shortPx } : { width: shortPx, height: longPx };
}

export async function renderLine({ originalPath, line, photo, dpi, maxInputPixels }) {
  const { width, height } = printPixels(line, photo, dpi);
  let pipeline = sharp(originalPath, { limitInputPixels: maxInputPixels }).rotate();

  if (line.fit === 'fit') {
    const border = Math.round(width * BORDER_RATIO);
    pipeline = pipeline
      .resize(width - border * 2, height - border * 2, { fit: 'contain', background: '#ffffff' })
      .extend({ top: border, bottom: border, left: border, right: border, background: '#ffffff' });
  } else {
    pipeline = pipeline.resize(width, height, { fit: 'cover', position: 'centre' });
  }

  pipeline = applyFilter(pipeline, line.filter);
  return pipeline.flatten({ background: '#ffffff' }).withMetadata({ density: dpi }).jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toBuffer();
}
