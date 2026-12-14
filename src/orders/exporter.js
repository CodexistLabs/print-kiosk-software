// Turns a placed order into print files, a zip on the network share, a ticket,
// and large-format jobs in the SAi hot folder. Jobs run one at a time.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { libraryPaths } from '../ingest/importer.js';
import { sendRaw } from './printer.js';
import { renderLine } from './render.js';
import { buildTicketPdf, formatRand, formatWhen } from './ticket.js';
import { writeZip } from './zip.js';

function safePart(s) {
  return String(s).replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 40);
}

async function sha256File(file) {
  return crypto.createHash('sha256').update(await fs.readFile(file)).digest('hex');
}

// Copy to "<name>.part" then rename, so nobody on the share ever opens a half-written file.
// Then read it back and compare hashes.
async function copyVerified(src, destDir, name) {
  await fs.mkdir(destDir, { recursive: true });
  const dest = path.join(destDir, name);
  const part = `${dest}.part`;
  await fs.copyFile(src, part);
  await fs.rename(part, dest);
  const [a, b] = await Promise.all([sha256File(src), sha256File(dest)]);
  if (a !== b) throw new Error('Copy on the network share does not match the original');
  return dest;
}

function orderSummary(order, lines, timeZone) {
  const rows = lines.map((l) => [
    `${String(l.line_no).padStart(2, '0')}. ${l.quantity} x ${l.product_name}`,
    l.category === 'large_format' ? ` on ${l.substrate_name}` : '',
    l.filter !== 'none' ? `, filter ${l.filter}` : '',
    l.fit === 'fit' ? ', white border' : '',
    l.addons ? `, ${l.addons}` : '',
    `  (${l.photo_name})  ${formatRand(l.line_cents)}`,
  ].join(''));
  return [
    `Order:          ${order.order_number}`,
    `Customer:       ${order.customer_name}`,
    `Contact number: ${order.contact_number}`,
    `Pickup:         ${formatWhen(order.pickup_at, timeZone)}`,
    `Placed:         ${formatWhen(order.created_at, timeZone)}`,
    '',
    ...rows,
    '',
    `Items: ${order.item_count}`,
    `Total: ${formatRand(order.total_cents)} (includes VAT ${formatRand(order.vat_cents)})`,
    '',
  ].join('\r\n');
}

export function createExporter({ config, orders, photos, logger = console }) {
  const dirs = libraryPaths(config.paths.dataDir);
  const outbox = path.join(config.paths.dataDir, 'outbox');
  let chain = Promise.resolve();
  const queued = new Set();

  async function run(orderId) {
    const order = orders.get(orderId);
    if (!order || order.export_status === 'saved') return;
    orders.setExport(orderId, 'processing');
    const lines = orders.lines(orderId);
    const base = order.order_number;
    const work = path.join(outbox, `${base}.work`);
    const zipPath = path.join(outbox, `${base}.zip`);

    try {
      await fs.rm(work, { recursive: true, force: true });
      await fs.rm(zipPath, { force: true });
      await fs.mkdir(work, { recursive: true });

      const entries = [];
      const largeFormat = [];
      for (const line of lines) {
        const photo = line.photo_id ? photos.get(line.photo_id) : null;
        if (!photo) throw new Error(`Photo for line ${line.line_no} is missing`);
        const dpi = line.category === 'large_format' ? config.render.largeFormatDpi : config.render.standardDpi;
        const data = await renderLine({
          originalPath: path.join(dirs.originals, photo.stored_name), line, photo, dpi, maxInputPixels: config.images.maxInputPixels,
        });
        const name = `${base}_${String(line.line_no).padStart(2, '0')}_${safePart(line.product_code)}_${safePart(line.substrate_code)}_x${line.quantity}.jpg`;
        const folder = line.category === 'large_format' ? 'large-format' : 'prints';
        entries.push({ name: `${folder}/${name}`, data });
        if (line.category === 'large_format') largeFormat.push({ name, data });
      }

      const ticket = buildTicketPdf(order, lines, { shopName: config.shop.name, timeZone: config.shop.timeZone });
      entries.push({ name: `${base}_ticket.pdf`, data: ticket });
      entries.push({ name: `${base}_order.txt`, data: Buffer.from(orderSummary(order, lines, config.shop.timeZone), 'utf8') });
      await fs.writeFile(path.join(outbox, `${base}_ticket.pdf`), ticket);

      await writeZip(zipPath, entries);

      let savedPath = zipPath;
      if (config.export.sharePath) {
        savedPath = await copyVerified(zipPath, config.export.sharePath, `${base}.zip`);
      } else {
        logger.warn?.(`[export] export.sharePath not set, order ${base} kept locally`);
      }

      if (config.sai.hotFolder) {
        for (const f of largeFormat) {
          const tmp = path.join(work, f.name);
          await fs.writeFile(tmp, f.data);
          await copyVerified(tmp, config.sai.hotFolder, f.name);
        }
      }

      orders.setExport(orderId, 'saved', { path: savedPath });
      logger.info?.(`[export] order ${base} saved to ${savedPath}`);

      if (config.ticketPrinter.enabled && !order.ticket_printed) {
        try {
          for (let i = 0; i < config.ticketPrinter.copies; i += 1) {
            await sendRaw({ host: config.ticketPrinter.host, port: config.ticketPrinter.port, data: ticket });
          }
          orders.markTicketPrinted(orderId);
        } catch (err) {
          // Printing problems must not fail the order; staff can reprint from the ticket file.
          logger.error?.(`[export] ticket print failed for ${base}: ${err.message}`);
        }
      }
    } catch (err) {
      logger.error?.(`[export] order ${base} failed: ${err.message}`);
      // Store a short, non-sensitive reason for staff.
      orders.setExport(orderId, 'failed', { error: String(err.code ?? err.message).slice(0, 200) });
    } finally {
      await fs.rm(work, { recursive: true, force: true }).catch(() => {});
    }
  }

  return {
    outbox,
    enqueue(orderId) {
      if (queued.has(orderId)) return chain;
      queued.add(orderId);
      chain = chain.then(() => run(orderId)).finally(() => queued.delete(orderId));
      return chain;
    },
    resumePending() {
      for (const id of orders.pendingExportIds()) this.enqueue(id);
      return chain;
    },
    idle: () => chain,
  };
}
