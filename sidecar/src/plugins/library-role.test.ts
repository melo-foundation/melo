import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import { mkdirSync, rmSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { execSync } from "child_process";
import { initPlugins, listPlugins, sourceList, pluginList, pluginPlaylists, pluginPlaylist, pluginBrowse, pluginLibraries, LIST_ROWS, sourceHasCall,
         _resetForTests } from "./manager";
import { loadPluginDir } from "./manifest";
import { tempDir } from "../test-temp";

const HOST = resolve(__dirname, "../../dist/melo-plugin-host.mjs");
let root: string;
beforeAll(() => { execSync("npm run build", { cwd: resolve(__dirname, "../..") }); }, 120000);
beforeEach(() => { root = tempDir("melo-lib-role-"); mkdirSync(join(root, "plugins")); });
afterEach(async () => { await _resetForTests(); rmSync(root, { recursive: true, force: true }); });

const until = (pred: () => boolean, ms = 8000) => new Promise<void>((res, rej) => {
  const t0 = Date.now();
  const iv = setInterval(() => {
    if (pred()) { clearInterval(iv); res(); }
    else if (Date.now() - t0 > ms) { clearInterval(iv); rej(new Error("timeout")); }
  }, 50);
});

function write(id: string, roles: string[], handlers: string) {
  const dir = join(root, "plugins", id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({
    id, name: id, version: "1.0.0", apiVersion: 3, capabilities: ["source"], entry: { sidecar: "main.js" },
    source: { roles },
  }));
  writeFileSync(join(dir, "main.js"), `export default function activate(melo) {
  melo.registerSource({ id: "${id}", name: "${id.toUpperCase()}", resolveStream: async () => ({ url: "https://93.184.216.34/a" }),
    search: async () => ({ tracks: [] }), ${handlers} });
}\n`);
  return dir;
}
async function start(id: string) {
  initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
                box: null, hostPath: HOST, enabled: { [id]: true }, grants: {}, onChanged: () => {} });
  await until(() => listPlugins().find((p) => p.id === id)?.state === "running");
}

