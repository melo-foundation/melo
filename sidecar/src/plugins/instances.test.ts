import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import { rmSync, writeFileSync, mkdirSync, existsSync, readFileSync } from "fs";
import { join, resolve } from "path";
import { execSync } from "child_process";
import { initPlugins, listPlugins, pluginSearch, pluginResolveStream, pluginRelated, sourceStatus, setPluginEnabled,
         addInstance, removeInstance, renameInstance, onSourceServer, pushPluginSettings, pluginCheck,
         _resetForTests } from "./manager";
import type { PluginGrants } from "./permissions";
import { tempDir } from "../test-temp";

const HOST = resolve(__dirname, "../../dist/melo-plugin-host.mjs");
let root: string;
beforeAll(() => { execSync("npm run build", { cwd: resolve(__dirname, "../..") }); }, 120000);

function writeServer(multi = true, server = false) {
  const dir = join(root, "plugins", "srv");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({
    id: "srv", name: "Srv", version: "1.0.0", apiVersion: 3, capabilities: ["source"], entry: { sidecar: "main.js" },
    source: { roles: ["stream", "catalogue", "recommender"] },
    sources: { kind: "server", ...(multi ? { multiInstance: true } : {}) },
    settings: [{ key: "tag", type: "text", label: "Tag" }, ...(server ? [{ key: "server", type: "text", label: "Server" }] : [])],
    ...(server ? { permissions: { server: "server" } } : {}),
  }));
  writeFileSync(join(dir, "a.wav"), "RIFF");
  writeFileSync(join(dir, "main.js"), `
export default function activate(melo) {
  melo.storage.set("seen", (melo.storage.get("seen") ?? 0) + 1);
  const who = () => melo.instance.id + "|" + melo.instance.name + "|" + (melo.settings.get("tag") ?? "");
  melo.registerSource({ id: "srv", name: "Srv",
    search: async () => ({ tracks: [{ id: "srv:1", title: who() }], continuation: null }),
    resolveStream: async (id) => ({ url: new URL("a.wav", import.meta.url).href, title: who() + "|" + id }),
    related: async (song) => ({ songs: [{ id: "srv:2", title: String(song.copy?.source) + "|" + String(song.copy?.id) }],
                                continuation: "" }),
  });
  melo.registerSource({ id: "srv-extra", name: "Extra", search: async () => ({ tracks: [] }),
                        resolveStream: async () => ({ url: "" }) });
}
`);
}

const until = (pred: () => boolean, ms = 8000) => new Promise<void>((res, rej) => {
  const t0 = Date.now();
  const iv = setInterval(() => {
    if (pred()) { clearInterval(iv); res(); }
    else if (Date.now() - t0 > ms) { clearInterval(iv); rej(new Error("timeout")); }
  }, 50);
});

let settings: Record<string, Record<string, unknown>>;
function boot(o: { instances?: Record<string, { plugin: string; name?: string }>; enabled?: Record<string, boolean> } = {}) {
  initPlugins({
    pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"), box: null, hostPath: HOST,
    enabled: o.enabled ?? { srv: true, "srv.abc123": true }, grants: {} as Record<string, PluginGrants>, onChanged: () => {},
    instances: o.instances ?? { "srv.abc123": { plugin: "srv" } },
    settingsFor: (id) => settings[id] ?? {},
  });
}
const running = () => listPlugins().filter((p) => p.state === "running").length;

beforeEach(() => {
  root = tempDir("melo-inst-");
  settings = { srv: { tag: "home" }, "srv.abc123": { tag: "work" } };
});
afterEach(async () => { await _resetForTests(); rmSync(root, { recursive: true, force: true }); });

