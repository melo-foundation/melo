import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { rmSync, mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { pathToFileURL } from "url";
import { initPlugins, listPlugins, setPluginEnabled, pluginSearch, pluginResolveStream, pluginCheck, sourceList,
         downloadUrlAllowed, sourceLocality, _resetForTests, type BuiltinSource } from "./manager";
import { tempDir } from "../test-temp";

let root: string;
let values: Record<string, unknown>;
beforeEach(() => { root = tempDir("melo-builtin-"); values = {}; });
afterEach(async () => { await _resetForTests(); rmSync(root, { recursive: true, force: true }); });

const music = () => join(root, "music");
const started: Array<Record<string, unknown> | null> = [];
const demo: BuiltinSource = {
  id: "demo", name: "Demo folder", kind: "folder", roles: ["stream", "catalogue"],
  settings: [{ key: "path", type: "text", label: "Folder", connect: true }],
  check: async (s) => { if (!s.path) throw new Error("Choose a folder."); return { ok: true, account: "2 songs" }; },
  search: async (q, s) => ({ tracks: [{ id: "a.mp3", source: "demo", title: `${q} a`, channel: "X", duration: 1,
                                    thumbnail: s.pic ? String(s.pic) : "" }] }),
  resolveStream: async (id, s) => ({ url: pathToFileURL(join(String(s.path), id)).href }),
  roots: (s) => s.path ? [String(s.path)] : [],
  pictures: (s) => s.path ? [join(String(s.path), "covers")] : [],
  origins: () => ["http://127.0.0.1:4321"],
  start: (s) => { started.push(s); },
};

function boot(enabled: Record<string, boolean> = {}) {
  initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"), box: null,
                hostPath: "/nonexistent", enabled, grants: {}, onChanged: () => {}, builtins: [demo],
                settingsFor: () => values });
}

describe("melo's own sources", () => {
  it("say where their streams are: this computer, maybe the local network, or the internet", () => {
    initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"), box: null,
                  hostPath: "/nonexistent", enabled: {}, grants: {}, onChanged: () => {}, settingsFor: () => values,
                  builtins: [{ ...demo, locality: "here" }, { ...demo, id: "lan", locality: "maybe" }, { ...demo, id: "far" }] });
    expect(sourceLocality("demo")).toBe("here");
    expect(sourceLocality("lan")).toBe("maybe");
    expect(sourceLocality("far")).toBe("internet");
    expect(sourceLocality("youtube")).toBe("internet");
  });


  it("are listed, built in, and off until added", () => {
    boot();
    expect(listPlugins().find((p) => p.id === "demo")).toMatchObject({ builtin: true, enabled: false, kind: "folder",
      connect: ["path"], sourceRoles: ["stream", "catalogue"], warnings: [] });
  });

  it("run in melo once turned on, with no process", async () => {
    boot();
    setPluginEnabled("demo", true);
    expect(listPlugins().find((p) => p.id === "demo")).toMatchObject({ state: "running", checks: true });
    expect(sourceList().map((s) => s.id)).toEqual(["demo"]);
    expect((await pluginSearch("demo", "hi", undefined, { hide: false })).tracks[0].title).toBe("hi a");
  });

  it("start with their settings, and stop when turned off", () => {
    started.length = 0;
    values = { path: "/m" };
    boot();
    setPluginEnabled("demo", true);
    setPluginEnabled("demo", false);
    expect(started).toEqual([{ path: "/m" }, null]);
  });

  it("check reads the settings", async () => {
    boot({ demo: true });
    expect(await pluginCheck("demo")).toEqual({ ok: false, error: "Choose a folder." });
    values = { path: music() };
    expect(await pluginCheck("demo")).toEqual({ ok: true, account: "2 songs" });
  });

  it("check names each entry of a list's state, when it passes and when it fails", async () => {
    const list: BuiltinSource = { ...demo, id: "list", check: async (s) => {
      const entries = [{ key: "a", value: "2 songs" }, { key: "b", error: "No folder at /b." }];
      if (s.fail) throw Object.assign(new Error("No folder at /a."), { entries: [{ key: "a", error: "No folder at /a." }] });
      return { ok: true, account: "2 songs", entries };
    } };
    initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"), box: null,
                  hostPath: "/nonexistent", enabled: { list: true }, grants: {}, onChanged: () => {}, builtins: [list],
                  settingsFor: () => values });
    expect(await pluginCheck("list")).toEqual({ ok: true, account: "2 songs",
      entries: [{ key: "a", value: "2 songs" }, { key: "b", error: "No folder at /b." }] });
    values = { fail: true };
    expect(await pluginCheck("list")).toEqual({ ok: false, error: "No folder at /a.",
      entries: [{ key: "a", error: "No folder at /a." }] });
  });

  it("fetch from their own loopback helper, and no other loopback address", async () => {
    boot({ demo: true });
    expect(await downloadUrlAllowed("demo", "http://127.0.0.1:4321/tok/f/a.flac")).toBe(true);
    expect(await downloadUrlAllowed("demo", "http://127.0.0.1:4322/tok/f/a.flac")).toBe(false);
    expect(await downloadUrlAllowed("youtube", "http://127.0.0.1:4321/tok/f/a.flac")).toBe(false);
    setPluginEnabled("demo", false);
    expect(await downloadUrlAllowed("demo", "http://127.0.0.1:4321/tok/f/a.flac")).toBe(false);
  });

  it("show pictures from their own picture folders, and no other file", async () => {
    mkdirSync(join(music(), "covers"), { recursive: true });
    writeFileSync(join(music(), "covers", "a.jpg"), "x");
    writeFileSync(join(root, "secret.jpg"), "x");
    boot({ demo: true });
    const thumb = async (pic: string) => {
      values = { path: music(), pic };
      return (await pluginSearch("demo", "hi", undefined, { hide: false })).tracks[0].thumbnail;
    };
    const own = pathToFileURL(join(music(), "covers", "a.jpg")).href;
    expect(await thumb(own)).toBe(own);
    expect(await thumb(pathToFileURL(join(root, "secret.jpg")).href)).toBe("");
    expect(await thumb(pathToFileURL(join(music(), "covers", "..", "..", "secret.jpg")).href)).toBe("");
  });

  it("stream files inside the chosen folder, and nothing outside it", async () => {
    mkdirSync(music(), { recursive: true });
    writeFileSync(join(music(), "a.mp3"), "x");
    values = { path: music() };
    boot({ demo: true });
    expect((await pluginResolveStream("demo", "a.mp3")).url).toBe(pathToFileURL(join(music(), "a.mp3")).href);
    await expect(pluginResolveStream("demo", "../secret.mp3")).rejects.toThrow(/outside/);
  });
});
