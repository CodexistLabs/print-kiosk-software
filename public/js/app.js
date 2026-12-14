// Client screen: live gallery, print editor and basket with live pricing.
import { createBasket, toQuoteItem } from './basket.js';
import { createCheckout } from './checkout.js';
import { el, mediaUrl, money } from './format.js';
import { addonPrice, customName, customPrintPrice, customSizeError } from './price-rules.js';

const $ = (id) => document.getElementById(id);
const ui = {
  grid: $('grid'), empty: $('empty'), info: $('session-info'),
  editor: $('editor'), frame: $('frame'), previewImg: $('preview-img'), frameCaption: $('frame-caption'),
  filters: $('filters'), substrateGroup: $('substrate-group'), substrates: $('substrates'), sizes: $('sizes'),
  fits: $('fits'), qty: $('qty'), lowres: $('lowres'), linePrice: $('line-price'),
  customSize: $('custom-size'), customW: $('custom-w'), customH: $('custom-h'), customError: $('custom-error'),
  frameGroup: $('frame-group'), frames: $('frames'), extrasGroup: $('extras-group'), extras: $('extras'),
  basket: $('basket'), basketLines: $('basket-lines'), basketEmpty: $('basket-empty'), basketCount: $('basket-count'),
  totalItems: $('total-items'), totalVat: $('total-vat'), totalAmount: $('total-amount'), quoteError: $('quote-error'),
};

const state = {
  session: null,
  photos: new Map(),
  catalog: null,
  edit: null, // { photo, filter, category, productId, useCustom, customCm: { w, h }, substrateId, frameId, extraIds, fit, quantity }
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
const rateOf = (substrateId) => state.catalog.customRates.find((r) => r.substrateId === substrateId) ?? null;
const frameOf = (id) => state.catalog.frames.find((f) => f.id === id) ?? null;
const extraOf = (id) => state.catalog.extras.find((x) => x.id === id) ?? null;

// Size of a basket line or the editor spec: a fixed size, or the custom size typed in.
function sizeOf(spec) {
  if (spec.custom) {
    const { widthMm, heightMm } = spec.custom;
    return { widthMm, heightMm, name: customName(widthMm, heightMm), category: 'large_format' };
  }
  return product(spec.productId) ?? null;
}

// Same rules as the server quote (shared price-rules.js). null means the line cannot be priced.
function unitPrice(spec) {
  const size = sizeOf(spec);
  if (!size) return null;
  let total;
  if (spec.custom) {
    const rate = rateOf(spec.substrateId);
    if (customSizeError(rate, size.widthMm, size.heightMm)) return null;
    total = customPrintPrice(rate, state.catalog.products, spec.substrateId, size.widthMm, size.heightMm);
  } else {
    total = priceOf(size, spec.substrateId);
    if (total === null) return null;
  }
  if (spec.frameId) {
    const frame = frameOf(spec.frameId);
    if (!frame) return null;
    total += addonPrice(frame, size.widthMm, size.heightMm);
  }
  for (const id of spec.extraIds ?? []) {
    const extra = extraOf(id);
    if (!extra || (extra.needsFrame && !spec.frameId)) return null;
    total += addonPrice(extra, size.widthMm, size.heightMm);
  }
  return total;
}

function describe(spec) {
  const size = sizeOf(spec);
  const filterName = state.catalog.filters.find((f) => f.code === spec.filter)?.name;
  return [
    size?.name,
    size?.category === 'large_format' ? substrate(spec.substrateId)?.name : null,
    spec.filter !== 'none' ? filterName : null,
    spec.fit === 'fit' ? 'white border' : null,
    spec.frameId ? `${frameOf(spec.frameId)?.name ?? ''} frame` : null,
    ...(spec.extraIds ?? []).map((id) => extraOf(id)?.name),
  ].filter(Boolean).join(', ');
}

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
  state.edit = {
    photo, filter: 'none', category: 'standard', productId: first?.id, useCustom: false, customCm: { w: '', h: '' },
    substrateId: paperId(), frameId: null, extraIds: [], fit: 'fill', quantity: 1,
  };
  ui.customW.value = '';
  ui.customH.value = '';
  renderEditor();
  ui.editor.showModal();
}

