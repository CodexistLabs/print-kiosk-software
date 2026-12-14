# Instant Print Kiosk

In-studio photo print kiosk by Codexist Labs. Runs on a dedicated Windows PC in the studio. Photos taken during a shoot appear on the client screen (tablet or touch monitor) right away, the client picks prints and sizes, sees the price, and staff take payment at the counter.

## Status

Version 1.2.0 adds custom sizes, frames and extras, and a setting for prices entered excluding VAT. Version 1.1.0 loaded the EMK Links price list. Version 1.0.0 was the first production release and covers chunks 1 to 5: capture sessions and hot folder ingest; the client gallery with filters, print sizes, large format materials and live pricing; checkout with order numbers, print-ready files, a zip on the network share, the SAi hot folder and the order ticket; the staff admin screen with PIN login, prices, orders, settings, SD card import and photo printing; and hardening for the shop: HTTPS, POPIA retention, nightly backups, log files and a Windows installer that runs the kiosk at boot. See [ROADMAP.md](ROADMAP.md) for what comes next.

## How capture works

1. The Nikon D5300 is tethered over USB to the kiosk PC using **digiCamControl** (free).
2. digiCamControl saves every shot into the kiosk **hot folder**. Set the camera to JPEG Fine or RAW+JPEG. Only JPEGs are imported; RAW files are left in place.
3. The kiosk waits until each file has finished writing, checks it is a real JPEG, stores the original, and makes a preview and a thumbnail.
4. New photos join the **active session**. Staff start a session for each client before the shoot. Photos taken with no active session are kept as "unassigned" and can be moved into a session later.

## Requirements

- Dedicated PC: Windows 11 Pro, Core i5 or Ryzen 5, 16 GB RAM, 512 GB NVMe SSD, wired gigabit Ethernet, USB 3.
- Node.js LTS 22.16 or newer (24 LTS recommended).

## Setup

For the shop PC use the Windows installer: see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). For development:

```bash
npm install
copy config\kiosk.config.example.json config\kiosk.config.json   # then edit paths
npm start
```

Open `http://127.0.0.1:8080` for the client screen and `http://127.0.0.1:8080/admin` for staff.

### First admin

On first start there are no staff accounts. Open `/admin` **on the kiosk PC itself** and create the first admin with a name and PIN. This step is refused from any other device on the network. The admin can then add staff from the Staff tab.

To let a tablet on the shop Wi-Fi reach the kiosk, set `server.host` to `0.0.0.0` and allow the port in Windows Firewall for the private network only.

## Configuration

| Key | Default | Purpose |
| --- | --- | --- |
| `server.host` / `server.port` | `127.0.0.1` / `8080` | Where the kiosk listens |
| `paths.hotFolder` | `./data/hotfolder` | Folder digiCamControl saves into |
| `paths.dataDir` | `./data` | Database and photo library |
| `ingest.stableChecks` / `ingest.stableIntervalMs` | `3` / `500` | How long a file must stay unchanged before import |
| `ingest.maxFileBytes` | 100 MB | Larger files are quarantined |
| `images.previewLongEdge` / `images.thumbLongEdge` | `1600` / `400` | Preview and thumbnail sizes |
| `shop.name` / `shop.timeZone` | `Instant Print` / `Africa/Johannesburg` | Shown on tickets |
| `shop.pickupOpen` / `shop.pickupClose` / `shop.pickupDays` | `08:00` / `17:00` / `7` | Pickup slots offered at checkout |
| `render.standardDpi` / `render.largeFormatDpi` | `300` / `150` | Resolution of print files |
| `export.sharePath` | empty | Network share for order zips, e.g. `\\SERVER\Orders`. Empty keeps zips in `dataDir/outbox` |
| `sai.hotFolder` | empty | SAi hot folder for large-format files |
| `ticketPrinter.enabled` / `host` / `port` / `copies` | `false` / empty / `9100` / `1` | Direct ticket printing to the C558 |
| `photoPrinter.enabled` / `host` / `port` | `false` / empty / `9100` | Send standard prints to the C558 from the order screen |
| `server.tls.pfxFile` or `certFile` + `keyFile` | empty | Serve over HTTPS. Passphrase in `KIOSK_TLS_PASSPHRASE`. The staff cookie gets `Secure` |
| `retention.customerDays` / `photoDays` | `90` / `30` | POPIA: remove customer details from orders, delete photos |
| `backup.dir` / `keep` / `hour` | `dataDir/backups` / `14` / `2` | Nightly database backup |
| `logging.keepDays` | `14` | Daily log files in `dataDir/logs` |

Shop, pickup, render, share, SAi, printer, retention and backup settings can also be changed in Admin > Settings. Those changes are stored in the database and override the config file. Paths for the database and photo library can only be set in the config file.

The Windows account running the kiosk needs write access to the network share and the SAi hot folder. For direct printing, enable PDF direct print on the C558.

Environment variables: `KIOSK_CONFIG`, `KIOSK_HOST`, `KIOSK_PORT`, `KIOSK_TLS_PASSPHRASE`, and optionally `KIOSK_STAFF_TOKEN` (an admin bearer token for automation only; leave empty if unused).

## Catalog and prices

