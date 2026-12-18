import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import { rmSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from "fs";
import { join, resolve } from "path";
import { execSync } from "child_process";
import { DatabaseSync } from "node:sqlite";
import { setEnv } from "../env";
import * as lib from "../library";
import { loadSettings, saveSettings } from "../settings";
import { initPlugins, listPlugins, pluginSearch, sourceStatus, addInstance, _resetForTests } from "./manager";
import { tempDir } from "../test-temp";

const HOST = resolve(__dirname, "../../dist/melo-plugin-host.mjs");
const REAL = process.env.MELO_INSTANCES_DB ?? "";
beforeAll(() => { execSync("npm run build", { cwd: resolve(__dirname, "../..") }); }, 120000);

const GUIDS = ["2bd5efa76f8e08864cc9790347566f74", "988f4c889661164b08506c2adc639c80", "4f1e2d3c4b5a69788796a5b4c3d2e1f0"];
let dir = "";

function writeJellyfin() {
  const p = join(dir, "plugins", "jellyfin");
  mkdirSync(p, { recursive: true });
  writeFileSync(join(p, "manifest.json"), JSON.stringify({
    id: "jellyfin", name: "Jellyfin", version: "1.0.0", apiVersion: 3, capabilities: ["source"], entry: { sidecar: "main.js" },
    source: { roles: ["stream", "catalogue"] }, sources: { kind: "server", multiInstance: true },
    settings: [{ key: "server", type: "text", label: "Server" }], permissions: { server: "server" },
  }));
  writeFileSync(join(p, "main.js"), `export default function activate(melo) {
  melo.registerSource({ id: "jellyfin", name: "Jellyfin",
    search: async () => ({ tracks: ${JSON.stringify(GUIDS)}.map((g) => ({ id: "jellyfin:" + g, title: g, duration: 200 })) }),
    resolveStream: async () => ({ url: "" }) });
}\n`);
}

const until = (pred: () => boolean, ms = 8000) => new Promise<void>((res, rej) => {
  const t0 = Date.now();
  const iv = setInterval(() => {
    if (pred()) { clearInterval(iv); res(); }
    else if (Date.now() - t0 > ms) { clearInterval(iv); rej(new Error("timeout")); }
  }, 50);
});

function boot() {
  const s = loadSettings();
  initPlugins({
    pluginsDir: join(dir, "plugins"), pluginDataRoot: join(dir, "plugin-data"), box: null, hostPath: HOST,
    enabled: s.plugins?.enabled ?? {}, grants: s.plugins?.grants ?? {}, onChanged: () => {},
    saveGrants: (grants) => { const n = loadSettings(); saveSettings({ plugins: { ...n.plugins, grants } }); },
    instances: s.plugins?.instances ?? {}, retired: s.plugins?.retired ?? {},
    saveInstances: (instances, retired) => { const n = loadSettings(); saveSettings({ plugins: { ...n.plugins, instances, retired } }); },
    settingsFor: (id) => loadSettings().plugins?.settings?.[id] ?? {},
  });
}

function dump(path: string): string {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[])
      .map((t) => t.name);
    return JSON.stringify(tables.map((t) => [t, (db.prepare(`SELECT * FROM "${t}"`).all() as object[])
      .map((r) => JSON.stringify(r, (_k, v) => (v instanceof Uint8Array ? Buffer.from(v).toString("hex") : v))).sort()]));
  } finally { db.close(); }
}

function copiesOf(path: string, source: string): string[] {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const out = new Set<string>();
    const has = (t: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(t);
    if (has("copies")) for (const r of db.prepare("SELECT source, id FROM copies WHERE source = ?").all(source) as any[]) out.add(`${r.source}:${r.id}`);
    for (const t of ["plays", "likes"]) if (has(t))
      for (const r of db.prepare(`SELECT copy FROM ${t} WHERE copy LIKE ?`).all(`${source}:%`) as any[]) out.add(r.copy);
    return [...out].sort();
  } finally { db.close(); }
}

function seedLibrary() {
  lib.initLibrary(join(dir, "dl"));
  const jf = GUIDS.map((g) => ({ id: `jellyfin:${g}`, source: "jellyfin", title: `Song ${g.slice(0, 4)}`, channel: "Band",
                                 artists: ["Band"], duration: 200, thumbnail: "" }));
  const yt = ["aaaaaaaaaaa", "bbbbbbbbbbb"].map((id) => ({ id, title: `YT ${id}`, channel: "Band", duration: 200, thumbnail: "" }));
  for (const t of [...jf, ...yt]) lib.addTrack(t as never);
  const pl = lib.createPlaylist("Mixed");
  for (const t of [jf[0], yt[0], jf[2]]) lib.addTrackToPlaylist(pl.playlistId, t as never);
  const store = lib.playStore();
  jf.forEach((t, i) => {
    const songId = lib.trackById(t.id)?.songId ?? `song:${t.id}`;
    store.addPlay({ key: `p${i}`, at: 1_700_000_000_000 + i, songId, copy: `jellyfin:${t.id}`, profile: "Default",
                    seconds: 150, duration: 200, track: t });
    store.setLike(`jellyfin:${t.id}`, "Default", songId, "like", 1_700_000_000_000 + i);
  });
  lib.flushDelta();
  lib.closeLibrary();
}

