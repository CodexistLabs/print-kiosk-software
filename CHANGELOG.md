# Changelog

All notable changes to this project are documented here. Versions follow semantic versioning.

## [1.2.0] - 2026-12-14

### Added
- VAT basis setting in Admin > Prices: prices are entered excluding or including VAT. The client screen, quotes, orders and tickets always show the VAT-inclusive price. New installs start on excluding VAT, as the shop says the EMK Links board is ex VAT (still being double-checked). Databases from before 1.2.0 keep including VAT.
- Custom sizes for large format: clients type a width and height in cm for any material with a rate per m². Seeded rates: photo paper R1,500/m², canvas R2,500/m², glass print R12,500/m² (ex VAT), up to 130 x 300 cm.
- Glass print is now on sale, in custom sizes only (the size box opens straight away when a client picks it). The price is never below the material's minimum charge or the cheapest fixed size the custom size fits inside.
- Frames (one per print) priced per metre of the print's perimeter: Lime R1,300, Pink R1,650, Purple R2,000, Blue R2,300, Green R3,000, Red R3,800 per metre (ex VAT).
- Extras per print, priced per item, per metre or per m², optionally only with a frame: clear glass R1,600/m² and art glass R3,500/m² (need a frame). Matt board and stand-off set are created hidden until their pricing is confirmed.
- Admin > Prices: custom size rates and limits per material, frames and extras table (name, charge unit, price, needs frame, on sale) and an add form.
- Order lines keep the frame and extras (`addons`), shown on the ticket, the order summary in the zip and the admin order detail.
- Shared price rules (`public/js/price-rules.js`) so the client estimate and the server quote always agree.

### Changed
- Migration `006_custom_sizes_addons.sql`: `substrate_rates` and `addons` tables, `order_lines.addons` column.
- Quotes accept `custom`, `frameId` and `extraIds` per line.

### Notes
- Frames and extras are also added to databases created before 1.2.0. Those databases stay on "including VAT", so check Admin > Prices after updating.

## [1.1.0] - 2026-12-14

### Changed
- First-run catalog now uses the EMK Links Size & Price Guide (December 2026) instead of placeholder prices. Prices are assumed VAT inclusive.
  - Standard photo prints: A5 R350, A4 R450, A3 R650. Jumbo keeps its placeholder price (R8) until the shop confirms it.
  - Large format photo paper: A2 R750, A1 R900, A0 R1,500, 100 x 150 cm R2,250 (board rate of R1,500 per m2).
  - Canvas, print and stretch: A5 R650, A4 R850, A3 R1,100, A2 R1,300, A1 R2,050, A0 R3,500, 100 x 150 cm R3,750 (board rate of R2,500 per m2).
- New large format sizes A5, A4 and A3 for canvas.
- Sizes and materials that are not on the board (13 x 18, 15 x 20, 20 x 25, 20 x 30, 60 x 90 cm; glass, metal, textured wallpaper, vinyl) are created hidden and without prices, so switching one on never shows a guessed price.
- Start-up log names the price list the catalog was created from.

### Notes
- The catalog is only created on an empty database. An existing install keeps its current prices: enter the new ones in Admin > Prices, or start from a fresh database before go-live.

## [1.0.0] - 2026-12-13

### Added
- HTTPS: `server.tls` (PFX or PEM) with TLS 1.2 minimum; the staff cookie is marked `Secure` when HTTPS is on.
- POPIA retention: customer name and phone removed from orders after 90 days (local zip and ticket copies deleted too), closed session labels cleared, photos deleted after 30 days unless an uncollected order still needs them. Runs every 6 hours; both periods editable in Admin > Settings.
- Nightly database backups with SQLite's online backup API, one per day after a set hour, oldest pruned (keep 14). Backup folder editable and testable in Admin > Settings.
- Admin > System tab: version, uptime, HTTPS status, disk space, counts, last backup, last clean-up, last problem; Back up now and Run privacy clean-up now.
- Daily log files in `data/logs`, one line per entry, kept 14 days. Crashes are logged and the process exits so it is restarted cleanly.
- Windows installer (`scripts/windows/install.ps1`): dependencies, folders with tight permissions, private root CA plus HTTPS certificate for the PC's name and IPs, config and `.env`, firewall rule for private networks only, and a scheduled task that starts at boot, restarts on failure and has a 5-minute watchdog. Plus `uninstall.ps1` (keeps data unless `-RemoveData`) and `kiosk-browser.ps1` (Edge full screen at sign-in).
- `docs/DEPLOYMENT.md`: PC set-up, accounts, install, tablet certificate and screen pinning, Assigned Access, backup restore, POPIA notes, updates, troubleshooting.
- Config: `server.tls`, `retention`, `backup`, `logging`. Env: `KIOSK_TLS_PASSPHRASE`.

