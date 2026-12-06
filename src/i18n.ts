import { useSyncExternalStore } from "react";
import type { LanguagePref } from "./types";

export type Lang = "en" | "pl";

let current: Lang = "en";
const listeners = new Set<() => void>();

export function lang(): Lang {
  return current;
}

export function setLang(next: Lang): void {
  if (next === current) return;
  current = next;
  listeners.forEach((fn) => fn());
}

export function subscribeLang(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useLang(): Lang {
  return useSyncExternalStore(subscribeLang, lang);
}

export function pickLang(
  navigatorLanguage: string | undefined,
  steamLanguage: string | undefined,
  override: LanguagePref = "auto"
): Lang {
  if (override === "pl" || override === "en") {
    return override;
  }
  const steam = (steamLanguage ?? "").trim().toLowerCase();
  if (steam === "polish" || steam === "pl") {
    return "pl";
  }
  const nav = (navigatorLanguage ?? "").trim().toLowerCase();
  if (nav.startsWith("pl")) {
    return "pl";
  }
  return "en";
}

export function detectSpUrlLanguage(search: string | undefined): string | undefined {
  if (!search) return undefined;
  try {
    const params = new URLSearchParams(search);
    for (const [key, value] of params) {
      if (key.toUpperCase() === "LANGUAGE" && value) {
        return value;
      }
    }
  } catch {
    const match = /LANGUAGE=([^&]+)/i.exec(search);
    if (match) return match[1];
  }
  return undefined;
}

export function t(source: string, args?: unknown[]): string {
  let text = current === "pl" ? (PL[source] ?? source) : source;
  if (args) {
    args.forEach((a, i) => {
      text = text.split(`{${i}}`).join(String(a));
    });
  }
  return text;
}

export function fingerLabel(slot: string): string {
  const key = FINGER_LABELS[slot];
  return key ? t(key) : slot;
}

const HINTS_EN: Record<string, string> = {
  no_usb_sensor: "No fingerprint reader detected on USB. Check BIOS/UEFI or hardware state.",
  ft9769_detected: "Detected FocalTech FT9769 ESS (2808:a78a) power-button sensor. Supported natively by focaltech_moc (libfprint >= 1.94.100).",
  missing_fprintd_steamos: "fprintd/libfprint missing from /usr (common after a SteamOS update). Reinstall from SteamOS repos or run fingerprint-guard.",
  missing_fprintd_cachyos: "fprintd/libfprint missing. On CachyOS install: sudo pacman -S fprintd libfprint",
  missing_fprintd_bazzite: "fprintd/libfprint missing from the Bazzite base image.",
  missing_fprintd_generic: "fprintd or libfprint is missing from the system.",
  missing_pam_module: "pam_fprintd.so not found in /usr/lib/security or /usr/lib64/security.",
  pam_sudo_missing: "PAM sudo does not include pam_fprintd.so (optional for Desktop Mode).",
  pam_polkit_missing: "PAM polkit-1 does not include pam_fprintd.so (on SteamOS an /etc/pam.d/polkit-1 override is recommended).",
  no_enrolled_prints: "No enrolled fingerprints for this user. Enroll a finger in Desktop Mode using fprintd-enroll.",
};

export function hintText(code: string): string {
  const en = HINTS_EN[code];
  return en ? t(en) : code;
}

const FINGER_LABELS: Record<string, string> = {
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
};

const PL: Record<string, string> = {
  // Plugin & sections
  "Ally Fingerprint": "Odblokowanie odciskiem palca",
  "Setup": "Konfiguracja",
  "Reader": "Czytnik",
  "Ready": "Gotowe",
  "PAM": "PAM",
  "Guard": "Strażnik",
  "Step": "Krok",
  "Set up fingerprint": "Skonfiguruj odcisk palca",
  "Setting up…": "Konfigurowanie…",
  "Touch the power button when asked.": "Dotknij przycisku zasilania, gdy pojawi się prośba.",
  "Add another finger": "Dodaj kolejny palec",
  "Unlock": "Odblokowanie",
  "Enrolled Fingerprints": "Zapisane odciski palców",
  "Hardware & System": "Sprzęt i system",
  "PAM Integration": "Integracja PAM",
  "Diagnostics": "Diagnostyka",
  "Test": "Test",
  "Language": "Język",

  // Settings
  "Enable fingerprint unlock": "Włącz odblokowanie odciskiem palca",
  "PIN entry always stays available as a fallback. On some sensors (e.g. Egis), verify hardware reliability first.":
    "Wpisywanie PIN-u zawsze pozostaje dostępne jako zapas. Na niektórych sensorach (np. Egis) sprawdź najpierw niezawodność sprzętu.",
  "Block power button while scanning": "Blokuj przycisk zasilania podczas skanowania",
  "Uses systemd-inhibit so touching a power-button sensor does not suspend the device.":
    "Używa systemd-inhibit, aby dotknięcie czytnika w przycisku zasilania nie uśpiło urządzenia.",
  "Match any enrolled finger": "Dopasuj dowolny zapisany palec",
  "Passes -f any to fprintd-verify instead of checking only the first slot.":
    "Przekazuje -f any do fprintd-verify zamiast sprawdzania tylko pierwszego palca.",
  "Thermal protection (libfprint model)": "Ochrona termiczna (model libfprint)",
  "Pauses scanning before libfprint triggers a 219s thermal lockout.":
    "Wstrzymuje skanowanie przed osiągnięciem 219-sekundowej blokady termicznej w libfprint.",

  // Lock screen overlay
  "Touch the fingerprint sensor": "Przyłóż palec do czytnika",
  "Not recognised, try again": "Nie rozpoznano, spróbuj ponownie",
  "Verified": "Zweryfikowano",
  "Sensor hiccup, retrying": "Chwilowy błąd sensora, ponawianie",
  "Sensor cooling down, {0}s": "Chłodzenie sensora, {0}s",
  "Tap to scan again": "Dotknij, aby zeskanować ponownie",
  "Fingerprint unavailable": "Czytnik linii papilarnych niedostępny",
  "{0} -- enter your PIN": "{0} — wpisz swój PIN",

  // Status fields
  "User": "Użytkownik",
  "System": "System",
  "Sensor": "Sensor",
  "No USB sensor detected": "Nie wykryto sensora USB",
  "Enrolled prints": "Zapisane odciski",
  "None": "Brak",
  "Problem": "Problem",
  "Arm budget": "Budżet skanowania",
  "Cooldown": "Czas chłodzenia",
  "Last result": "Ostatni wynik",
  "Status": "Stan",
  "Checking...": "Sprawdzanie...",
  "Unknown": "Nieznany",
  "Found": "Dostępny",
  "Missing": "Brak",
  "Enabled": "Włączony",
  "Present (no pam_fprintd)": "Jest (bez pam_fprintd)",
  "Not found": "Nie znaleziono",
  "Refresh": "Odśwież",
  "Raise lock screen (escapable)": "Pokaż ekran blokady (B wychodzi)",
  "Show diagnostic report": "Pokaż raport diagnostyczny",
  "Hide diagnostic report": "Ukryj raport diagnostyczny",
  "Diagnostic report ready": "Raport diagnostyczny gotowy",

  // Finger names
  "Left thumb": "Lewy kciuk",
  "Left index finger": "Lewy palec wskazujący",
  "Left middle finger": "Lewy palec środkowy",
  "Left ring finger": "Lewy palec serdeczny",
  "Left little finger": "Lewy mały palec",
  "Right thumb": "Prawy kciuk",
  "Right index finger": "Prawy palec wskazujący",
  "Right middle finger": "Prawy palec środkowy",
  "Right ring finger": "Prawy palec serdeczny",
  "Right little finger": "Prawy mały palec",

  // Hints
  "No fingerprint reader detected on USB. Check BIOS/UEFI or hardware state.":
    "Nie wykryto czytnika linii papilarnych na magistrali USB. Sprawdź BIOS/UEFI lub stan sprzętowy.",
  "Detected FocalTech FT9769 ESS (2808:a78a) power-button sensor. Supported natively by focaltech_moc (libfprint >= 1.94.100).":
    "Wykryto sensor FocalTech FT9769 ESS (2808:a78a) w przycisku zasilania. Obsługiwany natywnie przez focaltech_moc (libfprint >= 1.94.100).",
  "fprintd/libfprint missing from /usr (common after a SteamOS update). Reinstall from SteamOS repos or run fingerprint-guard.":
    "Brak fprintd/libfprint w /usr (częste po aktualizacji SteamOS). Zainstaluj z repozytorium SteamOS lub uruchom fingerprint-guard.",
  "fprintd/libfprint missing. On CachyOS install: sudo pacman -S fprintd libfprint":
    "Brak fprintd/libfprint. Na CachyOS zainstaluj: sudo pacman -S fprintd libfprint",
  "fprintd/libfprint missing from the Bazzite base image.":
    "Brak fprintd/libfprint w systemie bazowym Bazzite.",
  "fprintd or libfprint is missing from the system.":
    "Brak fprintd lub libfprint w systemie.",
  "pam_fprintd.so not found in /usr/lib/security or /usr/lib64/security.":
    "Nie znaleziono pam_fprintd.so w /usr/lib/security ani /usr/lib64/security.",
  "PAM sudo does not include pam_fprintd.so (optional for Desktop Mode).":
    "PAM sudo nie zawiera wpisu pam_fprintd.so (opcjonalne dla trybu pulpitu).",
  "PAM polkit-1 does not include pam_fprintd.so (on SteamOS an /etc/pam.d/polkit-1 override is recommended).":
    "PAM polkit-1 nie zawiera wpisu pam_fprintd.so (na SteamOS zalecany override w /etc/pam.d/polkit-1).",
  "No enrolled fingerprints for this user. Enroll a finger in Desktop Mode using fprintd-enroll.":
    "Brak zapisanych odcisków dla tego użytkownika. Zarejestruj palec w trybie pulpitu przez fprintd-enroll.",

  // Language selector
  "Auto (Steam)": "Auto (Steam)",
  "Polish": "Polski",
  "English": "English",
};
