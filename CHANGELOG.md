# Changelog

All notable changes to this project are documented here. Versions follow semantic versioning.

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

 - 2026-12-12

### Added
- Catalog tables for print sizes, substrates and a VAT-inclusive ZAR price matrix, with placeholder data (jumbo to A3 on photo paper; A2 to 100 x 150 cm on photo paper, canvas, glass, metal, textured wallpaper and vinyl).
- Server-side pricing service: validates every line, checks the photo belongs to the active session, totals in cents and splits out 15% VAT.
- Low-resolution warning when a photo would print below 150 DPI.
- Six filters (original, black and white, sepia, warm, cool, vivid) rendered with sharp; filtered previews are cached on disk so the screen shows exactly what will print.
- `GET /api/catalog` and `POST /api/quote`; `?filter=` on preview and thumbnail URLs.
- Touch client screen: photo editor with print-shaped preview, filter strip, prints and large format tabs, material and size pickers with prices, fill or white-border fit, quantity stepper, basket with live total incl. VAT. Basket survives a refresh and resets for each new session. Portrait layout for tablets.

 - 2026-12-12

### Added
- Project foundation: Node LTS, ES modules, built-in `node:sqlite` with migrations, config file plus environment overrides.
- Hot folder ingest: watches the folder, waits for files to finish writing, rescans every 30 seconds as a fallback.
- JPEG import with magic-byte check, size and pixel limits, SHA-256 duplicate detection, quarantine for bad files.
- Preview and thumbnail generation with `sharp`, EXIF rotation applied.
- Capture sessions: one active session at a time, daily session codes (`S20261212-001`), unassigned photo handling.
- HTTP server with security headers, staff bearer token, live updates over Server-Sent Events.
- Placeholder client screen showing the active session's photos live.
- Test suite with `node:test`.
