"""fprintd-list / fprintd-verify subprocess helpers and output classification."""

from __future__ import annotations

import os
import re
from typing import Any

VERIFY_TIMEOUT_S = 45
SETTLE_AFTER_KILL_S = 1.5

PRINT_RE = re.compile(r"#\d+:\s*(\S+)")

INHIBIT_ARGS = [
    "systemd-inhibit",
    "--what=handle-power-key",
    "--who=decky-fingerprint-unlock",
    "--why=fingerprint unlock in progress",
    "--mode=block",
]


def child_env(base_env: dict[str, str] | None = None) -> dict[str, str]:
    """Strip PyInstaller's LD_LIBRARY_PATH / LD_PRELOAD before spawning system binaries."""
    env = dict(os.environ if base_env is None else base_env)
    for var in ("LD_LIBRARY_PATH", "LD_PRELOAD"):
        original = env.pop(var + "_ORIG", None)
        if original:
            env[var] = original
        else:
            env.pop(var, None)
    # Force C locale so fprintd output strings remain predictable.
    env["LC_ALL"] = "C"
    env["LANG"] = "C"
    return env


def parse_enrolled_prints(text: str) -> list[str]:
    """Extract enrolled finger slot names from fprintd-list output."""
    return PRINT_RE.findall(text or "")


def classify_verify_output(text: str) -> str:
    """Map fprintd-verify / fprintd-list output onto a closed result set."""
    if not text:
        return "unknown"
    if "verify-match" in text:
        return "match"
    if "verify-no-match" in text:
        return "no-match"
    if "NoEnrolledPrints" in text or "Failed to discover prints" in text or "has no fingers enrolled" in text:
        return "no-prints"
    if "PermissionDenied" in text or "Not Authorized" in text or "AccessDenied" in text:
        return "denied"
    if "verify-unknown-error" in text or "verify-disconnected" in text:
        return "device-error"
    if "No devices available" in text or "Failed to get Fprintd manager" in text:
        return "no-device"
    return "unknown"


def build_verify_argv(
    user: str,
    verify_bin: str = "fprintd-verify",
    verify_all_fingers: bool = True,
    inhibit_bin: str | None = None,
) -> list[str]:
    """Build argv for fprintd-verify, optionally wrapped in systemd-inhibit."""
    cmd = [verify_bin]
    if verify_all_fingers:
        cmd.extend(["-f", "any"])
    cmd.append(user)
    if inhibit_bin:
        return [inhibit_bin, *INHIBIT_ARGS[1:], *cmd]
    return cmd


def is_invalid_finger_flag_error(text: str) -> bool:
    """Detect if an older/custom fprintd-verify rejected `-f any`."""
    lowered = (text or "").lower()
    return ("unknown option" in lowered or "invalid option" in lowered) and "-f" in lowered


def format_finger_name(slot: str, lang: str = "en") -> str:
    """Human-readable finger name for UI/diagnostics."""
    en_map = {
        "left-thumb": "Left thumb",
        "left-index-finger": "Left index finger",
        "left-middle-finger": "Left middle finger",
        "left-ring-finger": "Left ring finger",
        "left-little-finger": "Left little finger",
        "right-thumb": "Right thumb",
        "right-index-finger": "Right index finger",
        "right-middle-finger": "Right middle finger",
        "right-ring-finger": "Right ring finger",
        "right-little-finger": "Right little finger",
    }
    pl_map = {
        "left-thumb": "Lewy kciuk",
        "left-index-finger": "Lewy palec wskazujący",
        "left-middle-finger": "Lewy palec środkowy",
        "left-ring-finger": "Lewy palec serdeczny",
        "left-little-finger": "Lewy mały palec",
        "right-thumb": "Prawy kciuk",
        "right-index-finger": "Prawy palec wskazujący",
        "right-middle-finger": "Prawy palec środkowy",
        "right-ring-finger": "Prawy palec serdeczny",
        "right-little-finger": "Prawy mały palec",
    }
    table: dict[str, Any] = pl_map if lang == "pl" else en_map
    return table.get(slot, slot)
