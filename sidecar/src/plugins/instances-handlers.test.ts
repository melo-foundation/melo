import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdirSync, rmSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { tempDir } from "../test-temp";

const HOST = resolve(__dirname, "../../dist/melo-plugin-host.mjs");
let root: string;
beforeEach(async () => {
  root = tempDir("melo-insth-");
  mkdirSync(join(root, "data", "plugins", "srv"), { recursive: true });
  mkdirSync(join(root, "music"), { recursive: true });
  vi.resetModules();
  const { setEnv } = await import("../env");
  setEnv({ dataDir: join(root, "data"), musicDir: join(root, "music"), ytdlpPath: "", osPrefersDark: true, appVersion: "test" });
  const dir = join(root, "data", "plugins", "srv");
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({
    id: "srv", name: "Srv", version: "1.0.0", apiVersion: 3, capabilities: ["source"], entry: { sidecar: "main.js" },
    source: { roles: ["stream", "catalogue"] }, sources: { kind: "server", multiInstance: true },
    settings: [{ key: "tag", type: "text", label: "Tag" }, { key: "password", type: "secret", label: "Password" }],
  }));
  writeFileSync(join(dir, "main.js"), `export default function activate(melo) {
  melo.registerSource({ id: "srv", name: "Srv", search: async () => ({ tracks: [] }), resolveStream: async () => ({ url: "" }) });
}\n`);
});
afterEach(async () => {
  const M = await import("./manager");
  await M._resetForTests();
  rmSync(root, { recursive: true, force: true });
});

async function boot() {
  const { loadSettings, saveSettings } = await import("../settings");
  const { pluginSettings } = await import("./settings-store");
  const M = await import("./manager");
  const s = loadSettings();
  M.initPlugins({
    pluginsDir: join(root, "data", "plugins"), pluginDataRoot: join(root, "data", "plugin-data"), box: null, hostPath: HOST,
    enabled: s.plugins?.enabled ?? {}, grants: s.plugins?.grants ?? {}, onChanged: () => {},
    settingsFor: (id, schema) => pluginSettings(id, schema),
    instances: s.plugins?.instances ?? {}, retired: s.plugins?.retired ?? {},
    saveInstances: (instances, retired) => {
      const now = loadSettings();
      saveSettings({ plugins: { ...(now.plugins ?? { enabled: {} }), instances, retired } });
    },
  });
  return M;
}

describe("the instance handlers", () => {
  it("add one turned off and saved; remove one from every list and store", async () => {
    const { loadSettings, saveSettings } = await import("../settings");
    saveSettings({
      plugins: { enabled: { srv: true, "srv.abc123": true }, grants: {},
                 settings: { srv: { tag: "home" }, "srv.abc123": { tag: "work" } },
                 instances: { "srv.abc123": { plugin: "srv", name: "work" } } },
      playOrder: ["downloaded", "srv.abc123", "youtube", "srv"], videoOrder: ["srv.abc123", "youtube"],
      sources: { search: ["youtube", "srv.abc123", "srv"], suggestions: ["youtube", "srv.abc123"] },
      scrobblers: { "srv.abc123": true, srv: false }, scrobblerLikes: { "srv.abc123": false },
    });
    const M = await boot();
    await vi.waitFor(() => expect(M.listPlugins().find((p) => p.id === "srv.abc123")?.state).toBe("running"),
                     { timeout: 8000 });
    const { addInstanceCall, removeInstanceCall } = await import("../handlers/index");
    const added = addInstanceCall("srv") as { id: string };
    expect(added.id).toMatch(/^srv\.[a-z0-9]{6}$/);
    expect(loadSettings().plugins.instances![added.id]).toEqual({ plugin: "srv" });
    expect(loadSettings().plugins.enabled[added.id]).toBe(false);

    expect(removeInstanceCall("srv.abc123")).toMatchObject({ plugins: expect.any(Array) });
    const s = loadSettings();
    expect(s.plugins.enabled).toEqual({ srv: true, [added.id]: false });
    expect(Object.keys(s.plugins.settings ?? {})).toEqual(["srv"]);
    expect(s.plugins.grants?.["srv.abc123"]).toBeUndefined();
    expect(s.plugins.instances).toEqual({ [added.id]: { plugin: "srv" } });
    expect(s.plugins.retired).toEqual({ "srv.abc123": "Srv · work" });
    expect(s.playOrder).toEqual(["downloaded", "youtube", "srv"]);
    expect(s.videoOrder).toEqual(["youtube"]);
    expect(s.sources).toEqual({ search: ["youtube", "srv"], suggestions: ["youtube"] });
    expect(s.scrobblers).toEqual({ srv: false });
    expect(s.scrobblerLikes).toEqual({});
    expect(removeInstanceCall("srv.abc123")).toEqual({ error: "Not installed" });
  });

  it("leaves unset lists unset", async () => {
    const { loadSettings, saveSettings } = await import("../settings");
    saveSettings({ plugins: { enabled: { srv: true }, grants: {}, instances: { "srv.abc123": { plugin: "srv" } } } });
    await boot();
    const { removeInstanceCall } = await import("../handlers/index");
    removeInstanceCall("srv.abc123");
    const s = loadSettings();
    expect(s.playOrder).toBeUndefined();
    expect(s.sources.search).toBeUndefined();
  });
});