function setCategory(category) {
  const e = state.edit;
  e.category = category;
  const products = state.catalog.products.filter((p) => p.category === category);
  if (category === 'standard') {
    e.substrateId = paperId();
    e.useCustom = false;
  } else if (!products.some((p) => priceOf(p, e.substrateId) !== null) || e.substrateId === paperId()) {
    const lfSub = state.catalog.substrates.find((s) => s.code !== 'photo_paper' && products.some((p) => priceOf(p, s.id) !== null));
    e.substrateId = lfSub?.id ?? paperId();
  }
  const current = product(e.productId);
  if (!current || current.category !== category || priceOf(current, e.substrateId) === null) {
    e.productId = products.find((p) => priceOf(p, e.substrateId) !== null)?.id;
  }
  if (category === 'large_format' && !e.productId && rateOf(e.substrateId)) e.useCustom = true;
  renderEditor();
}

// The editor's choices as a basket line spec.
function editorSpec() {
  const e = state.edit;
  const toMm = (cm) => Math.round(Number(String(cm).replace(',', '.')) * 10);
  const custom = e.useCustom ? { widthMm: toMm(e.customCm.w), heightMm: toMm(e.customCm.h) } : null;
  return {
    photoId: e.photo.id, productId: e.useCustom ? null : e.productId, custom, substrateId: e.substrateId,
    frameId: e.frameId, extraIds: [...e.extraIds].sort((a, b) => a - b), filter: e.filter, fit: e.fit, quantity: e.quantity,
  };
}

function chip(label, selected, onclick, extra = {}) {
  return el('button', { type: 'button', class: `chip${selected ? ' active' : ''}`, role: 'radio', 'aria-checked': String(selected), onclick, ...extra }, label);
}

