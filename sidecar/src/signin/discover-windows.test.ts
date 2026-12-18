import { describe, expect, it } from "vitest";
import { pickSignInBrowser } from "./browsers";
import {
  appPath, ASSOC_EXE, defaultProgId, discoverWindows, regFromSnapshot, type RegQuery,
} from "./discover-windows";

const env = { LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local", PROGRAMFILES: "C:\\Program Files",
              "PROGRAMFILES(X86)": "C:\\Program Files (x86)" };

const ASSOC = "HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https";
const APP_PATHS = "\\Microsoft\\Windows\\CurrentVersion\\App Paths\\";
const HKCU_APP = "HKCU\\Software" + APP_PATHS;
const HKLM_APP = "HKLM\\Software" + APP_PATHS;
const WOW_APP = "HKLM\\SOFTWARE\\WOW6432Node" + APP_PATHS;
const command = (hive: "HKCU" | "HKLM", progId: string) => `${hive}\\Software\\Classes\\${progId}\\shell\\open\\command|`;

const EDGE_X86 = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const FIREFOX = "C:\\Program Files\\Mozilla Firefox\\firefox.exe";
const ZEN = "C:\\Program Files\\Zen Browser\\zen.exe";
const FLOORP = "C:\\Program Files\\Ablaze Floorp\\floorp.exe";
const OPERA = "C:\\Users\\u\\AppData\\Local\\Programs\\Opera\\opera.exe";
const OPERA_GX = "C:\\Users\\u\\AppData\\Local\\Programs\\Opera GX\\opera.exe";

const snap = (m: Record<string, string>) => regFromSnapshot(m);
const noReg = snap({});
const files = (...have: string[]) => { const s = new Set(have); return (p: string) => s.has(p); };
const progIdIs = (progId: string, extra: Record<string, string> = {}) =>
  snap({ [`${ASSOC}\\UserChoice|ProgId`]: progId, ...extra });

describe("regFromSnapshot", () => {
  it("reads a value by key and name, ignoring case", () => {
    const reg = snap({ [`${ASSOC}\\UserChoice|ProgId`]: "ChromeHTML", [HKCU_APP + "brave.exe|"]: "C:\\B\\brave.exe" });
    expect(reg(ASSOC.toLowerCase() + "\\userchoice", "progid")).toBe("ChromeHTML");
    expect(reg(HKCU_APP + "brave.exe", null)).toBe("C:\\B\\brave.exe");
    expect(reg(HKCU_APP + "vivaldi.exe", null)).toBeNull();
  });

  it("a missing or malformed snapshot is no registry, not a throw", () => {
    for (const bad of [undefined, null, 7, "x", ["a"], { k: 5 }] as unknown[]) {
      expect(regFromSnapshot(bad)(`${ASSOC}\\UserChoice`, "ProgId")).toBeNull();
    }
  });
});

