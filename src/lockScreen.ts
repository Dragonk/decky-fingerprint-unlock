import { findModule, findSP } from "@decky/ui";
import { toaster } from "@decky/api";
import { cancelVerify, verifyFingerprint } from "./api";
import { t } from "./i18n";
import type { VerifyResponse, VerifyResultCode } from "./types";

const log = (...a: unknown[]) => console.log("[decky-fp]", ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const ENABLED_KEY = "decky-fp.enabled";

export function isEnabledLocal(): boolean {
  try {
    return localStorage.getItem(ENABLED_KEY) === "1";
  } catch {
    return false;
  }
}

export function setEnabledLocal(on: boolean): void {
  try {
    localStorage.setItem(ENABLED_KEY, on ? "1" : "0");
  } catch {
    /* non-fatal */
  }
  if (!on) watcher.abort();
}

export function stores(): any {
  const sec: any = (window as any).securitystore;
  if (!sec || typeof sec.SetActiveLockScreenProps !== "function") return null;
  return sec;
}

export function isLocked(): boolean {
  const sec = stores();
  try {
    return !!sec && sec.IsLockScreenActive();
  } catch {
    return false;
  }
}

export function unlock(): boolean {
  const sec = stores();
  if (!sec) return false;
  try {
    const props = sec.GetActiveLockScreenProps();
    if (props && typeof props.onSuccess === "function") {
      log("running lock screen onSuccess (desktop-mode switch path)");
      props.onSuccess();
    }
  } catch (e) {
    log("onSuccess threw, clearing anyway", e);
  }
  try {
    sec.SetActiveLockScreenProps(null);
    return true;
  } catch (e) {
    log("failed to clear lock screen", e);
    return false;
  }
}

interface OverlayStateDef {
  glyph: string;
  color: string;
  labelKey: string;
  pill?: boolean;
  button?: boolean;
}

const STATES: Record<string, OverlayStateDef> = {
  waiting: {
    glyph: "◉",
    color: "rgb(184,188,191)",
    labelKey: "Touch the fingerprint sensor",
  },
  retry: {
    glyph: "✕",
    color: "rgb(255,200,44)",
    labelKey: "Not recognised, try again",
  },
  success: {
    glyph: "✓",
    color: "rgb(255,255,255)",
    labelKey: "Verified",
    pill: true,
  },
  recovering: {
    glyph: "⋯",
    color: "rgb(255,200,44)",
    labelKey: "Sensor hiccup, retrying",
  },
  cooling: {
    glyph: "⧗",
    color: "rgba(184,188,191,0.8)",
    labelKey: "Sensor cooling down, {0}s",
  },
  expired: {
    glyph: "◉",
    color: "rgb(255,255,255)",
    labelKey: "Tap to scan again",
    button: true,
  },
  unavailable: {
    glyph: "—",
    color: "rgba(184,188,191,0.6)",
    labelKey: "Fingerprint unavailable",
  },
};

const PILL_STYLE: Partial<CSSStyleDeclaration> = {
  padding: "11px 24px",
  borderRadius: "3px",
  background: "rgba(0,0,0,0.75)",
  border: "1px solid rgba(255,255,255,0.15)",
};

const POLL_MS = 300;
const RETRY_MS = 400;
const SUCCESS_HOLD_MS = 1500;
const SUCCESS_FADE_MS = 300;
const MAX_DEVICE_ERRORS = 2;
const ARM_BUDGET_MS = 120000;
const MIN_ARM_MS = 10000;
const REARMABLE: VerifyResultCode[] = ["device-error", "unknown"];

interface LockClasses {
  Container: string;
  Indicators: string;
  IncorrectPIN: string;
}

export const lockUI = {
  el: null as HTMLDivElement | null,
  doc: null as Document | null,
  timer: null as ReturnType<typeof setInterval> | null,
  _classes: null as LockClasses | null,
  _holding: false,
  _holdTimer: null as ReturnType<typeof setTimeout> | null,
  _onPress: null as (() => void) | null,

  classes(): LockClasses | null {
    if (this._classes) return this._classes;
    try {
      this._classes = findModule(
        (m: any) =>
          m &&
          typeof m === "object" &&
          typeof m.Container === "string" &&
          typeof m.Indicators === "string" &&
          typeof m.IncorrectPIN === "string"
      ) as LockClasses;
    } catch (e) {
      log("lock class module lookup failed", e);
    }
    return this._classes;
  },

  spDoc(): Document | null {
    try {
      const sp = findSP();
      return sp && sp.document ? sp.document : null;
    } catch {
      return null;
    }
  },

  setState(name: string, opts: { arg?: number; onPress?: () => void } = {}): void {
    const s = STATES[name];
    if (!s) return;
    try {
      this.clearHold();
      if (!this.mount() || !this.el) return;
      const label = opts.arg != null ? t(s.labelKey, [opts.arg]) : t(s.labelKey);
      this.el.textContent = `${s.glyph}  ${label}`;
      this.el.style.color = s.color;
      this.el.style.opacity = "1";
      this.setAction(s.button ? opts.onPress ?? null : null);
      if (s.pill) Object.assign(this.el.style, PILL_STYLE);
    } catch (e) {
      log("setState failed", e);
    }
  },

  clearHold(): void {
    if (this._holdTimer) clearTimeout(this._holdTimer);
    this._holdTimer = null;
    this._holding = false;
  },

  flash(name: string, ms: number): void {
    try {
      this.setState(name);
      if (!this.el) return;
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      this._holding = true;
      const el = this.el;
      this._holdTimer = setTimeout(() => {
        try {
          el.style.opacity = "0";
        } catch {
          /* non-fatal */
        }
        this._holdTimer = setTimeout(() => {
          this._holding = false;
          this.unmount(true);
        }, SUCCESS_FADE_MS);
      }, ms);
    } catch (e) {
      log("flash failed", e);
      this._holding = false;
    }
  },

  setAction(fn: (() => void) | null): void {
    if (!this.el) return;
    this._onPress = typeof fn === "function" ? fn : null;
    const styles: Partial<CSSStyleDeclaration> = this._onPress
      ? {
          pointerEvents: "auto",
          cursor: "pointer",
          padding: "11px 24px",
          borderRadius: "3px",
          background: "rgba(255,255,255,0.10)",
          border: "1px solid rgba(255,255,255,0.30)",
        }
      : {
          pointerEvents: "none",
          cursor: "default",
          padding: "0",
          borderRadius: "0",
          background: "transparent",
          border: "0",
        };
    Object.assign(this.el.style, styles);
  },

  mount(): boolean {
    try {
      const doc = this.spDoc();
      if (!doc || !doc.body) return false;
      if (this.el && this.doc === doc && doc.body.contains(this.el)) return true;
      this.unmount();
      this.doc = doc;
      this.el = doc.createElement("div");
      Object.assign(this.el.style, {
        position: "fixed",
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: "7000",
        pointerEvents: "none",
        display: "flex",
        alignItems: "center",
        whiteSpace: "nowrap",
        fontSize: "16px",
        fontWeight: "400",
        opacity: "1",
        transition: `color 150ms ease, opacity ${SUCCESS_FADE_MS}ms ease`,
      });
      this.el.addEventListener("click", (ev) => {
        const fn = this._onPress;
        if (!fn) return;
        ev.preventDefault();
        ev.stopPropagation();
        this.setAction(null);
        try {
          fn();
        } catch (e) {
          log("re-arm handler threw", e);
        }
      });
      const shade = (v: string) => {
        if (this._onPress && this.el) this.el.style.background = `rgba(255,255,255,${v})`;
      };
      this.el.addEventListener("pointerdown", () => shade("0.20"));
      this.el.addEventListener("pointerup", () => shade("0.10"));
      this.el.addEventListener("pointercancel", () => shade("0.10"));

      doc.body.appendChild(this.el);
      this.reposition();
      this.timer = setInterval(() => this.reposition(), 500);
      return true;
    } catch (e) {
      log("mount failed", e);
      return false;
    }
  },

  reposition(): void {
    try {
      if (!this.el || !this.doc) return;
      const cls = this.classes();
      const anchor = cls && this.doc.querySelector("." + cls.Indicators);
      if (anchor) {
        const r = anchor.getBoundingClientRect();
        this.el.style.top = Math.round(r.bottom + 14) + "px";
      } else {
        this.el.style.top = "58%";
      }
    } catch {
      /* non-fatal */
    }
  },

  unmount(force = false): void {
    if (this._holding && !force) return;
    try {
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      if (this._holdTimer) clearTimeout(this._holdTimer);
      this._holdTimer = null;
      this._holding = false;
      if (this.el && this.el.parentNode) this.el.parentNode.removeChild(this.el);
    } catch {
      /* non-fatal */
    }
    this.el = null;
    this.doc = null;
    this._onPress = null;
  },
};

export const watcher = {
  generation: 0,
  running: false,
  timer: null as ReturnType<typeof setInterval> | ReturnType<typeof setTimeout> | null,
  countdown: null as ReturnType<typeof setInterval> | null,
  lastKnown: false,
  lastResult: null as VerifyResultCode | null,

  start(): void {
    if (!stores()) {
      log("securitystore not present yet, retrying");
      this.timer = setTimeout(() => this.start(), 2000);
      return;
    }
    this.timer = setInterval(() => this.tick(), POLL_MS);
    this.tick();
    log("watcher started");
  },

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer as any);
      clearTimeout(this.timer as any);
      this.timer = null;
    }
    this.abort();
    lockUI.unmount(true);
    log("watcher stopped");
  },

  tick(): void {
    this.onStateChange(isLocked());
  },

  onStateChange(locked: boolean): void {
    if (locked === this.lastKnown) return;
    this.lastKnown = locked;
    log(locked ? "lock screen up" : "lock screen gone");
    if (locked) void this.beginVerify();
    else this.abort();
  },

  clearCountdown(): void {
    if (this.countdown) clearInterval(this.countdown);
    this.countdown = null;
  },

  abort(): void {
    this.generation++;
    this.clearCountdown();
    lockUI.unmount();
    if (this.running) {
      this.running = false;
      cancelVerify().catch((e) => log("cancel failed", e));
    }
  },

  offerRearm(gen: number, coolS?: number): void {
    const show = () => {
      if (gen !== this.generation || !isLocked()) return;
      lockUI.setState("expired", { onPress: () => this.rearm() });
    };
    this.clearCountdown();
    let left = Math.ceil(coolS || 0);
    if (left <= 0) {
      show();
      return;
    }

    log(`arm window over, sensor needs ${left}s to cool`);
    lockUI.setState("cooling", { arg: left });
    this.countdown = setInterval(() => {
      if (gen !== this.generation || !isLocked()) {
        this.clearCountdown();
        return;
      }
      left -= 1;
      if (left > 0) {
        lockUI.setState("cooling", { arg: left });
        return;
      }
      this.clearCountdown();
      show();
    }, 1000);
  },

  rearm(): void {
    this.clearCountdown();
    if (this.running) return;
    log("re-arm requested from the lock screen");
    void this.beginVerify();
  },

  async beginVerify(): Promise<void> {
    if (!isEnabledLocal()) {
      log("disabled by setting, leaving the PIN keypad alone");
      return;
    }
    if (this.running) return;
    const gen = ++this.generation;
    this.running = true;
    this.clearCountdown();
    let deviceErrors = 0;
    let armedMs = 0;
    lockUI.setState("waiting");

    try {
      while (gen === this.generation && isEnabledLocal() && isLocked()) {
        const leftMs = ARM_BUDGET_MS - armedMs;
        if (leftMs < MIN_ARM_MS) {
          log(`arm budget spent after ${Math.round(armedMs / 1000)}s, offering re-arm`);
          this.offerRearm(gen, 0);
          break;
        }

        let res: VerifyResponse;
        const t0 = Date.now();
        try {
          res = await verifyFingerprint(Math.ceil(leftMs / 1000));
        } catch (e) {
          log("backend verify threw, offering re-arm", e);
          this.offerRearm(gen, 0);
          break;
        }
        armedMs += Date.now() - t0;
        this.lastResult = res?.result ?? null;
        if (gen !== this.generation || !isLocked()) break;

        if (res?.result === "too-hot") {
          this.offerRearm(gen, res.budget?.cool_s);
          break;
        }

        if (res?.result === "match") {
          log("match -> unlocking");
          lockUI.flash("success", SUCCESS_HOLD_MS);
          unlock();
          break;
        }

        if (res?.result === "cancelled") break;

        if (res?.result === "device-error" && deviceErrors < MAX_DEVICE_ERRORS) {
          deviceErrors++;
          log(`device-error ${deviceErrors}/${MAX_DEVICE_ERRORS}, re-arming`, res);
          lockUI.setState("recovering");
          await sleep(RETRY_MS);
          if (gen !== this.generation || !isLocked()) break;
          lockUI.setState("waiting");
          continue;
        }

        if (res && res.result !== "no-match" && res.result !== "timeout" && res.result !== "busy") {
          if (REARMABLE.includes(res.result)) {
            log("verify stopped on a recoverable result, offering re-arm:", res);
            this.offerRearm(gen, res.budget?.cool_s);
          } else {
            log("unrecoverable verify result, falling back to PIN:", res);
            lockUI.setState("unavailable");
            toaster.toast({
              title: t("Fingerprint unavailable"),
              body: t("{0} -- enter your PIN", [res.result]),
            });
          }
          break;
        }

        deviceErrors = 0;
        if (res?.result === "no-match") {
          lockUI.setState("retry");
          await sleep(1200);
          if (gen !== this.generation || !isLocked()) break;
          lockUI.setState("waiting");
        }
        await sleep(res?.result === "busy" ? 1000 : RETRY_MS);
      }
    } finally {
      if (gen === this.generation) this.running = false;
    }
  },
};