function renderEditor() {
  const e = state.edit;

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
    const subs = state.catalog.substrates.filter((s) => rateOf(s.id) || lfProducts.some((x) => priceOf(x, s.id) !== null));
    ui.substrates.replaceChildren(...subs.map((s) => chip(s.name, s.id === e.substrateId, () => {
      e.substrateId = s.id;
      if (e.useCustom && !rateOf(s.id)) e.useCustom = false;
      if (priceOf(product(e.productId), s.id) === null) e.productId = lfProducts.find((x) => priceOf(x, s.id) !== null)?.id;
      if (!e.productId && rateOf(s.id)) e.useCustom = true; // custom-size-only material, e.g. glass print
      renderEditor();
    }, { title: s.description ?? '' })));
  }

  // Sizes with prices for the current material.
  const sizes = state.catalog.products.filter((x) => x.category === e.category && priceOf(x, e.substrateId) !== null);
  const sizeButtons = sizes.map((x) => {
    const active = !e.useCustom && x.id === e.productId;
    return el('button', {
      type: 'button', class: `size${active ? ' active' : ''}`, role: 'radio', 'aria-checked': String(active),
      onclick: () => { e.productId = x.id; e.useCustom = false; renderEditor(); },
    }, el('span', { class: 'size-name', text: x.name }), el('span', { class: 'size-price', text: money(priceOf(x, e.substrateId)) }));
  });
  const rate = e.category === 'large_format' ? rateOf(e.substrateId) : null;
  if (rate) {
    sizeButtons.push(el('button', {
      type: 'button', class: `size${e.useCustom ? ' active' : ''}`, role: 'radio', 'aria-checked': String(e.useCustom),
      onclick: () => { e.useCustom = true; renderEditor(); ui.customW.focus(); },
    }, el('span', { class: 'size-name', text: 'Your own size' }), el('span', { class: 'size-price', text: `${money(rate.perSqmCents)} per m²` })));
  }
  ui.sizes.replaceChildren(...sizeButtons);

  const spec = editorSpec();
  const size = sizeOf(spec);
  ui.customSize.hidden = !e.useCustom;
  const customProblem = e.useCustom && e.customCm.w !== '' && e.customCm.h !== '' ? customSizeError(rate, spec.custom.widthMm, spec.custom.heightMm) : null;
  ui.customError.textContent = customProblem ?? '';
  ui.customError.hidden = !customProblem;
  const sizeOk = size && !(e.useCustom && (e.customCm.w === '' || e.customCm.h === '' || customProblem));

  // Frames: one choice, priced for this size.
  const frames = state.catalog.frames;
  ui.frameGroup.hidden = frames.length === 0;
  const priced = (addon) => (sizeOk ? el('small', { text: `+${money(addonPrice(addon, size.widthMm, size.heightMm))}` }) : null);
  ui.frames.replaceChildren(
    chip('No frame', !e.frameId, () => { e.frameId = null; e.extraIds = e.extraIds.filter((id) => !extraOf(id)?.needsFrame); renderEditor(); }),
    ...frames.map((f) => chip(el('span', {}, f.name, priced(f)), e.frameId === f.id, () => { e.frameId = f.id; renderEditor(); }, { title: f.description ?? '' })));

  // Extras: any number, some only with a frame.
  const extras = state.catalog.extras;
  ui.extrasGroup.hidden = extras.length === 0;
  ui.extras.replaceChildren(...extras.map((x) => {
    const on = e.extraIds.includes(x.id);
    const blocked = x.needsFrame && !e.frameId;
    return el('button', {
      type: 'button', class: `chip${on ? ' active' : ''}`, role: 'checkbox', 'aria-checked': String(on), disabled: blocked,
      title: blocked ? 'Choose a frame first' : (x.description ?? ''),
      onclick: () => { e.extraIds = on ? e.extraIds.filter((id) => id !== x.id) : [...e.extraIds, x.id]; renderEditor(); },
    }, el('span', {}, x.name, priced(x)));
  }));

  for (const b of ui.fits.children) {
    const active = b.dataset.fit === e.fit;
    b.classList.toggle('active', active);
    b.setAttribute('aria-checked', String(active));
  }

  // Preview shaped like the chosen print.
  ui.previewImg.src = mediaUrl(e.photo.previewUrl, e.filter);
  ui.frame.classList.toggle('fit', e.fit === 'fit');
  if (sizeOk) ui.frame.style.setProperty('--ar', orientedAspect(size, e.photo).toFixed(4));
  ui.frameCaption.textContent = sizeOk ? describe({ ...spec, filter: 'none', fit: 'fill' }) : '';

  ui.qty.textContent = String(e.quantity);
  const unit = sizeOk ? unitPrice(spec) : null;
  ui.linePrice.textContent = unit === null ? '-' : money(unit * e.quantity);
  ui.lowres.hidden = !sizeOk || dpi(e.photo, size) >= 150;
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
    const photo = state.photos.get(l.photoId);
    const unit = unitPrice(l) ?? 0;
    const desc = describe(l);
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
  const total = lines.reduce((sum, l) => sum + (unitPrice(l) ?? 0) * l.quantity, 0);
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
    const items = lines.map(toQuoteItem);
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
    total: lines.reduce((sum, l) => sum + (unitPrice(l) ?? 0) * l.quantity, 0),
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
  const spec = editorSpec();
  if (unitPrice(spec) === null) return;
  basket.add(spec);
  ui.editor.close();
});
for (const [input, key] of [[ui.customW, 'w'], [ui.customH, 'h']]) {
  input.addEventListener('input', () => { state.edit.customCm[key] = input.value.trim(); renderEditor(); });
}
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