describe("a plugin with two instances", () => {
  it("runs one process each, under its own id, with its own settings and data folder", async () => {
    writeServer();
    boot();
    await until(() => running() === 2);
    const rows = listPlugins();
    expect(rows.map((p) => [p.id, p.plugin])).toEqual([["srv", "srv"], ["srv.abc123", "srv"]]);
    expect(rows.every((p) => p.multiInstance)).toBe(true);
    const a = await pluginSearch("srv", "x"), b = await pluginSearch("srv.abc123", "x");
    expect(a.tracks[0]).toMatchObject({ id: "srv:1", source: "srv" });
    expect(b.tracks[0]).toMatchObject({ id: "srv.abc123:srv:1", source: "srv.abc123" });
    expect(a.tracks[0].title).toBe("srv|Srv · 1|home");
    expect(b.tracks[0].title).toBe("srv.abc123|Srv · 2|work");
    expect(JSON.parse(readFileSync(join(root, "plugin-data", "srv.abc123", "storage.json"), "utf8")).seen).toBe(1);
    expect(existsSync(join(root, "plugin-data", "srv", "storage.json"))).toBe(true);
  });

  it("registers one source an instance: the plugin's first, under the instance's id and name", async () => {
    writeServer();
    boot();
    await until(() => running() === 2);
    expect(listPlugins().map((p) => p.sources.map((s) => [s.id, s.name]))).toEqual([
      [["srv", "Srv · 1"]], [["srv.abc123", "Srv · 2"]]]);
    expect(sourceStatus("srv.abc123")).toMatchObject({ state: "running", pluginId: "srv.abc123" });
  });

  it("hands the plugin its own track ids, and leaves out a sibling's copy", async () => {
    writeServer();
    boot();
    await until(() => running() === 2);
    expect((await pluginResolveStream("srv.abc123", "srv.abc123:srv:7")).title).toBe("srv.abc123|Srv · 2|work|srv:7");
    expect((await pluginResolveStream("srv", "srv:7")).title).toBe("srv|Srv · 1|home|srv:7");
    const seed = (source: string, id: string) => ({ title: "t", artists: [], keys: [], copy: { source, id, media: "sound" as const } });
    const own = await pluginRelated("srv.abc123", seed("srv.abc123", "srv.abc123:srv:5"));
    expect(own.songs[0].title).toBe("srv|srv:5");
    expect(own.songs[0].copy).toMatchObject({ source: "srv.abc123", id: "srv.abc123:srv:2" });
    expect((await pluginRelated("srv.abc123", seed("srv", "srv:5"))).songs[0].title).toBe("undefined|undefined");
    expect((await pluginRelated("srv", seed("srv.abc123", "srv.abc123:srv:5"))).songs[0].title).toBe("undefined|undefined");
    expect((await pluginRelated("srv", seed("youtube", "abc"))).songs[0].title).toBe("youtube|abc");
  });

  it("names an instance by its Name; the only one by the plugin's", async () => {
    writeServer();
    boot({ instances: { "srv.abc123": { plugin: "srv", name: "work" } } });
    await until(() => running() === 2);
    expect(listPlugins().map((p) => p.name)).toEqual(["Srv · 1", "Srv · work"]);
    await _resetForTests();
    boot({ instances: {} });
    await until(() => running() === 1);
    expect(listPlugins().map((p) => p.name)).toEqual(["Srv"]);
  });

  it("each instance has its own switch", async () => {
    writeServer();
    boot({ enabled: { srv: true } });
    await until(() => running() === 1);
    expect(listPlugins().map((p) => [p.id, p.enabled])).toEqual([["srv", true], ["srv.abc123", false]]);
    setPluginEnabled("srv.abc123", true);
    await until(() => running() === 2);
    setPluginEnabled("srv", false);
    await until(() => running() === 1);
    expect(listPlugins().find((p) => p.state === "running")?.id).toBe("srv.abc123");
  });

  it("a plugin without multiInstance keeps one instance whatever is stored", async () => {
    writeServer(false);
    boot();
    await until(() => running() === 1);
    expect(listPlugins().map((p) => p.id)).toEqual(["srv"]);
    expect(listPlugins()[0].sources.map((s) => s.id)).toEqual(["srv", "srv-extra"]);
  });
});

