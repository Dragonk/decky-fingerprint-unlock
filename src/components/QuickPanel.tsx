import { useCallback, useEffect, useState } from "react";
import {
  ButtonItem,
  DropdownItem,
  Field,
  PanelSection,
  PanelSectionRow,
  ToggleField,
} from "@decky/ui";
import { toaster } from "@decky/api";
import {
  getDiagnosticsText,
  getSettings,
  getStatus,
  getSteamLanguage,
  updateSettings,
} from "../api";
import {
  detectSpUrlLanguage,
  fingerLabel,
  hintText,
  pickLang,
  setLang,
  t,
  useLang,
} from "../i18n";
import { isEnabledLocal, setEnabledLocal, stores, watcher } from "../lockScreen";
import type { LanguagePref, PamServiceStatus, PluginSettings, StatusResponse } from "../types";

const DEFAULT_SETTINGS: PluginSettings = {
  enabled: isEnabledLocal(),
  language: "auto",
  use_inhibit: true,
  verify_all_fingers: true,
  thermal_guard: true,
};

function pamLabel(svc: PamServiceStatus | undefined): string {
  if (!svc) return t("Not found");
  if (svc.enabled) return t("Enabled");
  if (svc.exists) return t("Present (no pam_fprintd)");
  return t("Not found");
}

