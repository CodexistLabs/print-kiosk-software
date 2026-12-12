// Read-only view of the active catalog used by the client screen and pricing.
export function createCatalogService(db) {
  const q = {
    products: db.prepare('SELECT * FROM products WHERE active = 1 ORDER BY category, sort_order, id'),
    substrates: db.prepare('SELECT * FROM substrates WHERE active = 1 ORDER BY sort_order, id'),
    prices: db.prepare(`SELECT pr.product_id, pr.substrate_id, pr.price_cents
                        FROM prices pr
                        JOIN products p ON p.id = pr.product_id AND p.active = 1
                        JOIN substrates s ON s.id = pr.substrate_id AND s.active = 1`),
    price: db.prepare(`SELECT pr.price_cents FROM prices pr
                       JOIN products p ON p.id = pr.product_id AND p.active = 1
                       JOIN substrates s ON s.id = pr.substrate_id AND s.active = 1
                       WHERE pr.product_id = ? AND pr.substrate_id = ?`),
    product: db.prepare('SELECT * FROM products WHERE id = ? AND active = 1'),
    substrate: db.prepare('SELECT * FROM substrates WHERE id = ? AND active = 1'),
    setting: db.prepare('SELECT value FROM settings WHERE key = ?'),
  };

  return {
    vatRatePercent() {
      const raw = q.setting.get('vat_rate_percent')?.value ?? '15';
      const n = Number(raw);
      return Number.isFinite(n) && n >= 0 && n <= 100 ? n : 15;
    },
    product: (id) => q.product.get(id) ?? null,
    substrate: (id) => q.substrate.get(id) ?? null,
    unitPrice(productId, substrateId) {
      return q.price.get(productId, substrateId)?.price_cents ?? null;
    },
    // Shape sent to the client screen.
    publicCatalog() {
      const prices = q.prices.all();
      const priceMap = new Map(prices.map((p) => [`${p.product_id}:${p.substrate_id}`, p.price_cents]));
      const substrates = q.substrates.all();
      return {
        currency: 'ZAR',
        vatRatePercent: this.vatRatePercent(),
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
      };
    },
  };
}
