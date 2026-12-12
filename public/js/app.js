// Client screen: live gallery, print editor and basket with live pricing.
import { createBasket } from './basket.js';
import { createCheckout } from './checkout.js';
import { el, mediaUrl, money } from './format.js';

const $ = (id) => document.getElementById(id);
const ui = {
  grid: $('grid'), empty: $('empty'), info: $('session-info'),
  editor: $('editor'), frame: $('frame'), previewImg: $('preview-img'), frameCaption: $('frame-caption'),
  filters: $('filters'), substrateGroup: $('substrate-group'), substrates: $('substrates'), sizes: $('sizes'),
  fits: $('fits'), qty: $('qty'), lowres: $('lowres'), linePrice: $('line-price'),
  basket: $('basket'), basketLines: $('basket-lines'), basketEmpty: $('basket-empty'), basketCount: $('basket-count'),
  totalItems: $('total-items'), totalVat: $('total-vat'), totalAmount: $('total-amount'), quoteError: $('quote-error'),
};

const state = {
  session: null,
  photos: new Map(),
  catalog: null,
  edit: null, // { photo, filter, category, productId, substrateId, fit, quantity }
};

// ---------- data ----------

async function api(path, options) {
  const res = await fetch(path, { cache: 'no-store', ...options });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? 'Request failed');
  return body;
}

const product = (id) => state.catalog.products.find((p) => p.id === id);
const substrate = (id) => state.catalog.substrates.find((s) => s.id === id);
const priceOf = (p, substrateId) => p?.prices.find((x) => x.substrateId === substrateId)?.priceCents ?? null;
const paperId = () => state.catalog.substrates.find((s) => s.code === 'photo_paper')?.id;

// ---------- gallery ----------

function addPhoto(photo) {
  if (state.photos.has(photo.id)) return;
  state.photos.set(photo.id, photo);
  const btn = el('button', { class: 'tile', type: 'button', 'aria-label': 'Choose print for this photo', onclick: () => openEditor(photo.id) },
    el('img', { src: photo.thumbUrl, alt: '', loading: 'lazy' }));
  ui.grid.append(el('li', { dataset: { photoId: String(photo.id) } }, btn));
  ui.empty.hidden = true;
  markSelected();
}

function markSelected() {
  const chosen = new Set(basket.lines.map((l) => l.photoId));
  for (const li of ui.grid.children) li.classList.toggle('selected', chosen.has(Number(li.dataset.photoId)));
}

async function loadGallery() {
  const { session, photos } = await api('/api/gallery');
  state.session = session;
  state.photos.clear();
  ui.grid.replaceChildren();
  ui.info.textContent = session ? `Session ${session.code}` : 'Waiting for a session to start';
  ui.empty.hidden = photos.length > 0;
  basket.useSession(session?.id ?? null);
  photos.forEach(addPhoto);
  basket.keepOnly(new Set(photos.map((p) => p.id)));
  if (!session && ui.editor.open) ui.editor.close();
}

// ---------- editor ----------

// Print aspect ratio (width / height), turned to match the photo's orientation.
function orientedAspect(p, photo) {
  const long = Math.max(p.widthMm, p.heightMm);
  const short = Math.min(p.widthMm, p.heightMm);
  return photo.width >= photo.height ? long / short : short / long;
}

function openEditor(photoId) {
  const photo = state.photos.get(photoId);
  if (!photo || !state.catalog) return;
  const first = state.catalog.products.find((p) => p.category === 'standard');
  state.edit = { photo, filter: 'none', category: 'standard', productId: first?.id, substrateId: paperId(), fit: 'fill', quantity: 1 };
  renderEditor();
  ui.editor.showModal();
}

function setCategory(category) {
  const e = state.edit;
  e.category = category;
  const products = state.catalog.products.filter((p) => p.category === category);
  if (category === 'standard') {
    e.substrateId = paperId();
  } else if (!products.some((p) => priceOf(p, e.substrateId) !== null) || e.substrateId === paperId()) {
    const lfSub = state.catalog.substrates.find((s) => s.code !== 'photo_paper' && products.some((p) => priceOf(p, s.id) !== null));
    e.substrateId = lfSub?.id ?? paperId();
  }
  const current = product(e.productId);
  if (!current || current.category !== category || priceOf(current, e.substrateId) === null) {
    e.productId = products.find((p) => priceOf(p, e.substrateId) !== null)?.id;
  }
  renderEditor();
}

