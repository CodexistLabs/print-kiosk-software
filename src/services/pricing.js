// Server-side quote. The client screen shows the same numbers, but only this calculation is trusted.
import { isFilter } from '../images/filters.js';
import { addonPrice, customName, customPrintPrice, customSizeError } from '../../public/js/price-rules.js';

export const MAX_LINES = 200;
export const MAX_QUANTITY = 99;
export const LOW_DPI_THRESHOLD = 150;
export const MAX_EXTRAS = 10;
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

// Works out one line from the catalog snapshot. Throws QuoteError for anything not on sale.
function priceLine(cat, raw, index) {
  if (raw === null || typeof raw !== 'object') throw new QuoteError(`Line ${index + 1} is invalid`);
  const substrateId = positiveInt(raw.substrateId, 'substrateId');
  const substrate = cat.substrates.find((s) => s.id === substrateId);
  if (!substrate) throw new QuoteError('That size and material combination is not available');

  let item;
  if (raw.custom !== undefined && raw.custom !== null) {
    if (raw.productId !== undefined && raw.productId !== null) throw new QuoteError('Choose a size or a custom size, not both');
    if (typeof raw.custom !== 'object') throw new QuoteError('custom is invalid');
    const { widthMm, heightMm } = raw.custom;
    const rate = cat.customRates.find((r) => r.substrateId === substrateId);
    const problem = customSizeError(rate, widthMm, heightMm);
    if (problem) throw new QuoteError(problem);
    item = {
      productId: null, code: 'custom', name: customName(widthMm, heightMm), category: 'large_format',
      widthMm, heightMm, printCents: customPrintPrice(rate, cat.products, substrateId, widthMm, heightMm),
    };
  } else {
    const productId = positiveInt(raw.productId, 'productId');
    const product = cat.products.find((p) => p.id === productId);
    const printCents = product?.prices.find((x) => x.substrateId === substrateId)?.priceCents;
    if (printCents === undefined) throw new QuoteError('That size and material combination is not available');
    item = { productId, code: product.code, name: product.name, category: product.category, widthMm: product.widthMm, heightMm: product.heightMm, printCents };
  }

  let frame = null;
  if (raw.frameId !== undefined && raw.frameId !== null) {
    frame = cat.frames.find((f) => f.id === positiveInt(raw.frameId, 'frameId'));
    if (!frame) throw new QuoteError('That frame is not available');
  }
  const extraIds = raw.extraIds ?? [];
  if (!Array.isArray(extraIds) || extraIds.length > MAX_EXTRAS) throw new QuoteError('extraIds is invalid');
  if (new Set(extraIds).size !== extraIds.length) throw new QuoteError('extraIds has duplicates');
  const extras = extraIds.map((id) => {
    const extra = cat.extras.find((x) => x.id === positiveInt(id, 'extraId'));
    if (!extra) throw new QuoteError('That extra is not available');
    if (extra.needsFrame && !frame) throw new QuoteError(`${extra.name} needs a frame`);
    return extra;
  });

  const frameCents = frame ? addonPrice(frame, item.widthMm, item.heightMm) : 0;
  const extrasCents = extras.reduce((sum, x) => sum + addonPrice(x, item.widthMm, item.heightMm), 0);
  const addons = [frame ? `Frame: ${frame.name}` : null, ...extras.map((x) => x.name)].filter(Boolean).join('; ');
  return { item, substrate, frame, extras, frameCents, extrasCents, addons, unitCents: item.printCents + frameCents + extrasCents };
}

export function createPricingService({ catalog, photos }) {
  return {
    quote(items, { sessionId }) {
      if (!Array.isArray(items)) throw new QuoteError('items must be an array');
      if (items.length > MAX_LINES) throw new QuoteError(`A maximum of ${MAX_LINES} lines is allowed`);
      const cat = catalog.publicCatalog();

      const lines = items.map((raw, index) => {
        const photoId = positiveInt(raw?.photoId, 'photoId');
        const quantity = positiveInt(raw.quantity, 'quantity', MAX_QUANTITY);
        const filter = raw.filter ?? 'none';
        const fit = raw.fit ?? 'fill';
        if (!isFilter(filter)) throw new QuoteError('filter is invalid');
        if (!FITS.has(fit)) throw new QuoteError('fit is invalid');

        const photo = photos.get(photoId);
        if (!photo || photo.session_id !== sessionId) throw new QuoteError('Photo is not part of this session');
        const priced = priceLine(cat, raw, index);
        const { item } = priced;

        const dpi = effectiveDpi(photo, { width_mm: item.widthMm, height_mm: item.heightMm });
        return {
          photoId,
          productId: item.productId,
          productCode: item.code,
          productName: item.name,
          category: item.category,
          widthMm: item.widthMm,
          heightMm: item.heightMm,
          substrateId: priced.substrate.id,
          substrateCode: priced.substrate.code,
          substrateName: priced.substrate.name,
          frameId: priced.frame?.id ?? null,
          extraIds: priced.extras.map((x) => x.id),
          addons: priced.addons,
          filter,
          fit,
          quantity,
          printCents: item.printCents,
          frameCents: priced.frameCents,
          extrasCents: priced.extrasCents,
          unitCents: priced.unitCents,
          lineCents: priced.unitCents * quantity,
          dpi,
          lowResolution: dpi < LOW_DPI_THRESHOLD,
        };
      });

      const totalCents = lines.reduce((sum, l) => sum + l.lineCents, 0);
      const vatRatePercent = cat.vatRatePercent;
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
