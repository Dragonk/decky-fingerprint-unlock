import { definePlugin } from "@decky/api";
import { findSP, staticClasses } from "@decky/ui";
import { FaFingerprint } from "react-icons/fa";
import { getSettings, getSteamLanguage } from "./api";
import { QuickPanel } from "./components/QuickPanel";
import { detectSpUrlLanguage, pickLang, setLang, t, useLang } from "./i18n";
import { isLocked, lockUI, setEnabledLocal, unlock, watcher } from "./lockScreen";

declare global {
  interface Window {
    __allyFP?: unknown;
  }
}

function Content() {
  useLang();
  return <QuickPanel />;
}

export default definePlugin(() => {
  const spSearch = (() => {
    try {
      return findSP()?.location?.search;
    } catch {
      return undefined;
    }
  })();
  setLang(pickLang(navigator.language, detectSpUrlLanguage(spSearch), "auto"));

  Promise.all([
    getSettings().catch(() => null),
    getSteamLanguage().catch(() => ({ language: undefined })),
  ])
    .then(([cfg, langRes]) => {
      if (cfg) setEnabledLocal(cfg.enabled);
      const steamLang = langRes?.language || detectSpUrlLanguage(spSearch);
      setLang(pickLang(navigator.language, steamLang, cfg?.language ?? "auto"));
    })
    .catch(() => undefined);

  watcher.start();

  window.__allyFP = {
    watcher,
    unlock,
    isLocked,
    lockUI,
    rearm: () => watcher.rearm(),
  };

  return {
    name: "Decky Fingerprint Unlock",
    titleView: <div className={staticClasses.Title}>{t("Fingerprint Unlock")}</div>,
    content: <Content />,
    icon: <FaFingerprint />,
    onDismount() {
      watcher.stop();
      try {
        delete window.__allyFP;
      } catch {
        window.__allyFP = undefined;
      }
    },
  };
});
