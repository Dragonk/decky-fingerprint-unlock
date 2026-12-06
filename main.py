"""Decky Fingerprint Unlock -- Decky Loader backend (Python stdlib only)."""

from __future__ import annotations

import asyncio
import os
import shutil
import sys
from pathlib import Path
from typing import Any

import decky

PLUGIN_ROOT = Path(__file__).resolve().parent
PY_MODULES = PLUGIN_ROOT / "py_modules"
if str(PY_MODULES) not in sys.path:
    sys.path.insert(0, str(PY_MODULES))

from fingerprint_unlock.diagnostics import build_hints, format_diagnostics_report
from fingerprint_unlock.distro import detect_environment, target_user
from fingerprint_unlock.fprintd import (
    SETTLE_AFTER_KILL_S,
    VERIFY_TIMEOUT_S,
    build_verify_argv,
    child_env,
    classify_verify_output,
    is_invalid_finger_flag_error,
    parse_enrolled_prints,
)
from fingerprint_unlock.settings import SettingsStore
from fingerprint_unlock.steam import get_steam_language
from fingerprint_unlock.thermal import MIN_ARM_S, ThermalModel
from fingerprint_unlock.usb import detect_usb_sensors


class Plugin:
    async def _main(self) -> None:
        self._proc: asyncio.subprocess.Process | None = None
        self._user = target_user()
        self._lock = asyncio.Lock()
        self._cancelled = False
        self._thermal = ThermalModel()

        settings_dir = (
            os.environ.get("DECKY_PLUGIN_SETTINGS_DIR")
            or getattr(decky, "DECKY_PLUGIN_SETTINGS_DIR", None)
            or str(PLUGIN_ROOT / "settings")
        )
        settings_path = Path(settings_dir)
        if not (settings_path / "settings.json").exists():
            # Migrate settings from the old plugin names once, so renaming the
            # plugin does not reset the user's preferences.
            for legacy in ("Fingerprint Unlock", "decky-fingerprint-unlock"):
                candidate = settings_path.parent / legacy / "settings.json"
                if candidate.is_file():
                    settings_path.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(candidate, settings_path / "settings.json")
                    break
        self._settings = SettingsStore(settings_dir)

        decky.logger.info("decky-fingerprint-unlock: backend up, user=%r", self._user)
        if os.environ.get("LD_LIBRARY_PATH"):
            decky.logger.info(
                "decky-fingerprint-unlock: stripping inherited LD_LIBRARY_PATH from children"
            )

    async def _unload(self) -> None:
        await self.cancel()
        decky.logger.info("decky-fingerprint-unlock: backend down")

    async def _uninstall(self) -> None:
        pass

    # ---- settings & i18n -------------------------------------------------------

    async def get_settings(self) -> dict[str, Any]:
        return self._settings.get()

    async def update_settings(self, patch: dict[str, Any]) -> dict[str, Any]:
        updated = self._settings.update(patch)
        if not updated.get("enabled"):
            await self.cancel()
        return updated

    async def get_steam_language(self) -> dict[str, str]:
        return {"language": get_steam_language()}

    # ---- thermal budget --------------------------------------------------------

    async def budget(self) -> dict[str, float | int]:
        return self._thermal.budget()

    # ---- diagnostics & status --------------------------------------------------

    async def _collect_status(self) -> dict[str, Any]:
        env_info = detect_environment()
        sensors = detect_usb_sensors()
        list_bin = env_info["binaries"].get("fprintd_list") or "fprintd-list"

        out: dict[str, Any] = {
            "user": self._user,
            "busy": self._proc is not None,
            "sensors": sensors,
            "budget": self._thermal.budget(),
            **env_info,
        }

        if env_info["has_fprintd_list"]:
            listed = await self._run([list_bin, self._user], timeout_s=10)
            out["list_text"] = listed["text"]
            out["prints"] = parse_enrolled_prints(listed["text"])
            out["enrolled"] = len(out["prints"])
            if not out["prints"]:
                out["list_problem"] = classify_verify_output(listed["text"])
        else:
            out["list_text"] = ""
            out["prints"] = []
            out["enrolled"] = 0
            out["list_problem"] = "missing-fprintd"

        out["hints"] = build_hints(out)
        return out

    async def status(self) -> dict[str, Any]:
        return await self._collect_status()

    async def get_diagnostics_text(self) -> dict[str, str]:
        st = await self._collect_status()
        return {"report": format_diagnostics_report(st)}

    # ---- verification ----------------------------------------------------------

    async def verify(self, timeout_s: int = VERIFY_TIMEOUT_S) -> dict[str, Any]:
        """Run one bounded fprintd-verify attempt. Never raises."""
        if self._lock.locked():
            return {"result": "busy", "detail": "another verify is in flight"}

        async with self._lock:
            self._cancelled = False
            cfg = self._settings.get()
            env_info = detect_environment()
            verify_bin = env_info["binaries"].get("fprintd_verify")
            if not verify_bin:
                return {
                    "result": "no-device",
                    "detail": "fprintd-verify not found in PATH",
                    "budget": self._thermal.budget(),
                }

            inhibit_bin = env_info["binaries"].get("systemd_inhibit") if cfg.get("use_inhibit", True) else None
            use_thermal = bool(cfg.get("thermal_guard", True))
            budget = self._thermal.budget()

            if use_thermal:
                window = min(float(timeout_s), float(VERIFY_TIMEOUT_S), float(budget["arm_s"]))
                if window < MIN_ARM_S:
                    decky.logger.info(
                        "decky-fingerprint-unlock: thermal budget %.1fs < %.1fs, cooling %ss",
                        budget["arm_s"],
                        MIN_ARM_S,
                        budget["cool_s"],
                    )
                    return {
                        "result": "too-hot",
                        "budget": budget,
                        "detail": "thermal budget exhausted",
                    }
            else:
                window = min(float(timeout_s), float(VERIFY_TIMEOUT_S))
                if window < 1.0:
                    window = float(VERIFY_TIMEOUT_S)

            verify_all = bool(cfg.get("verify_all_fingers", True))
            bare_argv = build_verify_argv(self._user, verify_bin=verify_bin, verify_all_fingers=verify_all, inhibit_bin=None)
            argv = build_verify_argv(self._user, verify_bin=verify_bin, verify_all_fingers=verify_all, inhibit_bin=inhibit_bin)

            self._thermal.settle(True)
            try:
                run = await self._run(argv, timeout_s=window, track=True)

                if inhibit_bin and not run["timed_out"] and run["text"].startswith("systemd-inhibit:"):
                    decky.logger.warning(
                        "decky-fingerprint-unlock: systemd-inhibit failed, retrying bare: %s",
                        run["text"].strip(),
                    )
                    run = await self._run(bare_argv, timeout_s=window, track=True)

                if verify_all and not run["timed_out"] and is_invalid_finger_flag_error(run["text"]):
                    decky.logger.warning(
                        "decky-fingerprint-unlock: fprintd-verify rejected -f any, retrying without -f"
                    )
                    fallback_argv = build_verify_argv(
                        self._user,
                        verify_bin=verify_bin,
                        verify_all_fingers=False,
                        inhibit_bin=inhibit_bin,
                    )
                    run = await self._run(fallback_argv, timeout_s=window, track=True)
            finally:
                self._thermal.settle(False)

            if self._cancelled:
                result = "cancelled"
            elif run["timed_out"]:
                result = "timeout"
            else:
                result = classify_verify_output(run["text"])

            if result == "match":
                decky.logger.info("decky-fingerprint-unlock: verify -> MATCH for %r", self._user)
            elif result not in ("no-match", "cancelled"):
                decky.logger.info("decky-fingerprint-unlock: verify -> %s: %s", result, run["text"].strip())

            return {
                "result": result,
                "detail": run["text"].strip()[-600:],
                "code": run["code"],
                "budget": self._thermal.budget(),
            }

    async def cancel(self) -> dict[str, bool]:
        """Terminate an in-flight verify subprocess."""
        proc = self._proc
        if proc is None:
            return {"cancelled": False}
        self._cancelled = True
        try:
            proc.terminate()
            try:
                await asyncio.wait_for(proc.wait(), timeout=3)
            except asyncio.TimeoutError:
                proc.kill()
                await proc.wait()
        except ProcessLookupError:
            pass
        await asyncio.sleep(SETTLE_AFTER_KILL_S)
        return {"cancelled": True}

    # ---- subprocess plumbing ---------------------------------------------------

    async def _run(self, argv: list[str], timeout_s: float, track: bool = False) -> dict[str, Any]:
        try:
            proc = await asyncio.create_subprocess_exec(
                *argv,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.STDOUT,
                env=child_env(),
            )
        except (FileNotFoundError, PermissionError, OSError) as exc:
            return {"text": f"{argv[0]}: {exc}", "code": None, "timed_out": False}

        if track:
            self._proc = proc
        timed_out = False
        try:
            out, _ = await asyncio.wait_for(proc.communicate(), timeout=timeout_s)
        except asyncio.TimeoutError:
            timed_out = True
            out = b""
            try:
                proc.terminate()
                try:
                    await asyncio.wait_for(proc.wait(), timeout=3)
                except asyncio.TimeoutError:
                    proc.kill()
                    await proc.wait()
            except ProcessLookupError:
                pass
            await asyncio.sleep(SETTLE_AFTER_KILL_S)
        finally:
            if track:
                self._proc = None

        return {
            "text": out.decode("utf-8", errors="replace"),
            "code": proc.returncode,
            "timed_out": timed_out,
        }
