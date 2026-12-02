"""JSON settings store for Decky Fingerprint Unlock (stdlib-only)."""

from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any

DEFAULT_SETTINGS: dict[str, Any] = {
    "enabled": False,
    "language": "auto",
    "use_inhibit": True,
    "verify_all_fingers": True,
    "thermal_guard": True,
}


def normalize_settings(raw: dict[str, Any] | None) -> dict[str, Any]:
    """Validate and fill defaults for plugin settings."""
    out = copy.deepcopy(DEFAULT_SETTINGS)
    if not isinstance(raw, dict):
        return out

    if isinstance(raw.get("enabled"), bool):
        out["enabled"] = raw["enabled"]
    lang = raw.get("language")
    if lang in ("auto", "pl", "en"):
        out["language"] = lang
    if isinstance(raw.get("use_inhibit"), bool):
        out["use_inhibit"] = raw["use_inhibit"]
    if isinstance(raw.get("verify_all_fingers"), bool):
        out["verify_all_fingers"] = raw["verify_all_fingers"]
    if isinstance(raw.get("thermal_guard"), bool):
        out["thermal_guard"] = raw["thermal_guard"]
    return out


class SettingsStore:
    """Persist settings under DECKY_PLUGIN_SETTINGS_DIR/settings.json."""

    def __init__(self, settings_dir: str | Path) -> None:
        self.dir = Path(settings_dir)
        self.path = self.dir / "settings.json"
        self._data = self._load()

    def _load(self) -> dict[str, Any]:
        if self.path.is_file():
            try:
                raw = json.loads(self.path.read_text(encoding="utf-8"))
                return normalize_settings(raw)
            except (OSError, json.JSONDecodeError):
                pass
        return copy.deepcopy(DEFAULT_SETTINGS)

    def get(self) -> dict[str, Any]:
        return copy.deepcopy(self._data)

    def update(self, patch: dict[str, Any]) -> dict[str, Any]:
        merged = self.get()
        if isinstance(patch, dict):
            merged.update(patch)
        self._data = normalize_settings(merged)
        self.save()
        return self.get()

    def save(self) -> None:
        self.dir.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self._data, indent=2) + "\n", encoding="utf-8")
        tmp.replace(self.path)
