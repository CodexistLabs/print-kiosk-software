// Staff editing of sizes, materials and prices. All prices are VAT-inclusive ZAR cents.
export class CatalogError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const CODE_RE = /^[a-z0-9_]{2,30}$/;

function cleanText(v, field, max = 60) {
  if (typeof v !== 'string') throw new CatalogError(`${field} is required`);
  const s = v.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim();
  if (s.length < 1 || s.length > max) throw new CatalogError(`${field} must be 1 to ${max} characters`);
  return s;
}

function int(v, field, min, max) {
  if (!Number.isInteger(v) || v < min || v > max) throw new CatalogError(`${field} must be a whole number from ${min} to ${max}`);
  return v;
}

function bool(v, field) {
  if (typeof v !== 'boolean') throw new CatalogError(`${field} must be true or false`);
  return v ? 1 : 0;
}

export function createCatalogAdmin(db) {
  const q = {
    products: db.prepare('SELECT * FROM products ORDER BY category, sort_order, id'),
    substrates: db.prepare('SELECT * FROM substrates ORDER BY sort_order, id'),
    prices: db.prepare('SELECT * FROM prices'),
    product: db.prepare('SELECT * FROM products WHERE id = ?'),
    substrate: db.prepare('SELECT * FROM substrates WHERE id = ?'),
    insProduct: db.prepare('INSERT INTO products (code, category, name, width_mm, height_mm, active, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    updProduct: db.prepare('UPDATE products SET name = ?, width_mm = ?, height_mm = ?, active = ?, sort_order = ? WHERE id = ?'),
    insSubstrate: db.prepare('INSERT INTO substrates (code, name, description, active, sort_order) VALUES (?, ?, ?, ?, ?)'),
    updSubstrate: db.prepare('UPDATE substrates SET name = ?, description = ?, active = ?, sort_order = ? WHERE id = ?'),
    setPrice: db.prepare('INSERT INTO prices (product_id, substrate_id, price_cents) VALUES (?, ?, ?) ON CONFLICT (product_id, substrate_id) DO UPDATE SET price_cents = excluded.price_cents'),
    delPrice: db.prepare('DELETE FROM prices WHERE product_id = ? AND substrate_id = ?'),
    codeTakenP: db.prepare('SELECT 1 FROM products WHERE code = ?'),
    codeTakenS: db.prepare('SELECT 1 FROM substrates WHERE code = ?'),
    rates: db.prepare('SELECT * FROM substrate_rates'),
    setRate: db.prepare(`INSERT INTO substrate_rates (substrate_id, per_sqm_cents, min_cents, max_short_mm, max_long_mm) VALUES (?, ?, ?, ?, ?)
                         ON CONFLICT (substrate_id) DO UPDATE SET per_sqm_cents = excluded.per_sqm_cents, min_cents = excluded.min_cents,
                           max_short_mm = excluded.max_short_mm, max_long_mm = excluded.max_long_mm`),
    delRate: db.prepare('DELETE FROM substrate_rates WHERE substrate_id = ?'),
    addons: db.prepare('SELECT * FROM addons ORDER BY kind DESC, sort_order, id'),
    addon: db.prepare('SELECT * FROM addons WHERE id = ?'),
    codeTakenA: db.prepare('SELECT 1 FROM addons WHERE code = ?'),
    insAddon: db.prepare('INSERT INTO addons (code, kind, name, description, unit, price_cents, needs_frame, active, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    updAddon: db.prepare('UPDATE addons SET name = ?, description = ?, unit = ?, price_cents = ?, needs_frame = ?, active = ?, sort_order = ? WHERE id = ?'),
    setIncl: db.prepare("INSERT INTO settings (key, value) VALUES ('prices_include_vat', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value"),
    setVat: db.prepare("INSERT INTO settings (key, value) VALUES ('vat_rate_percent', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value"),
  };

  const product = (p) => ({ id: p.id, code: p.code, category: p.category, name: p.name, widthMm: p.width_mm, heightMm: p.height_mm, active: Boolean(p.active), sortOrder: p.sort_order });
  const rate = (r) => ({ substrateId: r.substrate_id, perSqmCents: r.per_sqm_cents, minCents: r.min_cents, maxShortMm: r.max_short_mm, maxLongMm: r.max_long_mm });
  const addon = (a) => ({
    id: a.id, code: a.code, kind: a.kind, name: a.name, description: a.description, unit: a.unit, priceCents: a.price_cents,
    needsFrame: Boolean(a.needs_frame), active: Boolean(a.active), sortOrder: a.sort_order,
  });
  const UNITS = ['item', 'metre', 'sqm'];

  function addonFields(body, existing) {
    const unit = body.unit ?? existing?.unit;
    if (!UNITS.includes(unit)) throw new CatalogError('Unit must be item, metre or sqm');
    return {
      name: cleanText(body.name ?? existing?.name, 'Name'),
      desc: body.description === undefined ? (existing?.description ?? null) : body.description ? cleanText(body.description, 'Description', 120) : null,
      unit,
      price: int(body.priceCents ?? existing?.price_cents, 'Price (cents)', 0, 100_000_000),
      needsFrame: body.needsFrame === undefined ? (existing?.needs_frame ?? 0) : bool(body.needsFrame, 'Needs frame'),
      active: body.active === undefined ? (existing?.active ?? 1) : bool(body.active, 'Active'),
      sort: body.sortOrder === undefined ? (existing?.sort_order ?? 0) : int(body.sortOrder, 'Sort order', 0, 9999),
    };
  }

  const substrate = (s) => ({ id: s.id, code: s.code, name: s.name, description: s.description, active: Boolean(s.active), sortOrder: s.sort_order });

  function productFields(body, existing) {
    return {
      name: cleanText(body.name ?? existing?.name, 'Name'),
      width: int(body.widthMm ?? existing?.width_mm, 'Width (mm)', 10, 5000),
      height: int(body.heightMm ?? existing?.height_mm, 'Height (mm)', 10, 5000),
      active: body.active === undefined ? (existing?.active ?? 1) : bool(body.active, 'Active'),
      sort: body.sortOrder === undefined ? (existing?.sort_order ?? 0) : int(body.sortOrder, 'Sort order', 0, 9999),
    };
  }

  return {
    all() {
      return {
        products: q.products.all().map(product),
        substrates: q.substrates.all().map(substrate),
        prices: q.prices.all().map((r) => ({ productId: r.product_id, substrateId: r.substrate_id, priceCents: r.price_cents })),
        customRates: q.rates.all().map(rate),
        addons: q.addons.all().map(addon),
      };
    },
    createProduct(body) {
      const code = typeof body.code === 'string' ? body.code.trim() : '';
      if (!CODE_RE.test(code)) throw new CatalogError('Code must be 2 to 30 lowercase letters, numbers or _');
      if (q.codeTakenP.get(code)) throw new CatalogError('That code is already used', 409);
      if (!['standard', 'large_format'].includes(body.category)) throw new CatalogError('Category must be standard or large_format');
      const f = productFields(body);
      const { lastInsertRowid } = q.insProduct.run(code, body.category, f.name, f.width, f.height, f.active, f.sort);
      return product(q.product.get(lastInsertRowid));
    },
    updateProduct(id, body) {
      const existing = q.product.get(id);
      if (!existing) throw new CatalogError('Size not found', 404);
      const f = productFields(body, existing);
      q.updProduct.run(f.name, f.width, f.height, f.active, f.sort, id);
      return product(q.product.get(id));
    },
    createSubstrate(body) {
      const code = typeof body.code === 'string' ? body.code.trim() : '';
      if (!CODE_RE.test(code)) throw new CatalogError('Code must be 2 to 30 lowercase letters, numbers or _');
      if (q.codeTakenS.get(code)) throw new CatalogError('That code is already used', 409);
      const name = cleanText(body.name, 'Name');
      const desc = body.description ? cleanText(body.description, 'Description', 120) : null;
      const active = body.active === undefined ? 1 : bool(body.active, 'Active');
      const sort = body.sortOrder === undefined ? 0 : int(body.sortOrder, 'Sort order', 0, 9999);
      const { lastInsertRowid } = q.insSubstrate.run(code, name, desc, active, sort);
      return substrate(q.substrate.get(lastInsertRowid));
    },
    updateSubstrate(id, body) {
      const s = q.substrate.get(id);
      if (!s) throw new CatalogError('Material not found', 404);
      const name = cleanText(body.name ?? s.name, 'Name');
      const desc = body.description === undefined ? s.description : body.description ? cleanText(body.description, 'Description', 120) : null;
      const active = body.active === undefined ? s.active : bool(body.active, 'Active');
      const sort = body.sortOrder === undefined ? s.sort_order : int(body.sortOrder, 'Sort order', 0, 9999);
      q.updSubstrate.run(name, desc, active, sort, id);
      return substrate(q.substrate.get(id));
    },
    // priceCents null removes the combination from sale.
    setPrice({ productId, substrateId, priceCents }) {
      if (!q.product.get(productId)) throw new CatalogError('Size not found', 404);
      if (!q.substrate.get(substrateId)) throw new CatalogError('Material not found', 404);
      if (priceCents === null) {
        q.delPrice.run(productId, substrateId);
      } else {
        q.setPrice.run(productId, substrateId, int(priceCents, 'Price (cents)', 0, 100_000_000));
      }
      return { productId, substrateId, priceCents };
    },
    // perSqmCents null switches custom sizes off for the material.
    setRate({ substrateId, perSqmCents, minCents = 0, maxShortMm = 1300, maxLongMm = 3000 }) {
      if (!q.substrate.get(substrateId)) throw new CatalogError('Material not found', 404);
      if (perSqmCents === null) {
        q.delRate.run(substrateId);
        return { substrateId, perSqmCents: null };
      }
      const r = {
        per: int(perSqmCents, 'Rate per m2 (cents)', 1, 100_000_000),
        min: int(minCents, 'Minimum charge (cents)', 0, 100_000_000),
        short: int(maxShortMm, 'Largest short side (mm)', 100, 5000),
        long: int(maxLongMm, 'Largest long side (mm)', 100, 5000),
      };
      if (r.long < r.short) throw new CatalogError('The largest long side cannot be smaller than the largest short side');
      q.setRate.run(substrateId, r.per, r.min, r.short, r.long);
      return rate(q.rates.all().find((x) => x.substrate_id === substrateId));
    },
    createAddon(body) {
      const code = typeof body.code === 'string' ? body.code.trim() : '';
      if (!CODE_RE.test(code)) throw new CatalogError('Code must be 2 to 30 lowercase letters, numbers or _');
      if (q.codeTakenA.get(code)) throw new CatalogError('That code is already used', 409);
      if (!['frame', 'extra'].includes(body.kind)) throw new CatalogError('Kind must be frame or extra');
      const f = addonFields(body);
      const { lastInsertRowid } = q.insAddon.run(code, body.kind, f.name, f.desc, f.unit, f.price, f.needsFrame, f.active, f.sort);
      return addon(q.addon.get(lastInsertRowid));
    },
    updateAddon(id, body) {
      const existing = q.addon.get(id);
      if (!existing) throw new CatalogError('Frame or extra not found', 404);
      const f = addonFields(body, existing);
      q.updAddon.run(f.name, f.desc, f.unit, f.price, f.needsFrame, f.active, f.sort, id);
      return addon(q.addon.get(id));
    },
    setPricesIncludeVat(value) {
      q.setIncl.run(bool(value, 'Prices include VAT') ? '1' : '0');
      return Boolean(value);
    },
    setVatRate(percent) {
      if (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0 || percent > 50) throw new CatalogError('VAT rate must be between 0 and 50');
      q.setVat.run(String(Math.round(percent * 100) / 100));
      return percent;
    },
  };
}
