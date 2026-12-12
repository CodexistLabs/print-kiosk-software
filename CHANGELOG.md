# Changelog

All notable changes to this project are documented here. Versions follow semantic versioning.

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
