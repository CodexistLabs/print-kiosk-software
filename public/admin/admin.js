// Staff and admin screen.
import { el, money } from '/js/format.js';

const $ = (id) => document.getElementById(id);
const state = { user: null, tab: 'sessions', catalog: null, activeSession: null, selectedOrder: null };
const TZ = 'Africa/Johannesburg';
const dt = new Intl.DateTimeFormat('en-ZA', { timeZone: TZ, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const fmt = (iso) => (iso ? dt.format(new Date(iso)) : '');

// ---------- helpers ----------

async function api(method, path, body, { raw } = {}) {
  const headers = { 'X-Kiosk-Request': '1' };
  let payload;
  if (raw) {
    payload = raw.body;
    headers['Content-Type'] = raw.type;
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(path, { method, headers, body: payload, cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/api/staff/login') {
    showLogin();
    throw new Error('Please log in');
  }
  if (!res.ok) throw new Error(data.error ?? 'Something went wrong');
  return data;
}

let toastTimer;
function toast(message, isError = false) {
  const t = $('toast');
  t.textContent = message;
  t.classList.toggle('error', isError);
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
}

async function attempt(fn, ok) {
  try {
    const result = await fn();
    if (ok) toast(ok);
    return result;
  } catch (err) {
    toast(err.message, true);
    return undefined;
  }
}

function show(view) {
  for (const id of ['view-login', 'view-setup', 'view-app']) $(id).hidden = id !== view;
}

// ---------- login and setup ----------

function showLogin() {
  state.user = null;
  show('view-login');
  $('login-pin').value = '';
  $('login-name').focus();
}

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('login-error').hidden = true;
  try {
    const { user } = await api('POST', '/api/staff/login', { name: $('login-name').value, pin: $('login-pin').value });
    state.user = user;
    startApp();
  } catch (err) {
    $('login-error').textContent = err.message;
    $('login-error').hidden = false;
    $('login-pin').value = '';
  }
});

$('setup-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('setup-error').hidden = true;
  try {
    await api('POST', '/api/staff/setup', { name: $('setup-name').value, pin: $('setup-pin').value });
    $('login-name').value = $('setup-name').value;
    showLogin();
    $('login-pin').focus();
  } catch (err) {
    $('setup-error').textContent = err.message;
    $('setup-error').hidden = false;
  }
});

$('logout').addEventListener('click', async () => {
  await fetch('/api/staff/logout', { method: 'POST', headers: { 'X-Kiosk-Request': '1' } });
  showLogin();
});

// ---------- tabs ----------

for (const b of document.querySelectorAll('.tab')) b.addEventListener('click', () => openTab(b.dataset.tab));

function openTab(tab) {
  state.tab = tab;
  for (const b of document.querySelectorAll('.tab')) b.classList.toggle('active', b.dataset.tab === tab);
  for (const panel of document.querySelectorAll('.tab-panel')) panel.hidden = panel.id !== `tab-${tab}`;
  ({ sessions: loadSessions, orders: loadOrders, prices: loadPrices, settings: loadSettings, staff: loadStaff, system: loadSystem })[tab]?.();
}

function startApp() {
  show('view-app');
  $('who').textContent = `${state.user.name} (${state.user.role})`;
  for (const b of document.querySelectorAll('.admin-only')) b.hidden = state.user.role !== 'admin';
  openTab('sessions');
}

// ---------- sessions ----------

async function loadSessions() {
  const data = await attempt(() => api('GET', '/api/staff/sessions?limit=15'));
  if (!data) return;
  state.activeSession = data.active;
  const box = $('active-session');
  if (data.active) {
    box.replaceChildren(
      el('p', { class: 'big', text: data.active.code }),
      el('p', { class: 'muted', text: `${data.active.label ?? 'No label'}, started ${fmt(data.active.createdAt)}` }),
      el('button', { class: 'btn', type: 'button', onclick: () => attempt(async () => { await api('POST', `/api/staff/sessions/${data.active.id}/close`); loadSessions(); }, 'Session closed') }, 'Close session'),
    );
  } else {
    box.replaceChildren(el('p', { class: 'muted', text: 'No session open. The client screen is waiting.' }));
  }
  $('session-rows').replaceChildren(...data.sessions.map((s) => el('tr', {},
    el('td', { text: s.code }), el('td', { text: s.label ?? '' }), el('td', { text: String(s.photoCount ?? 0) }),
    el('td', { text: fmt(s.createdAt) }), el('td', {}, el('span', { class: `badge ${s.status}`, text: s.status })))));

  const loose = await attempt(() => api('GET', '/api/staff/sessions/unassigned/photos'));
  $('unassigned').replaceChildren(...(loose?.photos ?? []).map((p) => el('li', {},
    el('img', { src: p.thumbUrl, alt: '' }),
    el('button', { class: 'btn small', type: 'button', disabled: !state.activeSession, onclick: () => assign([p.id]) }, 'Move'))));
  $('assign-all').disabled = !state.activeSession || !loose?.photos.length;
  $('assign-all').onclick = () => assign((loose?.photos ?? []).map((p) => p.id));
}

async function assign(ids) {
  for (const id of ids) {
    const ok = await attempt(() => api('POST', `/api/staff/photos/${id}/assign`, { sessionId: state.activeSession.id }));
    if (ok === undefined) break;
  }
  toast('Photos moved');
  loadSessions();
}

$('start-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  await attempt(() => api('POST', '/api/staff/sessions', { label: $('session-label').value || undefined }), 'New session started');
  $('session-label').value = '';
  loadSessions();
});