function chip(label, selected, onclick, extra = {}) {
  return el('button', { type: 'button', class: `chip${selected ? ' active' : ''}`, role: 'radio', 'aria-checked': String(selected), onclick, ...extra }, label);
}

function renderEditor() {
  const e = state.edit;
  const p = product(e.productId);

  // Filters with live thumbnails.
  ui.filters.replaceChildren(...state.catalog.filters.map((f) =>
    chip(el('span', { class: 'filter-chip' }, el('img', { src: mediaUrl(e.photo.thumbUrl, f.code), alt: '' }), el('span', { text: f.name })),
      e.filter === f.code, () => { e.filter = f.code; renderEditor(); })));

  for (const tab of document.querySelectorAll('.tab')) {
    const active = tab.dataset.category === e.category;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  }

  // Materials (large format only).
  const lfProducts = state.catalog.products.filter((x) => x.category === 'large_format');
  ui.substrateGroup.hidden = e.category !== 'large_format';
  if (e.category === 'large_format') {
    const subs = state.catalog.substrates.filter((s) => lfProducts.some((x) => priceOf(x, s.id) !== null));
    ui.substrates.replaceChildren(...subs.map((s) => chip(s.name, s.id === e.substrateId, () => {
      e.substrateId = s.id;
      if (priceOf(product(e.productId), s.id) === null) e.productId = lfProducts.find((x) => priceOf(x, s.id) !== null)?.id;
      renderEditor();
    }, { title: s.description ?? '' })));
  }

  // Sizes with prices for the current material.
  const sizes = state.catalog.products.filter((x) => x.category === e.category && priceOf(x, e.substrateId) !== null);
  ui.sizes.replaceChildren(...sizes.map((x) => el('button', {
    type: 'button', class: `size${x.id === e.productId ? ' active' : ''}`, role: 'radio', 'aria-checked': String(x.id === e.productId),
    onclick: () => { e.productId = x.id; renderEditor(); },
  }, el('span', { class: 'size-name', text: x.name }), el('span', { class: 'size-price', text: money(priceOf(x, e.substrateId)) }))));

  for (const b of ui.fits.children) {
    const active = b.dataset.fit === e.fit;
    b.classList.toggle('active', active);
    b.setAttribute('aria-checked', String(active));
  }

  // Preview shaped like the chosen print.
  ui.previewImg.src = mediaUrl(e.photo.previewUrl, e.filter);
  ui.frame.classList.toggle('fit', e.fit === 'fit');
  if (p) ui.frame.style.setProperty('--ar', orientedAspect(p, e.photo).toFixed(4));
  ui.frameCaption.textContent = p ? `${p.name}${e.category === 'large_format' ? `, ${substrate(e.substrateId)?.name ?? ''}` : ''}` : '';

  ui.qty.textContent = String(e.quantity);
  const unit = priceOf(p, e.substrateId);
  ui.linePrice.textContent = unit === null ? '-' : money(unit * e.quantity);
  ui.lowres.hidden = !p || dpi(e.photo, p) >= 150;
  $('add-to-order').disabled = unit === null;
}

function dpi(photo, p) {
  const long = Math.max(photo.width, photo.height);
  const short = Math.min(photo.width, photo.height);
  return Math.min(long / (Math.max(p.widthMm, p.heightMm) / 25.4), short / (Math.min(p.widthMm, p.heightMm) / 25.4));
}

// ---------- basket ----------

let quoteTimer = null;
let quoteSeq = 0;

