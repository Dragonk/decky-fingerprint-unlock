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

type VisualState =
  | "waiting"
  | "retrying"
  | "no-match"
  | "success"
  | "cooling"
  | "expired"
  | "unavailable";

interface OverlayStateDef {
  visual: VisualState;
  color?: string;
  labelKey: string;
  button?: boolean;
}

const STATES: Record<string, OverlayStateDef> = {
  waiting: {
    visual: "waiting",
    labelKey: "Touch the fingerprint sensor",
  },
  retry: {
    visual: "no-match",
    color: "#cf6b6b",
    labelKey: "Not recognised, try again",
  },
  success: {
    visual: "success",
    color: "#78b985",
    labelKey: "Verified",
  },
  recovering: {
    visual: "retrying",
    color: "rgb(255,200,44)",
    labelKey: "Sensor hiccup, retrying",
  },
  cooling: {
    visual: "retrying",
    color: "rgba(184,188,191,0.85)",
    labelKey: "Sensor cooling down, {0}s",
  },
  expired: {
    visual: "waiting",
    color: "rgb(255,255,255)",
    labelKey: "Tap to scan again",
    button: true,
  },
  unavailable: {
    visual: "unavailable",
    color: "rgba(184,188,191,0.6)",
    labelKey: "Fingerprint unavailable",
  },
};

const FINGERPRINT_PATHS = [
  "M13 31c0-11 8-19 19-19s19 8 19 19",
  "M19 32c0-8 5-14 13-14s13 6 13 14c0 9 1 15 4 20",
  "M25 32c0-5 3-8 7-8s7 3 7 8c0 12 1 20 4 25",
  "M32 30c1 0 1 2 1 4 0 12 0 20 3 25",
  "M19 38c0 7-1 12-4 17",
  "M25 38c0 10-1 15-3 19",
  "M51 37c0 4 1 7 2 10",
];

const POLL_MS = 300;
const RETRY_MS = 400;
const MAX_DEVICE_ERRORS = 2;
const ARM_BUDGET_MS = 120000;
const MIN_ARM_MS = 10000;
const REARMABLE: VerifyResultCode[] = ["device-error", "unknown"];

interface LockClasses {
  Container: string;
  Indicators: string;
  DigitIndicator?: string;
  NumericButtonInput?: string;
  ForgotPINButton?: string;
}

