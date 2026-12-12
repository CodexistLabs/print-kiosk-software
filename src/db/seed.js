// Placeholder catalog. Prices are examples only and are edited by staff in the admin screen (chunk 4).
// All prices are ZAR, VAT inclusive, in cents.

export const PLACEHOLDER_SUBSTRATES = [
  { code: 'photo_paper', name: 'Photo paper', description: 'Satin photo paper' },
  { code: 'canvas', name: 'Canvas', description: 'Stretched canvas on a wooden frame' },
  { code: 'glass', name: 'Glass', description: 'Printed glass with wall mount' },
  { code: 'metal', name: 'Metal', description: 'Brushed aluminium panel' },
  { code: 'textured_wallpaper', name: 'Textured wallpaper', description: 'Textured wall covering' },
  { code: 'vinyl', name: 'Vinyl', description: 'Self-adhesive vinyl' },
];

export const PLACEHOLDER_PRODUCTS = [
  // Standard prints (Konica Minolta C558).
  { code: 'jumbo', category: 'standard', name: 'Jumbo (10 x 15 cm)', w: 102, h: 152, price: 800 },
  { code: '13x18', category: 'standard', name: '13 x 18 cm', w: 127, h: 178, price: 1500 },
  { code: '15x20', category: 'standard', name: '15 x 20 cm', w: 152, h: 203, price: 2500 },
  { code: 'a5', category: 'standard', name: 'A5', w: 148, h: 210, price: 2500 },
  { code: '20x25', category: 'standard', name: '20 x 25 cm', w: 203, h: 254, price: 4000 },
  { code: 'a4', category: 'standard', name: 'A4', w: 210, h: 297, price: 4500 },
  { code: '20x30', category: 'standard', name: '20 x 30 cm', w: 203, h: 305, price: 5000 },
  { code: 'a3', category: 'standard', name: 'A3', w: 297, h: 420, price: 9000 },
  // Large format (HP Latex 110). Price comes from the substrate rates below.
  { code: 'lf_a2', category: 'large_format', name: 'A2 (42 x 59 cm)', w: 420, h: 594 },
  { code: 'lf_a1', category: 'large_format', name: 'A1 (59 x 84 cm)', w: 594, h: 841 },
  { code: 'lf_60x90', category: 'large_format', name: '60 x 90 cm', w: 600, h: 900 },
  { code: 'lf_a0', category: 'large_format', name: 'A0 (84 x 119 cm)', w: 841, h: 1189 },
  { code: 'lf_100x150', category: 'large_format', name: '100 x 150 cm', w: 1000, h: 1500 },
];

// Large format placeholder rate per square metre, plus a fixed finishing fee, per substrate.
const LARGE_FORMAT_RATES = {
  photo_paper: { perSqm: 45000, fee: 0 },
  canvas: { perSqm: 120000, fee: 15000 },
  glass: { perSqm: 250000, fee: 25000 },
  metal: { perSqm: 220000, fee: 20000 },
  textured_wallpaper: { perSqm: 60000, fee: 0 },
  vinyl: { perSqm: 50000, fee: 0 },
};

function roundToRand(cents, step = 1000) {
  return Math.ceil(cents / step) * step; // round up to the next R10
}

export function seedCatalog(db) {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM products').get();
  if (n > 0) return false;

  const insSub = db.prepare('INSERT INTO substrates (code, name, description, sort_order) VALUES (?, ?, ?, ?)');
  const insProd = db.prepare('INSERT INTO products (code, category, name, width_mm, height_mm, sort_order) VALUES (?, ?, ?, ?, ?, ?)');
  const insPrice = db.prepare('INSERT INTO prices (product_id, substrate_id, price_cents) VALUES (?, ?, ?)');

  db.exec('BEGIN');
  try {
    const subIds = {};
    PLACEHOLDER_SUBSTRATES.forEach((s, i) => {
      subIds[s.code] = Number(insSub.run(s.code, s.name, s.description, i).lastInsertRowid);
    });

    PLACEHOLDER_PRODUCTS.forEach((p, i) => {
      const productId = Number(insProd.run(p.code, p.category, p.name, p.w, p.h, i).lastInsertRowid);
      if (p.category === 'standard') {
        insPrice.run(productId, subIds.photo_paper, p.price);
        return;
      }
      const sqm = (p.w / 1000) * (p.h / 1000);
      for (const [code, rate] of Object.entries(LARGE_FORMAT_RATES)) {
        insPrice.run(productId, subIds[code], roundToRand(rate.perSqm * sqm + rate.fee));
      }
    });

    db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('vat_rate_percent', '15')").run();
    db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('currency', 'ZAR')").run();
    db.exec('COMMIT');
    return true;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
