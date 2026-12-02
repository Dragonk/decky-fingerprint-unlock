"""Unit tests for Decky Fingerprint Unlock Python backend (stdlib unittest)."""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "py_modules"))

from fingerprint_unlock.diagnostics import build_hints, format_diagnostics_report
from fingerprint_unlock.distro import detect_distro, detect_environment, detect_pam_status, target_user
from fingerprint_unlock.fprintd import (
    build_verify_argv,
    child_env,
    classify_verify_output,
    format_finger_name,
    is_invalid_finger_flag_error,
    parse_enrolled_prints,
)
from fingerprint_unlock.settings import DEFAULT_SETTINGS, SettingsStore, normalize_settings
from fingerprint_unlock.steam import get_steam_language
from fingerprint_unlock.thermal import TEMP_COLD_THRESH, ThermalModel
from fingerprint_unlock.usb import detect_usb_sensors


class TestDistroAndPam(unittest.TestCase):
    def test_detect_steamos_cachyos_bazzite(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "os-release"

            p.write_text('ID=steamos\nPRETTY_NAME="SteamOS"\nVARIANT_ID=steamdeck\n', encoding="utf-8")
            d = detect_distro(p)
            self.assertTrue(d["is_steamos"])
            self.assertEqual(d["family"], "steamos")

            p.write_text('ID=cachyos\nID_LIKE=arch\nPRETTY_NAME="CachyOS Linux"\nVARIANT_ID=handheld\n', encoding="utf-8")
            d = detect_distro(p)
            self.assertTrue(d["is_cachyos"])
            self.assertEqual(d["variant_id"], "handheld")

            p.write_text('ID=bazzite\nID_LIKE=fedora\nPRETTY_NAME="Bazzite"\n', encoding="utf-8")
            d = detect_distro(p)
            self.assertTrue(d["is_bazzite"])
            self.assertEqual(d["family"], "bazzite")

    def test_detect_pam_and_lib64_layout(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "usr" / "lib64" / "security").mkdir(parents=True)
            (root / "usr" / "lib64" / "security" / "pam_fprintd.so").write_text("", encoding="utf-8")
            (root / "usr" / "lib64" / "libfprint-2.so.2").write_text("", encoding="utf-8")
            (root / "usr" / "lib").mkdir(parents=True)
            (root / "usr" / "lib" / "fprintd").write_text("", encoding="utf-8")

            (root / "etc" / "pam.d").mkdir(parents=True)
            (root / "etc" / "pam.d" / "sudo").write_text("auth sufficient pam_fprintd.so\n", encoding="utf-8")
            (root / "usr" / "lib" / "pam.d").mkdir(parents=True)
            (root / "usr" / "lib" / "pam.d" / "polkit-1").write_text("auth include system-auth\n", encoding="utf-8")
            (root / "usr" / "lib" / "pam.d" / "kde-fingerprint").write_text("auth required pam_fprintd.so\n", encoding="utf-8")

            os_rel = root / "etc" / "os-release"
            os_rel.write_text('ID=steamos\nPRETTY_NAME="SteamOS"\n', encoding="utf-8")

            env = detect_environment(
                os_release_path=os_rel,
                root=root,
                which_fn=lambda name: f"/usr/bin/{name}" if name.startswith("fprintd") else None,
            )
            self.assertTrue(env["has_pam_fprintd"])
            self.assertIn("/usr/lib64/security/pam_fprintd.so", env["libraries"]["pam_fprintd"])
            self.assertTrue(env["has_libfprint"])
            self.assertEqual(env["binaries"]["fprintd_daemon"], "/usr/lib/fprintd")
            self.assertTrue(env["pam"]["sudo"]["enabled"])
            self.assertFalse(env["pam"]["polkit"]["enabled"])
            self.assertTrue(env["pam"]["kde_fingerprint"]["enabled"])

    def test_pam_etc_override_takes_precedence(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "usr" / "lib" / "pam.d").mkdir(parents=True)
            (root / "usr" / "lib" / "pam.d" / "polkit-1").write_text("auth include system-auth\n", encoding="utf-8")
            (root / "etc" / "pam.d").mkdir(parents=True)
            (root / "etc" / "pam.d" / "polkit-1").write_text("auth sufficient pam_fprintd.so\n", encoding="utf-8")

            pam = detect_pam_status(root=root)
            self.assertTrue(pam["polkit"]["enabled"])
            self.assertTrue(pam["polkit"]["has_etc_override"])
            self.assertEqual(pam["polkit"]["active_file"], "/etc/pam.d/polkit-1")

    def test_target_user_resolution(self) -> None:
        self.assertEqual(target_user({"DECKY_USER": "kamil"}), "kamil")
        self.assertEqual(target_user({"DECKY_USER_HOME": "/home/bazzite/"}), "bazzite")
        self.assertEqual(target_user({}), "deck")


class TestUsbSensors(unittest.TestCase):
    def test_detect_ft9769_and_filter_elan_touchpad(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            usb = Path(tmp)
            # FT9769
            d1 = usb / "1-3"
            d1.mkdir()
            (d1 / "idVendor").write_text("2808\n", encoding="utf-8")
            (d1 / "idProduct").write_text("a78a\n", encoding="utf-8")
            (d1 / "manufacturer").write_text("FocalTech\n", encoding="utf-8")
            (d1 / "product").write_text("FOCAL FT9769 ESS\n", encoding="utf-8")

            # ELAN touchpad (should be skipped)
            d2 = usb / "1-4"
            d2.mkdir()
            (d2 / "idVendor").write_text("04f3\n", encoding="utf-8")
            (d2 / "idProduct").write_text("1234\n", encoding="utf-8")
            (d2 / "product").write_text("ELAN Touchpad\n", encoding="utf-8")

            sensors = detect_usb_sensors(usb)
            self.assertEqual(len(sensors), 1)
            self.assertEqual(sensors[0]["vid_pid"], "2808:a78a")
            self.assertTrue(sensors[0]["is_ft9769"])
            self.assertEqual(sensors[0]["driver"], "focaltech_moc")


class TestFprintdAndThermal(unittest.TestCase):
    def test_parse_and_classify(self) -> None:
        sample = "Fingerprints for user deck on FocalTech FT9769:\n - #0: right-index-finger\n - #1: left-index-finger\n"
        self.assertEqual(parse_enrolled_prints(sample), ["right-index-finger", "left-index-finger"])
        self.assertEqual(classify_verify_output("Verify result: verify-match (done)"), "match")
        self.assertEqual(classify_verify_output("Verify result: verify-no-match (done)"), "no-match")
        self.assertEqual(classify_verify_output("GDBus.Error:net.reactivated.Fprint.Error.NoEnrolledPrints"), "no-prints")
        self.assertEqual(classify_verify_output("Verify result: verify-disconnected (done)"), "device-error")
        self.assertEqual(classify_verify_output("No devices available"), "no-device")
        self.assertTrue(is_invalid_finger_flag_error("fprintd-verify: Unknown option -f"))
        self.assertEqual(format_finger_name("right-index-finger", "pl"), "Prawy palec wskazujący")

    def test_build_verify_argv_and_child_env(self) -> None:
        argv = build_verify_argv("deck", "/usr/bin/fprintd-verify", True, "/usr/bin/systemd-inhibit")
        self.assertEqual(argv[0], "/usr/bin/systemd-inhibit")
        self.assertIn("-f", argv)
        self.assertIn("any", argv)
        self.assertEqual(argv[-1], "deck")

        env = child_env({"LD_LIBRARY_PATH": "/tmp/_MEI123", "LD_LIBRARY_PATH_ORIG": "/usr/lib64", "PATH": "/usr/bin"})
        self.assertEqual(env["LD_LIBRARY_PATH"], "/usr/lib64")
        self.assertEqual(env["LANG"], "C")

    def test_thermal_model_budget(self) -> None:
        now = 100.0
        model = ThermalModel(clock=lambda: now)
        self.assertAlmostEqual(model.temp_at(), TEMP_COLD_THRESH, places=4)
        initial_arm = model.budget()["arm_s"]
        self.assertGreater(initial_arm, 150.0)

        model.settle(True)
        now += 120.0
        model.settle(False)
        warm_arm = model.budget()["arm_s"]
        self.assertLess(warm_arm, initial_arm)


class TestSteamSettingsDiagnostics(unittest.TestCase):
    def test_steam_language_detection(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            steam_dir = Path(tmp) / ".local" / "share" / "Steam"
            steam_dir.mkdir(parents=True)
            (steam_dir / "registry.vdf").write_text('"Registry"\n{\n  "language"\t"polish"\n}\n', encoding="utf-8")
            self.assertEqual(get_steam_language(tmp), "polish")

    def test_settings_store(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            store = SettingsStore(tmp)
            self.assertEqual(store.get(), DEFAULT_SETTINGS)
            updated = store.update({"enabled": True, "language": "pl", "thermal_guard": False})
            self.assertTrue(updated["enabled"])
            self.assertEqual(updated["language"], "pl")
            self.assertFalse(updated["thermal_guard"])

            reloaded = SettingsStore(tmp)
            self.assertEqual(reloaded.get()["language"], "pl")
            self.assertEqual(normalize_settings({"language": "invalid"})["language"], "auto")

    def test_diagnostics_hints_and_report(self) -> None:
        status = {
            "user": "deck",
            "distro": {"id": "steamos", "family": "steamos", "pretty_name": "SteamOS", "is_steamos": True},
            "sensors": [{"vid_pid": "2808:a78a", "vendor": "FocalTech", "model": "FT9769 ESS", "driver": "focaltech_moc", "is_ft9769": True}],
            "binaries": {"fprintd_verify": "/usr/bin/fprintd-verify"},
            "libraries": {"pam_fprintd": ["/usr/lib64/security/pam_fprintd.so"], "libfprint": ["/usr/lib64/libfprint-2.so.2"]},
            "pam": {"sudo": {"exists": True, "enabled": True}, "polkit": {"exists": True, "enabled": False}},
            "has_fprintd_verify": True,
            "has_libfprint": True,
            "has_pam_fprintd": True,
            "prints": ["right-index-finger"],
            "enrolled": 1,
            "budget": {"arm_s": 175.0, "cool_s": 0, "ratio": 0.2689},
        }
        hints = build_hints(status)
        codes = [h["code"] for h in hints]
        self.assertIn("ft9769_detected", codes)
        self.assertIn("pam_polkit_missing", codes)
        report = format_diagnostics_report(status)
        self.assertIn("2808:a78a", report)
        self.assertIn("right-index-finger", report)


if __name__ == "__main__":
    unittest.main()