async function importFiles(fileList) {
  const files = [...fileList].filter((f) => /\.jpe?g$/i.test(f.name));
  if (!state.activeSession) toast('No session is open. Photos will be unassigned.', true);
  let done = 0;
  let added = 0;
  let failed = 0;
  for (const f of files) {
    $('import-status').textContent = `Importing ${done + 1} of ${files.length}...`;
    try {
      const r = await api('POST', `/api/staff/import?name=${encodeURIComponent(f.name)}`, undefined, { raw: { body: f, type: 'image/jpeg' } });
      if (!r.duplicate) added += 1;
    } catch {
      failed += 1;
    }
    done += 1;
  }
  $('import-status').textContent = `${added} imported, ${done - added - failed} already there, ${failed} failed. ${fileList.length - files.length} non-JPEG files skipped.`;
  loadSessions();
}
$('import-files').addEventListener('change', (e) => importFiles(e.target.files));
$('import-folder').addEventListener('change', (e) => importFiles(e.target.files));

// ---------- orders ----------

const STATUSES = ['new', 'printing', 'ready', 'collected', 'cancelled'];

async function loadOrders() {
  const q = new URLSearchParams({ limit: '100' });
  if ($('order-search').value.trim()) q.set('q', $('order-search').value.trim());
  else if ($('order-status').value) q.set('status', $('order-status').value);
  const data = await attempt(() => api('GET', `/api/staff/orders?${q}`));
  if (!data) return;
  $('order-rows').replaceChildren(...data.orders.map((o) => el('tr', { onclick: () => openOrder(o.id), class: o.id === state.selectedOrder ? 'selected' : '' },
    el('td', { text: o.orderNumber }), el('td', { text: o.customerName }), el('td', { text: o.contactNumber }),
    el('td', { text: fmt(o.pickupAt) }), el('td', { text: money(o.totalCents) }),
    el('td', {}, el('span', { class: `badge ${o.status}`, text: o.status })),
    el('td', {}, el('span', { class: `badge export-${o.exportStatus}`, text: o.exportStatus === 'saved' ? 'Saved' : o.exportStatus })))));
}