describe("the library role", () => {
  it("needs stream", () => {
    const bad = loadPluginDir(write("lonely", ["catalogue", "library"], ""));
    expect(bad.error).toBe('source.roles: "library" needs "stream"');
    const ok = loadPluginDir(write("srv", ["stream", "catalogue", "library"], ""));
    expect(ok.error).toBeNull();
    expect(ok.manifest?.source?.roles).toContain("library");
  });

  it("list pages the source's songs, each row checked, at most LIST_ROWS a page", async () => {
    write("srv", ["stream", "catalogue", "library"], `list: async (o) => ({
      total: 1234, continuation: (Number(o.continuation) || 0) + 1 + "",
      tracks: [...Array.from({ length: ${LIST_ROWS} + 20 }, (_, i) => ({ id: "s:" + i, title: "Song " + i, artists: ["A"],
                                                                     youtubeId: "dQw4w9WgXcQ", thumbnail: "http://evil/x.jpg" })),
               { title: "no id" }, 7] })`);
    await start("srv");
    expect(sourceList().find((s) => s.id === "srv")?.roles).toContain("library");
    const p1 = await pluginList("srv");
    expect(p1.continuation).toBe("1");
    expect(p1.total).toBe(1234);
    expect(p1.tracks).toHaveLength(LIST_ROWS);
    expect(p1.tracks[0]).toMatchObject({ id: "s:0", source: "srv", title: "Song 0", thumbnail: "" });
    expect(p1.tracks[0].youtubeId).toBeUndefined();
    const p2 = await pluginList("srv", "1");
    expect(p2.continuation).toBe("2");
  });

  it("a last page has no continuation and a bad total is left out", async () => {
    write("srv", ["stream", "library"], `list: async () => ({ tracks: [{ id: "s:1", title: "One" }], continuation: null, total: -3 })`);
    await start("srv");
    const p = await pluginList("srv");
    expect(p.continuation).toBeUndefined();
    expect(p.total).toBeUndefined();
    expect(p.tracks.map((t: any) => t.id)).toEqual(["s:1"]);
  });

  it("playlists and playlist are optional", async () => {
    write("srv", ["stream", "library"], `list: async () => ({ tracks: [] }),
      playlists: async () => ({ playlists: [{ id: "p1", title: "Road", thumbnail: "https://93.184.216.34/p.jpg", count: 3 },
                                            { id: "", title: "x" }, { id: "p2" }], continuation: "n" }),
      playlist: async (id, o) => ({ tracks: [{ id: "s:" + id, title: "In " + id }], continuation: o.continuation ? null : "more" })`);
    await start("srv");
    expect(sourceHasCall("srv", "playlists")).toBe(true);
    const pls = await pluginPlaylists("srv");
    expect(pls.playlists).toEqual([{ id: "p1", title: "Road", thumbnail: "https://93.184.216.34/p.jpg", count: 3 }]);
    expect(pls.continuation).toBe("n");
    const one = await pluginPlaylist("srv", "p1");
    expect(one.tracks.map((t: any) => t.title)).toEqual(["In p1"]);
    expect(one.continuation).toBe("more");
    expect((await pluginPlaylist("srv", "p1", "more")).continuation).toBeUndefined();
  });

  it("a source without the role or without playlists says so", async () => {
    write("plain", ["stream", "catalogue"], "");
    await start("plain");
    await expect(pluginList("plain")).rejects.toThrow("plain has no list");
    await _resetForTests();
    write("srv", ["stream", "library"], `list: async () => ({ tracks: [] })`);
    await start("srv");
    expect(sourceHasCall("srv", "playlists")).toBe(false);
    await expect(pluginPlaylists("srv")).rejects.toThrow("srv has no playlists");
  });

  it("browse lists artists, an artist's albums and an album's songs, each row checked", async () => {
    write("srv", ["stream", "library"], `list: async () => ({ tracks: [] }),
      browse: async (o) => o.album ? { tracks: [{ id: "s:" + o.album, title: "In " + o.album }], continuation: null }
        : o.artist ? { albums: [{ id: "al1", title: " First " }, { id: "al2", title: "" }, { title: "x" }], continuation: "a2" }
        : { artists: [{ id: "ar1", title: "Adele" }, { id: 5, title: "Bad" }, ...Array.from({ length: 600 }, (_, i) => ({ id: "n" + i, title: "N" + i }))],
            continuation: o.continuation ? null : "p2", total: 601 }`);
    await start("srv");
    expect(sourceHasCall("srv", "browse")).toBe(true);
    expect(listPlugins().find((p) => p.id === "srv")?.browses).toBe(true);
    const artists = await pluginBrowse("srv", {});
    expect(artists.artists![0]).toEqual({ id: "ar1", title: "Adele" });
    expect(artists.artists).toHaveLength(499);
    expect(artists).toMatchObject({ continuation: "p2", total: 601 });
    expect((await pluginBrowse("srv", { continuation: "p2" })).continuation).toBeUndefined();
    expect(await pluginBrowse("srv", { artist: "ar1" })).toEqual({ albums: [{ id: "al1", title: "First" }], continuation: "a2" });
    const songs = await pluginBrowse("srv", { album: "al1" });
    expect(songs.tracks!.map((t: any) => [t.id, t.source])).toEqual([["s:al1", "srv"]]);
  });

  it("a source without browse says so", async () => {
    write("srv", ["stream", "library"], `list: async () => ({ tracks: [] })`);
    await start("srv");
    expect(sourceHasCall("srv", "browse")).toBe(false);
    expect(listPlugins().find((p) => p.id === "srv")?.browses).toBe(false);
    await expect(pluginBrowse("srv", {})).rejects.toThrow("srv has no browse");
  });

  it("libraries lists a server's music libraries; list and browse take the ones picked", async () => {
    write("srv", ["stream", "library"], `
      list: async (o) => ({ tracks: [{ id: "s:" + JSON.stringify(o.libraries ?? null), title: "x" }] }),
      browse: async (o) => ({ artists: [{ id: "a:" + JSON.stringify(o.libraries ?? null), title: "x" }] }),
      libraries: async () => ({ libraries: [{ id: "1", title: "Music" }, { id: "5", title: " Audiobooks " }, { id: "", title: "x" }, { id: "7" }] })`);
    await start("srv");
    expect(sourceHasCall("srv", "libraries")).toBe(true);
    expect(listPlugins().find((p) => p.id === "srv")?.libraries).toBe(true);
    expect(await pluginLibraries("srv")).toEqual([{ id: "1", title: "Music" }, { id: "5", title: "Audiobooks" }]);
    expect((await pluginList("srv", undefined, ["5"])).tracks[0].id).toBe('s:["5"]');
    expect((await pluginList("srv")).tracks[0].id).toBe("s:null");
    expect((await pluginBrowse("srv", { libraries: ["1", 5 as any] })).artists![0].id).toBe('a:["1"]');
  });
});
