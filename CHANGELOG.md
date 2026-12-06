# Changelog

## 0.1.3 - 2026-12-06

- Consolidate the fingerprint plugin, setup script, diagnostics and guard into
  the single `Dragonk/decky-fingerprint-unlock` repository.
- Rename the plugin to **Ally Fingerprint** (folder and Decky menu name) and
  migrate settings from `Fingerprint Unlock` / `decky-fingerprint-unlock`.
- The setup script now installs this fork from the repository's latest release
  instead of the upstream FlightDan plugin, and removes the old plugin folder.
- `package.json` now declares this repository, so DeckyHub can verify the
  installed copy and offer updates.

## 0.1.2 - 2026-12-02

- Changed plugin display/folder name in `plugin.json` and `src/index.tsx` from `decky-fingerprint-unlock` to clean `Fingerprint Unlock`.
- Preserved `systemd-inhibit` wrapper on `-f any` fallback in `main.py` and verified default `verify_all_fingers: true` (`fprintd-verify -f any`).

## 0.1.1 - 2026-12-02

- Restored the animated SVG fingerprint icon on the Gaming Mode lock screen (matching `FlightDan/FingerprintUnlock-SteamOS` `bridge/index.js` layout and animations, with safe bottom-center fallback and localized PL/EN status text).

## 0.1.0 - 2026-12-02

- Initial release forked from `FlightDan/FingerprintUnlock-SteamOS` (`podothecat/decky-fingerprint-unlock`) with hardware/OS insights from `Dragonk/rog-xbox-ally-x-steamos/fingerprint-ft9769`.
- Multi-distro support and diagnostics for **SteamOS**, **CachyOS (Handheld Edition)**, and **Bazzite** (`fprintd`, `pam_fprintd.so` in `/usr/lib/security` and `/usr/lib64/security`, `polkit-1`, `kde-fingerprint`, `system-auth`).
- Native USB sysfs detection for **FocalTech FT9769 ESS (`2808:a78a`)** on ASUS ROG Xbox Ally X (RC73XA) as well as FocalTech `2808:a753`, Egis `1c7a:0588`, Synaptics, Goodix, and ELAN fingerprint sensors.
- `fprintd-verify -f any` support (with automatic fallback) and enrolled finger slot listing.
- Pure Python stdlib backend (compatible with Decky Loader v3.3.1).
- Full **English & Polish** UI with automatic Steam client language detection (VDF + SP URL + `navigator.language`) and manual switcher.