async function openOrder(id) {
  state.selectedOrder = id;
  const data = await attempt(() => api('GET', `/api/staff/orders/${id}`));
  if (!data) return;
  const { order, lines } = data;
  const act = (label, path, ok, cls = 'btn') => el('button', { class: cls, type: 'button', onclick: async () => {
    const r = await attempt(() => api('POST', `/api/staff/orders/${id}${path}`), ok);
    if (r !== undefined) { openOrder(id); loadOrders(); }
  } }, label);
  const statusSel = el('select', { onchange: async (e) => {
    await attempt(() => api('POST', `/api/staff/orders/${id}/status`, { status: e.target.value }), 'Status updated');
    loadOrders();
  } }, ...STATUSES.map((s) => el('option', { value: s, selected: s === order.status }, s)));

  const box = $('order-detail');
  box.hidden = false;
  box.replaceChildren(...[
    el('div', { class: 'row spread' }, el('h2', { text: `Order ${order.orderNumber}` }), el('label', { class: 'row tight' }, 'Status ', statusSel)),
    el('p', { text: `${order.customerName}, ${order.contactNumber}. Pickup ${fmt(order.pickupAt)}. Total ${money(order.totalCents)}.` }),
    order.exportStatus === 'failed' ? el('p', { class: 'error', text: `Could not save to the network share (${order.exportError ?? 'unknown error'}).` }) : null,
    order.exportPath ? el('p', { class: 'muted small', text: `Saved to ${order.exportPath}` }) : null,
    el('table', { class: 'table' },
      el('thead', {}, el('tr', {}, ...['', 'Item', 'Material', 'Filter', 'Fit', 'Qty', 'Amount'].map((h) => el('th', { text: h })))),
      el('tbody', {}, ...lines.map((l) => el('tr', {},
        el('td', {}, l.thumbUrl ? el('img', { class: 'mini', src: l.thumbUrl, alt: '' }) : ''),
        el('td', {}, el('div', { text: l.productName }), l.addons ? el('div', { class: 'muted small', text: l.addons }) : ''),
        el('td', { text: l.category === 'large_format' ? l.substrateName : 'Photo paper' }),
        el('td', { text: l.filter === 'none' ? '' : l.filter }), el('td', { text: l.fit === 'fit' ? 'Border' : 'Fill' }),
        el('td', { text: String(l.quantity) }), el('td', { text: money(l.lineCents) }))))),
    el('div', { class: 'row wrap' },
      lines.some((l) => l.category === 'standard') ? act('Send prints to C558', '/print-prints', 'Sent to printer', 'btn primary') : null,
      el('a', { class: 'btn', href: `/api/staff/orders/${id}/ticket.pdf`, target: '_blank', rel: 'noopener' }, 'Open ticket'),
      act('Print ticket', '/print-ticket', 'Ticket sent to printer'),
      order.exportStatus === 'failed' ? act('Retry saving to share', '/retry-export', 'Retrying') : null),
    el('p', { class: 'help', text: 'Load the right paper before sending prints. Large-format jobs go to the SAi hot folder automatically.' }),
  ].filter(Boolean));
  loadOrders();
}

