import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import { cpSync, rmSync, writeFileSync, mkdirSync, readFileSync, existsSync, readdirSync } from "fs";
import { join, resolve } from "path";
import { execSync } from "child_process";
import { initPlugins, listPlugins, setPluginEnabled, rescanPlugins, _resetForTests, CHANGED_WARNING,
         loadFolder, unloadFolder, reloadPlugin } from "./manager";
import { inspectStaged, installStaged, discardStaged, clearStaging, rollBack, uninstallPlugin, hasBackup, newStagingDir } from "./install";
import type { PluginGrants } from "./permissions";
import { tempDir } from "../test-temp";

const HOST = resolve(__dirname, "../../dist/melo-plugin-host.mjs");
const FIXTURE = resolve(__dirname, "../../test-fixtures/sample-source");
let root: string;
let grants: Record<string, PluginGrants>;
beforeAll(() => { execSync("npm run build", { cwd: resolve(__dirname, "../..") }); }, 120000);
beforeEach(() => {
  root = tempDir("melo-inst-");
  mkdirSync(join(root, "plugins"), { recursive: true });
  grants = {};
});
afterEach(async () => { await _resetForTests(); rmSync(root, { recursive: true, force: true }); });

function boot(enabled: Record<string, boolean> = {}, bundledDir?: string) {
  initPlugins({ pluginsDir: join(root, "plugins"), bundledDir, pluginDataRoot: join(root, "plugin-data"),
                box: null, hostPath: HOST, enabled, grants, onChanged: () => {}, appVersion: "0.5.0" });
}
function stage(patch: Record<string, unknown> = {}, extra: Record<string, string> = {}): string {
  const dir = newStagingDir(root);
  cpSync(FIXTURE, dir, { recursive: true });
  const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ ...m, author: "melo", ...patch }));
  for (const [f, body] of Object.entries(extra)) writeFileSync(join(dir, f), body);
  return dir;
}
const sample = () => listPlugins().find((p) => p.id === "sample");
const until = (pred: () => boolean, ms = 8000) => new Promise<void>((res, rej) => {
  const t0 = Date.now();
  const iv = setInterval(() => {
    if (pred()) { clearInterval(iv); res(); }
    else if (Date.now() - t0 > ms) { clearInterval(iv); rej(new Error("timeout")); }
  }, 50);
});

describe("staging", () => {
  it("lives outside the plugins folder, so the scan never sees it", () => {
    boot();
    const dir = stage();
    expect(dir.startsWith(join(root, "plugin-staging"))).toBe(true);
    expect(rescanPlugins()).toEqual([]);
  });

  it("refuses a folder that is not one of melo's staged folders", () => {
    boot();
    const other = join(root, "elsewhere");
    cpSync(FIXTURE, other, { recursive: true });
    expect(inspectStaged(other)).toEqual({ error: "The file is damaged." });
    expect(inspectStaged(join(root, "plugin-staging", "..", "plugins"))).toEqual({ error: "The file is damaged." });
  });

  it("a start clears what a quit left staged", () => {
    boot();
    const dir = stage();
    clearStaging(root);
    expect(existsSync(dir)).toBe(false);
  });

  it("discard deletes the staged folder", () => {
    boot();
    const dir = stage();
    discardStaged(dir);
    expect(existsSync(dir)).toBe(false);
  });
});