describe("discoverWindows", () => {
  it("Edge is found where Windows installs it with no registry", () => {
    const d = discoverWindows(noReg, env, files(EDGE_X86), true);
    expect(d.found).toEqual([{ id: "edge", label: "Edge", family: "chromium", packaging: "windows", argv: [EDGE_X86] }]);
    expect(d.preferred?.id).toBe("edge");
  });

  it("App Paths wins over the install folder", () => {
    const custom = "D:\\Apps\\Chrome\\chrome.exe";
    const folder = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
    const reg = snap({ [HKLM_APP + "chrome.exe|"]: `"${custom}"` });
    const d = discoverWindows(reg, env, files(custom, folder, EDGE_X86), true);
    expect(d.found.find((b) => b.id === "chrome")?.argv).toEqual([custom]);
  });

  it("App Paths is read from HKCU, then HKLM, then WOW6432Node, passing over paths that are gone", () => {
    const reg = snap({
      [HKCU_APP + "brave.exe|"]: "C:\\U\\brave.exe",
      [HKLM_APP + "brave.exe|"]: "C:\\M\\brave.exe",
      [HKCU_APP + "firefox.exe|"]: "C:\\Gone\\firefox.exe",
      [WOW_APP + "firefox.exe|"]: "C:\\W\\firefox.exe",
      [HKCU_APP + "vivaldi.exe|"]: "(value not set)",
    });
    const all = () => true;
    expect(appPath(reg, "brave.exe", all)).toBe("C:\\U\\brave.exe");
    expect(appPath(reg, "firefox.exe", files("C:\\W\\firefox.exe"))).toBe("C:\\W\\firefox.exe");
    expect(appPath(reg, "vivaldi.exe", all)).toBeNull();
  });

  it("the default comes from UserChoiceLatest before UserChoice", () => {
    const both = snap({ [`${ASSOC}\\UserChoiceLatest|ProgId`]: "BraveHTML", [`${ASSOC}\\UserChoice|ProgId`]: "ChromeHTML" });
    expect(defaultProgId(both)).toBe("BraveHTML");
    expect(defaultProgId(progIdIs("ChromeHTML"))).toBe("ChromeHTML");

    const brave = "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe";
    const chrome = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
    expect(discoverWindows(both, env, files(brave, chrome, EDGE_X86), true).preferred?.id).toBe("brave");
  });

  it("a Firefox ProgId with its install hash maps to Firefox", () => {
    const d = discoverWindows(progIdIs("FirefoxURL-308046B0AF4A39CB"), env, files(FIREFOX, EDGE_X86), true);
    expect(d.preferred).toMatchObject({ id: "firefox", family: "firefox", argv: [FIREFOX] });
  });

  it("a default Firefox without node:sqlite is reported as the skipped default", () => {
    const d = discoverWindows(progIdIs("FirefoxURL-308046B0AF4A39CB"), env, files(FIREFOX, EDGE_X86), false);
    expect(d.defaultSkipped).toEqual({ id: "firefox", label: "Firefox", packaging: "windows", why: "no-sqlite" });
    expect(d.preferred?.id).toBe("edge");
  });

  it("an unknown default (a Chrome-based browser melo does not know) falls back to Edge", () => {
    const thorium = "C:\\Users\\u\\AppData\\Local\\Thorium\\Application\\thorium.exe";
    const reg = progIdIs("ThoriumHTM", { [ASSOC_EXE]: thorium });
    const d = discoverWindows(reg, env, files(FIREFOX, EDGE_X86, thorium), true);
    expect(d.defaultSkipped).toBeUndefined();
    expect(d.preferred?.id).toBe("edge");
    expect(pickSignInBrowser(d)?.id).toBe("edge");
  });

  it("Zen as the default with Firefox installed prefers Zen", () => {
    const reg = progIdIs("FirefoxURL-A1B2C3D4", { [command("HKLM", "FirefoxURL-A1B2C3D4")]: `"${ZEN}" -osint -url "%1"` });
    const d = discoverWindows(reg, env, files(FIREFOX, ZEN, EDGE_X86), true);
    expect(d.preferred).toMatchObject({ id: "zen", argv: [ZEN] });
  });

  it("Floorp as the default with Firefox installed prefers Floorp", () => {
    const reg = progIdIs("FirefoxURL-E5F6", { [ASSOC_EXE]: FLOORP.toUpperCase() });
    const d = discoverWindows(reg, env, files(FIREFOX, FLOORP, EDGE_X86), true);
    expect(d.preferred).toMatchObject({ id: "floorp", argv: [FLOORP] });
  });

  it("an Opera GX default with Opera installed lists both, each by its name", () => {
    const launcher = "C:\\Users\\u\\AppData\\Local\\Programs\\Opera GX\\launcher.exe";
    const reg = progIdIs("Opera GXStable", { [command("HKCU", "Opera GXStable")]: `"${launcher}" -noautoupdate -- "%1"` });
    const d = discoverWindows(reg, env, files(OPERA, OPERA_GX, launcher), true);
    expect(d.found.map((b) => [b.id, b.label, b.argv[0]])).toEqual([
      ["opera", "Opera", OPERA], ["opera-gx", "Opera GX", OPERA_GX],
    ]);
    expect(d.preferred).toMatchObject({ id: "opera-gx", argv: [OPERA_GX] });
  });

  it("a plain Opera default with Opera GX installed prefers Opera", () => {
    const d = discoverWindows(progIdIs("OperaStable", { [ASSOC_EXE]: OPERA }), env, files(OPERA, OPERA_GX), true);
    expect(d.preferred).toMatchObject({ id: "opera", argv: [OPERA] });
  });

  it("Firefox Nightly as the default beside release Firefox is one Firefox row", () => {
    const nightly = "C:\\Program Files\\Firefox Nightly\\firefox.exe";
    const reg = progIdIs("FirefoxURL-6F193CCC56814779", { [ASSOC_EXE]: nightly });
    const d = discoverWindows(reg, env, files(FIREFOX, nightly), true);
    expect(d.found.filter((b) => b.id === "firefox").map((b) => b.argv[0])).toEqual([nightly]);
    expect(d.preferred).toMatchObject({ id: "firefox", argv: [nightly] });
  });

  it("a system Chrome as the default, with App Paths at a per-user Chrome, is one Chrome row", () => {
    const user = "C:\\Users\\u\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe";
    const system = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
    const reg = progIdIs("ChromeHTML", { [HKCU_APP + "chrome.exe|"]: user, [ASSOC_EXE]: system });
    const d = discoverWindows(reg, env, files(user, system), true);
    expect(d.found.filter((b) => b.id === "chrome").map((b) => b.argv[0])).toEqual([system]);
    expect(d.preferred).toMatchObject({ id: "chrome", argv: [system] });
  });

  it("a default program that is not a browser is never launched", () => {
    const openWith = "C:\\Windows\\System32\\OpenWith.exe";
    const reg = progIdIs("ChromeHTML", { [ASSOC_EXE]: openWith });
    const d = discoverWindows(reg, env, files(openWith, EDGE_X86), true);
    expect(d.found.map((b) => b.argv[0])).toEqual([EDGE_X86]);
    expect(d.preferred?.id).toBe("edge");
  });

  it("the open command's program comes before the ProgId's name", () => {
    const odd = "D:\\Portable\\Chrome\\chrome.exe";
    const reg = progIdIs("ChromeHTML", { [command("HKCU", "ChromeHTML")]: `"${odd}" --single-argument %1` });
    const d = discoverWindows(reg, env, files(odd, EDGE_X86), true);
    expect(d.preferred).toMatchObject({ id: "chrome", argv: [odd] });
  });

  it("Opera, Vivaldi and Chromium ProgIds map to their browsers", () => {
    const vivaldi = "C:\\Users\\u\\AppData\\Local\\Vivaldi\\Application\\vivaldi.exe";
    const chromium = "C:\\Users\\u\\AppData\\Local\\Chromium\\Application\\chrome.exe";
    const have = files(OPERA, vivaldi, chromium, EDGE_X86);
    const pick = (progId: string) => discoverWindows(progIdIs(progId), env, have, true).preferred?.id;
    expect(pick("OperaStable")).toBe("opera");
    expect(pick("VivaldiHTM.ABC123")).toBe("vivaldi");
    expect(pick("ChromiumHTM.XYZ")).toBe("chromium");
    expect(pick("MSEdgeHTM")).toBe("edge");
  });

  it("LibreWolf, Floorp, Zen and Waterfox are found where their installers put them", () => {
    const librewolf = "C:\\Program Files\\LibreWolf\\librewolf.exe";
    const waterfox = "C:\\Program Files\\Waterfox\\waterfox.exe";
    const floorpUser = "C:\\Users\\u\\AppData\\Local\\Ablaze Floorp\\floorp.exe";
    const d = discoverWindows(progIdIs("LibreWolfHTM"), env, files(librewolf, waterfox, floorpUser, ZEN), true);
    expect(d.found.map((b) => [b.id, b.argv[0]])).toEqual([
      ["librewolf", librewolf], ["floorp", floorpUser], ["zen", ZEN], ["waterfox", waterfox],
    ]);
    expect(d.preferred?.id).toBe("librewolf");
  });

  it("a Waterfox ProgId names Waterfox when only the command finds it", () => {
    const wf = "D:\\Waterfox\\waterfox.exe";
    const reg = progIdIs("WaterfoxURL-1234", { [command("HKLM", "WaterfoxURL-1234")]: `"${wf}" -osint -url "%1"` });
    expect(discoverWindows(reg, env, files(wf, EDGE_X86), true).preferred).toMatchObject({ id: "waterfox", argv: [wf] });
  });

  it("ungoogled-chromium is found as Chromium", () => {
    const ug = "C:\\Users\\u\\AppData\\Local\\Chromium\\Application\\chrome.exe";
    const d = discoverWindows(progIdIs("ChromiumHTM.ABCDEF"), env, files(ug, EDGE_X86), true);
    expect(d.preferred).toMatchObject({ id: "chromium", label: "Chromium", argv: [ug] });
  });

  it("Opera, Vivaldi and Firefox are found in their other install folders", () => {
    const opera = "C:\\Program Files\\Opera\\opera.exe";
    const vivaldi = "C:\\Program Files\\Vivaldi\\Application\\vivaldi.exe";
    const firefox = "C:\\Users\\u\\AppData\\Local\\Mozilla Firefox\\firefox.exe";
    const d = discoverWindows(noReg, env, files(opera, vivaldi, firefox), true);
    expect(d.found.map((b) => b.argv[0])).toEqual([vivaldi, opera, firefox]);
    const gx = "C:\\Program Files\\Opera GX\\opera.exe";
    expect(discoverWindows(noReg, env, files(gx), true).found.map((b) => [b.id, b.argv[0]])).toEqual([["opera-gx", gx]]);
  });

  it("Chrome's App Paths entry pointing at a Chromium build is Chromium, not Chrome", () => {
    const chromium = "C:\\Users\\u\\AppData\\Local\\Chromium\\Application\\chrome.exe";
    const reg = snap({ [HKCU_APP + "chrome.exe|"]: chromium });
    const d = discoverWindows(reg, env, files(chromium, EDGE_X86), true);
    expect(d.found.map((b) => [b.id, b.argv[0]])).toEqual([["chromium", chromium], ["edge", EDGE_X86]]);
  });

  it("reg failing is no browser, not a throw", () => {
    expect(discoverWindows(noReg, env, () => false, true)).toEqual({ preferred: null, found: [], skipped: [] });
    const throwing: RegQuery = () => { throw new Error("boom"); };
    expect(discoverWindows(throwing, env, files(EDGE_X86), true).preferred?.id).toBe("edge");
  });
});