let searchTimer;
$('order-search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(loadOrders, 300); });
$('order-status').addEventListener('change', loadOrders);
$('order-refresh').addEventListener('click', loadOrders);

// ---------- prices ----------

function randToCents(v) {
  const s = String(v).trim().replace(/\s/g, '').replace(',', '.');
  if (s === '') return null;
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  return Math.round(Number(s) * 100);
}
const centsToRand = (c) => (c === undefined || c === null ? '' : (c / 100).toFixed(2));

function priceInput(productId, substrateId, cents) {
  const input = el('input', { class: 'num price', inputmode: 'decimal', value: centsToRand(cents), 'aria-label': 'Price in rand' });
  input.addEventListener('change', async () => {
    const value = randToCents(input.value);
    if (Number.isNaN(value)) { toast('Enter a price like 45.00', true); return; }
    const ok = await attempt(() => api('PUT', '/api/admin/prices', { productId, substrateId, priceCents: value }), value === null ? 'Removed from sale' : 'Price saved');
    if (ok) input.value = centsToRand(value);
  });
  return input;
}

async function loadPrices() {
  const data = await attempt(() => api('GET', '/api/admin/catalog'));
  if (!data) return;
  state.catalog = data;
  $('vat-rate').value = data.vatRatePercent;
  $('vat-basis').value = data.pricesIncludeVat ? '1' : '0';
  $('vat-help').textContent = data.pricesIncludeVat
    ? 'Prices below include VAT and are shown to clients as entered. Clear a price to stop offering that size. Changes save as soon as you leave the box.'
    : `Prices below exclude VAT. The client screen adds ${data.vatRatePercent}% VAT. Clear a price to stop offering that size. Changes save as soon as you leave the box.`;
  const price = (p, s) => data.prices.find((x) => x.productId === p && x.substrateId === s)?.priceCents;
  const paper = data.substrates.find((s) => s.code === 'photo_paper');

  const activeToggle = (p) => el('input', { type: 'checkbox', checked: p.active, onchange: (e) => attempt(() => api('PUT', `/api/admin/products/${p.id}`, { active: e.target.checked }), 'Saved') });

  $('standard-rows').replaceChildren(...data.products.filter((p) => p.category === 'standard').map((p) => el('tr', {},
    el('td', { text: p.name }), el('td', { text: `${p.widthMm} x ${p.heightMm}` }), el('td', {}, activeToggle(p)),
    el('td', {}, paper ? priceInput(p.id, paper.id, price(p.id, paper.id)) : ''))));

  const subs = data.substrates;
  $('lf-head').replaceChildren(el('tr', {}, el('th', { text: 'Size' }), el('th', { text: 'On sale' }),
    ...subs.map((s) => el('th', {}, el('label', { class: 'row tight' }, el('input', { type: 'checkbox', checked: s.active, title: 'Offer this material',
      onchange: (e) => attempt(() => api('PUT', `/api/admin/substrates/${s.id}`, { active: e.target.checked }), 'Saved') }), s.name)))));
  $('lf-rows').replaceChildren(...data.products.filter((p) => p.category === 'large_format').map((p) => el('tr', {},
    el('td', { text: `${p.name}` }), el('td', {}, activeToggle(p)),
    ...subs.map((s) => el('td', {}, priceInput(p.id, s.id, price(p.id, s.id)))))));

  // Custom size rates, one row per material.
  $('rate-rows').replaceChildren(...subs.map((s) => {
    const r = data.customRates.find((x) => x.substrateId === s.id);
    const per = el('input', { class: 'num price', inputmode: 'decimal', value: centsToRand(r?.perSqmCents), 'aria-label': `Rate per m2 for ${s.name}` });
    const min = el('input', { class: 'num price', inputmode: 'decimal', value: centsToRand(r?.minCents ?? 0), 'aria-label': 'Minimum charge' });
    const short = el('input', { class: 'num', type: 'number', min: '100', max: '5000', value: String(r?.maxShortMm ?? 1300), 'aria-label': 'Largest short side in mm' });
    const long = el('input', { class: 'num', type: 'number', min: '100', max: '5000', value: String(r?.maxLongMm ?? 3000), 'aria-label': 'Largest long side in mm' });
    const save = async () => {
      const perCents = randToCents(per.value);
      const minCents = randToCents(min.value) ?? 0;
      if (Number.isNaN(perCents) || Number.isNaN(minCents)) { toast('Enter amounts like 1500.00', true); return; }
      await attempt(() => api('PUT', '/api/admin/rates', {
        substrateId: s.id, perSqmCents: perCents, minCents, maxShortMm: Number(short.value), maxLongMm: Number(long.value),
      }), perCents === null ? 'Custom sizes switched off' : 'Rate saved');
    };
    for (const input of [per, min, short, long]) input.addEventListener('change', save);
    return el('tr', {}, el('td', { text: s.active ? s.name : `${s.name} (not on sale)` }), el('td', {}, per), el('td', {}, min), el('td', {}, short), el('td', {}, long));
  }));

  // Frames and extras.
  const unitNames = { metre: 'per metre', sqm: 'per m²', item: 'per item' };
  const putAddon = (a, patch, ok = 'Saved') => attempt(() => api('PUT', `/api/admin/addons/${a.id}`, patch), ok);
  $('addon-rows').replaceChildren(...data.addons.map((a) => {
    const priceBox = el('input', { class: 'num price', inputmode: 'decimal', value: centsToRand(a.priceCents), 'aria-label': `Price for ${a.name}` });
    priceBox.addEventListener('change', () => {
      const cents = randToCents(priceBox.value);
      if (cents === null || Number.isNaN(cents)) { toast('Enter a price like 1300.00', true); return; }
      putAddon(a, { priceCents: cents }, 'Price saved');
    });
    const unitSel = el('select', { onchange: (e) => putAddon(a, { unit: e.target.value }) },
      ...Object.entries(unitNames).map(([v, label]) => el('option', { value: v, selected: a.unit === v }, label)));
    const nameBox = el('input', { value: a.name, maxlength: '60', 'aria-label': 'Name', onchange: (e) => putAddon(a, { name: e.target.value }) });
    return el('tr', {},
      el('td', { text: a.kind === 'frame' ? 'Frame' : 'Extra' }), el('td', {}, nameBox), el('td', {}, unitSel), el('td', {}, priceBox),
      el('td', {}, a.kind === 'extra' ? el('input', { type: 'checkbox', checked: a.needsFrame, onchange: (e) => putAddon(a, { needsFrame: e.target.checked }) }) : ''),
      el('td', {}, el('input', { type: 'checkbox', checked: a.active, onchange: (e) => putAddon(a, { active: e.target.checked }) })));
  }));
}

$('vat-basis').addEventListener('change', async (e) => {
  const ok = await attempt(() => api('PUT', '/api/admin/vat', { pricesIncludeVat: e.target.value === '1' }), 'Saved. Client prices updated.');
  if (ok) loadPrices();
});

$('add-addon').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const cents = randToCents(f.get('price'));
  if (cents === null || Number.isNaN(cents)) { toast('Enter a price like 1300.00', true); return; }
  const ok = await attempt(() => api('POST', '/api/admin/addons', {
    kind: f.get('kind'), name: f.get('name'), code: String(f.get('code')).toLowerCase().replace(/[^a-z0-9_]/g, '_'), unit: f.get('unit'), priceCents: cents,
  }), 'Added');
  if (ok) { e.target.reset(); loadPrices(); }
});