describe("adding, removing and naming instances", () => {
  let saved: { instances: Record<string, unknown>; retired: Record<string, string> } | null;
  function bootSaving(o: { instances?: Record<string, { plugin: string; name?: string }>; retired?: Record<string, string>;
                           enabled?: Record<string, boolean>; grants?: Record<string, PluginGrants> } = {}) {
    saved = null;
    initPlugins({
      pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"), box: null, hostPath: HOST,
      enabled: o.enabled ?? { srv: true }, grants: o.grants ?? {}, onChanged: () => {},
      instances: o.instances ?? {}, retired: o.retired ?? {},
      saveInstances: (instances, retired) => { saved = { instances, retired }; },
      settingsFor: (id) => settings[id] ?? {},
    });
  }

  it("adds an instance turned off, with a new id that keeps the plugin's consent", async () => {
    writeServer();
    bootSaving();
    await until(() => running() === 1);
    const consent = listPlugins()[0].grants.consent;
    expect(consent).toMatch(/^[0-9a-f]{64}$/);
    const r = addInstance("srv") as { id: string };
    expect(r.id).toMatch(/^srv\.[a-z0-9]{6}$/);
    expect(saved!.instances[r.id]).toEqual({ plugin: "srv" });
    const row = listPlugins().find((p) => p.id === r.id)!;
    expect(row).toMatchObject({ enabled: false, plugin: "srv", name: "Srv · 2" });
    expect(row.grants.consent).toBe(consent);
    expect(listPlugins().find((p) => p.id === "srv")!.name).toBe("Srv · 1");
    expect(addInstance(r.id)).toMatchObject({ id: expect.stringMatching(/^srv\./) });
  });

  it("refuses a plugin without multiInstance", async () => {
    writeServer(false);
    bootSaving();
    expect(addInstance("srv")).toEqual({ error: "Srv can be added once" });
  });

  it("removes an instance and retires its id; the last one stays", async () => {
    writeServer();
    bootSaving({ instances: { "srv.abc123": { plugin: "srv" } }, enabled: { srv: true, "srv.abc123": true } });
    await until(() => running() === 2);
    expect(removeInstance("srv.abc123")).toEqual({ sources: ["srv.abc123"] });
    expect(listPlugins().map((p) => [p.id, p.name])).toEqual([["srv", "Srv"]]);
    expect(saved).toEqual({ instances: {}, retired: { "srv.abc123": "Srv · 2" } });
    expect(existsSync(join(root, "plugin-data", "srv.abc123"))).toBe(false);
    await expect(pluginSearch("srv.abc123", "x")).rejects.toThrow("no source srv.abc123");
    await expect(pluginResolveStream("srv.abc123", "srv.abc123:srv:1")).rejects.toThrow("Srv · 2 was removed.");
    expect(removeInstance("srv")).toEqual({ error: "The last one cannot be removed" });
  });

  it("removing the first leaves the other, and the removal holds through a relaunch", async () => {
    writeServer();
    bootSaving({ instances: { "srv.abc123": { plugin: "srv", name: "work" } }, enabled: { srv: true, "srv.abc123": true } });
    await until(() => running() === 2);
    expect(removeInstance("srv")).toEqual({ sources: ["srv"] });
    await until(() => running() === 1);
    expect(listPlugins().map((p) => [p.id, p.name, p.state])).toEqual([["srv.abc123", "Srv · work", "running"]]);
    const kept = saved!;
    await _resetForTests();
    bootSaving({ instances: kept.instances as never, retired: kept.retired, enabled: { srv: true, "srv.abc123": true } });
    await until(() => running() === 1);
    expect(listPlugins().map((p) => p.id)).toEqual(["srv.abc123"]);
    const added = addInstance("srv") as { id: string };
    expect(added.id).not.toBe("srv");
    expect(listPlugins().map((p) => p.id)).toEqual(["srv.abc123", added.id]);
  });

  it("renames an instance; an empty name goes back to the automatic one", async () => {
    writeServer();
    bootSaving({ instances: { "srv.abc123": { plugin: "srv" } }, enabled: { srv: true, "srv.abc123": true } });
    await until(() => running() === 2);
    renameInstance("srv.abc123", "  Srv · work ");
    expect(saved!.instances["srv.abc123"]).toEqual({ plugin: "srv", name: "work" });
    expect(listPlugins().find((p) => p.id === "srv.abc123")!.sources[0].name).toBe("Srv · work");
    expect((await pluginSearch("srv.abc123", "x")).tracks[0].title).toBe("srv.abc123|Srv · work|work");
    renameInstance("srv.abc123", "");
    expect(saved!.instances["srv.abc123"]).toEqual({ plugin: "srv" });
    expect(listPlugins().find((p) => p.id === "srv.abc123")!.name).toBe("Srv · 2");
  });

  it("takes the whole name as typed; the automatic name or an empty one goes back to automatic", async () => {
    writeServer();
    bootSaving({ instances: { "srv.abc123": { plugin: "srv" } }, enabled: { srv: true, "srv.abc123": true } });
    await until(() => running() === 2);
    const name = () => listPlugins().find((p) => p.id === "srv.abc123")!.name;
    renameInstance("srv.abc123", "Srv · attic");
    expect(saved!.instances["srv.abc123"]).toEqual({ plugin: "srv", name: "attic" });
    expect(name()).toBe("Srv · attic");
    renameInstance("srv.abc123", " Home server ");
    expect(saved!.instances["srv.abc123"]).toEqual({ plugin: "srv", title: "Home server" });
    expect(name()).toBe("Home server");
    expect(listPlugins().find((p) => p.id === "srv.abc123")!.sources[0].name).toBe("Home server");
    renameInstance("srv.abc123", "Srv · 2");
    expect(saved!.instances["srv.abc123"]).toEqual({ plugin: "srv" });
    renameInstance("srv.abc123", "Home server");
    renameInstance("srv.abc123", "");
    expect(saved!.instances["srv.abc123"]).toEqual({ plugin: "srv" });
    expect(name()).toBe("Srv · 2");
  });

  it("names the only instance by its title too", async () => {
    writeServer();
    bootSaving({ enabled: { srv: true } });
    await until(() => running() === 1);
    renameInstance("srv", "Living room");
    expect(listPlugins()[0].name).toBe("Living room");
    renameInstance("srv", "Srv");
    expect(saved!.instances.srv).toEqual({ plugin: "srv" });
    expect(listPlugins()[0].name).toBe("Srv");
  });
});