describe("inspect", () => {
  it("names a new plugin, its author and its warnings", () => {
    boot();
    const r = inspectStaged(stage({ version: "0.2.0" }));
    expect(r).toMatchObject({ id: "sample", name: "Sample Source", version: "0.2.0", author: "melo",
                              action: "install", installed: "", warnings: ["Sees what you play."] });
  });

  it("refuses a file without SemVer or an author", () => {
    boot();
    expect(inspectStaged(stage({ version: "2024-01" }))).toEqual({ error: "Its version must look like 0.2.0." });
    expect(inspectStaged(stage({ author: undefined }))).toEqual({ error: "It names no author." });
  });

  it("refuses a plugin for a newer melo", () => {
    boot();
    expect(inspectStaged(stage({ minMelo: "0.6.0" }))).toEqual({ error: "Needs melo 0.6.0 or later." });
    expect(inspectStaged(stage({ minMelo: "0.5.0" }))).toMatchObject({ id: "sample" });
    expect(inspectStaged(stage({ minMelo: "0.6.0-preview" }))).toEqual({ error: "Needs melo 0.6.0-preview or later." });
  });

  it("refuses a manifest melo cannot load, with its own text", () => {
    boot();
    expect(inspectStaged(stage({ apiVersion: 99 }))).toEqual({ error: "apiVersion 99 unsupported (this melo speaks 1, 2, 3)" });
  });

  it("says update, reinstall or install older against the one installed", () => {
    cpSync(FIXTURE, join(root, "plugins", "sample"), { recursive: true });
    boot();
    expect(inspectStaged(stage({ version: "0.2.0" }))).toMatchObject({ action: "update", installed: "0.1.0" });
    expect(inspectStaged(stage({ version: "0.1.0" }))).toMatchObject({ action: "reinstall" });
    expect(inspectStaged(stage({ version: "0.0.9" }))).toMatchObject({ action: "older" });
  });

  it("lists only the new warning lines when an update asks for more", () => {
    cpSync(FIXTURE, join(root, "plugins", "sample"), { recursive: true });
    boot({ sample: true });
    const r = inspectStaged(stage({ version: "0.2.0", permissions: { rawNetwork: true } }));
    expect(r).toMatchObject({ action: "update", grows: true });
    expect((r as any).newWarnings.length).toBe(1);
    expect((r as any).newWarnings[0]).toMatch(/network/i);
    expect(inspectStaged(stage({ version: "0.2.0" }))).toMatchObject({ grows: false, newWarnings: [] });
  });
});

describe("install", () => {
  it("renames the staged folder into place; the plugin loads turned off", () => {
    boot();
    const dir = stage();
    installStaged(dir);
    expect(existsSync(dir)).toBe(false);
    expect(existsSync(join(root, "plugins", "sample", "manifest.json"))).toBe(true);
    expect(sample()).toMatchObject({ enabled: false, version: "0.1.0" });
  });

  it("an update keeps the old folder as the backup and the plugin on", async () => {
    cpSync(FIXTURE, join(root, "plugins", "sample"), { recursive: true });
    boot({ sample: true });
    await until(() => sample()?.state === "running");
    installStaged(stage({ version: "0.2.0" }));
    expect(sample()).toMatchObject({ version: "0.2.0", enabled: true });
    await until(() => sample()?.state === "running");
    expect(hasBackup("sample")).toBe(true);
    expect(JSON.parse(readFileSync(join(root, "plugin-backup", "sample", "manifest.json"), "utf8")).version).toBe("0.1.0");
  });

  it("an update into a folder named otherwise keeps that folder, so consent carries", async () => {
    cpSync(FIXTURE, join(root, "plugins", "my-copy"), { recursive: true });
    boot({ sample: true });
    await until(() => sample()?.state === "running");
    installStaged(stage({ version: "0.2.0" }));
    expect(readdirSync(join(root, "plugins"))).toEqual(["my-copy"]);
    await until(() => sample()?.state === "running");
  });

  it("a second update replaces the backup", () => {
    cpSync(FIXTURE, join(root, "plugins", "sample"), { recursive: true });
    boot();
    installStaged(stage({ version: "0.2.0" }));
    installStaged(stage({ version: "0.3.0" }));
    expect(JSON.parse(readFileSync(join(root, "plugin-backup", "sample", "manifest.json"), "utf8")).version).toBe("0.2.0");
  });

  it("an update that asks for more turns the plugin off unless the user agreed", async () => {
    cpSync(FIXTURE, join(root, "plugins", "sample"), { recursive: true });
    boot({ sample: true });
    await until(() => sample()?.state === "running");
    installStaged(stage({ version: "0.2.0", permissions: { rawNetwork: true } }));
    expect(sample()).toMatchObject({ enabled: false });
    expect(sample()!.warnings[0]).toBe(CHANGED_WARNING);
  });

  it("an update the user agreed to turns the plugin on with the new permissions", async () => {
    cpSync(FIXTURE, join(root, "plugins", "sample"), { recursive: true });
    boot({ sample: true });
    await until(() => sample()?.state === "running");
    installStaged(stage({ version: "0.2.0", permissions: { rawNetwork: true } }), { agreed: true });
    expect(sample()).toMatchObject({ enabled: true });
    expect(sample()!.grants.rawNetwork).toBe(true);
  });

  it("a damaged staged folder installs nothing", () => {
    boot();
    const dir = stage({ apiVersion: 99 });
    expect(() => installStaged(dir)).toThrow(/apiVersion/);
    expect(readdirSync(join(root, "plugins"))).toEqual([]);
  });

  it("refuses to overwrite a folder of another plugin", () => {
    const other = join(root, "plugins", "sample");
    cpSync(FIXTURE, other, { recursive: true });
    writeFileSync(join(other, "manifest.json"), JSON.stringify({
      ...JSON.parse(readFileSync(join(FIXTURE, "manifest.json"), "utf8")), id: "other" }));
    boot();
    expect(() => installStaged(stage())).toThrow("A folder named sample is already in the plugins folder.");
  });
});

