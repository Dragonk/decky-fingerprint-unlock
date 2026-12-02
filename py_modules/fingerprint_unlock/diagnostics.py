"""Diagnostic summary and actionable hints for SteamOS, CachyOS, and Bazzite."""

from __future__ import annotations

from typing import Any


def build_hints(status: dict[str, Any]) -> list[dict[str, str]]:
    """Return structured, distro-aware diagnostic hints (keys for i18n)."""
    hints: list[dict[str, str]] = []
    distro = status.get("distro") or {}
    sensors = status.get("sensors") or []
    pam = status.get("pam") or {}
    enrolled = int(status.get("enrolled") or 0)

    if not sensors:
        hints.append({"code": "no_usb_sensor", "severity": "warning"})
    elif any(s.get("is_ft9769") for s in sensors):
        hints.append({"code": "ft9769_detected", "severity": "info"})

    if not status.get("has_fprintd_verify") or not status.get("has_libfprint"):
        if distro.get("is_steamos"):
            hints.append({"code": "missing_fprintd_steamos", "severity": "error"})
        elif distro.get("is_cachyos"):
            hints.append({"code": "missing_fprintd_cachyos", "severity": "error"})
        elif distro.get("is_bazzite"):
            hints.append({"code": "missing_fprintd_bazzite", "severity": "error"})
        else:
            hints.append({"code": "missing_fprintd_generic", "severity": "error"})

    if not status.get("has_pam_fprintd"):
        hints.append({"code": "missing_pam_module", "severity": "warning"})
    else:
        sudo_pam = pam.get("sudo") or {}
        polkit_pam = pam.get("polkit") or {}
        if sudo_pam.get("exists") and not sudo_pam.get("enabled"):
            hints.append({"code": "pam_sudo_missing", "severity": "info"})
        if polkit_pam.get("exists") and not polkit_pam.get("enabled"):
            hints.append({"code": "pam_polkit_missing", "severity": "info"})

    if status.get("has_fprintd_verify") and enrolled == 0:
        hints.append({"code": "no_enrolled_prints", "severity": "warning"})

    return hints


def format_diagnostics_report(status: dict[str, Any]) -> str:
    """Format a plain-text diagnostic report suitable for sharing or troubleshooting."""
    distro = status.get("distro") or {}
    bins = status.get("binaries") or {}
    libs = status.get("libraries") or {}
    pam = status.get("pam") or {}
    sensors = status.get("sensors") or []
    prints = status.get("prints") or []
    budget = status.get("budget") or {}

    lines = [
        "=== Decky Fingerprint Unlock Diagnostics ===",
        f"User: {status.get('user', '?')}",
        f"Distro: {distro.get('pretty_name', '?')} (family={distro.get('family', '?')}, id={distro.get('id', '?')})",
        "",
        "-- USB Sensors --",
    ]
    if sensors:
        for s in sensors:
            lines.append(
                f"  - {s.get('vid_pid')} | {s.get('vendor')} {s.get('model')} "
                f"(driver={s.get('driver')}, product={s.get('product') or '-'})"
            )
    else:
        lines.append("  - None detected in /sys/bus/usb/devices")

    lines.extend([
        "",
        "-- Binaries & Libraries --",
        f"  fprintd-verify:  {bins.get('fprintd_verify') or 'MISSING'}",
        f"  fprintd-list:    {bins.get('fprintd_list') or 'MISSING'}",
        f"  fprintd-enroll:  {bins.get('fprintd_enroll') or 'MISSING'}",
        f"  fprintd daemon:  {bins.get('fprintd_daemon') or 'MISSING'}",
        f"  systemd-inhibit: {bins.get('systemd_inhibit') or 'MISSING'}",
        f"  pam_fprintd.so:  {', '.join(libs.get('pam_fprintd') or []) or 'MISSING'}",
        f"  libfprint-2.so:  {', '.join(libs.get('libfprint') or []) or 'MISSING'}",
        "",
        "-- PAM Services --",
    ])
    for key in ("sudo", "polkit", "kde_fingerprint", "system_auth"):
        svc = pam.get(key) or {}
        state = "enabled" if svc.get("enabled") else ("present (no pam_fprintd)" if svc.get("exists") else "not found")
        lines.append(f"  {key:16s}: {state} ({svc.get('active_file') or '-'})")

    lines.extend([
        "",
        "-- Enrolled Prints --",
        f"  Count: {status.get('enrolled', 0)}",
        f"  Slots: {', '.join(prints) if prints else 'none'}",
    ])
    if status.get("list_problem"):
        lines.append(f"  Problem: {status['list_problem']}")
    if budget:
        lines.extend([
            "",
            "-- Thermal Budget --",
            f"  arm_s={budget.get('arm_s')}s, cool_s={budget.get('cool_s')}s, ratio={budget.get('ratio')}",
        ])
    return "\n".join(lines)
