"""Distribution, binary, library, and PAM detection for SteamOS, CachyOS, and Bazzite."""

from __future__ import annotations

import os
import shutil
from pathlib import Path
from typing import Any

PAM_MODULE_CANDIDATES = (
    "/usr/lib/security/pam_fprintd.so",
    "/usr/lib64/security/pam_fprintd.so",
    "/lib/security/pam_fprintd.so",
    "/lib64/security/pam_fprintd.so",
)

LIBFPRINT_CANDIDATES = (
    "/usr/lib/libfprint-2.so.2",
    "/usr/lib64/libfprint-2.so.2",
    "/usr/local/lib/libfprint-2.so.2",
    "/usr/local/lib64/libfprint-2.so.2",
)

FPRINTD_DAEMON_CANDIDATES = (
    "/usr/lib/fprintd",
    "/usr/libexec/fprintd",
    "/usr/lib64/fprintd",
    "/usr/bin/fprintd",
)


def parse_os_release(text: str) -> dict[str, str]:
    """Parse /etc/os-release key=value pairs."""
    data: dict[str, str] = {}
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ('"', "'"):
            value = value[1:-1]
        data[key.strip()] = value
    return data


def detect_distro(os_release_path: str | Path = "/etc/os-release") -> dict[str, Any]:
    """Detect Linux distribution (SteamOS, CachyOS, Bazzite, or generic)."""
    path = Path(os_release_path)
    raw: dict[str, str] = {}
    if path.is_file():
        try:
            raw = parse_os_release(path.read_text(encoding="utf-8", errors="replace"))
        except OSError:
            raw = {}

    distro_id = raw.get("ID", "unknown").lower()
    id_like = raw.get("ID_LIKE", "").lower().split()
    variant_id = raw.get("VARIANT_ID", "").lower()
    pretty_name = raw.get("PRETTY_NAME") or raw.get("NAME") or "Linux"

    is_steamos = distro_id == "steamos" or "steamos" in pretty_name.lower()
    is_cachyos = distro_id == "cachyos" or "cachyos" in pretty_name.lower()
    is_bazzite = distro_id == "bazzite" or "bazzite" in pretty_name.lower()

    if is_steamos:
        family = "steamos"
    elif is_cachyos:
        family = "cachyos"
    elif is_bazzite:
        family = "bazzite"
    elif "arch" in id_like or distro_id == "arch":
        family = "arch"
    elif "fedora" in id_like or distro_id == "fedora":
        family = "fedora"
    else:
        family = distro_id or "unknown"

    return {
        "id": distro_id,
        "variant_id": variant_id,
        "family": family,
        "pretty_name": pretty_name,
        "is_steamos": is_steamos,
        "is_cachyos": is_cachyos,
        "is_bazzite": is_bazzite,
    }


def find_existing_paths(candidates: tuple[str, ...] | list[str], root: str | Path = "/") -> list[str]:
    """Return candidate paths that exist on disk (optionally under a test root)."""
    base = Path(root)
    found: list[str] = []
    for candidate in candidates:
        rel = candidate.lstrip("/")
        target = base / rel
        if target.exists():
            found.append(candidate)
    return found


def _pam_has_fprintd(path: Path) -> bool:
    """Return True if a PAM file has an active (non-commented) pam_fprintd.so line."""
    try:
        for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
            stripped = line.strip()
            if not stripped or stripped.startswith("#"):
                continue
            if "pam_fprintd.so" in stripped:
                return True
    except OSError:
        return False
    return False


def _inspect_pam_service(
    name: str,
    candidates: tuple[str, ...],
    root: str | Path = "/",
) -> dict[str, Any]:
    """Inspect a PAM service file across /etc/pam.d and /usr/lib{,64}/pam.d."""
    base = Path(root)
    existing: list[str] = []
    configured_in: list[str] = []
    for candidate in candidates:
        target = base / candidate.lstrip("/")
        if target.is_file():
            existing.append(candidate)
            if _pam_has_fprintd(target):
                configured_in.append(candidate)

    # /etc/pam.d/* overrides /usr/lib*/pam.d/* on Linux-PAM
    etc_candidates = [c for c in existing if c.startswith("/etc/pam.d/")]
    active_file = etc_candidates[0] if etc_candidates else (existing[0] if existing else None)
    enabled = (
        any(c in configured_in for c in etc_candidates)
        if etc_candidates
        else bool(configured_in)
    )
    return {
        "service": name,
        "exists": bool(existing),
        "enabled": enabled,
        "active_file": active_file,
        "files": existing,
        "has_etc_override": bool(etc_candidates),
    }


def detect_pam_status(root: str | Path = "/") -> dict[str, dict[str, Any]]:
    """Check PAM configuration for sudo, polkit-1, kde-fingerprint, and system-auth."""
    services = {
        "sudo": (
            "/etc/pam.d/sudo",
            "/usr/lib/pam.d/sudo",
            "/usr/lib64/pam.d/sudo",
        ),
        "polkit": (
            "/etc/pam.d/polkit-1",
            "/usr/lib/pam.d/polkit-1",
            "/usr/lib64/pam.d/polkit-1",
        ),
        "kde_fingerprint": (
            "/etc/pam.d/kde-fingerprint",
            "/usr/lib/pam.d/kde-fingerprint",
            "/usr/lib64/pam.d/kde-fingerprint",
        ),
        "system_auth": (
            "/etc/pam.d/system-auth",
            "/etc/pam.d/fingerprint-auth",
            "/usr/lib/pam.d/system-auth",
        ),
    }
    return {
        key: _inspect_pam_service(key, candidates, root=root)
        for key, candidates in services.items()
    }


def detect_environment(
    os_release_path: str | Path = "/etc/os-release",
    root: str | Path = "/",
    which_fn: Any = None,
) -> dict[str, Any]:
    """Collect full OS, binary, library, and PAM diagnostics."""
    which = which_fn or shutil.which
    verify_bin = which("fprintd-verify")
    list_bin = which("fprintd-list")
    enroll_bin = which("fprintd-enroll")
    inhibit_bin = which("systemd-inhibit")

    daemons = find_existing_paths(FPRINTD_DAEMON_CANDIDATES, root=root)
    pam_modules = find_existing_paths(PAM_MODULE_CANDIDATES, root=root)
    libfprint_libs = find_existing_paths(LIBFPRINT_CANDIDATES, root=root)
    pam = detect_pam_status(root=root)

    return {
        "distro": detect_distro(os_release_path),
        "binaries": {
            "fprintd_verify": verify_bin,
            "fprintd_list": list_bin,
            "fprintd_enroll": enroll_bin,
            "fprintd_daemon": daemons[0] if daemons else None,
            "systemd_inhibit": inhibit_bin,
        },
        "libraries": {
            "pam_fprintd": pam_modules,
            "libfprint": libfprint_libs,
        },
        "pam": pam,
        "has_fprintd_verify": verify_bin is not None,
        "has_fprintd_list": list_bin is not None,
        "has_inhibit": inhibit_bin is not None,
        "has_pam_fprintd": bool(pam_modules),
        "has_libfprint": bool(libfprint_libs),
    }


def target_user(env: dict[str, str] | None = None) -> str:
    """Resolve the Decky/Steam user whose enrolled prints are verified."""
    source = os.environ if env is None else env
    user = source.get("DECKY_USER", "").strip()
    if user:
        return user
    home = source.get("DECKY_USER_HOME", "").rstrip("/")
    return os.path.basename(home) or "deck"
