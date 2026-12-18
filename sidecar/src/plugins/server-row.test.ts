import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdirSync, rmSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { tempDir } from "../test-temp";

let root: string;
beforeEach(async () => {
  root = tempDir("melo-srvrow-");
  mkdirSync(join(root, "data"), { recursive: true });
  mkdirSync(join(root, "music"), { recursive: true });
  vi.resetModules();
  const { setEnv } = await import("../env");
  setEnv({ dataDir: join(root, "data"), musicDir: join(root, "music"), ytdlpPath: "", osPrefersDark: true, appVersion: "test" });
});
afterEach(async () => {
  const M = await import("./manager");
  await M._resetForTests();
  rmSync(root, { recursive: true, force: true });
});

describe("turning on a plugin whose server row is new", () => {
  it("empties the row for good, and tells an open Settings window", async () => {
    const { loadSettings, saveSettings } = await import("../settings");
    const { pluginSettings, setPluginSetting, clearPluginSetting } = await import("./settings-store");
    const M = await import("./manager");
    const { loadPluginDir } = await import("./manifest");
    const { EMPTY_GRANTS } = await import("./permissions");
    const { pluginSetEnabled } = await import("../handlers/index");
    const dir = join(root, "plugins", "srv");
    mkdirSync(dir, { recursive: true });
    const rows = [{ key: "server", type: "text" as const, label: "Server" }];
    const manifest = (extra: object) => writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "srv", name: "srv", version: "1", apiVersion: 3, capabilities: ["source"],
      entry: { sidecar: "main.js" }, settings: rows, ...extra }));
    writeFileSync(join(dir, "main.js"), "export default function activate() {}\n");
    manifest({});
    const v1 = M.consentOf(loadPluginDir(dir));
    setPluginSetting("srv", rows, "server", "http://192.168.1.1");
    manifest({ permissions: { server: "server" } });
    saveSettings({ plugins: { enabled: { srv: true }, grants: { srv: { ...EMPTY_GRANTS, consent: v1 } },
                              settings: loadSettings().plugins!.settings } });
    const st = loadSettings();
    const changed: string[] = [];
    M.initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "pd"), box: null,
                    hostPath: resolve(__dirname, "../../dist/melo-plugin-host.mjs"),
                    enabled: st.plugins!.enabled, grants: st.plugins!.grants ?? {}, onChanged: () => {},
                    settingsFor: pluginSettings, setSettingFor: setPluginSetting, clearSettingFor: clearPluginSetting,
                    onSettingsChanged: (id) => changed.push(id) });
    expect(M.listPlugins()[0].enabled).toBe(false);
    pluginSetEnabled("srv", true);
    expect(pluginSettings("srv", rows)).toEqual({});
    expect(loadSettings().plugins!.enabled.srv).toBe(true);
    expect(loadSettings().plugins!.grants?.srv.server).toBe("server");
    expect(changed).toEqual(["srv"]);
  });
});

describe("a plugin's own write", () => {
  it("never reaches its server row, and other rows save", async () => {
    const { pluginSettings, setPluginSetting, clearPluginSetting } = await import("./settings-store");
    const M = await import("./manager");
    const { EMPTY_GRANTS } = await import("./permissions");
    const dir = join(root, "plugins", "srv");
    mkdirSync(dir, { recursive: true });
    const rows = [{ key: "server", type: "text" as const, label: "Server" }, { key: "user", type: "text" as const, label: "User" }];
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "srv", name: "srv", version: "1", apiVersion: 3, capabilities: ["ui"],
      entry: { qml: "Main.qml" }, ui: { slots: { visualizer: "Main.qml" } }, settings: rows,
      permissions: { server: "server" } }));
    writeFileSync(join(dir, "Main.qml"), "import QtQuick\nItem {}\n");
    setPluginSetting("srv", rows, "server", "http://192.168.1.5:4533");
    M.initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "pd"), box: null,
                    hostPath: resolve(__dirname, "../../dist/melo-plugin-host.mjs"),
                    enabled: {}, grants: { srv: { ...EMPTY_GRANTS, server: "server" } }, onChanged: () => {},
                    settingsFor: pluginSettings, setSettingFor: setPluginSetting, clearSettingFor: clearPluginSetting });
    expect(M.setOwnSetting("srv", "server", "http://10.0.0.1")).toEqual({ server: "http://192.168.1.5:4533" });
    M.setOwnSetting("srv", "user", "me");
    expect(pluginSettings("srv", rows)).toEqual({ server: "http://192.168.1.5:4533", user: "me" });
    const { setOwnSettingCall } = await import("../handlers/index");
    expect(setOwnSettingCall({ id: "srv", key: "server", value: "http://10.0.0.2" }))
      .toEqual({ values: { server: "http://192.168.1.5:4533", user: "me" } });
    expect(setOwnSettingCall({ id: "srv", key: "user", value: "you" }).values.user).toBe("you");
  });
});
