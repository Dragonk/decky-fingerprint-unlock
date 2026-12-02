# Decky Fingerprint Unlock

Decky Loader plugin for unlocking Steam's Gaming Mode lock screen with a fingerprint reader on **SteamOS**, **CachyOS (Handheld Edition)**, and **Bazzite**.

Built upon [FlightDan/FingerprintUnlock-SteamOS](https://github.com/FlightDan/FingerprintUnlock-SteamOS) (`podothecat/decky-fingerprint-unlock`) and [Dragonk/rog-xbox-ally-x-steamos/fingerprint-ft9769](https://github.com/Dragonk/rog-xbox-ally-x-steamos/tree/main/fingerprint-ft9769) for the **FocalTech FT9769 ESS (`2808:a78a`)** power-button sensor on the **ASUS ROG Xbox Ally X (RC73XA)**.

## Features

- **Safe lock-screen unlock**: Watches Steam's `securitystore` and runs `fprintd-verify` while the lock screen is active. PIN entry always stays available as a fallback.
- **Multi-distro support**: Works reliably across **SteamOS**, **CachyOS Handheld**, and **Bazzite** with flexible detection of `fprintd`, `libfprint-2.so.2`, `pam_fprintd.so` (`/usr/lib/security` & `/usr/lib64/security`), `polkit-1`, `kde-fingerprint`, and `system-auth`.
- **FT9769 (`2808:a78a`) & multi-sensor diagnostics**: Native `/sys/bus/usb/devices` detection (no `lsusb` dependency), enrolled finger slot listing, thermal budget tracking, and distro-aware troubleshooting hints.
- **Power-button inhibit**: Uses `systemd-inhibit --what=handle-power-key` so touching a power-button fingerprint reader does not suspend the handheld mid-scan.
- **Bilingual UI (English + Polski)**: Automatic Steam client language detection (VDF + SP URL + `navigator.language`) with a manual language selector.
- **Zero external Python dependencies**: Pure Python stdlib backend compatible with Decky Loader v3.3.1.

## Installation

1. Ensure `fprintd` / `libfprint` is installed and at least one fingerprint is enrolled (`fprintd-enroll`).
   - On **ASUS ROG Xbox Ally X (SteamOS)** with FocalTech FT9769 (`2808:a78a`), see [rog-xbox-ally-x-steamos/fingerprint-ft9769](https://github.com/Dragonk/rog-xbox-ally-x-steamos/tree/main/fingerprint-ft9769) for automated setup + update-surviving systemd guard.
2. In Decky Loader: **Settings (gear icon) → Developer mode → Install Plugin from ZIP / URL**, or unpack the release `.zip` into `~/homebrew/plugins/`.
3. Open **Decky Fingerprint Unlock** in Quick Access Menu, check **Hardware & System** / **Enrolled Fingerprints**, and enable **Enable fingerprint unlock**.

## Development & Build

```bash
pnpm install
npx tsc --noEmit
pnpm build
pnpm test
python3 -m unittest discover -s tests -v
python3 scripts/package.py
```

The packaged archive is written to `out/Decky-Fingerprint-Unlock-v<version>.zip`.