### Changed
- Requires Node.js 22.16 or newer (online SQLite backup API).
- Server errors log the path without the query string.
- `.gitignore` also excludes certificates, keys and backups.

## [0.4.0] - 2026-12-12

### Added
- Staff admin screen at `/admin`: Sessions, Orders, Prices, Settings and Staff tabs, touch friendly.
- Staff PIN login (4 to 8 digits, no repeats or sequences), scrypt hashed, 12-hour HttpOnly SameSite=Strict session cookie, lockout for 5 minutes after 5 wrong PINs plus a per-IP throttle.
- Roles: admin (prices, settings, staff) and staff (sessions, orders, printing). The last active admin cannot be removed or demoted.
- First admin setup, allowed only from the kiosk PC itself (loopback).
- Price editor: VAT rate, standard print prices, large-format size by material matrix, add or rename sizes and materials, hide items from the client screen.
- Order list with search (order number, name, phone) and status filter; order detail with thumbnails; status flow new, printing, ready, collected, cancelled.
- Send standard prints to the Konica Minolta C558 from the order screen (staff release), as a PDF at exact print size with one page per copy.
- Settings screen for shop details, pickup hours, print resolution, network share, SAi hot folder, ticket printer and photo printer, with a write test for folders. Changes apply live without a restart.
- SD card import from the admin screen (pick files or a whole folder), with duplicate detection.
- Config: `photoPrinter` section.

### Changed
- Staff API now uses the PIN session cookie plus an `X-Kiosk-Request: 1` header on every change (CSRF protection). `KIOSK_STAFF_TOKEN` is now optional and only for automation.
- Photos from closed sessions are only served to signed-in staff.

### Fixed
- Changelog headings for 0.1.0 and 0.2.0.

## [0.3.0] - 2026-12-12

### Added
- Checkout on the client screen: name, South African contact number, pickup day and 30-minute time slot within opening hours, order confirmation with order number.
- Orders with daily order numbers (`261212-001`), snapshot of every line and price, idempotent submit so a double tap never makes two orders.
- Print-ready renders at exact print size (300 DPI prints, 150 DPI large format), fill or white border, filter applied, DPI written to the file.
- Order zip (prints, large-format files, ticket PDF, order summary) written locally, copied to the network share as `.part`, renamed and verified by SHA-256.
- A5 order ticket PDF (customer copy and shop copy) with order number, details, customer name, contact number and pickup time; optional direct print to the Konica Minolta C558 over port 9100.
- Large-format files copied to the SAi (HP Latex 110) hot folder.
- Staff API: list orders, order detail, ticket PDF, retry a failed export, reprint ticket.
- Exports interrupted by a restart resume on start-up.
- Config: `shop`, `render`, `export.sharePath`, `sai.hotFolder`, `ticketPrinter`.

## [0.2.0] - 2026-12-12

### Added
- Catalog tables for print sizes, substrates and a VAT-inclusive ZAR price matrix, with placeholder data (jumbo to A3 on photo paper; A2 to 100 x 150 cm on photo paper, canvas, glass, metal, textured wallpaper and vinyl).
- Server-side pricing service: validates every line, checks the photo belongs to the active session, totals in cents and splits out 15% VAT.
- Low-resolution warning when a photo would print below 150 DPI.
- Six filters (original, black and white, sepia, warm, cool, vivid) rendered with sharp; filtered previews are cached on disk so the screen shows exactly what will print.
- `GET /api/catalog` and `POST /api/quote`; `?filter=` on preview and thumbnail URLs.
- Touch client screen: photo editor with print-shaped preview, filter strip, prints and large format tabs, material and size pickers with prices, fill or white-border fit, quantity stepper, basket with live total incl. VAT. Basket survives a refresh and resets for each new session. Portrait layout for tablets.

## [0.1.0] - 2026-12-12

### Added
- Project foundation: Node LTS, ES modules, built-in `node:sqlite` with migrations, config file plus environment overrides.
- Hot folder ingest: watches the folder, waits for files to finish writing, rescans every 30 seconds as a fallback.
- JPEG import with magic-byte check, size and pixel limits, SHA-256 duplicate detection, quarantine for bad files.
- Preview and thumbnail generation with `sharp`, EXIF rotation applied.
- Capture sessions: one active session at a time, daily session codes (`S20261212-001`), unassigned photo handling.
- HTTP server with security headers, staff bearer token, live updates over Server-Sent Events.
- Placeholder client screen showing the active session's photos live.
- Test suite with `node:test`.
