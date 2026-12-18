import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdirSync, rmSync } from "fs";
import { join } from "path";
import type { SettingsField } from "./ui-manifest";
import { tempDir } from "../test-temp";

let root: string, dir: string;
beforeEach(async () => {
  root = tempDir("melo-set-");
  dir = join(root, "data");
  const music = join(root, "music");
  mkdirSync(dir, { recursive: true });
  mkdirSync(music, { recursive: true });
  vi.resetModules();
  const { setEnv } = await import("../env");
  setEnv({ dataDir: dir, musicDir: music, ytdlpPath: "", osPrefersDark: true, appVersion: "test" });
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

const schema: SettingsField[] = [
  { key: "skin", type: "file", label: "Skin", dir: "skins", extensions: ["wsz"] },
  { key: "doubleSize", type: "toggle", label: "Double size", default: false },
  { key: "scroll", type: "select", label: "Scrolling", default: "always",
    options: [{ label: "Always", value: "always" }, { label: "Never", value: "never" }] },
];

describe("a refused setting", () => {
  it("is a value its field cannot hold, and the store keeps the old one", async () => {
    const { settingRefused, setPluginSetting, pluginSettings } = await import("./settings-store");
    const urls: SettingsField[] = [{ key: "server", type: "url", label: "Server", default: "" }];
    expect(settingRefused(urls, "server", "https://music.example.com")).toBe(false);
    expect(settingRefused(urls, "server", "")).toBe(false);
    expect(settingRefused(urls, "server", "not a url")).toBe(true);
    expect(settingRefused(urls, "server", "ftp://x")).toBe(true);
    expect(settingRefused(urls, "nokey", "x")).toBe(false);
    setPluginSetting("p", urls, "server", "https://a.example.com");
    setPluginSetting("p", urls, "server", "not a url");
    expect(pluginSettings("p", urls).server).toBe("https://a.example.com");
  });
});

describe("plugin settings", () => {
  it("returns manifest defaults when nothing is stored", async () => {
    const { pluginSettings } = await import("./settings-store");
    const v = pluginSettings("winamp", schema);
    expect(v.doubleSize).toBe(false);
    expect(v.scroll).toBe("always");
  });
  it("persists a set value and reads it back", async () => {
    const { pluginSettings, setPluginSetting } = await import("./settings-store");
    setPluginSetting("winamp", schema, "doubleSize", true);
    expect(pluginSettings("winamp", schema).doubleSize).toBe(true);
  });
  it("survives a fresh read of the settings file (values reach disk)", async () => {
    const { setPluginSetting } = await import("./settings-store");
    setPluginSetting("winamp", schema, "doubleSize", true);
    vi.resetModules();
    const { setEnv } = await import("../env");
    setEnv({ dataDir: dir, musicDir: join(root, "music"), ytdlpPath: "", osPrefersDark: true, appVersion: "test" });
    const { pluginSettings } = await import("./settings-store");
    expect(pluginSettings("winamp", schema).doubleSize).toBe(true);
  });
  it("refuses to store a key that is not in the schema", async () => {
    const { pluginSettings, setPluginSetting } = await import("./settings-store");
    const { loadSettings } = await import("../settings");
    setPluginSetting("winamp", schema, "notARealKey", 1);
    expect(pluginSettings("winamp", schema)).not.toHaveProperty("notARealKey");
    expect(loadSettings().plugins.settings?.winamp ?? {}).not.toHaveProperty("notARealKey");
  });
  it("drops a stored key the schema no longer declares", async () => {
    const { pluginSettings, setPluginSetting } = await import("./settings-store");
    setPluginSetting("winamp", schema, "doubleSize", true);
    const shrunk = schema.filter((f) => f.key !== "doubleSize");
    expect(pluginSettings("winamp", shrunk)).not.toHaveProperty("doubleSize");
  });
  it("carries no value for an action field", async () => {
    const { pluginSettings, setPluginSetting } = await import("./settings-store");
    const { loadSettings } = await import("../settings");
    const withAction: SettingsField[] = [...schema, { key: "reset", type: "action", label: "Reset", default: "x" }];
    expect(pluginSettings("winamp", withAction)).not.toHaveProperty("reset");
    setPluginSetting("winamp", withAction, "reset", true);
    expect(pluginSettings("winamp", withAction)).not.toHaveProperty("reset");
    expect(loadSettings().plugins.settings?.winamp ?? {}).not.toHaveProperty("reset");
  });
  it("keeps two plugins' values apart", async () => {
    const { pluginSettings, setPluginSetting } = await import("./settings-store");
    setPluginSetting("winamp", schema, "doubleSize", true);
    setPluginSetting("other", schema, "doubleSize", false);
    expect(pluginSettings("winamp", schema).doubleSize).toBe(true);
    expect(pluginSettings("other", schema).doubleSize).toBe(false);
  });
  it("survives a schema that gained a field after values were stored", async () => {
    const { pluginSettings, setPluginSetting } = await import("./settings-store");
    setPluginSetting("winamp", schema, "doubleSize", true);
    const grown: SettingsField[] = [...schema, { key: "newThing", type: "toggle", label: "New", default: true }];
    const v = pluginSettings("winamp", grown);
    expect(v.doubleSize).toBe(true);
    expect(v.newThing).toBe(true);
  });
  it("setting one key leaves the other keys of the same plugin alone", async () => {
    const { pluginSettings, setPluginSetting } = await import("./settings-store");
    setPluginSetting("winamp", schema, "doubleSize", true);
    setPluginSetting("winamp", schema, "scroll", "never");
    const v = pluginSettings("winamp", schema);
    expect(v.doubleSize).toBe(true);
    expect(v.scroll).toBe("never");
  });
  it("does not clobber the plugin enable map", async () => {
    const { saveSettings, loadSettings } = await import("../settings");
    saveSettings({ plugins: { enabled: { winamp: true } } });
    const { setPluginSetting } = await import("./settings-store");
    setPluginSetting("winamp", schema, "doubleSize", true);
    expect(loadSettings().plugins.enabled.winamp).toBe(true);
  });
  it("round-trips plugin grants", async () => {
    const { saveSettings, loadSettings } = await import("../settings");
    saveSettings({ plugins: { enabled: { winamp: true },
      grants: { winamp: { ui: true, rawNetwork: false, intercept: ["play"], browserStorage: [], storageSeen: [], scrobbling: true } } } });
    expect(loadSettings().plugins.grants?.winamp).toEqual(
      { ui: true, rawNetwork: false, intercept: ["play"], browserStorage: [], storageSeen: [], scrobbling: true });
  });
});

describe("plugin setting values", () => {
  const rows: SettingsField[] = [
    ...schema,
    { key: "vol", type: "slider", label: "Volume", from: 0, to: 10, step: 1, default: 5 },
    { key: "token", type: "text", label: "Token", default: "" },
  ];
  it.each([
    ["doubleSize", "yes"], ["scroll", "sometimes"], ["vol", 11], ["vol", "5"], ["vol", Number.NaN],
    ["token", "x".repeat(4097)], ["token", { big: true }], ["skin", "../../settings.v2.json"],
  ])("drops %s = %s", async (key, value) => {
    const { pluginSettings, setPluginSetting } = await import("./settings-store");
    const before = pluginSettings("winamp", rows)[key as string];
    setPluginSetting("winamp", rows, key as string, value);
    expect(pluginSettings("winamp", rows)[key as string]).toEqual(before);
  });
  it.each([["doubleSize", true], ["scroll", "never"], ["vol", 7], ["token", "abc"], ["skin", "base.wsz"]])
    ("keeps %s = %s", async (key, value) => {
      const { pluginSettings, setPluginSetting } = await import("./settings-store");
      setPluginSetting("winamp", rows, key as string, value);
      expect(pluginSettings("winamp", rows)[key as string]).toEqual(value);
    });
});

describe("a cleared setting", () => {
  it("reads as empty again, and the other keys stay", async () => {
    const { setPluginSetting, clearPluginSetting, pluginSettings } = await import("./settings-store");
    const rows: SettingsField[] = [{ key: "server", type: "text", label: "Server" },
                                   { key: "user", type: "text", label: "User" }];
    setPluginSetting("p", rows, "server", "http://192.168.1.1");
    setPluginSetting("p", rows, "user", "me");
    clearPluginSetting("p", "server");
    clearPluginSetting("q", "server");
    expect(pluginSettings("p", rows)).toEqual({ user: "me" });
  });
});

describe("a row kept for each profile", () => {
  const rows: SettingsField[] = [
    { key: "user", type: "text", label: "User" },
    { key: "token", type: "secret", label: "User token", perProfile: true },
    { key: "region", type: "text", label: "Region", default: "EU", perProfile: true },
  ];

  it("holds one value per account slot, and the page reads and writes the profile in use", async () => {
    const { pluginSettings, setPluginSetting, profileSettings } = await import("./settings-store");
    setPluginSetting("lb", rows, "token", "tok-a", "slotA");
    setPluginSetting("lb", rows, "token", "tok-b", "slotB");
    setPluginSetting("lb", rows, "user", "me");
    expect(pluginSettings("lb", rows, "slotA")).toEqual({ user: "me", token: "tok-a", region: "EU" });
    expect(pluginSettings("lb", rows, "slotB")).toEqual({ user: "me", token: "tok-b", region: "EU" });
    expect(pluginSettings("lb", rows, "slotC")).toEqual({ user: "me", token: "", region: "EU" });
    expect(profileSettings("lb", rows)).toEqual({
      accounts: { slotA: { token: "tok-a" }, slotB: { token: "tok-b" } }, blank: { token: "", region: "EU" } });
  });

  it("a per-profile row with no slot is neither read nor written", async () => {
    const { pluginSettings, setPluginSetting, profileSettings } = await import("./settings-store");
    setPluginSetting("lb", rows, "token", "tok");
    expect(pluginSettings("lb", rows)).toEqual({});
    expect(profileSettings("lb", rows).accounts).toEqual({});
  });

  it("a slot that is not a slot is refused", async () => {
    const { setPluginSetting, profileSettings } = await import("./settings-store");
    setPluginSetting("lb", rows, "token", "tok", "../x");
    setPluginSetting("lb", rows, "token", "tok", "a@b");
    expect(profileSettings("lb", rows).accounts).toEqual({});
  });
});

describe("a secret on Windows", () => {
  it("is refused past 2560 bytes of UTF-8", async () => {
    const { fitsField } = await import("./settings-store");
    const f: SettingsField = { key: "token", type: "secret", label: "Token" };
    expect(fitsField(f, "a".repeat(2560), "win32")).toBe(true);
    expect(fitsField(f, "a".repeat(2561), "win32")).toBe(false);
    expect(fitsField(f, "é".repeat(1281), "win32")).toBe(false);
    expect(fitsField(f, "a".repeat(4096), "linux")).toBe(true);
  });
});

describe("a list row", () => {
  const shares: SettingsField[] = [{ key: "shares", type: "list", label: "Shares", items: [
    { key: "address", type: "text", label: "Address" },
    { key: "user", type: "text", label: "User" },
    { key: "password", type: "secret", label: "Password" },
  ] }];

  it("holds entries, each keyed, with its secret per entry", async () => {
    const { pluginSettings, setPluginSetting } = await import("./settings-store");
    const { heldSecret } = await import("./secrets");
    const v = setPluginSetting("share", shares, "shares", [
      { address: "smb://a/m", user: "anna", password: "secret-a-7Q" },
      { address: "smb://b/m", user: "", password: "secret-b-7Q" },
    ]);
    const list = v.shares as Record<string, string>[];
    expect(list.map((e) => [e.address, e.user, e.password])).toEqual([["smb://a/m", "anna", "secret-a-7Q"], ["smb://b/m", "", "secret-b-7Q"]]);
    expect(list[0].key).toMatch(/^[0-9a-z]{1,64}$/);
    expect(list[0].key).not.toBe(list[1].key);
    expect(heldSecret(`share/password@${list[1].key}`)).toBe("secret-b-7Q");
    const { loadSettings } = await import("../settings");
    expect(JSON.stringify(loadSettings().plugins?.settings?.share)).not.toContain("secret-b-7Q");
    expect(pluginSettings("share", shares).shares).toEqual(list);
  });

  it("keeps an entry's secret when it is written without one, and clears a removed entry's", async () => {
    const { pluginSettings, setPluginSetting } = await import("./settings-store");
    const { heldSecret } = await import("./secrets");
    const [a, b] = setPluginSetting("share", shares, "shares", [
      { address: "smb://a/m", password: "secret-a-7Q" }, { address: "smb://b/m", password: "secret-b-7Q" }]).shares as Record<string, string>[];
    setPluginSetting("share", shares, "shares", [{ key: a.key, address: "smb://a/m", user: "x" }]);
    expect(pluginSettings("share", shares).shares).toEqual([{ key: a.key, address: "smb://a/m", user: "x", password: "secret-a-7Q" }]);
    expect(heldSecret(`share/password@${b.key}`)).toBeUndefined();
  });

  it("takes today's single rows as its first entry", async () => {
    const { pluginSettings, setPluginSetting } = await import("./settings-store");
    const flat: SettingsField[] = [{ key: "address", type: "text", label: "Address" }, { key: "user", type: "text", label: "User" },
                                   { key: "password", type: "secret", label: "Password" }];
    setPluginSetting("share", flat, "address", "smb://nas/music");
    setPluginSetting("share", flat, "user", "anna");
    setPluginSetting("share", flat, "password", "pw");
    expect(pluginSettings("share", shares).shares).toEqual([{ key: "", address: "smb://nas/music", user: "anna", password: "pw" }]);
    setPluginSetting("share", shares, "shares", []);
    expect(pluginSettings("share", shares).shares).toEqual([]);
  });

  it("refuses what is not a list of its entries", async () => {
    const { settingRefused } = await import("./settings-store");
    expect(settingRefused(shares, "shares", "")).toBe(true);
    expect(settingRefused(shares, "shares", [{ address: 3 }])).toBe(true);
    expect(settingRefused(shares, "shares", [{ key: "../x", address: "a" }])).toBe(true);
    expect(settingRefused(shares, "shares", [{ key: "k", address: "a" }, { key: "k", address: "b" }])).toBe(true);
    expect(settingRefused(shares, "shares", [{ address: "a" }])).toBe(false);
  });
});