interface RectLike {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

function isValidRect(r: RectLike | null | undefined): r is RectLike {
  return (
    !!r &&
    Number.isFinite(r.top) &&
    Number.isFinite(r.bottom) &&
    Number.isFinite(r.left) &&
    Number.isFinite(r.right) &&
    r.right > r.left &&
    r.bottom > r.top
  );
}

function rectsOverlap(a: RectLike, b: RectLike): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

let rendererId = 0;

export const lockUI = {
  root: null as HTMLDivElement | null,
  svg: null as SVGSVGElement | null,
  halo: null as SVGCircleElement | null,
  labelEl: null as HTMLDivElement | null,
  doc: null as Document | null,
  animation: null as Animation | null,
  lastVisualState: null as VisualState | null,
  currentStateName: null as string | null,
  currentOpts: {} as { arg?: number; onPress?: () => void },
  _classes: null as LockClasses | null,
  _onPress: null as (() => void) | null,
  _successTimer: null as ReturnType<typeof setTimeout> | null,

  classes(): LockClasses | null {
    if (this._classes) return this._classes;
    try {
      // Exact class set from FlightDan/FingerprintUnlock-SteamOS bridge/index.js
      this._classes = findModule(
        (m: any) =>
          m &&
          typeof m === "object" &&
          ["Container", "Indicators", "DigitIndicator", "NumericButtonInput", "ForgotPINButton"].every(
            (k) => typeof m[k] === "string"
          )
      ) as LockClasses | null;

      if (!this._classes) {
        // Fallback if Steam updated class names and only Container/Indicators remain
        this._classes = findModule(
          (m: any) =>
            m &&
            typeof m === "object" &&
            typeof m.Container === "string" &&
            typeof m.Indicators === "string"
        ) as LockClasses | null;
      }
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

  lockScreenElement(): HTMLElement | null {
    try {
      const doc = this.spDoc();
      const cls = this.classes();
      if (!doc || !cls) return null;
      const ind = doc.querySelector("." + cls.Indicators);
      return ind ? (ind.closest("." + cls.Container) as HTMLElement | null) : null;
    } catch {
      return null;
    }
  },

  lockScreenOpacity(element: HTMLElement | null): number | null {
    try {
      if (!element || !element.isConnected) return null;
      const view = element.ownerDocument?.defaultView;
      if (!view) return null;
      let opacity = 1;
      for (let node: HTMLElement | null = element; node && node.nodeType === 1; node = node.parentElement) {
        const style = view.getComputedStyle(node);
        const value = Number(style.opacity);
        if (
          style.display === "none" ||
          style.visibility === "hidden" ||
          style.visibility === "collapse" ||
          !Number.isFinite(value)
        ) {
          return null;
        }
        opacity *= Math.max(0, Math.min(1, value));
      }
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && opacity > 0 ? opacity : null;
    } catch {
      return null;
    }
  },

  computeLayout(doc: Document): {
    x: number;
    y: number;
    size: number;
    color: string;
    showLabel: boolean;
  } | null {
    const view = doc.defaultView;
    if (!view || !Number.isFinite(view.innerWidth) || !Number.isFinite(view.innerHeight)) return null;

    const cls = this.classes();
    const indicatorsEl = cls ? doc.querySelector("." + cls.Indicators) : null;
    const digitEl = cls?.DigitIndicator ? doc.querySelector("." + cls.DigitIndicator) : null;
    const keypadEls = cls?.NumericButtonInput ? Array.from(doc.querySelectorAll("." + cls.NumericButtonInput)) : [];
    const footerEls = cls?.ForgotPINButton ? Array.from(doc.querySelectorAll("." + cls.ForgotPINButton)) : [];

    const indicators = indicatorsEl?.getBoundingClientRect();
    const digit = digitEl?.getBoundingClientRect();

    let themeColor = "#68747e";
    if (digitEl) {
      const computed = view.getComputedStyle(digitEl);
      const usable = (c: string) => c && c !== "transparent" && c !== "rgba(0, 0, 0, 0)";
      if (usable(computed.borderTopColor)) themeColor = computed.borderTopColor;
      else if (usable(computed.color)) themeColor = computed.color;
    }

    if (isValidRect(indicators) && isValidRect(digit) && keypadEls.length > 0) {
      const size = Math.max(56, Math.min(64, (digit.right - digit.left) * 2.5));
      const x = (indicators.left + indicators.right - size) / 2;
      const y = indicators.bottom + 30;
      const blocked = [...keypadEls, ...footerEls]
        .map((el) => el.getBoundingClientRect())
        .filter(isValidRect);
      const iconBox: RectLike = {
        left: x - 5,
        top: y,
        right: x + size + 5,
        bottom: y + size,
      };
      const inBounds =
        iconBox.left >= 0 &&
        iconBox.top >= 0 &&
        iconBox.right <= view.innerWidth &&
        iconBox.bottom <= view.innerHeight;
      if (inBounds && !blocked.some((r) => rectsOverlap(iconBox, r))) {
        const labelBox: RectLike = {
          left: x - 90,
          top: y + size + 4,
          right: x + size + 90,
          bottom: y + size + 30,
        };
        const labelFits =
          labelBox.bottom <= view.innerHeight && !blocked.some((r) => rectsOverlap(labelBox, r));
        return { x, y, size, color: themeColor, showLabel: labelFits };
      }
    }

    // Fallback: anchor under .Indicators or near the bottom-center of the screen
    const size = 56;
    if (isValidRect(indicators)) {
      const x = (indicators.left + indicators.right - size) / 2;
      const y = Math.min(view.innerHeight - size - 36, indicators.bottom + 24);
      return { x, y, size, color: themeColor, showLabel: true };
    }

    return {
      x: (view.innerWidth - size) / 2,
      y: Math.max(24, view.innerHeight - size - 56),
      size,
      color: themeColor,
      showLabel: true,
    };
  },

  cancelAnimation(): void {
    if (this.animation) {
      try {
        this.animation.cancel();
      } catch {
        /* non-fatal */
      }
      this.animation = null;
    }
  },

  ensureMounted(doc: Document): boolean {
    if (!doc.body) return false;
    if (this.root && this.doc === doc && doc.body.contains(this.root)) return true;
    this.unmount(true);
    this.doc = doc;

    const root = doc.createElement("div");
    Object.assign(root.style, {
      position: "fixed",
      zIndex: "7000",
      pointerEvents: "none",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      opacity: "1",
      transition: "opacity 150ms ease",
    });

    const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 64 64");
    svg.setAttribute("aria-hidden", "true");
    Object.assign(svg.style, {
      fill: "none",
      stroke: "currentColor",
      strokeWidth: "2.8",
      strokeLinecap: "round",
      strokeLinejoin: "round",
      display: "block",
    });

    const gradId = `decky-fp-glow-${++rendererId}`;
    const defs = doc.createElementNS("http://www.w3.org/2000/svg", "defs");
    const gradient = doc.createElementNS("http://www.w3.org/2000/svg", "radialGradient");
    gradient.setAttribute("id", gradId);
    for (const [offset, opacity] of [
      ["0%", "1"],
      ["100%", "0"],
    ]) {
      const stop = doc.createElementNS("http://www.w3.org/2000/svg", "stop");
      stop.setAttribute("offset", offset);
      stop.setAttribute("stop-color", "#78b985");
      stop.setAttribute("stop-opacity", opacity);
      gradient.appendChild(stop);
    }
    defs.appendChild(gradient);
    svg.appendChild(defs);

    const halo = doc.createElementNS("http://www.w3.org/2000/svg", "circle");
    halo.setAttribute("cx", "32");
    halo.setAttribute("cy", "32");
    halo.setAttribute("r", "25");
    halo.setAttribute("fill", `url(#${gradId})`);
    halo.setAttribute("stroke", "none");
    Object.assign(halo.style, { opacity: "0", transformOrigin: "32px 32px" });
    svg.appendChild(halo);

    for (const d of FINGERPRINT_PATHS) {
      const path = doc.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", d);
      svg.appendChild(path);
    }

    const labelEl = doc.createElement("div");
    Object.assign(labelEl.style, {
      marginTop: "6px",
      fontSize: "13px",
      fontWeight: "400",
      whiteSpace: "nowrap",
      textAlign: "center",
      textShadow: "0 1px 3px rgba(0,0,0,0.75)",
    });

    labelEl.addEventListener("click", (ev) => {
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
      if (this._onPress && this.labelEl) this.labelEl.style.background = `rgba(255,255,255,${v})`;
    };
    labelEl.addEventListener("pointerdown", () => shade("0.20"));
    labelEl.addEventListener("pointerup", () => shade("0.10"));
    labelEl.addEventListener("pointercancel", () => shade("0.10"));

    root.appendChild(svg);
    root.appendChild(labelEl);
    doc.body.appendChild(root);

    this.root = root;
    this.svg = svg;
    this.halo = halo;
    this.labelEl = labelEl;
    return true;
  },

  setAction(fn: (() => void) | null): void {
    if (!this.labelEl) return;
    this._onPress = typeof fn === "function" ? fn : null;
    const styles: Partial<CSSStyleDeclaration> = this._onPress
      ? {
          pointerEvents: "auto",
          cursor: "pointer",
          padding: "8px 18px",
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
    Object.assign(this.labelEl.style, styles);
  },

  renderCurrent(): void {
    if (!this.currentStateName) return;
    this.setState(this.currentStateName, this.currentOpts);
  },

  setState(name: string, opts: { arg?: number; onPress?: () => void } = {}): void {
    const s = STATES[name];
    if (!s) return;
    this.currentStateName = name;
    this.currentOpts = opts || {};

    try {
      const doc = this.spDoc();
      const layout = doc ? this.computeLayout(doc) : null;
      if (!doc || !layout || !this.ensureMounted(doc) || !this.root || !this.svg || !this.halo || !this.labelEl) {
        return;
      }

      const centerOffset = 0;
      this.root.style.left = `${layout.x + layout.size / 2 + centerOffset}px`;
      this.root.style.top = `${layout.y}px`;
      this.root.style.transform = "translateX(-50%)";
      this.root.style.opacity = "1";

      this.svg.style.width = `${layout.size}px`;
      this.svg.style.height = `${layout.size}px`;
      const iconColor =
        s.visual === "no-match"
          ? "#cf6b6b"
          : s.visual === "success"
          ? "#78b985"
          : layout.color || "#68747e";
      this.svg.style.color = iconColor;

      const label = this.currentOpts.arg != null ? t(s.labelKey, [this.currentOpts.arg]) : t(s.labelKey);
      this.labelEl.textContent = label;
      this.labelEl.style.color = s.color || iconColor;
      this.labelEl.style.display = layout.showLabel || s.button ? "block" : "none";
      this.setAction(s.button ? this.currentOpts.onPress ?? null : null);

      if (s.visual !== this.lastVisualState) {
        this.cancelAnimation();
        const reduce = doc.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        if (!reduce && s.visual === "no-match" && typeof this.svg.animate === "function") {
          this.animation = this.svg.animate(
            [
              { transform: "translateX(0)" },
              { transform: "translateX(-5px)" },
              { transform: "translateX(5px)" },
              { transform: "translateX(-2px)" },
              { transform: "translateX(0)" },
            ],
            { duration: 340, easing: "ease-out" }
          );
        } else if (!reduce && s.visual === "success" && typeof this.halo.animate === "function") {
          this.animation = this.halo.animate(
            [
              { opacity: 0, transform: "scale(.7)" },
              { opacity: 0.22, transform: "scale(1)" },
              { opacity: 0, transform: "scale(1.25)" },
            ],
            { duration: 600, easing: "ease-out", iterations: Infinity }
          );
        }
        this.lastVisualState = s.visual;
      }
    } catch (e) {
      log("setState failed", e);
    }
  },

  watchSuccess(element: HTMLElement | null): void {
    this.stopSuccess();
    this.setState("success");
    const deadline = Date.now() + 10000;
    const check = () => {
      if (!element) {
        if (Date.now() < deadline - 8500) {
          this._successTimer = setTimeout(check, 50);
          return;
        }
        this.stopSuccess();
        return;
      }
      const opacity = this.lockScreenOpacity(element);
      if (opacity === null || Date.now() >= deadline) {
        this.stopSuccess();
        return;
      }
      if (this.root) this.root.style.opacity = String(opacity);
      this._successTimer = setTimeout(check, 50);
    };
    check();
  },

  stopSuccess(): void {
    if (this._successTimer) {
      clearTimeout(this._successTimer);
      this._successTimer = null;
    }
    this.unmount(true);
  },

  unmount(force = false): void {
    if (this._successTimer && !force) return;
    if (this._successTimer) {
      clearTimeout(this._successTimer);
      this._successTimer = null;
    }
    this.cancelAnimation();
    try {
      if (this.root && this.root.parentNode) this.root.parentNode.removeChild(this.root);
    } catch {
      /* non-fatal */
    }
    this.root = null;
    this.svg = null;
    this.halo = null;
    this.labelEl = null;
    this.doc = null;
    this._onPress = null;
    this.lastVisualState = null;
    if (force) {
      this.currentStateName = null;
      this.currentOpts = {};
    }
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
    const locked = isLocked();
    if (locked !== this.lastKnown) {
      this.onStateChange(locked);
    } else if (locked && isEnabledLocal() && lockUI.currentStateName && lockUI.currentStateName !== "success") {
      // Keep re-evaluating layout as Steam's lock-screen entrance animation settles
      lockUI.renderCurrent();
    }
  },

  onStateChange(locked: boolean): void {
    this.lastKnown = locked;
    log(locked ? "lock screen up" : "lock screen gone");
    if (locked) {
      if (lockUI._successTimer) lockUI.stopSuccess();
      void this.beginVerify();
    } else {
      this.abort();
    }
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
          const screen = lockUI.lockScreenElement();
          lockUI.watchSuccess(screen);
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