function renderBasket(lines) {
  if (!state.catalog) return;
  ui.basketEmpty.hidden = lines.length > 0;
  ui.basketLines.replaceChildren(...lines.map((l) => {
    const p = product(l.productId);
    const s = substrate(l.substrateId);
    const photo = state.photos.get(l.photoId);
    const unit = priceOf(p, l.substrateId) ?? 0;
    const filterName = state.catalog.filters.find((f) => f.code === l.filter)?.name;
    const desc = [p?.name, p?.category === 'large_format' ? s?.name : null, l.filter !== 'none' ? filterName : null, l.fit === 'fit' ? 'white border' : null]
      .filter(Boolean).join(', ');
    return el('li', { class: 'line' },
      photo ? el('img', { src: mediaUrl(photo.thumbUrl, l.filter), alt: '' }) : el('span', { class: 'thumb-missing' }),
      el('div', { class: 'line-info' },
        el('span', { class: 'line-desc', text: desc }),
        el('span', { class: 'muted small', text: `${money(unit)} each` })),
      el('div', { class: 'line-qty' },
        el('button', { type: 'button', class: 'btn step small-step', 'aria-label': 'Less', onclick: () => basket.setQuantity(l.key, l.quantity - 1) }, '-'),
        el('span', { text: String(l.quantity) }),
        el('button', { type: 'button', class: 'btn step small-step', 'aria-label': 'More', onclick: () => basket.setQuantity(l.key, l.quantity + 1) }, '+')),
      el('strong', { class: 'line-total', text: money(unit * l.quantity) }),
      el('button', { type: 'button', class: 'btn btn-ghost remove', 'aria-label': 'Remove', onclick: () => basket.remove(l.key) }, 'Remove'));
  }));

  // Instant local estimate, then confirm with the server.
  const total = lines.reduce((sum, l) => sum + (priceOf(product(l.productId), l.substrateId) ?? 0) * l.quantity, 0);
  const rate = state.catalog.vatRatePercent;
  showTotals(lines.reduce((n, l) => n + l.quantity, 0), total, Math.round((total * rate) / (100 + rate)));
  ui.basketCount.textContent = String(lines.reduce((n, l) => n + l.quantity, 0));
  $('checkout').disabled = lines.length === 0 || !state.session;
  markSelected();

  clearTimeout(quoteTimer);
  quoteTimer = setTimeout(() => confirmQuote(lines), 250);
}

function showTotals(items, total, vat) {
  ui.totalItems.textContent = String(items);
  ui.totalAmount.textContent = money(total);
  ui.totalVat.textContent = money(vat);
}

async function confirmQuote(lines) {
  const seq = ++quoteSeq;
  ui.quoteError.hidden = true;
  if (lines.length === 0 || !state.session) return;
  try {
    const items = lines.map(({ photoId, productId, substrateId, filter, fit, quantity }) => ({ photoId, productId, substrateId, filter, fit, quantity }));
    const { quote } = await api('/api/quote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items }) });
    if (seq === quoteSeq) showTotals(quote.itemCount, quote.totalCents, quote.vatCents);
  } catch (err) {
    if (seq !== quoteSeq) return;
    ui.quoteError.textContent = `${err.message}. Please ask staff for help.`;
    ui.quoteError.hidden = false;
  }
}

const basket = createBasket(renderBasket);

function basketTotals() {
  const lines = basket.lines;
  return {
    items: lines.reduce((n, l) => n + l.quantity, 0),
    total: lines.reduce((sum, l) => sum + (priceOf(product(l.productId), l.substrateId) ?? 0) * l.quantity, 0),
  };
}

const checkout = createCheckout({
  getShop: () => state.catalog.shop,
  getLines: () => basket.lines,
  getTotals: basketTotals,
  onPlaced: () => {
    basket.clear();
    ui.basket.classList.remove('open');
  },
});
$('checkout').addEventListener('click', () => checkout.open());

// ---------- wiring ----------

$('editor-close').addEventListener('click', () => ui.editor.close());
ui.editor.addEventListener('click', (ev) => { if (ev.target === ui.editor) ui.editor.close(); });
for (const tab of document.querySelectorAll('.tab')) tab.addEventListener('click', () => setCategory(tab.dataset.category));
for (const b of ui.fits.children) b.addEventListener('click', () => { state.edit.fit = b.dataset.fit; renderEditor(); });
$('qty-minus').addEventListener('click', () => { state.edit.quantity = Math.max(1, state.edit.quantity - 1); renderEditor(); });
$('qty-plus').addEventListener('click', () => { state.edit.quantity = Math.min(99, state.edit.quantity + 1); renderEditor(); });
$('add-to-order').addEventListener('click', () => {
  const { photo, productId, substrateId, filter, fit, quantity } = state.edit;
  basket.add({ photoId: photo.id, productId, substrateId, filter, fit, quantity });
  ui.editor.close();
});
$('basket-toggle').addEventListener('click', () => ui.basket.classList.toggle('open'));

async function start() {
  state.catalog = await api('/api/catalog');
  await loadGallery();
  const events = new EventSource('/api/events');
  events.addEventListener('photo', (e) => addPhoto(JSON.parse(e.data)));
  events.addEventListener('session', () => loadGallery().catch(() => {}));
  events.addEventListener('open', () => loadGallery().catch(() => {}));
}

start().catch(() => {
  ui.info.textContent = 'Cannot reach the kiosk. Please ask staff for help.';
});