$('vat-rate').addEventListener('change', async (e) => {
  if (await attempt(() => api('PUT', '/api/admin/vat', { vatRatePercent: Number(e.target.value) }), 'VAT rate saved')) loadPrices();
});

$('add-size').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const ok = await attempt(() => api('POST', '/api/admin/products', {
    name: f.get('name'), code: String(f.get('code')).toLowerCase().replace(/[^a-z0-9_]/g, '_'), category: f.get('category'),
    widthMm: Number(f.get('widthMm')), heightMm: Number(f.get('heightMm')),
  }), 'Size added. Now set its price.');
  if (ok) { e.target.reset(); loadPrices(); }
});

$('add-material').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const ok = await attempt(() => api('POST', '/api/admin/substrates', {
    name: f.get('name'), code: String(f.get('code')).toLowerCase().replace(/[^a-z0-9_]/g, '_'), description: f.get('description') || undefined,
  }), 'Material added. Now set its prices.');
  if (ok) { e.target.reset(); loadPrices(); }
});

// ---------- settings ----------

async function loadSettings() {
  const data = await attempt(() => api('GET', '/api/admin/settings'));
  if (!data) return;
  const form = $('settings-form');
  for (const input of form.querySelectorAll('[name]')) {
    const [section, key] = input.name.split('.');
    const value = data.settings[section]?.[key];
    if (input.type === 'checkbox') input.checked = Boolean(value);
    else input.value = value ?? '';
  }
}

$('settings-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const patch = {};
  for (const input of e.target.querySelectorAll('[name]')) {
    const [section, key] = input.name.split('.');
    patch[section] ??= {};
    patch[section][key] = input.type === 'checkbox' ? input.checked : input.type === 'number' ? Number(input.value) : input.value.trim();
  }
  const ok = await attempt(() => api('PUT', '/api/admin/settings', patch), 'Settings saved');
  $('settings-status').textContent = ok ? 'Saved. Changes apply immediately.' : '';
});

for (const b of document.querySelectorAll('.test-folder')) {
  b.addEventListener('click', async () => {
    const path = document.querySelector(`[name="${b.dataset.for}"]`).value.trim();
    const r = await attempt(() => api('POST', '/api/admin/settings/test-folder', { path }));
    if (r) toast(r.ok ? 'The kiosk can write to this folder' : `Cannot write to this folder (${r.error})`, !r.ok);
  });
}