describe("roll back and uninstall", () => {
  it("roll back puts the backup in place and drops it", async () => {
    cpSync(FIXTURE, join(root, "plugins", "sample"), { recursive: true });
    boot({ sample: true });
    await until(() => sample()?.state === "running");
    installStaged(stage({ version: "0.2.0" }, { "main.js": "throw new Error('broken')" }));
    await until(() => sample()?.state === "crashed" || sample()?.state === "error", 15000);
    rollBack("sample");
    expect(sample()).toMatchObject({ version: "0.1.0" });
    expect(hasBackup("sample")).toBe(false);
    await until(() => sample()?.state === "running");
  });

  it("uninstall deletes the folder and the backup, not the data", () => {
    cpSync(FIXTURE, join(root, "plugins", "sample"), { recursive: true });
    mkdirSync(join(root, "plugin-data", "sample"), { recursive: true });
    boot();
    installStaged(stage({ version: "0.2.0" }));
    uninstallPlugin("sample");
    expect(existsSync(join(root, "plugins", "sample"))).toBe(false);
    expect(hasBackup("sample")).toBe(false);
    expect(existsSync(join(root, "plugin-data", "sample"))).toBe(true);
    expect(sample()).toBeUndefined();
  });

  it("uninstall stops a running plugin", async () => {
    cpSync(FIXTURE, join(root, "plugins", "sample"), { recursive: true });
    boot({ sample: true });
    await until(() => sample()?.state === "running");
    uninstallPlugin("sample");
    expect(sample()).toBeUndefined();
    expect(setPluginEnabled("sample", true).find((p) => p.id === "sample")).toBeUndefined();
  });
});

describe("a plugin melo ships", () => {
  it("is not replaced by a file, and has no uninstall", () => {
    const shipped = join(root, "shipped");
    cpSync(FIXTURE, join(shipped, "sample"), { recursive: true });
    boot({}, shipped);
    expect(inspectStaged(stage({ version: "0.2.0" }))).toEqual({ error: "melo ships Sample Source; it updates with melo." });
    uninstallPlugin("sample");
    expect(existsSync(join(shipped, "sample", "manifest.json"))).toBe(true);
    expect(sample()).toBeDefined();
  });
});

describe("a scrobbler melo ships", () => {
  it("is ListenBrainz or Last.fm", () => {
    const build = readFileSync(resolve(__dirname, "../../build.mjs"), "utf8");
    expect(/BUNDLED_PLUGINS = \[([^\]]*)\]/.exec(build)![1]).toContain('"listenbrainz"');
    expect(/BUNDLED_PLUGINS = \[([^\]]*)\]/.exec(build)![1]).toContain('"lastfm"');
  });

  it("starts off: it scrobbles once the user adds it", () => {
    const shipped = join(root, "shipped");
    cpSync(resolve(__dirname, "../../../plugins/listenbrainz"), join(shipped, "listenbrainz"), { recursive: true });
    boot({}, shipped);
    expect(listPlugins().find((p) => p.id === "listenbrainz")).toMatchObject({ bundled: true, enabled: false });
  });

  it("Last.fm starts off too", () => {
    const shipped = join(root, "shipped");
    cpSync(resolve(__dirname, "../../../plugins/lastfm"), join(shipped, "lastfm"), { recursive: true });
    boot({}, shipped);
    expect(listPlugins().find((p) => p.id === "lastfm")).toMatchObject({ bundled: true, enabled: false });
  });
});

describe("VocaDB", () => {
  it("ships and starts on: it needs no account", () => {
    const build = readFileSync(resolve(__dirname, "../../build.mjs"), "utf8");
    expect(/BUNDLED_PLUGINS = \[([^\]]*)\]/.exec(build)![1]).toContain('"vocadb"');
    const shipped = join(root, "shipped");
    cpSync(resolve(__dirname, "../../../plugins/vocadb"), join(shipped, "vocadb"), { recursive: true });
    boot({}, shipped);
    expect(listPlugins().find((p) => p.id === "vocadb")).toMatchObject({ bundled: true, enabled: true, warnings: [] });
  });
});

