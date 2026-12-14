// First-run catalog, loaded only into an empty database. Staff edit everything later in Admin > Prices.
// Prices come from the EMK Links "Size & Price Guide" board (December 2026).
// All prices are ZAR, VAT inclusive, in cents. The board does not say whether VAT is included; inclusive is assumed.
//
// Inactive items are created without prices so that switching one on in the admin screen never shows a guessed price.

export const PRICE_LIST = 'EMK Links Size & Price Guide, December 2026';

export const SEED_SUBSTRATES = [
  { code: 'photo_paper', name: 'Photo paper', description: 'Photo paper print' },
  { code: 'canvas', name: 'Canvas', description: 'Canvas print, stretched on a wooden frame' },
  // Not on the board as a print price per size. Kept hidden until the shop confirms how to price them.
  { code: 'glass', name: 'Glass', description: 'Printed glass with wall mount', active: false },
  { code: 'metal', name: 'Metal', description: 'Brushed aluminium panel', active: false },
  { code: 'textured_wallpaper', name: 'Textured wallpaper', description: 'Textured wall covering', active: false },
  { code: 'vinyl', name: 'Vinyl', description: 'Self-adhesive vinyl', active: false },
];

// prices: substrate code -> VAT-inclusive cents. A size only shows on the client screen for the materials it has a price for.
export const SEED_PRODUCTS = [
  // Standard prints (Konica Minolta C558), photo paper only.
  // Jumbo is not on the board: this is still the old placeholder price and must be confirmed.
  { code: 'jumbo', category: 'standard', name: 'Jumbo (10 x 15 cm)', w: 102, h: 152, prices: { photo_paper: 800 } },
  { code: '13x18', category: 'standard', name: '13 x 18 cm', w: 127, h: 178, active: false },
  { code: '15x20', category: 'standard', name: '15 x 20 cm', w: 152, h: 203, active: false },
  { code: 'a5', category: 'standard', name: 'A5', w: 148, h: 210, prices: { photo_paper: 35000 } },
  { code: '20x25', category: 'standard', name: '20 x 25 cm', w: 203, h: 254, active: false },
  { code: 'a4', category: 'standard', name: 'A4', w: 210, h: 297, prices: { photo_paper: 45000 } },
  { code: '20x30', category: 'standard', name: '20 x 30 cm', w: 203, h: 305, active: false },
  { code: 'a3', category: 'standard', name: 'A3', w: 297, h: 420, prices: { photo_paper: 65000 } },

  // Large format (HP Latex 110). Canvas prices are print and stretch.
  { code: 'lf_a5', category: 'large_format', name: 'A5 (15 x 21 cm)', w: 148, h: 210, prices: { canvas: 65000 } },
  { code: 'lf_a4', category: 'large_format', name: 'A4 (21 x 30 cm)', w: 210, h: 297, prices: { canvas: 85000 } },
  { code: 'lf_a3', category: 'large_format', name: 'A3 (30 x 42 cm)', w: 297, h: 420, prices: { canvas: 110000 } },
  { code: 'lf_a2', category: 'large_format', name: 'A2 (42 x 59 cm)', w: 420, h: 594, prices: { photo_paper: 75000, canvas: 130000 } },
  { code: 'lf_a1', category: 'large_format', name: 'A1 (59 x 84 cm)', w: 594, h: 841, prices: { photo_paper: 90000, canvas: 205000 } },
  // Board: photo paper R1500 per m2, canvas R3500 per sheet. A0 is just under 1 m2, so the photo price is R1500.
  { code: 'lf_a0', category: 'large_format', name: 'A0 (84 x 119 cm)', w: 841, h: 1189, prices: { photo_paper: 150000, canvas: 350000 } },
  // Not on the board, and per-m2 rates would put it below A1. Hidden until the shop sets a price.
  { code: 'lf_60x90', category: 'large_format', name: '60 x 90 cm', w: 600, h: 900, active: false },
  // Larger than A0: board per-m2 rates (photo paper R1500/m2, canvas R2500/m2) x 1.5 m2.
  { code: 'lf_100x150', category: 'large_format', name: '100 x 150 cm', w: 1000, h: 1500, prices: { photo_paper: 225000, canvas: 375000 } },
];

export function seedCatalog(db) {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM products').get();
  if (n > 0) return false;

  const insSub = db.prepare('INSERT INTO substrates (code, name, description, active, sort_order) VALUES (?, ?, ?, ?, ?)');
  const insProd = db.prepare('INSERT INTO products (code, category, name, width_mm, height_mm, active, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const insPrice = db.prepare('INSERT INTO prices (product_id, substrate_id, price_cents) VALUES (?, ?, ?)');

  db.exec('BEGIN');
  try {
    const subIds = {};
    SEED_SUBSTRATES.forEach((s, i) => {
      subIds[s.code] = Number(insSub.run(s.code, s.name, s.description, s.active === false ? 0 : 1, i).lastInsertRowid);
    });

    SEED_PRODUCTS.forEach((p, i) => {
      const productId = Number(insProd.run(p.code, p.category, p.name, p.w, p.h, p.active === false ? 0 : 1, i).lastInsertRowid);
      for (const [code, cents] of Object.entries(p.prices ?? {})) {
        if (!(code in subIds)) throw new Error(`Unknown substrate ${code} for ${p.code}`);
        insPrice.run(productId, subIds[code], cents);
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
