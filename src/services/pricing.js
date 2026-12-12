// Server-side quote. The client screen shows the same numbers, but only this calculation is trusted.
import { isFilter } from '../images/filters.js';

export const MAX_LINES = 200;
export const MAX_QUANTITY = 99;
export const LOW_DPI_THRESHOLD = 150;
const FITS = new Set(['fill', 'fit']);

export class QuoteError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

function positiveInt(value, name, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isInteger(value) || value < 1 || value > max) throw new QuoteError(`${name} is invalid`);
  return value;
}

// Effective print resolution when the photo fills the print (worst axis after cropping).
export function effectiveDpi(photo, product) {
  const photoLong = Math.max(photo.width, photo.height);
  const photoShort = Math.min(photo.width, photo.height);
  const printLongIn = Math.max(product.width_mm, product.height_mm) / 25.4;
  const printShortIn = Math.min(product.width_mm, product.height_mm) / 25.4;
  return Math.floor(Math.min(photoLong / printLongIn, photoShort / printShortIn));
}

export function vatPortion(totalCents, ratePercent) {
  return Math.round((totalCents * ratePercent) / (100 + ratePercent));
}

export function createPricingService({ catalog, photos }) {
  return {
    quote(items, { sessionId }) {
      if (!Array.isArray(items)) throw new QuoteError('items must be an array');
      if (items.length > MAX_LINES) throw new QuoteError(`A maximum of ${MAX_LINES} lines is allowed`);

      const lines = items.map((raw, index) => {
        if (raw === null || typeof raw !== 'object') throw new QuoteError(`Line ${index + 1} is invalid`);
        const photoId = positiveInt(raw.photoId, 'photoId');
        const productId = positiveInt(raw.productId, 'productId');
        const substrateId = positiveInt(raw.substrateId, 'substrateId');
        const quantity = positiveInt(raw.quantity, 'quantity', MAX_QUANTITY);
        const filter = raw.filter ?? 'none';
        const fit = raw.fit ?? 'fill';
        if (!isFilter(filter)) throw new QuoteError('filter is invalid');
        if (!FITS.has(fit)) throw new QuoteError('fit is invalid');

        const photo = photos.get(photoId);
        if (!photo || photo.session_id !== sessionId) throw new QuoteError('Photo is not part of this session');
        const product = catalog.product(productId);
        const substrate = catalog.substrate(substrateId);
        const unitCents = product && substrate ? catalog.unitPrice(productId, substrateId) : null;
        if (unitCents === null) throw new QuoteError('That size and material combination is not available');

        const dpi = effectiveDpi(photo, product);
        return {
          photoId,
          productId,
          productName: product.name,
          category: product.category,
          substrateId,
          substrateName: substrate.name,
          filter,
          fit,
          quantity,
          unitCents,
          lineCents: unitCents * quantity,
          dpi,
          lowResolution: dpi < LOW_DPI_THRESHOLD,
        };
      });

      const totalCents = lines.reduce((sum, l) => sum + l.lineCents, 0);
      const vatRatePercent = catalog.vatRatePercent();
      const vatCents = vatPortion(totalCents, vatRatePercent);
      return {
        currency: 'ZAR',
        lines,
        itemCount: lines.reduce((n, l) => n + l.quantity, 0),
        totalCents,
        vatRatePercent,
        vatCents,
        exVatCents: totalCents - vatCents,
      };
    },
  };
}
