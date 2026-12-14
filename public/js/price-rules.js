// Price rules shared by the client screen (instant estimate) and the server (the trusted quote).
// Every amount is in VAT-inclusive cents, exactly as /api/catalog returns them.

export const CUSTOM_MIN_MM = 100;

// Round up to the next whole rand. The small epsilon stops float noise (e.g. 1500.0000001) adding a rand.
export const roundUpRand = (cents) => Math.ceil(cents / 100 - 1e-9) * 100;
export const areaSqm = (w, h) => (w * h) / 1e6;
export const perimeterM = (w, h) => (2 * (w + h)) / 1000;

export function addonPrice(addon, w, h) {
  if (addon.unit === 'metre') return roundUpRand(addon.priceCents * perimeterM(w, h));
  if (addon.unit === 'sqm') return roundUpRand(addon.priceCents * areaSqm(w, h));
  return addon.priceCents;
}

// Returns an error message, or null when the size is allowed for this rate.
export function customSizeError(rate, w, h) {
  if (!rate) return 'Custom sizes are not available on this material';
  if (!Number.isInteger(w) || !Number.isInteger(h)) return 'Enter the size in whole millimetres';
  const short = Math.min(w, h);
  const long = Math.max(w, h);
  if (short < CUSTOM_MIN_MM) return `The smallest custom side is ${CUSTOM_MIN_MM / 10} cm`;
  if (short > rate.maxShortMm || long > rate.maxLongMm) {
    return `The largest custom size on this material is ${rate.maxShortMm / 10} x ${rate.maxLongMm / 10} cm`;
  }
  return null;
}

// Custom print price: the per m2 rate, but never less than the minimum charge or the cheapest
// fixed size on the same material that the custom size fits inside, so custom never undercuts the price list.
export function customPrintPrice(rate, products, substrateId, w, h) {
  const short = Math.min(w, h);
  const long = Math.max(w, h);
  let cheapestFit = null;
  for (const p of products) {
    const price = p.prices.find((x) => x.substrateId === substrateId)?.priceCents;
    if (price === undefined) continue;
    const fits = Math.min(p.widthMm, p.heightMm) >= short && Math.max(p.widthMm, p.heightMm) >= long;
    if (fits && (cheapestFit === null || price < cheapestFit)) cheapestFit = price;
  }
  return Math.max(roundUpRand(rate.perSqmCents * areaSqm(w, h)), rate.minCents, cheapestFit ?? 0);
}

export function customName(w, h) {
  const cm = (mm) => (mm % 10 === 0 ? String(mm / 10) : (mm / 10).toFixed(1));
  return `Custom ${cm(w)} x ${cm(h)} cm`;
}
