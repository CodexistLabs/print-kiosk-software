# Changelog

All notable changes to this project are documented here. Versions follow semantic versioning.

## [0.2.0] - 2026-12-12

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
