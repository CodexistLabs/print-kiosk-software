# Instant Print Kiosk

In-studio photo print kiosk by Codexist Labs. Runs on a dedicated Windows PC in the studio. Photos taken during a shoot appear on the client screen (tablet or touch monitor) right away, the client picks prints and sizes, sees the price, and staff take payment at the counter.

## Status

Version 0.2.0 covers chunks 1 and 2: capture sessions and hot folder ingest, plus the client gallery with filters, print sizes, large format materials and live pricing. See [ROADMAP.md](ROADMAP.md) for what comes next.

## How capture works

1. The Nikon D5300 is tethered over USB to the kiosk PC using **digiCamControl** (free).
2. digiCamControl saves every shot into the kiosk **hot folder**. Set the camera to JPEG Fine or RAW+JPEG. Only JPEGs are imported; RAW files are left in place.
3. The kiosk waits until each file has finished writing, checks it is a real JPEG, stores the original, and makes a preview and a thumbnail.
4. New photos join the **active session**. Staff start a session for each client before the shoot. Photos taken with no active session are kept as "unassigned" and can be moved into a session later.

## Requirements

- Dedicated PC: Windows 11 Pro, Core i5 or Ryzen 5, 16 GB RAM, 512 GB NVMe SSD, wired gigabit Ethernet, USB 3.
- Node.js LTS 22.13 or newer (24 LTS recommended).

## Setup

```bash
npm install
copy config\kiosk.config.example.json config\kiosk.config.json   # then edit paths
copy .env.example .env                                           # then set KIOSK_STAFF_TOKEN
npm start
```

Open `http://127.0.0.1:8080` for the client screen.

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

Environment variables: `KIOSK_STAFF_TOKEN` (required for staff API), `KIOSK_CONFIG`, `KIOSK_HOST`, `KIOSK_PORT`.

## Catalog and prices

On first start the kiosk creates a placeholder catalog with example prices. All prices are ZAR, VAT inclusive (15%). Staff will edit them in the admin screen (chunk 4); until then they live in the `products`, `substrates` and `prices` tables.

## API

Client screen, no login. Only photos from the active session are visible.

- `GET /api/gallery`, `GET /api/events` (live updates)
- `GET /media/thumbs/:id`, `GET /media/previews/:id`, both accept `?filter=bw|sepia|warm|cool|vivid`
- `GET /api/catalog`: sizes, materials, prices, filters, VAT rate
- `POST /api/quote` with `{ "items": [{ "photoId", "productId", "substrateId", "quantity", "filter", "fit" }] }`

Staff, `Authorization: Bearer <KIOSK_STAFF_TOKEN>`:

- `GET /api/staff/sessions`
- `POST /api/staff/sessions` with `{ "label": "Smith family" }`
- `POST /api/staff/sessions/:id/close`
- `GET /api/staff/sessions/:id/photos` (use `unassigned` as the id for loose photos)
- `POST /api/staff/photos/:id/assign` with `{ "sessionId": 3 }`

## Styling

The client screen uses CSS custom properties in `public/styles.css` (`--kiosk-bg`, `--kiosk-accent`, and others). Override them to match the studio brand.

## Tests

```bash
npm test
```

## Support

Codexist Labs, support@codexist.co.za
