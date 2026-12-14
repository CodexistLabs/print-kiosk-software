// Read-only view of the active catalog used by the client screen and pricing.
// Staff enter prices either including or excluding VAT (setting prices_include_vat). Everything this service
// returns is converted to the VAT-inclusive price the customer pays, so the rest of the app only sees retail prices.

export function createCatalogService(db) {
  const q = {
    products: db.prepare('SELECT * FROM products WHERE active = 1 ORDER BY category, sort_order, id'),
    substrates: db.prepare('SELECT * FROM substrates WHERE active = 1 ORDER BY sort_order, id'),
    prices: db.prepare(`SELECT pr.product_id, pr.substrate_id, pr.price_cents
                        FROM prices pr
                        JOIN products p ON p.id = pr.product_id AND p.active = 1
                        JOIN substrates s ON s.id = pr.substrate_id AND s.active = 1`),
    rates: db.prepare(`SELECT r.* FROM substrate_rates r JOIN substrates s ON s.id = r.substrate_id AND s.active = 1`),
    addons: db.prepare('SELECT * FROM addons WHERE active = 1 ORDER BY kind, sort_order, id'),
    product: db.prepare('SELECT * FROM products WHERE id = ? AND active = 1'),
    substrate: db.prepare('SELECT * FROM substrates WHERE id = ? AND active = 1'),
    setting: db.prepare('SELECT value FROM settings WHERE key = ?'),
  };

  function vatRatePercent() {
    const raw = q.setting.get('vat_rate_percent')?.value ?? '15';
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 && n <= 100 ? n : 15;
  }

  // Databases from before 1.2.0 have no setting: their prices were entered including VAT.
  const pricesIncludeVat = () => (q.setting.get('prices_include_vat')?.value ?? '1') === '1';

  return {
    vatRatePercent,
    pricesIncludeVat,
    product: (id) => q.product.get(id) ?? null,
    substrate: (id) => q.substrate.get(id) ?? null,
    // Shape sent to the client screen, and used by the server quote with the shared price rules.
    publicCatalog() {
      const include = pricesIncludeVat();
      const rate = vatRatePercent();
      const toRetail = (c) => (include ? c : Math.round((c * (100 + rate)) / 100));
      const priceMap = new Map(q.prices.all().map((p) => [`${p.product_id}:${p.substrate_id}`, toRetail(p.price_cents)]));
      const substrates = q.substrates.all();
      const addon = (a) => ({
        id: a.id, code: a.code, name: a.name, description: a.description, unit: a.unit, priceCents: toRetail(a.price_cents), needsFrame: Boolean(a.needs_frame),
      });
      const addons = q.addons.all();
      return {
        currency: 'ZAR',
        vatRatePercent: rate,
        substrates: substrates.map((s) => ({ id: s.id, code: s.code, name: s.name, description: s.description })),
        products: q.products.all().map((p) => ({
          id: p.id,
          code: p.code,
          category: p.category,
          name: p.name,
          widthMm: p.width_mm,
          heightMm: p.height_mm,
          prices: substrates
            .filter((s) => priceMap.has(`${p.id}:${s.id}`))
            .map((s) => ({ substrateId: s.id, priceCents: priceMap.get(`${p.id}:${s.id}`) })),
        })).filter((p) => p.prices.length > 0),
        customRates: q.rates.all().map((r) => ({
          substrateId: r.substrate_id, perSqmCents: toRetail(r.per_sqm_cents), minCents: toRetail(r.min_cents), maxShortMm: r.max_short_mm, maxLongMm: r.max_long_mm,
        })),
        frames: addons.filter((a) => a.kind === 'frame').map(addon),
        extras: addons.filter((a) => a.kind === 'extra').map(addon),
      };
    },
  };
}
