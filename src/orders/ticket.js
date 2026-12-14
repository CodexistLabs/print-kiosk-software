// A5 order ticket: one customer copy and one shop copy.
import { buildPdf, createPage } from './pdf.js';

const FILTER_NAMES = { none: '', bw: 'B&W', sepia: 'Sepia', warm: 'Warm', cool: 'Cool', vivid: 'Vivid' };
const LINES_PER_PAGE = 14;
const M = 28; // margin

export function formatRand(cents) {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const rands = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${sign}R ${rands}.${String(abs % 100).padStart(2, '0')}`;
}

export function formatWhen(iso, timeZone) {
  return new Intl.DateTimeFormat('en-ZA', {
    timeZone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(iso));
}

function lineText(l) {
  const parts = [l.product_name];
  if (l.category === 'large_format') parts.push(l.substrate_name);
  if (FILTER_NAMES[l.filter]) parts.push(FILTER_NAMES[l.filter]);
  if (l.fit === 'fit') parts.push('border');
  if (l.addons) parts.push(l.addons);
  return parts.join(', ');
}

function truncate(text, max) {
  return text.length > max ? `${text.slice(0, max - 1)}.` : text;
}

function drawCopy(order, lines, { shopName, timeZone, copyLabel }) {
  const pages = [];
  const chunks = [];
  for (let i = 0; i < Math.max(lines.length, 1); i += LINES_PER_PAGE) chunks.push(lines.slice(i, i + LINES_PER_PAGE));

  chunks.forEach((chunk, pageIndex) => {
    const p = createPage();
    const right = p.width - M;
    let y = p.height - M - 10;

    p.text(M, y, shopName, { size: 13, bold: true });
    p.text(right, y, copyLabel, { size: 9, align: 'right' });
    y -= 34;
    p.text(M, y, 'ORDER', { size: 10 });
    p.text(right, y, `Page ${pageIndex + 1} of ${chunks.length}`, { size: 8, align: 'right' });
    y -= 30;
    p.text(M, y, order.order_number, { size: 30, bold: true });
    y -= 20;
    p.line(M, y, right, y);
    y -= 22;

    const field = (label, value) => {
      p.text(M, y, label, { size: 9 });
      p.text(M + 92, y, truncate(value, 48), { size: 12, bold: true });
      y -= 20;
    };
    field('Customer', order.customer_name);
    field('Contact number', order.contact_number);
    field('Pickup', formatWhen(order.pickup_at, timeZone));
    field('Order placed', formatWhen(order.created_at, timeZone));
    y -= 4;
    p.line(M, y, right, y);
    y -= 18;

    p.text(M, y, 'Qty', { size: 9, bold: true });
    p.text(M + 34, y, 'Item', { size: 9, bold: true });
    p.text(right, y, 'Amount', { size: 9, bold: true, align: 'right' });
    y -= 16;
    for (const l of chunk) {
      p.text(M, y, String(l.quantity), { size: 10 });
      p.text(M + 34, y, truncate(lineText(l), 44), { size: 10 });
      p.text(right, y, formatRand(l.line_cents), { size: 10, align: 'right' });
      y -= 12;
      p.text(M + 34, y, truncate(`Photo ${l.photo_name}`, 50), { size: 7.5 });
      y -= 14;
    }

    if (pageIndex === chunks.length - 1) {
      y -= 2;
      p.line(M, y, right, y);
      y -= 20;
      p.text(M, y, `Items: ${order.item_count}`, { size: 10 });
      p.text(right - 110, y, 'TOTAL', { size: 12, bold: true });
      p.text(right, y, formatRand(order.total_cents), { size: 14, bold: true, align: 'right' });
      y -= 16;
      p.text(right, y, `Includes VAT (${order.vat_rate}%) ${formatRand(order.vat_cents)}`, { size: 8.5, align: 'right' });
    }

    p.line(M, M + 30, right, M + 30, 0.5);
    p.text(M, M + 16, 'Please pay at the counter. Present this ticket when you collect your order.', { size: 8 });
    pages.push(p);
  });
  return pages;
}

export function buildTicketPdf(order, lines, { shopName, timeZone }) {
  return buildPdf([
    ...drawCopy(order, lines, { shopName, timeZone, copyLabel: 'CUSTOMER COPY' }),
    ...drawCopy(order, lines, { shopName, timeZone, copyLabel: 'SHOP COPY' }),
  ]);
}