beforeEach(() => {
  dir = tempDir("melo-instlib-");
  setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
  writeJellyfin();
  saveSettings({ playOrder: ["downloaded", "jellyfin", "youtube"], sources: { search: ["youtube", "jellyfin"] },
                 plugins: { enabled: { jellyfin: true }, grants: {}, settings: { jellyfin: { server: "http://192.168.1.5:8096" } } } });
});
afterEach(async () => { await _resetForTests(); lib.closeLibrary(); rmSync(dir, { recursive: true, force: true }); });

async function checkKept(db: string) {
  const before = dump(db), keys = copiesOf(db, "jellyfin");
  const settingsBefore = loadSettings();
  boot();
  await until(() => listPlugins().some((p) => p.id === "jellyfin" && p.state === "running"));
  const grantsBefore = loadSettings().plugins.grants?.jellyfin;
  const added = addInstance("jellyfin") as { id: string };
  expect(added.id).toMatch(/^jellyfin\.[a-z0-9]{6}$/);
  for (let i = 0; i < 2; i++) {
    await _resetForTests();
    boot();
    await until(() => listPlugins().some((p) => p.id === "jellyfin" && p.state === "running"));
  }
  expect(dump(db)).toBe(before);
  expect(copiesOf(db, "jellyfin")).toEqual(keys);
  expect(sourceStatus("jellyfin")).toMatchObject({ state: "running", pluginId: "jellyfin" });
  const s = loadSettings();
  expect(s.playOrder).toEqual(settingsBefore.playOrder);
  expect(s.sources).toEqual(settingsBefore.sources);
  expect(s.plugins.enabled.jellyfin).toBe(settingsBefore.plugins.enabled.jellyfin);
  expect(s.plugins.settings?.jellyfin).toEqual(settingsBefore.plugins.settings?.jellyfin);
  expect(s.plugins.grants?.jellyfin).toEqual(grantsBefore);
  expect(s.plugins.instances).toEqual({ [added.id]: { plugin: "jellyfin" } });
  return added.id;
}

describe("a library made with one Jellyfin", () => {
  it("keeps every song, like, play, playlist entry, Order entry and grant on it after a second is added", async () => {
    seedLibrary();
    const db = join(dir, "library.db");
    expect(copiesOf(db, "jellyfin").length).toBe(3);
    await checkKept(db);
  }, 30000);

  it("gets a second server's songs as their own tracks, even with the same item ids", async () => {
    seedLibrary();
    const second = await checkKept(join(dir, "library.db"));
    saveSettings({ plugins: { ...loadSettings().plugins, enabled: { ...loadSettings().plugins.enabled, [second]: true } } });
    await _resetForTests();
    boot();
    await until(() => listPlugins().filter((p) => p.state === "running").length === 2);
    const rows = (await pluginSearch(second, "x")).tracks;
    expect(rows.map((r: any) => r.id)).toEqual(GUIDS.map((g) => `${second}:jellyfin:${g}`));
    lib.initLibrary(join(dir, "dl"));
    for (const r of rows) lib.addTrack(r);
    const ids = lib.getLibrary().tracks.map((t) => t.id);
    for (const g of GUIDS) expect(ids).toEqual(expect.arrayContaining([`jellyfin:${g}`, `${second}:jellyfin:${g}`]));
    expect(lib.trackById(`${second}:jellyfin:${GUIDS[0]}`)?.source).toBe(second);
    expect(lib.trackById(`jellyfin:${GUIDS[0]}`)?.source).toBe("jellyfin");
  }, 30000);

  it("an add cut short after its record was written comes back off, agreeing to what the first agreed to", async () => {
    seedLibrary();
    boot();
    await until(() => listPlugins().some((p) => p.id === "jellyfin" && p.state === "running"));
    const consent = listPlugins()[0].grants.consent;
    await _resetForTests();
    saveSettings({ plugins: { ...loadSettings().plugins, instances: { "jellyfin.cut000": { plugin: "jellyfin" } } } });
    boot();
    await until(() => listPlugins().length === 2);
    expect(listPlugins().find((p) => p.id === "jellyfin.cut000")).toMatchObject({ enabled: false, plugin: "jellyfin" });
    expect(listPlugins().find((p) => p.id === "jellyfin.cut000")!.grants.consent).toBe(consent);
  }, 30000);

  it.skipIf(!REAL || !existsSync(REAL))("a copy of a real library.db keeps every row", async () => {
    const db = join(dir, "library.db");
    copyFileSync(REAL, db);
    for (const ext of ["-wal", "-shm"]) if (existsSync(REAL + ext)) copyFileSync(REAL + ext, db + ext);
    lib.initLibrary(join(dir, "dl"));
    lib.closeLibrary();
    await checkKept(db);
  }, 120000);
});