On first start the kiosk creates the catalog from the EMK Links Size & Price Guide (December 2026), see `src/db/seed.js`. Sizes and materials that are not on the price board are created hidden and without prices. The jumbo price is still a placeholder. All prices are ZAR. The catalog is only created on an empty database, so later price changes are made in the admin screen. Admins edit sizes, materials, prices and the VAT rate in Admin > Prices; changes show on the client screen straight away.

- **VAT.** Admin > Prices > "Prices are entered" says whether stored prices exclude or include VAT. New installs start on "excluding VAT" (the EMK Links board). Databases from before 1.2.0 stay on "including VAT". The client screen, quotes, orders and tickets always show the VAT-inclusive price, as South African consumer law requires.
- **Custom sizes.** A material with a rate per m² can be ordered at any size within its limits (default 130 x 300 cm, set for the HP Latex 110). Glass print is sold this way only, at R12,500/m² ex VAT. Price = rate x area, rounded up to the next rand, but never less than the minimum charge or the cheapest fixed size on that material that the custom size fits inside.
- **Frames and extras.** One frame and any number of extras per print, each charged per item, per metre of frame (the print's perimeter) or per m² of the print. Extras can require a frame (for example glass). Frame tiers Lime to Red are seeded per metre; glass per m².
- The same price rules run on the client screen and the server (`public/js/price-rules.js`); only the server's quote is trusted.

## API

Client screen, no login. Only photos from the active session are visible.

- `GET /api/gallery`, `GET /api/events` (live updates)
- `GET /media/thumbs/:id`, `GET /media/previews/:id`, both accept `?filter=bw|sepia|warm|cool|vivid`
- `GET /api/catalog`: sizes, materials, prices, filters, VAT rate
- `POST /api/quote` with `{ "items": [{ "photoId", "productId" or "custom": { "widthMm", "heightMm" }, "substrateId", "frameId"?, "extraIds"?: [], "quantity", "filter", "fit" }] }`
- `POST /api/orders` with `{ "requestId", "customer": { "name", "phone", "pickupAt" }, "items": [...] }`

Staff auth:

- `GET /api/staff/setup`, `POST /api/staff/setup` with `{ "name", "pin" }` (first admin, loopback only)
- `POST /api/staff/login` with `{ "name", "pin" }` sets the `kiosk_staff` cookie; `POST /api/staff/logout`

Every staff and admin call needs the session cookie. Calls that change data also need the header `X-Kiosk-Request: 1`.

Staff:

- `GET /api/staff/me`
- `GET /api/staff/sessions`, `POST /api/staff/sessions` with `{ "label" }`, `POST /api/staff/sessions/:id/close`
- `GET /api/staff/sessions/:id/photos` (use `unassigned` for loose photos), `POST /api/staff/photos/:id/assign` with `{ "sessionId" }`
- `POST /api/staff/import?name=IMG_0001.JPG` with a raw `image/jpeg` body (SD card import)
- `GET /api/staff/orders?q=&status=`, `GET /api/staff/orders/:id`, `GET /api/staff/orders/:id/ticket.pdf`
- `POST /api/staff/orders/:id/status` with `{ "status" }`, `/retry-export`, `/print-ticket`, `/print-prints`

Admin:

- `GET /api/admin/settings`, `PUT /api/admin/settings`, `POST /api/admin/settings/test-folder`
- `GET /api/admin/catalog`, `POST`/`PUT /api/admin/products[/:id]`, `POST`/`PUT /api/admin/substrates[/:id]`
- `PUT /api/admin/prices` with `{ "productId", "substrateId", "priceCents" }` (`null` removes the price), `PUT /api/admin/vat` with `{ "vatRatePercent"?, "pricesIncludeVat"? }`
- `PUT /api/admin/rates` with `{ "substrateId", "perSqmCents" (null switches custom sizes off), "minCents", "maxShortMm", "maxLongMm" }`
- `POST /api/admin/addons` with `{ "kind": "frame"|"extra", "code", "name", "unit": "item"|"metre"|"sqm", "priceCents", "needsFrame"? }`, `PUT /api/admin/addons/:id`
- `GET /api/admin/users`, `POST /api/admin/users`, `PUT /api/admin/users/:id`, `PUT /api/admin/users/:id/pin`
- `GET /api/admin/system` (version, disk, backups, retention), `POST /api/admin/backup`, `POST /api/admin/retention/run`

## Order output

Each order produces `<order>.zip` on the network share containing `prints/`, `large-format/`, `<order>_ticket.pdf` and `<order>_order.txt`. The zip is written as `.part`, renamed when complete and checked against the original. If the share is unreachable the order is kept, marked as failed, and staff can retry.

## Privacy and backups

Customer names and phone numbers are removed from orders after `retention.customerDays`, and photos are deleted after `retention.photoDays` unless an uncollected order still needs them. The database is backed up every night. Order zips on the network share are outside the kiosk's control and need the same clean-up by the shop. Details in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Styling

The client screen uses CSS custom properties in `public/styles.css` (`--kiosk-bg`, `--kiosk-accent`, and others) and the admin screen in `public/admin/admin.css`. Override them to match the studio brand.

## Tests

```bash
npm test
```

## Support

Codexist Labs, support@codexist.co.za