describe("each instance's own server", () => {
  it("opens to that instance alone, and names it", async () => {
    writeServer(true, true);
    settings = { srv: { server: "http://10.0.0.1:4533" }, "srv.abc123": { server: "http://10.0.0.2:4533" } };
    boot();
    await until(() => running() === 2);
    expect(onSourceServer("srv", "http://10.0.0.1:4533/x")).toBe(true);
    expect(onSourceServer("srv.abc123", "http://10.0.0.2:4533/x")).toBe(true);
    expect(onSourceServer("srv.abc123", "http://10.0.0.1:4533/x")).toBe(false);
    expect(listPlugins().map((p) => p.sources[0]?.name)).toEqual(["Srv · 10.0.0.1:4533", "Srv · 10.0.0.2:4533"]);
    settings["srv.abc123"] = { server: "http://nas.lan:4533" };
    pushPluginSettings("srv.abc123");
    expect(listPlugins().map((p) => [p.name, p.sources[0]?.name])).toEqual([
      ["Srv · 10.0.0.1:4533", "Srv · 10.0.0.1:4533"], ["Srv · nas.lan:4533", "Srv · nas.lan:4533"]]);
  });
});

describe("melo.setName", () => {
  it("renames a copy before the ' · ', with its account as the label", async () => {
    const dir = join(root, "plugins", "srv");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "srv", name: "Srv", version: "1.0.0", apiVersion: 3, capabilities: ["source"], entry: { sidecar: "main.js" },
      source: { roles: ["scrobbler"] }, sources: { kind: "scrobbler", multiInstance: true },
      settings: [{ key: "tag", type: "text", label: "Tag" }, { key: "server", type: "text", label: "Server" }],
      permissions: { scrobbling: true, server: "server" } }));
    writeFileSync(join(dir, "main.js"), `export default function activate(melo) {
      melo.registerSource({ id: "srv", name: "Srv", played: async () => ({}), check: async () => ({ ok: true, account: "anna" }) });
      melo.settings.on("changed", () => melo.setName(melo.settings.get("tag")));
    }`);
    settings = { srv: { tag: "Srv" }, "srv.abc123": { tag: "Srv" } };
    boot();
    await until(() => running() === 2);
    await pluginCheck("srv");
    await pluginCheck("srv.abc123");
    settings.srv = { tag: "Libre.fm" };
    pushPluginSettings("srv");
    await until(() => listPlugins()[0].name === "Libre.fm · anna");
    expect(listPlugins().map((p) => p.name)).toEqual(["Libre.fm · anna", "Srv · anna"]);
    settings["srv.abc123"] = { tag: "nas.lan:4533", server: "http://nas.lan:4533" };
    pushPluginSettings("srv.abc123");
    await until(() => listPlugins()[1].name === "nas.lan:4533 · anna");
    settings.srv = { tag: "x".repeat(101) };
    pushPluginSettings("srv");
    await new Promise((r) => setTimeout(r, 300));
    expect(listPlugins()[0].name).toBe("Libre.fm · anna");
  });
});
