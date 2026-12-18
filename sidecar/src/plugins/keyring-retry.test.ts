import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdirSync, rmSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { tempDir } from "../test-temp";

let root: string;
beforeEach(async () => {
  root = tempDir("melo-retry-");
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

describe("a keyring that did not answer", () => {
  it("is asked again by an opened page only, and the same answer refreshes nothing", async () => {
    const { pluginSettings, setPluginSetting, clearPluginSetting } = await import("./settings-store");
    const M = await import("./manager");
    const S = await import("./secrets");
    const H = await import("../handlers/index");
    const dir = join(root, "plugins", "jf");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "jf", name: "jf", version: "1", apiVersion: 3, capabilities: ["ui"],
      entry: { qml: "Main.qml" }, ui: { slots: { visualizer: "Main.qml" } },
      settings: [{ key: "password", type: "secret", label: "Password" }] }));
    writeFileSync(join(dir, "Main.qml"), "import QtQuick\nItem {}\n");
    M.initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "pd"), box: null,
                    hostPath: resolve(__dirname, "../../dist/melo-plugin-host.mjs"),
                    enabled: {}, grants: {}, onChanged: () => {},
                    settingsFor: pluginSettings, setSettingFor: setPluginSetting, clearSettingFor: clearPluginSetting });
    const sent: string[] = [];
    S.connectKeyring((m) => sent.push(m));
    S.askKeyring({});
    expect(H.keyringAnswerCall({ values: {}, keyring: "retry", saved: [] })).toEqual(["jf"]);
    H.getSettingsCall({ id: "jf" });
    expect(sent).toEqual(["secrets/load"]);
    H.getSettingsCall({ id: "jf", ask: true });
    expect(sent).toEqual(["secrets/load", "secrets/load"]);
    expect(H.keyringAnswerCall({ values: {}, keyring: "retry", saved: [] })).toEqual([]);
    expect(H.keyringAnswerCall({ values: { "jf/password": "pw" }, keyring: "ok", saved: [] })).toEqual(["jf"]);
  });
});

describe("a keyring turned off", () => {
  it("is answered, holds secrets for the session and says off", async () => {
    const { pluginSettings, setPluginSetting, clearPluginSetting } = await import("./settings-store");
    const M = await import("./manager");
    const S = await import("./secrets");
    const H = await import("../handlers/index");
    const dir = join(root, "plugins", "jf");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "jf", name: "jf", version: "1", apiVersion: 3, capabilities: ["ui"],
      entry: { qml: "Main.qml" }, ui: { slots: { visualizer: "Main.qml" } },
      settings: [{ key: "password", type: "secret", label: "Password" }] }));
    writeFileSync(join(dir, "Main.qml"), "import QtQuick\nItem {}\n");
    M.initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "pd"), box: null,
                    hostPath: resolve(__dirname, "../../dist/melo-plugin-host.mjs"),
                    enabled: {}, grants: {}, onChanged: () => {},
                    settingsFor: pluginSettings, setSettingFor: setPluginSetting, clearSettingFor: clearPluginSetting });
    S.connectKeyring(() => {});
    S.askKeyring({});
    H.keyringAnswerCall({ values: { "jf/password": "pw" }, keyring: "off", saved: [] });
    expect(S.keyringAnswered()).toBe(true);
    expect(H.getSettingsCall({ id: "jf" })).toEqual({ values: { password: "pw" }, keyring: "off" });
  });
});

describe("a user's plugin call while the keyring did not answer", () => {
  it("asks the keyring once, however many calls are under way", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { pluginSettings, setPluginSetting, clearPluginSetting } = await import("./settings-store");
    const M = await import("./manager");
    const S = await import("./secrets");
    const H = await import("../handlers/index");
    const dir = join(root, "plugins", "jf");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "jf", name: "Jellyfin", version: "1", apiVersion: 3, capabilities: ["source"], entry: { sidecar: "main.js" },
      settings: [{ key: "password", type: "secret", label: "Password" }] }));
    writeFileSync(join(dir, "main.js"), "export default function activate() {}\n");
    const plain = join(root, "plugins", "plain");
    mkdirSync(plain, { recursive: true });
    writeFileSync(join(plain, "manifest.json"), JSON.stringify({
      id: "plain", name: "Plain", version: "1", apiVersion: 3, capabilities: ["source"], entry: { sidecar: "main.js" } }));
    writeFileSync(join(plain, "main.js"), "export default function activate() {}\n");
    M.initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "pd"), box: null,
                    hostPath: resolve(__dirname, "../../dist/melo-plugin-host.mjs"),
                    enabled: {}, grants: {}, onChanged: () => {},
                    settingsFor: pluginSettings, setSettingFor: setPluginSetting, clearSettingFor: clearPluginSetting });
    const sent: string[] = [];
    S.connectKeyring((m) => sent.push(m));
    S.askKeyring({});
    H.keyringAnswerCall({ values: {}, keyring: "retry", saved: [] });
    await H.pluginStream("plain", "p:1").catch(() => {});
    expect(sent).toEqual(["secrets/load"]);
    await H.pluginStream("jf", "jf:0").catch(() => {});
    expect(sent).toEqual(["secrets/load"]);
    vi.setSystemTime(Date.now() + 61_000);
    await H.pluginStream("jf", "jf:0", { prefetch: true }).catch(() => {});
    expect(sent).toEqual(["secrets/load"]);
    await H.pluginStream("jf", "jf:0", { level: true }).catch(() => {});
    expect(sent).toEqual(["secrets/load"]);
    expect(H.headStreamAsk(true)).toEqual({ level: true });
    expect(H.headStreamAsk(false)).toEqual({ listen: true });
    await Promise.all([H.pluginStream("jf", "jf:1").catch(() => {}), H.pluginStream("jf", "jf:2").catch(() => {})]);
    expect(sent).toEqual(["secrets/load", "secrets/load"]);
    H.keyringAnswerCall({ values: {}, keyring: "retry", saved: [] });
    vi.setSystemTime(Date.now() + 59_000);
    await H.pluginStream("jf", "jf:3").catch(() => {});
    expect(sent).toEqual(["secrets/load", "secrets/load"]);
    H.getSettingsCall({ id: "jf", ask: true });
    expect(sent).toEqual(["secrets/load", "secrets/load", "secrets/load"]);
    H.keyringAnswerCall({ values: {}, keyring: "retry", saved: [] });
    vi.setSystemTime(Date.now() + 61_000);
    await H.pluginStream("jf", "jf:3").catch(() => {});
    expect(sent).toEqual(["secrets/load", "secrets/load", "secrets/load", "secrets/load"]);
    H.keyringAnswerCall({ values: { "jf/password": "pw" }, keyring: "ok", saved: [] });
    await H.pluginStream("jf", "jf:4").catch(() => {});
    expect(sent).toHaveLength(4);
    vi.useRealTimers();
  });
});
