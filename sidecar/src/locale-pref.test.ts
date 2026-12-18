import { describe, it, expect, beforeAll } from "vitest";
import { join } from "path";
import { setEnv } from "./env";
import { localePref, saveSettings, systemRegion, systemLocale, systemHl } from "./settings";
import { REGIONS, nearestSupported } from "./locales";
import { tempDir } from "./test-temp";

describe("localePref", () => {
  beforeAll(() => {
    const dir = tempDir("melo-locale-");
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: join(dir, "yt-dlp"), osPrefersDark: true, appVersion: "test" });
  });

  it("sends a regional language in YouTube's own case", () => {
    saveSettings({ language: "en-GB", region: "GB" });
    expect(localePref()).toEqual({ hl: "en-GB", gl: "GB" });
    saveSettings({ language: "zh-cn", region: "tw" });
    expect(localePref()).toEqual({ hl: "zh-CN", gl: "TW" });
  });

  it("sends a plain language as YouTube lists it", () => {
    saveSettings({ language: "de", region: "" });
    expect(localePref().hl).toBe("de");
  });
});

describe("systemRegion", () => {
  it("reads the region past a script or variant", () => {
    expect(systemRegion("en-GB")).toBe("GB");
    expect(systemRegion("zh-Hans-CN")).toBe("CN");
    expect(systemRegion("sr-RS-latin")).toBe("RS");
    expect(systemRegion("en-US-x-lvariant-euro")).toBe("US");
    expect(systemRegion("de")).toBe("");
  });
});

describe("a region YouTube does not offer", () => {
  it("sends no region", () => {
    saveSettings({ language: "en", region: "ZM" });
    expect(localePref().gl).toBeUndefined();
    saveSettings({ language: "en", region: "cn" });
    expect(localePref().gl).toBeUndefined();
  });

  it("is not offered in the picker", () => {
    const codes = REGIONS().map((r) => r.code);
    expect(codes).toContain("GB");
    expect(codes).not.toContain("ZM");
    expect(codes).not.toContain("CN");
  });
});

describe("the system language", () => {
  it("reads past an empty locale variable", () => {
    expect(systemLocale("und", { LC_ALL: "", LANG: "de_DE.UTF-8" })).toBe("de_DE");
    expect(systemLocale("und", { LC_MESSAGES: "", LANG: "fr_CA.UTF-8" })).toBe("fr_CA");
    expect(systemLocale("und", {})).toBe("en-US");
    expect(systemLocale("ja-JP", { LANG: "de_DE.UTF-8" })).toBe("ja-JP");
  });

  it("matches the whole system locale before its language", () => {
    expect(systemHl("en_GB")).toBe("en-GB");
    expect(systemHl("pt_PT")).toBe("pt-PT");
    expect(systemHl("pt_BR")).toBe("pt");
    expect(systemHl("zh_CN")).toBe("zh-CN");
    expect(systemHl("zh-Hans-CN")).toBe("zh-CN");
    expect(systemHl("zh-Hant-TW")).toBe("zh-TW");
    expect(systemHl("en-AU")).toBe("en");
    expect(systemHl("de_DE")).toBe("de");
    expect(systemHl("cy_GB")).toBe("");
  });

  it("maps the codes YouTube spells differently", () => {
    expect(nearestSupported("he-IL")).toBe("iw");
    expect(nearestSupported("nb")).toBe("no");
    expect(nearestSupported("nn-NO")).toBe("no");
    expect(nearestSupported("tl")).toBe("fil");
    expect(nearestSupported("de-DE")).toBe("de");
  });
});
