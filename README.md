# Ally Fingerprint

One repository for the **ASUS ROG Xbox Ally X (RC73XA)** fingerprint reader:
the Decky Loader plugin, the one-shot sensor setup, the diagnostics script and
the systemd guard that keeps everything working across SteamOS updates.

The plugin is a fork of
[FlightDan/FingerprintUnlock-SteamOS](https://github.com/FlightDan/FingerprintUnlock-SteamOS)
(`podothecat/decky-fingerprint-unlock`), extended for the **FocalTech FT9769 ESS
(`2808:a78a`)** power-button sensor and for **Polish + English** UI.

## What is in this repository

| Path | Purpose |
| --- | --- |
| `plugin.json`, `package.json`, `main.py`, `src/`, `py_modules/` | Decky Loader plugin (Gaming Mode unlock + diagnostics). |
| `fingerprint-ft9769-setup.sh` | One-shot setup: `install` (fprintd + detection), `enroll` (fingerprint + PAM + plugin), `plugin`, `status`, `uninstall`. |
| `fingerprint-guard-ft9769.sh` | Update-surviving systemd guard: repairs the stack after SteamOS updates. |
| `fingerprint-diag.sh` | Read-only diagnostics. |
| `SETUP.md` | Full sensor setup, SteamOS quirks and troubleshooting. |

## Install the plugin

Grab `Decky-Fingerprint-Unlock-v*.zip` from the
[latest release](https://github.com/Dragonk/decky-fingerprint-unlock/releases/latest),
then either:

- In Game Mode: Decky Loader → gear icon → **Developer mode** →
  **Install Plugin from URL** with the ZIP link; or
- unpack the ZIP into `~/homebrew/plugins/` and restart Decky Loader.

Open **Ally Fingerprint** in the Quick Access Menu. If the sensor is not set
up yet, the **Setup** section offers **Set up fingerprint**: it installs
fprintd/libfprint, enrolls a finger (touch the power button when asked), adds
the PAM entries and installs the guard. No terminal is needed. Then enable
**Enable fingerprint unlock**.

## Manual sensor setup (optional)

The Decky panel does the same steps without a terminal. The scripts remain for
Desktop Mode/SSH use:

```bash
curl -LO https://raw.githubusercontent.com/Dragonk/decky-fingerprint-unlock/main/fingerprint-ft9769-setup.sh
curl -LO https://raw.githubusercontent.com/Dragonk/decky-fingerprint-unlock/main/fingerprint-guard-ft9769.sh
chmod +x fingerprint-ft9769-setup.sh fingerprint-guard-ft9769.sh

sudo ./fingerprint-ft9769-setup.sh install    # fprintd from SteamOS repos + detection
sudo ./fingerprint-ft9769-setup.sh enroll     # enroll + PAM + install this plugin
sudo ./fingerprint-guard-ft9769.sh install    # guard: 2 min after boot, then every 6 h
```

The setup script installs **Ally Fingerprint** from this repository's latest
release, not the upstream plugin. See [`SETUP.md`](SETUP.md) for the SteamOS
specifics (pacman keyring, `/usr/lib64/security`, the polkit PAM override, and
what survives an update).

## Features

- **Safe lock-screen unlock**: watches Steam's `securitystore` and runs
  `fprintd-verify` while the lock screen is active. PIN entry always stays
  available as a fallback.
- **Multi-distro support**: SteamOS, CachyOS Handheld and Bazzite, with
  detection of `fprintd`, `libfprint`, `pam_fprintd.so`, `polkit-1`,
  `kde-fingerprint` and `system-auth`.
- **FT9769 (`2808:a78a`) and multi-sensor diagnostics**: native sysfs USB
  detection, enrolled finger slots, thermal budget tracking and distro-aware
  hints.
- **Power-button inhibit**: `systemd-inhibit --what=handle-power-key` so a scan
  does not suspend the handheld.
- **Bilingual UI (English + Polski)**: automatic Steam language detection plus a
  manual language selector. The Decky menu name is a single string by design;
  the plugin title and every panel string follow the selected language.
- **Zero external Python dependencies**: pure Python stdlib backend.

## Development & build

```bash
pnpm install
npx tsc --noEmit
pnpm build
pnpm test
python3 -m unittest discover -s tests -v
python3 scripts/package.py
```

The packaged archive is written to `out/Decky-Fingerprint-Unlock-v<version>.zip`.

## Credits

- [FlightDan/FingerprintUnlock-SteamOS](https://github.com/FlightDan/FingerprintUnlock-SteamOS)
  and `podothecat/decky-fingerprint-unlock` for the original plugin.
- The libfprint `focaltech_moc` driver and its maintainers.
- Hardware and SteamOS insights from the `rog-xbox-ally-x-steamos` project.
