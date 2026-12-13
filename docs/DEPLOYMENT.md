# Deploying the kiosk

This is the checklist for setting up the dedicated kiosk PC at a shop. Allow about half a day.

## 1. The PC

- Windows 11 Pro, Core i5 or Ryzen 5, 16 GB RAM, 512 GB NVMe SSD, wired gigabit Ethernet, USB 3.
- Plug it into the UPS. Set Power & battery > Screen and sleep to **Never** for sleep while plugged in.
- Set the shop network to **Private** (Settings > Network & internet > Ethernet > Network profile type).
- Give the PC a fixed IP address (a DHCP reservation on the router is easiest) so the tablet always finds it.
- Windows Update: set active hours to cover shop hours so it never restarts mid-shoot.

## 2. Accounts

Create two Windows accounts:

| Account | Type | Purpose |
| --- | --- | --- |
| `kiosk-svc` | Standard user, with a password | Runs the kiosk server. Give it write access to the network share, the SAi hot folder and the backup folder. |
| `kiosk-screen` | Standard user | Only if a touch monitor on this PC is the client screen. Locked to Edge with Assigned Access. |

Use your own administrator account for the install.

## 3. Software

1. Install **Node.js 24 LTS** from nodejs.org (default options).
2. Install **digiCamControl** and set its download folder to `C:\Kiosk\HotFolder`. Set the D5300 to JPEG Fine.
3. Copy the kiosk folder to `C:\Program Files\InstantPrintKiosk` (or any folder administrators own).
4. Open PowerShell **as administrator** in that folder and run:

   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\windows\install.ps1
   ```

   Enter the `kiosk-svc` account when asked. The script:
   - installs dependencies (`npm ci`), creates `C:\Kiosk\HotFolder`, `data`, `tls` and `backups`
   - makes a private root certificate and an HTTPS certificate for this PC's name and IP addresses
   - writes `config\kiosk.config.json` and `.env` (certificate passphrase), readable only by admins and `kiosk-svc`
   - opens port 8443 for **private** networks only
   - registers the **Instant Print Kiosk** scheduled task: starts at boot, restarts after a crash, and a watchdog restarts it every 5 minutes if it stopped

   Re-running the script is safe. It keeps the existing config and certificate.

5. On this PC open `https://localhost:8443/admin` and create the first admin. This only works on the kiosk PC itself.
6. In Admin > Settings set the network share, SAi hot folder, printers and backup folder, and press **Test** on each folder.
7. In Admin > Prices enter the shop's price list.

## 4. The client screen

### Android tablet (Galaxy Tab)

1. Copy `C:\Kiosk\tls\kiosk-root-ca.cer` to the tablet (USB or email it to yourself).
2. Settings > Security and privacy > More security settings > Install from device storage > **CA certificate**, pick the file.
3. Open Chrome at `https://<PC name or IP>:8443/` and add it to the home screen.
4. Lock the tablet to the kiosk: Settings > Security and privacy > More security settings > **Pin windows**, switch it on, open the kiosk, then pin it from the recent apps screen. Switch on "Ask for PIN before unpinning".
5. Settings > Display > Screen timeout: the longest option, and keep the tablet on its charger.

The Android wrapper app (on the roadmap) will replace steps 3 and 4 with a single locked app.

### Touch monitor on the kiosk PC

For a proper lock-down use **Assigned Access**: Settings > Accounts > Other users > Kiosk > Get started, choose the `kiosk-screen` account, choose **Microsoft Edge**, "As a digital sign or interactive display", and enter `https://localhost:8443/`. Windows then signs that account straight into Edge full screen and blocks everything else.

For a lighter set-up, sign in as the screen user and run `scripts\windows\kiosk-browser.ps1` (not as administrator). Edge then opens full screen at every sign-in.

## 5. Backups and restore

- The database (orders, prices, staff, settings) is backed up every night after 02:00 to the backup folder. 14 are kept. Admin > System shows the last backup and has **Back up now**.
- Point the backup folder at another PC or a NAS so one disk failure cannot take both.
- Photos are not backed up. They are working files that are deleted after the retention period. Finished orders are on the network share.

To restore:

1. Stop the kiosk: `Stop-ScheduledTask -TaskName 'Instant Print Kiosk'`.
2. Copy the backup file over `C:\Kiosk\data\kiosk.sqlite`, and delete `kiosk.sqlite-wal` and `kiosk.sqlite-shm` next to it if they exist.
3. Start it again: `Start-ScheduledTask -TaskName 'Instant Print Kiosk'`.

## 6. Privacy (POPIA)

- After **90 days** (Admin > Settings > Privacy) the customer's name and phone number are removed from the order. The order number, items and totals stay for the books. Local copies of the order zip and ticket are deleted at the same time.
- After **30 days** photos are deleted, unless an order that still needs them has not been collected yet.
- The clean-up runs every 6 hours. Admin > System shows the last run and has **Run privacy clean-up now**.
- **Order zips on the network share are not touched by the kiosk.** They contain the ticket with the customer's name and number. The shop must clean that folder on the same schedule (or point the share at a folder the shop already manages).
- Backups hold customer details for as long as they are kept (14 days by default), which is well inside the 90-day period.
- Log files never contain names or phone numbers, only order numbers and counts. They are kept for 14 days in `C:\Kiosk\data\logs`.

## 7. Updating

1. `Stop-ScheduledTask -TaskName 'Instant Print Kiosk'`
2. Replace the kiosk folder with the new version (keep `config\kiosk.config.json` and `.env`).
3. Run `install.ps1` again (it keeps your config, certificate and data).

Database changes are applied automatically on start-up. Admin > System shows the running version.

## 8. Removing

`scripts\windows\uninstall.ps1` removes the task, firewall rule and certificates and **keeps all data**. Add `-RemoveData` to delete photos, orders and backups permanently. Check with the shop owner before doing that.

## Troubleshooting

| Problem | Check |
| --- | --- |
| Tablet says the connection is not private | The root certificate is not installed on the tablet (step 4), or the PC's IP changed after install. Re-run `install.ps1` after deleting `C:\Kiosk\tls\kiosk.pfx` to make a new certificate. |
| Tablet cannot reach the kiosk at all | Network profile is Public, or the PC IP changed. |
| Orders show "export failed" | Admin > Settings > Test on the network share. The `kiosk-svc` account needs write access. Then Retry on the order. |
| Kiosk not running | Task Scheduler > Instant Print Kiosk > History, and the latest file in `C:\Kiosk\data\logs`. |

Support: Codexist Labs, support@codexist.co.za
