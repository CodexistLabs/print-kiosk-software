# Roadmap

## Chunk 2: client gallery and pricing (0.2.0) - done
- Touch-first gallery for tablet, full-screen preview, select and favourite.
- Filters: B&W, sepia, warm, cool, vivid (live preview on screen, final render on the server).
- Standard sizes jumbo to A3 with quantities.
- Large-format tab: sizes and substrates (canvas, glass, metal, textured wallpaper, and more).
- Live basket total in ZAR including 15% VAT, driven by a price matrix in the database.

## Chunk 3: checkout, zip and ticket (0.3.0) - done
- Customer name, contact number, ideal pickup time.
- Sequential order numbers.
- Final renders, zip written to temp then moved onto the network share and verified.
- Order ticket PDF (A5) printed on the Konica Minolta C558.
- Large-format jobs dropped into the SAi (HP Latex 110) hot folder.

## Chunk 4: admin (0.4.0) - done
- Staff PIN login replacing the bearer token.
- Price list, products and substrates editor.
- Order list and status (new, printing, ready, collected).
- Settings screen for paths and printers.
- SD card import.
- Send standard prints to the C558 from the order screen (staff release, so the right paper is loaded).

## Chunk 5: hardening and deployment (1.0.0) - done
- Runs at boot from a Windows scheduled task with restart and watchdog, daily log files.
- Kiosk lockdown: Assigned Access or Edge full screen on the PC, screen pinning on the tablet.
- HTTPS on the LAN with a private root certificate.
- Nightly database backups.
- POPIA: retention period and auto-delete for customer details and photos.
- Installer for the dedicated PC.

## 1.1.0: EMK Links price list - done
- Real prices for photo paper and canvas from the shop's price board.

## 1.2.0: VAT basis, custom sizes, frames and extras - done
- Prices entered ex or incl VAT, client always sees incl VAT.
- Custom sizes per m² with limits and a price floor.
- Frames per metre, extras per item/metre/m².

## Next (waiting on the shop)
- Canvas bar depth (25, 35, 50 mm) as a choice, once the shop says which depth the canvas prices include.
- Jumbo price, matt board and stand-off set pricing, wallpaper rate.
- Glass print (R12,500) as a custom-size material once its unit is confirmed.
- Quote-only items (mirrors, boxing, graphic design) shown as "staff will confirm the price".

## Later
- Clean old order zips on the network share on the same POPIA schedule (needs the shop's agreement on the share folder).
- Signed installer package (MSI) instead of the PowerShell script.
- "Ready for collection" SMS or WhatsApp message (needs a provider account).
- QR code on the ticket for quick order lookup.
- Android wrapper app for the tablet (Capacitor or Trusted Web Activity).
- PayGate payment integration.
- Multiple client screens.