export function QuickPanel() {
  useLang();
  const [settings, setSettings] = useState<PluginSettings>(DEFAULT_SETTINGS);
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [diagReport, setDiagReport] = useState<string | null>(null);
  const [steamLang, setSteamLang] = useState<string | undefined>(undefined);

  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      const [cfg, st, langRes] = await Promise.all([
        getSettings(),
        getStatus(),
        getSteamLanguage().catch(() => ({ language: undefined })),
      ]);
      setSettings(cfg);
      setEnabledLocal(cfg.enabled);
      setStatus(st);
      const detected = langRes.language || detectSpUrlLanguage(window.location?.search);
      setSteamLang(detected);
      setLang(pickLang(navigator.language, detected, cfg.language));
    } catch (e) {
      setStatus({ error: String(e) } as StatusResponse);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const applySetting = async (patch: Partial<PluginSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    if (patch.enabled !== undefined) {
      setEnabledLocal(patch.enabled);
    }
    if (patch.language !== undefined) {
      setLang(pickLang(navigator.language, steamLang, patch.language));
    }
    try {
      const saved = await updateSettings(patch);
      setSettings(saved);
    } catch {
      /* keep optimistic state */
    }
  };

  const toggleDiagnostics = async () => {
    if (diagReport !== null) {
      setDiagReport(null);
      return;
    }
    try {
      const res = await getDiagnosticsText();
      setDiagReport(res.report);
      toaster.toast({
        title: t("Fingerprint Unlock"),
        body: t("Diagnostic report ready"),
      });
    } catch (e) {
      setDiagReport(String(e));
    }
  };

  const row = (label: string, value: string | number) => (
    <PanelSectionRow key={label}>
      <Field label={label} focusable={false} bottomSeparator="none">
        {String(value)}
      </Field>
    </PanelSectionRow>
  );

  const languageOptions: { data: LanguagePref; label: string }[] = [
    { data: "auto", label: t("Auto (Steam)") },
    { data: "pl", label: t("Polish") },
    { data: "en", label: t("English") },
  ];

  const sensorText = status?.sensors?.length
    ? status.sensors.map((s) => `${s.vendor} ${s.model} (${s.vid_pid})`).join(", ")
    : t("No USB sensor detected");

  return (
    <div>
      <PanelSection title={t("Unlock")}>
        <PanelSectionRow>
          <ToggleField
            label={t("Enable fingerprint unlock")}
            description={t(
              "PIN entry always stays available as a fallback. On some sensors (e.g. Egis), verify hardware reliability first."
            )}
            checked={settings.enabled}
            onChange={(on) => void applySetting({ enabled: on })}
          />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField
            label={t("Block power button while scanning")}
            description={t(
              "Uses systemd-inhibit so touching a power-button sensor does not suspend the device."
            )}
            checked={settings.use_inhibit}
            onChange={(on) => void applySetting({ use_inhibit: on })}
          />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField
            label={t("Match any enrolled finger")}
            description={t(
              "Passes -f any to fprintd-verify instead of checking only the first slot."
            )}
            checked={settings.verify_all_fingers}
            onChange={(on) => void applySetting({ verify_all_fingers: on })}
          />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField
            label={t("Thermal protection (libfprint model)")}
            description={t(
              "Pauses scanning before libfprint triggers a 219s thermal lockout."
            )}
            checked={settings.thermal_guard}
            onChange={(on) => void applySetting({ thermal_guard: on })}
          />
        </PanelSectionRow>
      </PanelSection>

      <PanelSection title={t("Enrolled Fingerprints")}>
        {status && !status.error ? (
          <>
            {row(t("Enrolled prints"), status.enrolled)}
            {status.prints.length > 0 ? (
              status.prints.map((slot, idx) =>
                row(`#${idx + 1}`, fingerLabel(slot))
              )
            ) : (
              row(t("Status"), t("None"))
            )}
          </>
        ) : (
          row(t("Status"), busy ? t("Checking...") : t("Unknown"))
        )}
      </PanelSection>

      <PanelSection title={t("Hardware & System")}>
        {status && !status.error ? (
          <>
            {row(t("User"), status.user)}
            {row(t("System"), status.distro?.pretty_name || t("Unknown"))}
            {row(t("Sensor"), sensorText)}
            {row(
              "fprintd-verify",
              status.has_fprintd_verify ? t("Found") : t("Missing")
            )}
            {row(
              "pam_fprintd.so",
              status.has_pam_fprintd
                ? status.libraries.pam_fprintd[0]
                : t("Missing")
            )}
            {row(
              "libfprint-2.so",
              status.has_libfprint ? t("Found") : t("Missing")
            )}
            {status.list_problem && row(t("Problem"), status.list_problem)}
            {status.budget && row(t("Arm budget"), `${Math.round(status.budget.arm_s)}s`)}
            {status.budget &&
              status.budget.cool_s > 0 &&
              row(t("Cooldown"), `${status.budget.cool_s}s`)}
            {watcher.lastResult && row(t("Last result"), watcher.lastResult)}
          </>
        ) : (
          row(t("Status"), busy ? t("Checking...") : status?.error || t("Unknown"))
        )}
        <PanelSectionRow>
          <ButtonItem layout="below" disabled={busy} onClick={() => void refresh()}>
            {t("Refresh")}
          </ButtonItem>
        </PanelSectionRow>
      </PanelSection>

      {status && !status.error && (
        <PanelSection title={t("PAM Integration")}>
          {row("sudo", pamLabel(status.pam?.sudo))}
          {row("polkit-1", pamLabel(status.pam?.polkit))}
          {row("kde-fingerprint", pamLabel(status.pam?.kde_fingerprint))}
          {status.pam?.system_auth?.exists &&
            row("system-auth", pamLabel(status.pam?.system_auth))}
        </PanelSection>
      )}

      {status?.hints && status.hints.length > 0 && (
        <PanelSection title={t("Diagnostics")}>
          {status.hints.map((h) => (
            <PanelSectionRow key={h.code}>
              <div
                style={{
                  fontSize: "12px",
                  lineHeight: "1.4",
                  padding: "4px 0",
                  color:
                    h.severity === "error"
                      ? "#ff7b7b"
                      : h.severity === "warning"
                      ? "#ffc82c"
                      : "#b8bcbf",
                }}
              >
                {hintText(h.code)}
              </div>
            </PanelSectionRow>
          ))}
        </PanelSection>
      )}

      <PanelSection title={t("Test")}>
        <PanelSectionRow>
          <ButtonItem
            layout="below"
            onClick={() => {
              const sec = stores();
              if (sec) sec.SetActiveLockScreenProps({ preventCancel: false });
            }}
          >
            {t("Raise lock screen (escapable)")}
          </ButtonItem>
        </PanelSectionRow>
        <PanelSectionRow>
          <ButtonItem layout="below" onClick={() => void toggleDiagnostics()}>
            {diagReport !== null
              ? t("Hide diagnostic report")
              : t("Show diagnostic report")}
          </ButtonItem>
        </PanelSectionRow>
        {diagReport !== null && (
          <PanelSectionRow>
            <pre
              style={{
                fontSize: "10px",
                lineHeight: "1.35",
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
                background: "rgba(0,0,0,0.35)",
                padding: "8px",
                borderRadius: "4px",
                maxHeight: "240px",
                overflowY: "auto",
                margin: "4px 0",
              }}
            >
              {diagReport}
            </pre>
          </PanelSectionRow>
        )}
      </PanelSection>

      <PanelSection title={t("Language")}>
        <PanelSectionRow>
          <DropdownItem
            label={t("Language")}
            rgOptions={languageOptions}
            selectedOption={settings.language}
            onChange={(opt) => void applySetting({ language: opt.data })}
          />
        </PanelSectionRow>
      </PanelSection>
    </div>
  );
}
