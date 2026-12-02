"""USB fingerprint sensor detection via /sys/bus/usb/devices (no lsusb required)."""

from __future__ import annotations

from pathlib import Path
from typing import Any

KNOWN_SENSORS: dict[str, dict[str, Any]] = {
    "2808:a78a": {
        "vendor": "FocalTech",
        "model": "FT9769 ESS",
        "driver": "focaltech_moc",
        "note": "ASUS ROG Xbox Ally X (RC73XA)",
        "is_ft9769": True,
    },
    "2808:a753": {
        "vendor": "FocalTech",
        "model": "FT9365 / FT97xx",
        "driver": "focaltech_moc",
        "note": "ASUS ROG Ally",
        "is_ft9769": False,
    },
    "1c7a:0588": {
        "vendor": "Egis / LighTuning",
        "model": "ETU905A80",
        "driver": "egismoc",
        "note": "ASUS ROG Ally / Xbox Ally X (Egis variant)",
        "is_ft9769": False,
    },
}

KNOWN_VENDOR_HINTS: dict[str, dict[str, str]] = {
    "2808": {"vendor": "FocalTech", "driver": "focaltech_moc"},
    "1c7a": {"vendor": "Egis / LighTuning", "driver": "egismoc"},
    "06cb": {"vendor": "Synaptics", "driver": "synaptics / libfprint"},
    "138a": {"vendor": "Validity / Synaptics", "driver": "vfs / libfprint"},
    "27c6": {"vendor": "Goodix", "driver": "goodixmoc"},
    "04f3": {"vendor": "ELAN", "driver": "elan / elanmoc"},
}


def _read_attr(device_dir: Path, name: str) -> str:
    path = device_dir / name
    if not path.is_file():
        return ""
    try:
        return path.read_text(encoding="utf-8", errors="replace").strip()
    except OSError:
        return ""


def detect_usb_sensors(sysfs_usb_root: str | Path = "/sys/bus/usb/devices") -> list[dict[str, Any]]:
    """Scan /sys/bus/usb/devices for known fingerprint reader USB IDs."""
    root = Path(sysfs_usb_root)
    if not root.is_dir():
        return []

    sensors: list[dict[str, Any]] = []
    seen_keys: set[tuple[str, str]] = set()

    for entry in sorted(root.iterdir()):
        if not entry.is_dir():
            continue
        vid = _read_attr(entry, "idVendor").lower()
        pid = _read_attr(entry, "idProduct").lower()
        if not vid or not pid:
            continue

        vid_pid = f"{vid}:{pid}"
        exact = KNOWN_SENSORS.get(vid_pid)
        vendor_hint = KNOWN_VENDOR_HINTS.get(vid)
        if exact is None and vendor_hint is None:
            continue

        manufacturer = _read_attr(entry, "manufacturer")
        product = _read_attr(entry, "product")

        # ELAN (04f3) also makes touchpads/touchscreens; skip obvious non-fingerprint HID devices
        # unless product explicitly mentions fingerprint.
        if vid == "04f3" and exact is None:
            combined = f"{manufacturer} {product}".lower()
            if "finger" not in combined and "fp" not in combined and "biometric" not in combined:
                continue

        dedup_key = (vid_pid, entry.name)
        if dedup_key in seen_keys:
            continue
        seen_keys.add(dedup_key)

        if exact is not None:
            sensors.append(
                {
                    "vid": vid,
                    "pid": pid,
                    "vid_pid": vid_pid,
                    "vendor": exact["vendor"],
                    "model": exact["model"],
                    "driver": exact["driver"],
                    "note": exact["note"],
                    "is_ft9769": exact["is_ft9769"],
                    "manufacturer": manufacturer,
                    "product": product,
                    "sysfs_path": str(entry),
                }
            )
        else:
            sensors.append(
                {
                    "vid": vid,
                    "pid": pid,
                    "vid_pid": vid_pid,
                    "vendor": vendor_hint["vendor"],
                    "model": product or "Unknown Fingerprint Sensor",
                    "driver": vendor_hint["driver"],
                    "note": "",
                    "is_ft9769": False,
                    "manufacturer": manufacturer,
                    "product": product,
                    "sysfs_path": str(entry),
                }
            )

    return sensors