// ---------- system ----------

function bytes(n) {
  if (!Number.isFinite(n)) return 'unknown';
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`;
  return n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`;
}

async function loadSystem() {
  const data = await attempt(() => api('GET', '/api/admin/system'));
  if (!data) return;
  const s = data.system;
  const last = s.retention.last;
  const rows = [
    ['Version', `${s.version} (Node ${s.node})`],
    ['Running for', `${Math.floor(s.uptimeSeconds / 3600)} h ${Math.floor((s.uptimeSeconds % 3600) / 60)} min`],
    ['Connection', s.https ? 'HTTPS (encrypted)' : 'HTTP (not encrypted, set up HTTPS before going live)'],
    ['Disk free', s.disk ? `${bytes(s.disk.freeBytes)} of ${bytes(s.disk.totalBytes)}` : 'unknown'],
    ['Photos stored', String(s.counts.photos)],
    ['Orders', `${s.counts.orders} (${s.counts.ordersWithCustomer} still with customer details)`],
    ['Last backup', s.backups.latest ? `${fmt(s.backups.latest.createdAt)}, ${bytes(s.backups.latest.bytes)} (${s.backups.count} kept)` : 'none yet'],
    ['Privacy clean-up', last ? `${fmt(last.at)}: ${last.orders} orders, ${last.photos} photos` : 'not run yet'],
    ['Rules', `customer details ${s.retention.customerDays} days, photos ${s.retention.photoDays} days`],
  ];
  if (s.lastError) rows.push(['Last problem', `${fmt(s.lastError.at)}: ${s.lastError.message}`]);
  $('system-info').replaceChildren(...rows.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]));
}

$('backup-now').addEventListener('click', async () => {
  const r = await attempt(() => api('POST', '/api/admin/backup'), 'Backup saved');
  if (r) loadSystem();
});
$('retention-now').addEventListener('click', async () => {
  const r = await attempt(() => api('POST', '/api/admin/retention/run'));
  if (r) {
    toast(`Clean-up done: ${r.result.orders} orders, ${r.result.photos} photos`);
    loadSystem();
  }
});

// ---------- staff ----------

async function loadStaff() {
  const data = await attempt(() => api('GET', '/api/admin/users'));
  if (!data) return;
  $('staff-rows').replaceChildren(...data.users.map((u) => el('tr', {},
    el('td', { text: u.name }),
    el('td', {}, el('select', { onchange: async (e) => { await attempt(() => api('PUT', `/api/admin/users/${u.id}`, { role: e.target.value }), 'Role saved'); loadStaff(); } },
      el('option', { value: 'staff', selected: u.role === 'staff' }, 'Staff'), el('option', { value: 'admin', selected: u.role === 'admin' }, 'Admin'))),
    el('td', {}, el('input', { type: 'checkbox', checked: u.active, onchange: async (e) => { await attempt(() => api('PUT', `/api/admin/users/${u.id}`, { active: e.target.checked }), 'Saved'); loadStaff(); } })),
    el('td', {}, el('button', { class: 'btn small', type: 'button', onclick: async () => {
      const pin = prompt(`New PIN for ${u.name} (4 to 8 digits)`);
      if (pin) await attempt(() => api('PUT', `/api/admin/users/${u.id}/pin`, { pin }), 'PIN changed');
    } }, 'Reset PIN')))));
}

$('add-staff').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const ok = await attempt(() => api('POST', '/api/admin/users', { name: f.get('name'), pin: f.get('pin'), role: f.get('role') }), 'Staff member added');
  if (ok) { e.target.reset(); loadStaff(); }
});

// ---------- start ----------

(async function boot() {
  const setup = await fetch('/api/staff/setup').then((r) => r.json()).catch(() => ({}));
  if (setup.needed) {
    show('view-setup');
    $('setup-form').hidden = !setup.allowedHere;
    $('setup-remote').hidden = setup.allowedHere;
    return;
  }
  const me = await fetch('/api/staff/me', { cache: 'no-store' });
  if (me.ok) {
    state.user = (await me.json()).user;
    startApp();
  } else {
    showLogin();
  }
})();