describe("developer folders", () => {
  it("load from anywhere, turned off, and stay through a rescan", async () => {
    boot();
    const dev = join(root, "src", "my-plugin");
    cpSync(FIXTURE, dev, { recursive: true });
    expect(loadFolder(dev).find((p) => p.id === "sample")).toMatchObject({ dir: dev, enabled: false, devFolder: true });
    expect(rescanPlugins().find((p) => p.id === "sample")).toMatchObject({ devFolder: true });
  });

  it("refuse a folder whose id is installed, and a folder with no manifest", () => {
    cpSync(FIXTURE, join(root, "plugins", "sample"), { recursive: true });
    boot();
    const dev = join(root, "src", "copy");
    cpSync(FIXTURE, dev, { recursive: true });
    expect(() => loadFolder(dev)).toThrow("Sample Source is already installed.");
    expect(() => loadFolder(join(root, "src"))).toThrow("manifest.json missing");
  });

  it("reload reads the manifest again and restarts the plugin", async () => {
    boot();
    const dev = join(root, "src", "my-plugin");
    cpSync(FIXTURE, dev, { recursive: true });
    loadFolder(dev);
    setPluginEnabled("sample", true);
    await until(() => sample()?.state === "running");
    const m = JSON.parse(readFileSync(join(dev, "manifest.json"), "utf8"));
    writeFileSync(join(dev, "manifest.json"), JSON.stringify({ ...m, version: "0.1.1" }));
    reloadPlugin("sample");
    expect(sample()).toMatchObject({ version: "0.1.1", enabled: true });
    await until(() => sample()?.state === "running");
  });

  it("a reload that asks for more turns the plugin off until it is turned on again", async () => {
    boot();
    const dev = join(root, "src", "my-plugin");
    cpSync(FIXTURE, dev, { recursive: true });
    loadFolder(dev);
    setPluginEnabled("sample", true);
    await until(() => sample()?.state === "running");
    const m = JSON.parse(readFileSync(join(dev, "manifest.json"), "utf8"));
    writeFileSync(join(dev, "manifest.json"), JSON.stringify({ ...m, permissions: { rawNetwork: true } }));
    reloadPlugin("sample");
    expect(sample()).toMatchObject({ enabled: false });
    expect(sample()!.warnings[0]).toBe(CHANGED_WARNING);
  });

  it("unload forgets the folder and leaves it on disk", () => {
    boot();
    const dev = join(root, "src", "my-plugin");
    cpSync(FIXTURE, dev, { recursive: true });
    loadFolder(dev);
    expect(unloadFolder("sample").find((p) => p.id === "sample")).toBeUndefined();
    expect(existsSync(join(dev, "manifest.json"))).toBe(true);
  });
});

describe("a plugin with several instances", () => {
  const multi = () => {
    const dir = join(root, "plugins", "sample");
    cpSync(FIXTURE, dir, { recursive: true });
    const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({ ...m, sources: { multiInstance: true } }));
  };
  const bootMulti = () => initPlugins({
    pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"), box: null, hostPath: HOST,
    enabled: { sample: true, "sample.abc123": true }, grants, onChanged: () => {}, appVersion: "0.5.0",
    instances: { "sample.abc123": { plugin: "sample" } } });
  const ids = () => listPlugins().map((p) => [p.id, p.state]);

  it("uninstall from any instance stops them all; the folder put back brings them back", async () => {
    multi();
    bootMulti();
    await until(() => listPlugins().filter((p) => p.state === "running").length === 2);
    mkdirSync(join(root, "plugin-data", "sample.abc123"), { recursive: true });
    uninstallPlugin("sample.abc123");
    expect(ids()).toEqual([]);
    expect(existsSync(join(root, "plugins", "sample"))).toBe(false);
    expect(existsSync(join(root, "plugin-data", "sample.abc123"))).toBe(true);
    multi();
    rescanPlugins();
    await until(() => listPlugins().filter((p) => p.state === "running").length === 2);
    expect(ids()).toEqual([["sample", "running"], ["sample.abc123", "running"]]);
  });

  it("a rescan keeps every instance", async () => {
    multi();
    bootMulti();
    await until(() => listPlugins().filter((p) => p.state === "running").length === 2);
    rescanPlugins();
    expect(ids()).toEqual([["sample", "running"], ["sample.abc123", "running"]]);
  });

  it("reload starts every instance again", async () => {
    multi();
    bootMulti();
    await until(() => listPlugins().filter((p) => p.state === "running").length === 2);
    reloadPlugin("sample.abc123");
    await until(() => listPlugins().filter((p) => p.state === "running").length === 2);
    expect(ids()).toEqual([["sample", "running"], ["sample.abc123", "running"]]);
  });
});
