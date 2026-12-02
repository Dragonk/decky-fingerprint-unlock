import { describe, expect, it } from "vitest";
import { detectSpUrlLanguage, fingerLabel, hintText, pickLang, setLang, t } from "../src/i18n";

describe("i18n", () => {
  it("picks Polish from Steam language or navigator when auto", () => {
    expect(pickLang("en-US", "polish", "auto")).toBe("pl");
    expect(pickLang("pl-PL", "english", "auto")).toBe("pl");
    expect(pickLang("en-US", "english", "auto")).toBe("en");
  });

  it("respects manual language override", () => {
    expect(pickLang("pl-PL", "polish", "en")).toBe("en");
    expect(pickLang("en-US", "english", "pl")).toBe("pl");
  });

  it("extracts LANGUAGE query parameter from SP URL search", () => {
    expect(detectSpUrlLanguage("?IN_GAME=0&LANGUAGE=polish&COUNTRY=PL")).toBe("polish");
    expect(detectSpUrlLanguage("")).toBeUndefined();
  });

  it("translates UI strings, placeholders, fingers, and hints", () => {
    setLang("pl");
    expect(t("Touch the fingerprint sensor")).toBe("Przyłóż palec do czytnika");
    expect(t("Sensor cooling down, {0}s", [12])).toBe("Chłodzenie sensora, 12s");
    expect(fingerLabel("right-index-finger")).toBe("Prawy palec wskazujący");
    expect(hintText("ft9769_detected")).toContain("2808:a78a");

    setLang("en");
    expect(t("Touch the fingerprint sensor")).toBe("Touch the fingerprint sensor");
    expect(fingerLabel("right-index-finger")).toBe("Right index finger");
    expect(hintText("ft9769_detected")).toContain("FocalTech FT9769 ESS");
  });
});
