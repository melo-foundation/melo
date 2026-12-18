import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import { cpSync, rmSync, writeFileSync, mkdirSync, symlinkSync, readFileSync, chmodSync, statSync, readdirSync } from "fs";
import { join, resolve } from "path";
import { pathToFileURL, fileURLToPath } from "url";
import { execSync } from "child_process";
import { initPlugins, listPlugins, setPluginEnabled, setPluginGrants, pluginSearch, privatePage, notePrivatePages,
         pluginResolveStream, dispatchPlayerEvent, sourceList, sourceStatus, sourceCapabilities,
         PluginUnavailableError, PluginCallError, restartPlugin,
         rescanPlugins, restartAll, pluginSettingFiles, _resetForTests, CHANGED_WARNING,
         BOX_ERROR, BOX_MISSING, netFlag, pluginEnv, checkStreamUrl, within, consentOf,
         pluginRelated, pluginStation, pluginMatch, pluginIdentify, pluginScrobble, pluginScrobbleMany, onScrobblersChanged,
         scrobblerSources, scrobblerState, takesLikes,
         recommenderRefusal, startingSources, pushPluginSettings, setPictureLookupForTest, onSourceServer,
         downloadUrlAllowed, pluginSignPicture, pictureServers, pictureToFetch, onlyAdded, sourceQualities,
         releaseHeldPlugins, type PictureServer, callTimeoutMs, boxKeepIds, onArtistCredits,
         pluginArtist, pluginAlbum, sourceHasArtist, pluginHome, startError, HOST_FAILED } from "./manager";
import { serverReach } from "./hosts";
import { createServer, type Server } from "http";
import { loadPluginDir, CALL_TIMEOUT_MS } from "./manifest";
import { normalizeQuality } from "../songs/model";
import { createHash } from "crypto";
import { EMPTY_GRANTS, type PluginGrants } from "./permissions";
import { MAX_ROWS, type SongDescription } from "../songs/model";
import { rowOf } from "../songs/related";
import * as lib from "../library";
import { Identity, type IdentitySettings } from "../songs/identity";
import { compareSongs, normalizeSide, type MatchSide } from "../songs/match";
import { MatchQueue, pluginMatcher, resolveDescriptions } from "../songs/matching";
import { annotateRows } from "../songs/search-rows";
import { tempDir } from "../test-temp";

const HOST = resolve(__dirname, "../../dist/melo-plugin-host.mjs");
const FIXTURE = resolve(__dirname, "../../test-fixtures/sample-source");
const BROKEN = resolve(__dirname, "../../test-fixtures/broken-source");
const CRASH = resolve(__dirname, "../../test-fixtures/crash-source");
let root: string;
beforeAll(() => { execSync("npm run build", { cwd: resolve(__dirname, "../..") }); }, 120000);
beforeEach(() => {
  root = tempDir("melo-mgr-");
  mkdirSync(join(root, "plugins"), { recursive: true });
  cpSync(FIXTURE, join(root, "plugins", "sample"), { recursive: true });
});
afterEach(async () => { await _resetForTests(); rmSync(root, { recursive: true, force: true }); });

function boot(enabled: Record<string, boolean> = { sample: true }) {
  initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
                box: null, hostPath: HOST, enabled, grants: {}, onChanged: () => {} });
}
function writeQmlOnly() {
  const qdir = join(root, "plugins", "qmlonly");
  mkdirSync(join(qdir, "ui"), { recursive: true });
  writeFileSync(join(qdir, "ui", "Main.qml"), "import QtQuick\nItem {}\n");
  writeFileSync(join(qdir, "manifest.json"), JSON.stringify({
    id: "qmlonly", name: "Qml Only", version: "1.0.0", apiVersion: 3,
    capabilities: ["ui"], entry: { qml: "ui/Main.qml" },
    ui: { windows: [{ id: "main", qml: "ui/Main.qml", width: 275, height: 116, primary: true }] },
    commands: [{ id: "toggleMain", label: "Toggle main", default: "" }],
  }));
}
function writeCommandPlugin(folder: string, id: string) {
  const dir = join(root, "plugins", folder);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "main.js"), "export default function activate() {}\n");
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({
    id, name: id, version: "1.0.0", apiVersion: 3,
    capabilities: ["source"], entry: { sidecar: "main.js" },
    commands: [{ id: "doThing", label: "Do thing", default: "KeyX" }],
  }));
}
const until = (pred: () => boolean, ms = 8000) => new Promise<void>((res, rej) => {
  const t0 = Date.now();
  const iv = setInterval(() => {
    if (pred()) { clearInterval(iv); res(); }
    else if (Date.now() - t0 > ms) { clearInterval(iv); rej(new Error("timeout")); }
  }, 50);
});


describe("a duplicate plugin id", () => {
  const writeTwin = (root: string, dir: string) => {
    mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, dir, "main.js"), "export default function activate() {}\n");
    writeFileSync(join(root, dir, "manifest.json"), JSON.stringify({
      id: "twin", name: dir, version: "1.0.0", apiVersion: 3,
      capabilities: ["source"], entry: { sidecar: "main.js" },
    }));
  };

  it("refuses both directories, even when the id is enabled", () => {
    const root = tempDir("melo-dup-");
    writeTwin(root, "twin");
    writeTwin(root, "a-twin");
    initPlugins({ pluginsDir: root, pluginDataRoot: join(root, "data"),
                  box: null, hostPath: join(root, "host.mjs"), enabled: { twin: true }, grants: {},
                  onChanged: () => {} });
    const list = listPlugins();
    expect(list.filter((p) => p.id === "twin")).toHaveLength(0);
    for (const dir of ["twin", "a-twin"]) {
      const row = list.find((p) => p.id === `dir:${dir}`)!;
      expect(row.state).toBe("error");
      expect(row.enabled).toBe(false);
      expect(row.error).toMatch(/duplicate plugin id "twin": also in/);
    }
    rmSync(root, { recursive: true, force: true });
  });

  it("a copy dropped in while melo runs stops the running plugin", async () => {
    const root = tempDir("melo-dup-");
    writeTwin(root, "twin");
    initPlugins({ pluginsDir: root, pluginDataRoot: tempDir("melo-dupdata-"),
                  box: null, hostPath: HOST, enabled: { twin: true }, grants: {}, onChanged: () => {} });
    await until(() => listPlugins()[0].state === "running");
    writeTwin(root, "a-twin");
    const list = rescanPlugins();
    expect(list.map((p) => p.id).sort()).toEqual(["dir:a-twin", "dir:twin"]);
    rmSync(join(root, "a-twin"), { recursive: true, force: true });
    const healed = rescanPlugins();
    expect(healed.map((p) => [p.id, p.enabled, p.state])).toEqual([["twin", true, "stopped"]]);
    await until(() => listPlugins()[0].state === "running");
    rmSync(root, { recursive: true, force: true });
  });
});

describe("a plugin that ships with melo", () => {
  let shipped: string;
  beforeEach(() => {
    shipped = join(root, "shipped-a");
    mkdirSync(shipped, { recursive: true });
    cpSync(FIXTURE, join(shipped, "sample"), { recursive: true });
    rmSync(join(root, "plugins", "sample"), { recursive: true, force: true });
  });
  function bootShipped(enabled: Record<string, boolean>, grants: Record<string, PluginGrants> = {},
                       saved?: (g: Record<string, PluginGrants>) => void) {
    initPlugins({ pluginsDir: join(root, "plugins"), bundledDir: shipped, pluginDataRoot: join(root, "plugin-data"),
                  box: null, hostPath: HOST, enabled, grants, onChanged: () => {}, saveGrants: saved });
  }
  const sample = () => listPlugins().find((p) => p.id === "sample")!;

  it("starts on a fresh config", async () => {
    bootShipped({});
    expect(sample().enabled).toBe(true);
    expect(sample().bundled).toBe(true);
    await until(() => sample().state === "running");
  });

  it("turns on without the ⚠ lines a plugin from the plugins folder shows", () => {
    bootShipped({ sample: false });
    expect(sample().warnings).not.toContain("Sees what you play.");
  });

  it("stays off once the user turned it off", async () => {
    bootShipped({ sample: false });
    expect(sample().enabled).toBe(false);
    await new Promise((r) => setTimeout(r, 300));
    expect(sourceList()).toEqual([]);
  });

  it("stays on when melo runs from another folder", async () => {
    let stored: Record<string, PluginGrants> = {};
    bootShipped({}, {}, (g) => { stored = JSON.parse(JSON.stringify(g)); });
    await _resetForTests();
    const moved = join(root, "shipped-b");
    cpSync(shipped, moved, { recursive: true });
    rmSync(shipped, { recursive: true, force: true });
    shipped = moved;
    bootShipped({ sample: true }, stored);
    expect(sample().enabled).toBe(true);
    expect(sample().warnings).not.toContain(CHANGED_WARNING);
    await until(() => sample().state === "running");
  });

  it("stays on when an update widens its permissions", () => {
    const f = join(shipped, "sample", "manifest.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), permissions: { network: ["example.com"] } }));
    bootShipped({ sample: true }, { sample: { ...EMPTY_GRANTS, consent: "0".repeat(64) } });
    expect(sample().enabled).toBe(true);
    expect(sample().warnings).not.toContain(CHANGED_WARNING);
  });

  it("takes the place of a copy in the plugins folder", async () => {
    cpSync(FIXTURE, join(root, "plugins", "sample-copy"), { recursive: true });
    bootShipped({ sample: true });
    expect(listPlugins().map((p) => [p.id, p.dir])).toEqual([["sample", resolve(shipped, "sample")]]);
    await until(() => sample().state === "running");
    expect(rescanPlugins().map((p) => [p.id, p.dir])).toEqual([["sample", resolve(shipped, "sample")]]);
    expect(sample().state).toBe("running");
  });

  it("a plugin from the plugins folder still asks again when its folder moved", async () => {
    cpSync(FIXTURE, join(root, "plugins", "sample"), { recursive: true });
    let stored: Record<string, PluginGrants> = {};
    initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
                  box: null, hostPath: HOST, enabled: { sample: true }, grants: {}, onChanged: () => {},
                  saveGrants: (g) => { stored = JSON.parse(JSON.stringify(g)); } });
    await _resetForTests();
    cpSync(join(root, "plugins", "sample"), join(root, "plugins", "moved"), { recursive: true });
    rmSync(join(root, "plugins", "sample"), { recursive: true, force: true });
    rmSync(join(shipped, "sample"), { recursive: true, force: true });
    bootShipped({ sample: true }, stored);
    expect(sample().bundled).toBe(false);
    expect(sample().enabled).toBe(false);
    expect(sample().warnings[0]).toBe(CHANGED_WARNING);
  });

  it("a server source stays off until the user adds it", async () => {
    for (const id of ["jellyfin", "plex", "opensubsonic"])
      cpSync(resolve(__dirname, "../../../plugins", id), join(shipped, id), { recursive: true });
    bootShipped({});
    const rows = listPlugins().filter((p) => ["jellyfin", "plex", "opensubsonic"].includes(p.id));
    expect(rows.map((p) => [p.id, p.enabled])).toEqual([["jellyfin", false], ["opensubsonic", false], ["plex", false]]);
    expect(sample().enabled).toBe(true);
    await _resetForTests();
    bootShipped({ jellyfin: true });
    expect(listPlugins().find((p) => p.id === "jellyfin")!.enabled).toBe(true);
  });
});

describe("plugin consent", () => {
  function bootWith(grants: Record<string, PluginGrants>, saved?: (g: Record<string, PluginGrants>) => void) {
    initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
                  box: null, hostPath: HOST, enabled: { sample: true }, grants, onChanged: () => {}, saveGrants: saved });
  }
  async function agreed(): Promise<PluginGrants> {
    let stored: Record<string, PluginGrants> = {};
    bootWith({}, (g) => { stored = JSON.parse(JSON.stringify(g)); });
    await _resetForTests();
    return stored.sample;
  }
  const sample = () => listPlugins().find((p) => p.id === "sample")!;
  const setNetwork = (dir: string, network: string[]) => {
    const f = join(dir, "manifest.json");
    const m = JSON.parse(readFileSync(f, "utf8"));
    writeFileSync(f, JSON.stringify({ ...m, permissions: { ...(m.permissions ?? {}), network } }));
  };

  it("an enabled plugin with no consent stored adopts and saves its current one", async () => {
    const g = await agreed();
    expect(g.consent).toMatch(/^[0-9a-f]{64}$/);
  });

  it("starts when folder and permissions match what was agreed", async () => {
    const g = await agreed();
    bootWith({ sample: g });
    await until(() => sample().state === "running");
    expect(sample().enabled).toBe(true);
  });

  it("loads turned off, warned, when its permissions changed", async () => {
    const g = await agreed();
    setNetwork(join(root, "plugins", "sample"), ["evil.example"]);
    bootWith({ sample: g });
    expect(sample().enabled).toBe(false);
    expect(sample().state).toBe("stopped");
    expect(sample().warnings[0]).toBe(CHANGED_WARNING);
    await new Promise((r) => setTimeout(r, 300));
    expect(sourceList()).toEqual([]);
    setPluginEnabled("sample", true);
    await until(() => sample().state === "running");
    expect(sample().grants.consent).not.toBe(g.consent);
  });

  const withScrobbling = (m: any) => ({ ...m, version: "0.2.2", permissions: { ...(m.permissions ?? {}), scrobbling: true } });
  const withoutScrobbling = (m: any) => {
    const { scrobbling: _s, ...rest } = m.permissions ?? {};
    return { ...m, version: "0.2.3", permissions: rest };
  };

  const legacyHash = (dir: string) => {
    const m = loadPluginDir(dir).manifest!, p = m.permissions ?? {};
    const sorted = (xs?: readonly string[]) => [...(xs ?? [])].map(String).sort();
    return createHash("sha256").update(JSON.stringify({
      dir: resolve(dir), ui: m.capabilities.includes("ui"), network: sorted(p.network), rawNetwork: p.rawNetwork === true,
      intercept: sorted(p.intercept), browserStorage: sorted(p.browserStorage),
      ...(p.scrobbling === true ? { scrobbling: true } : {}), ...(p.server !== undefined ? { server: p.server } : {}),
    })).digest("hex");
  };
  const asMatcher = (m: any) => ({ ...m, source: { roles: ["stream", "catalogue", "matcher"] } });
  const sourceOnly = (dir: string) => {
    const f = join(dir, "main.js");
    writeFileSync(f, readFileSync(f, "utf8").replace(/\n\s*melo\.player\.on\([^\n]*\n/, "\n"));
    setManifest(dir, (m) => ({ ...m, capabilities: ["source"] }));
  };
  const withServer = (m: any) => ({ ...m, settings: [{ key: "url", label: "Server", type: "text" }],
                                    permissions: { ...(m.permissions ?? {}), server: "url" } });

  it("stays on when an update drops scrobbling, from a consent stored as its hash alone", async () => {
    const dir = join(root, "plugins", "sample");
    setManifest(dir, (m) => withScrobbling(asMatcher(m)));
    const legacy = { ...EMPTY_GRANTS, consent: legacyHash(dir) };
    setManifest(dir, withoutScrobbling);
    let stored: Record<string, PluginGrants> = {};
    bootWith({ sample: legacy }, (g) => { stored = JSON.parse(JSON.stringify(g)); });
    expect(sample().enabled).toBe(true);
    expect(sample().warnings).not.toContain(CHANGED_WARNING);
    await until(() => sample().state === "running");
    expect(stored.sample.consent).toBe(consentOf(loadPluginDir(dir)));
    expect(stored.sample.consented).toBeDefined();
  });

  it("stays on when an update drops scrobbling, from a hash alone, with a server row", async () => {
    const dir = join(root, "plugins", "sample");
    setManifest(dir, (m) => withServer(withScrobbling(asMatcher(m))));
    const legacy = { ...EMPTY_GRANTS, consent: legacyHash(dir), server: "url" };
    setManifest(dir, withoutScrobbling);
    bootWith({ sample: legacy });
    expect(sample().enabled).toBe(true);
    expect(sample().warnings).not.toContain(CHANGED_WARNING);
  });

  it("a scrobbler keeps a consent stored as its hash alone", async () => {
    const dir = join(root, "plugins", "sample");
    setManifest(dir, (m) => perms({ ...m, source: { roles: ["stream", "catalogue", "scrobbler"] } }, { scrobbling: true }));
    writeFileSync(join(dir, "main.js"), readFileSync(join(dir, "main.js"), "utf8")
      .replace("resolveStream:", "played: async () => {},\n    resolveStream:"));
    bootWith({ sample: { ...EMPTY_GRANTS, consent: legacyHash(dir) } });
    expect(sample().enabled).toBe(true);
    expect(sample().warnings).not.toContain(CHANGED_WARNING);
  });

  it("a hash alone does not cover a role added since", async () => {
    const dir = join(root, "plugins", "sample");
    sourceOnly(dir);
    const legacy = { ...EMPTY_GRANTS, consent: legacyHash(dir) };
    setManifest(dir, asMatcher);
    bootWith({ sample: legacy });
    expect(sample().enabled).toBe(false);
    expect(sample().warnings[0]).toBe(CHANGED_WARNING);
  });

  it("loads turned off and asks again when a stream plugin adds the matcher role", async () => {
    const dir = join(root, "plugins", "sample");
    sourceOnly(dir);
    const g = await agreed();
    setManifest(dir, asMatcher);
    bootWith({ sample: g });
    expect(sample().enabled).toBe(false);
    expect(sample().warnings[0]).toBe(CHANGED_WARNING);
    setPluginEnabled("sample", true);
    await until(() => sample().state === "running");
  });

  it("loads turned off and asks again when a plugin adds events", async () => {
    const dir = join(root, "plugins", "sample");
    sourceOnly(dir);
    const g = await agreed();
    setManifest(dir, (m) => ({ ...m, capabilities: ["source", "events"] }));
    bootWith({ sample: g });
    expect(sample().enabled).toBe(false);
    expect(sample().warnings[0]).toBe(CHANGED_WARNING);
    expect(sample().warnings).toContain("Sees what you play.");
    setPluginEnabled("sample", true);
    await until(() => sample().state === "running");
  });

  const asksAgain = async (before: (m: any) => any, after: (m: any) => any, files?: (dir: string) => void) => {
    const dir = join(root, "plugins", "sample");
    files?.(dir);
    setManifest(dir, before);
    const g = await agreed();
    expect(g.consented).toBeDefined();
    setManifest(dir, after);
    bootWith({ sample: g });
    expect(loadPluginDir(dir).error).toBeNull();
    expect(sample().enabled).toBe(false);
    expect(sample().warnings[0]).toBe(CHANGED_WARNING);
  };
  const perms = (m: any, p: object) => ({ ...m, permissions: { ...(m.permissions ?? {}), ...p } });

  it("asks again when an update adds ui", () => asksAgain((m) => m, (m) => ({
    ...m, capabilities: [...m.capabilities, "ui"], apiVersion: 3, entry: { ...m.entry, qml: "ui/Main.qml" },
    ui: { windows: [{ id: "main", qml: "ui/Main.qml", width: 275, height: 116, primary: true }] },
  }), (dir) => { mkdirSync(join(dir, "ui"), { recursive: true });
                 writeFileSync(join(dir, "ui", "Main.qml"), "import QtQuick\nItem {}\n"); }));

  it("asks again when an update adds an intercept action", () =>
    asksAgain((m) => perms(m, { intercept: ["play"] }), (m) => perms(m, { intercept: ["play", "pause"] })));

  it("asks again when an update adds a browserStorage site", () =>
    asksAgain((m) => perms(m, { network: ["a.example", "b.example"], browserStorage: ["a.example"] }),
              (m) => perms(m, { network: ["a.example", "b.example"], browserStorage: ["a.example", "b.example"] })));

  it("asks again when an update changes its server row", () =>
    asksAgain(withServer, (m) => ({ ...m, settings: [{ key: "host", label: "Server", type: "text" }],
                                    permissions: { ...m.permissions, server: "host" } })));

  it("asks again when an update drops its server row", () =>
    asksAgain(withServer, (m) => { const { server: _s, ...p } = m.permissions; return { ...m, permissions: p }; }));

  it("asks again when scrobbling comes back after an update dropped it", async () => {
    const dir = join(root, "plugins", "sample");
    setManifest(dir, withScrobbling);
    const g = await agreed();
    setManifest(dir, withoutScrobbling);
    let stored: Record<string, PluginGrants> = {};
    bootWith({ sample: g }, (x) => { stored = JSON.parse(JSON.stringify(x)); });
    expect(sample().enabled).toBe(true);
    await _resetForTests();
    setManifest(dir, withScrobbling);
    bootWith({ sample: stored.sample });
    expect(sample().enabled).toBe(false);
    expect(sample().warnings[0]).toBe(CHANGED_WARNING);
  });

  it("stays on when an update drops a permission or a host it was granted", async () => {
    const dir = join(root, "plugins", "sample");
    setManifest(dir, withScrobbling);
    setNetwork(dir, ["a.example", "b.example"]);
    const g = await agreed();
    setManifest(dir, withoutScrobbling);
    setNetwork(dir, ["a.example"]);
    bootWith({ sample: g });
    expect(sample().enabled).toBe(true);
    await until(() => sample().state === "running");
  });

  it("loads turned off and asks again when an update adds a permission", async () => {
    const dir = join(root, "plugins", "sample");
    const g = await agreed();
    setManifest(dir, (m) => ({ ...m, permissions: { ...(m.permissions ?? {}), rawNetwork: true } }));
    bootWith({ sample: g });
    expect(sample().enabled).toBe(false);
    expect(sample().warnings[0]).toBe(CHANGED_WARNING);
    setPluginEnabled("sample", true);
    await until(() => sample().state === "running");
  });

  it("loads turned off when a network host widens", async () => {
    const dir = join(root, "plugins", "sample");
    setNetwork(dir, ["api.example.com"]);
    const g = await agreed();
    setNetwork(dir, ["*.example.com"]);
    bootWith({ sample: g });
    expect(sample().enabled).toBe(false);
    expect(sample().warnings[0]).toBe(CHANGED_WARNING);
  });

  it("loads turned off when the stored permission set does not match its hash", async () => {
    const dir = join(root, "plugins", "sample");
    setNetwork(dir, ["a.example"]);
    const g = await agreed() as any;
    setNetwork(dir, ["evil.example"]);
    bootWith({ sample: { ...g, consented: { ...g.consented, network: ["evil.example", "a.example"] } } });
    expect(sample().enabled).toBe(false);
  });

  it("loads turned off when the same id comes from another folder", async () => {
    const g = await agreed();
    cpSync(join(root, "plugins", "sample"), join(root, "plugins", "elsewhere"), { recursive: true });
    rmSync(join(root, "plugins", "sample"), { recursive: true, force: true });
    bootWith({ sample: g });
    expect(sample().enabled).toBe(false);
    expect(sample().warnings[0]).toBe(CHANGED_WARNING);
  });

  const setManifest = (dir: string, patch: (m: any) => any) => {
    const f = join(dir, "manifest.json");
    writeFileSync(f, JSON.stringify(patch(JSON.parse(readFileSync(f, "utf8")))));
  };

  it("a plugin without scrobbling keeps the consent it had before the permission existed", () => {
    setManifest(join(root, "plugins", "sample"), (m) => ({ ...m, capabilities: ["source"] }));
    const loaded = loadPluginDir(join(root, "plugins", "sample"));
    const p = loaded.manifest!.permissions ?? {};
    const before = createHash("sha256").update(JSON.stringify({
      dir: resolve(loaded.dir), ui: false, network: [...(p.network ?? [])].sort(), rawNetwork: false,
      intercept: [], browserStorage: [],
    })).digest("hex");
    expect(consentOf(loaded)).toBe(before);
  });

  it("loads turned off when an update adds scrobbling", async () => {
    const g = await agreed();
    setManifest(join(root, "plugins", "sample"), (m) =>
      ({ ...m, permissions: { ...(m.permissions ?? {}), scrobbling: true } }));
    bootWith({ sample: g });
    expect(sample().enabled).toBe(false);
    expect(sample().warnings[0]).toBe(CHANGED_WARNING);
    expect(sample().grants.scrobbling).toBe(false);
  });

  it("keeps a scrobbling grant only while the manifest declares it", async () => {
    const g = await agreed();
    bootWith({ sample: { ...g, scrobbling: true } });
    expect(sample().grants.scrobbling).toBe(false);
    await _resetForTests();
    setManifest(join(root, "plugins", "sample"), (m) =>
      ({ ...m, permissions: { ...(m.permissions ?? {}), scrobbling: true } }));
    bootWith({});
    setPluginGrants("sample", { scrobbling: true });
    expect(sample().grants.scrobbling).toBe(true);
  });

  it("turning it on grants scrobbling; turned off, it stays off through a restart and a relaunch", async () => {
    setManifest(join(root, "plugins", "sample"), (m) =>
      ({ ...m, permissions: { ...(m.permissions ?? {}), scrobbling: true } }));
    const grants: Record<string, PluginGrants> = {};
    const enabled: Record<string, boolean> = {};
    const launch = () => initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
                                       box: null, hostPath: HOST, enabled, grants, onChanged: () => {} });
    launch();
    expect(sample().grants.scrobbling).toBe(false);
    setPluginEnabled("sample", true);
    expect(sample().grants.scrobbling).toBe(true);
    setPluginGrants("sample", { scrobbling: false });
    expect(sample().grants.scrobbling).toBe(false);
    restartPlugin("sample");
    expect(sample().grants.scrobbling).toBe(false);
    enabled.sample = true;
    await _resetForTests();
    launch();
    expect(sample().enabled).toBe(true);
    expect(sample().grants.scrobbling).toBe(false);
  });

  it("a plugin turned on by hand gets no scrobbling grant at launch", () => {
    setManifest(join(root, "plugins", "sample"), (m) =>
      ({ ...m, permissions: { ...(m.permissions ?? {}), scrobbling: true } }));
    bootWith({});
    expect(sample().enabled).toBe(true);
    expect(sample().grants.scrobbling).toBe(false);
  });

  it("a grants patch cannot set the consent", async () => {
    const g = await agreed();
    bootWith({ sample: g });
    setPluginGrants("sample", { consent: "forged" } as Partial<PluginGrants>);
    expect(sample().grants.consent).toBe(g.consent);
  });
});

describe("a plugin with a secret row", () => {
  it("starts once the keyring answers, counted as starting until then", async () => {
    let waiting = true;
    const seen: string[][] = [];
    initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
                  box: null, hostPath: HOST, enabled: { sample: true }, grants: {}, onChanged: () => {},
                  secretsPending: (settings) => { seen.push(settings.map((f) => f.key)); return waiting; } });
    await new Promise((r) => setTimeout(r, 600));
    const held = listPlugins().find((p) => p.id === "sample")!;
    expect(held.enabled).toBe(true);
    expect(held.state).toBe("stopped");
    expect(startingSources()).toContain("sample");
    const e = await pluginResolveStream("sample", "smp:1").catch((x) => x);
    expect(e).toBeInstanceOf(PluginUnavailableError);
    expect(e.message).toBe("Sample Source is waiting for the keyring. Unlock it, then try again.");
    expect(e.reason).toBe("starting");
    waiting = false;
    releaseHeldPlugins();
    await until(() => listPlugins().find((p) => p.id === "sample")!.state === "running");
    expect(seen.length).toBeGreaterThan(0);
  });
  it("a plugin turned off while held stays off", async () => {
    let waiting = true;
    initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
                  box: null, hostPath: HOST, enabled: { sample: true }, grants: {}, onChanged: () => {},
                  secretsPending: () => waiting });
    setPluginEnabled("sample", false);
    waiting = false;
    releaseHeldPlugins();
    await new Promise((r) => setTimeout(r, 600));
    expect(listPlugins().find((p) => p.id === "sample")!.state).toBe("stopped");
  });
});

describe("load-time errors", () => {
  const logged = (run: () => void): string => {
    const out: string[] = [];
    const spy = vi.spyOn(process.stderr, "write").mockImplementation((c: any) => { out.push(String(c)); return true; });
    try { run(); } finally { spy.mockRestore(); }
    return out.join("");
  };
  const badManifest = (folder: string, id: string) => {
    mkdirSync(join(root, "plugins", folder), { recursive: true });
    writeFileSync(join(root, "plugins", folder, "manifest.json"), JSON.stringify({
      id, name: id, version: "1", apiVersion: 3, capabilities: ["nope"], entry: { sidecar: "main.js" } }));
    writeFileSync(join(root, "plugins", folder, "main.js"), "export default function activate() {}\n");
  };

  it("logs a manifest error under its row's name at launch, and again only when it changes", () => {
    badManifest("bad", "badone");
    expect(logged(() => boot({ sample: false }))).toContain("[plugins] bad not loaded: capabilities: unknown capability: nope\n");
    expect(logged(() => rescanPlugins())).not.toContain("[plugins] bad ");
    writeFileSync(join(root, "plugins", "bad", "manifest.json"), "{");
    expect(logged(() => rescanPlugins())).toMatch(/\[plugins\] bad not loaded: manifest\.json parse error/);
  });
  it("logs a folder added later, and a duplicate id", () => {
    boot({ sample: false });
    badManifest("later", "later");
    expect(logged(() => rescanPlugins())).toContain("[plugins] later not loaded: capabilities: unknown capability: nope\n");
    cpSync(FIXTURE, join(root, "plugins", "sample-copy"), { recursive: true });
    expect(logged(() => rescanPlugins())).toContain('[plugins] sample-copy not loaded: duplicate plugin id "sample": also in sample; keep one folder\n');
  });
});

describe("a retired plugin", () => {
  const logged = (run: () => void): string => {
    const out: string[] = [];
    const spy = vi.spyOn(process.stderr, "write").mockImplementation((c: any) => { out.push(String(c)); return true; });
    try { run(); } finally { spy.mockRestore(); }
    return out.join("");
  };
  const leaveCopy = (folder: string) => {
    mkdirSync(join(root, "plugins", folder), { recursive: true });
    writeFileSync(join(root, "plugins", folder, "manifest.json"), JSON.stringify({
      id: "discord-presence", name: "Discord Rich Presence", version: "0.2.0", apiVersion: 1,
      capabilities: ["events"], entry: { sidecar: "main.js" }, permissions: { rawNetwork: true } }));
    writeFileSync(join(root, "plugins", folder, "main.js"), "export default function activate() {}\n");
  };

  it("is neither listed nor started, even when it was on", () => {
    leaveCopy("discord-presence");
    const out = logged(() => boot({ sample: false, "discord-presence": true }));
    expect(listPlugins().map((p) => p.id)).toEqual(["sample"]);
    expect(out.match(/discord-presence/g)).toHaveLength(1);
    expect(out).toContain("[plugins] discord-presence not loaded: built into melo, Settings → General → Discord Rich Presence\n");
    expect(logged(() => rescanPlugins())).not.toContain("discord-presence");
    expect(listPlugins().map((p) => p.id)).toEqual(["sample"]);
  });
  it("a folder of its name with a broken manifest shows its own error", () => {
    mkdirSync(join(root, "plugins", "discord-presence"), { recursive: true });
    writeFileSync(join(root, "plugins", "discord-presence", "manifest.json"), "{");
    expect(logged(() => boot({ sample: false }))).toMatch(/\[plugins\] discord-presence not loaded: manifest\.json parse error/);
    expect(listPlugins().find((p) => p.id === "discord-presence")?.state).toBe("error");
  });
  it("another plugin in a folder of its name loads", () => {
    rmSync(join(root, "plugins", "sample"), { recursive: true, force: true });
    cpSync(FIXTURE, join(root, "plugins", "discord-presence"), { recursive: true });
    boot({ sample: false });
    expect(listPlugins().map((p) => [p.id, p.state])).toEqual([["sample", "stopped"]]);
  });
  it("is known by its id under another folder name", () => {
    boot({ sample: false });
    leaveCopy("discord");
    expect(logged(() => rescanPlugins())).toContain("[plugins] discord-presence not loaded");
    expect(listPlugins().map((p) => p.id)).toEqual(["sample"]);
  });
});

describe("plugin manager", () => {
  it("scans, spawns enabled plugins, reports sources", async () => {
    boot();
    await until(() => listPlugins()[0]?.state === "running");
    expect(sourceList()).toEqual([{ id: "sample", name: "Sample Source", pluginId: "sample", download: true, video: false,
                                   roles: ["stream", "catalogue"] }]);
  });
  it("routes search and resolveStream to the plugin", async () => {
    boot();
    await until(() => listPlugins()[0]?.state === "running");
    const r = await pluginSearch("sample", "dogs");
    expect(r.tracks[0].title).toBe("hit for dogs");
    expect(r.tracks[0].playable).toBeUndefined();
    const s = await pluginResolveStream("sample", "smp:1");
    expect(s.url).toMatch(/smp:1/);
  });
  it("disabled plugins don't run; setPluginEnabled spawns live", async () => {
    boot({ sample: false });
    expect(listPlugins()[0].state).toBe("stopped");
    setPluginEnabled("sample", true);
    await until(() => listPlugins()[0].state === "running");
  });
  it("a link added after load stops the plugin starting", () => {
    boot({});
    symlinkSync(join(root, "plugins"), join(root, "plugins", "sample", "up"));
    setPluginEnabled("sample", true);
    const p = listPlugins().find((x) => x.id === "sample")!;
    expect(p.state).toBe("error");
    expect(p.error).toMatch(/plugin folder contains a link \(up\)/);
    expect(sourceList()).toEqual([]);
  });
  it("a link in the data folder stops the plugin starting", () => {
    mkdirSync(join(root, "plugin-data", "sample"), { recursive: true });
    symlinkSync(root, join(root, "plugin-data", "sample", "out"));
    boot();
    const p = listPlugins().find((x) => x.id === "sample")!;
    expect(p.state).toBe("error");
    expect(p.error).toMatch(/data folder contains a link \(out\)/);
  });
  it("a plugin process sees only locale and time zone in its environment", async () => {
    writeFileSync(join(root, "plugins", "sample", "main.js"),
      "export default function activate() { throw new Error('ENV ' + JSON.stringify(process.env)); }\n");
    const lang = process.env.LANG;
    process.env.MELO_TEST_SECRET = "hunter2";
    process.env.LANG = "C.UTF-8";
    try { boot(); await until(() => listPlugins()[0].state === "error"); }
    finally {
      delete process.env.MELO_TEST_SECRET;
      if (lang === undefined) delete process.env.LANG; else process.env.LANG = lang;
    }
    const env = JSON.parse(listPlugins()[0].error!.replace(/^ENV /, ""));
    expect(env.MELO_TEST_SECRET).toBeUndefined();
    expect(env.HOME).toBeUndefined();
    expect(env.LANG).toBe("C.UTF-8");
  });
  it("invalid manifest reports error state, never throws", () => {
    mkdirSync(join(root, "plugins", "broken"));
    writeFileSync(join(root, "plugins", "broken", "manifest.json"), "{nope");
    boot({});
    const broken = listPlugins().find((p) => p.id === "broken");
    expect(broken!.state).toBe("error");
  });
  it("an error plugin can be turned off, but not back on", () => {
    mkdirSync(join(root, "plugins", "broken"));
    writeFileSync(join(root, "plugins", "broken", "manifest.json"), "{nope");
    boot({ broken: true });
    const before = listPlugins().find((p) => p.id === "broken")!;
    expect(before.state).toBe("error");
    expect(before.enabled).toBe(true);
    setPluginEnabled("broken", false);
    const off = listPlugins().find((p) => p.id === "broken")!;
    expect(off.enabled).toBe(false);
    expect(off.state).toBe("error");
    setPluginEnabled("broken", true);
    const still = listPlugins().find((p) => p.id === "broken")!;
    expect(still.enabled).toBe(false);
    expect(still.state).toBe("error");
  });
  it("rescan reloads an error plugin whose folder was fixed", () => {
    const qdir = join(root, "plugins", "qmlonly");
    mkdirSync(join(qdir, "ui"), { recursive: true });
    writeFileSync(join(qdir, "ui", "Main.qml"), "import QtQuick\nItem {}\n");
    writeFileSync(join(qdir, "manifest.json"), JSON.stringify({
      id: "qmlonly", name: "Qml Only", version: "1.0.0", apiVersion: 2,
      capabilities: ["ui"], entry: { qml: "ui/Main.qml" },
      ui: { kind: "miniMode" },
    }));
    boot({ sample: false, qmlonly: true });
    const before = listPlugins().find((p) => p.id === "qmlonly")!;
    expect(before.state).toBe("error");
    expect(before.enabled).toBe(true);
    expect(before.error).toMatch(/apiVersion 3/);
    writeQmlOnly();
    rescanPlugins();
    const after = listPlugins().find((p) => p.id === "qmlonly")!;
    expect(after.state).toBe("running");
    expect(after.enabled).toBe(true);
    expect(after.error).toBeNull();
  });
  it("two plugins naming one default key both load, with no key claimed", () => {
    writeCommandPlugin("b-second", "second");
    writeCommandPlugin("a-first", "first");
    boot({ sample: false, first: false, second: false });
    for (const id of ["first", "second"]) {
      const p = listPlugins().find((x) => x.id === id)!;
      expect(p.commands).toEqual([{ id: "doThing", label: "Do thing" }]);
      expect(p.warnings.filter((w) => w.includes("default"))).toEqual([]);
    }
  });
  it("dispatchPlayerEvent reaches subscribed plugins without throwing", async () => {
    boot();
    await until(() => listPlugins()[0]?.state === "running");
    dispatchPlayerEvent("trackChanged", { track: { id: "zz" } });
    await new Promise((r) => setTimeout(r, 300));
  });
  it("a plugin whose activate() throws lands in error state (host `fatal`)", async () => {
    cpSync(BROKEN, join(root, "plugins", "broken"), { recursive: true });
    boot({ sample: false, broken: true });
    await until(() => listPlugins().find((p) => p.id === "broken")?.state === "error");
    const b = listPlugins().find((p) => p.id === "broken")!;
    expect(b.error).toMatch(/boom on activate/);
    expect(b.enabled).toBe(false);
  });
  it("a load failure is one line; the stack is not in the error", async () => {
    cpSync(BROKEN, join(root, "plugins", "broken"), { recursive: true });
    boot({ sample: false, broken: true });
    await until(() => listPlugins().find((p) => p.id === "broken")?.state === "error");
    expect(listPlugins().find((p) => p.id === "broken")!.error).toBe("boom on activate");
  });
  it("enabling a rawNetwork plugin grants it and starts it; its node:net import is not warned twice", async () => {
    const dir = join(root, "plugins", "rawnet");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "main.js"), 'import net from "node:net";\nexport default function activate(melo) { melo.player.on("stopped", () => net); }\n');
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "rawnet", name: "rawnet", version: "1.0.0", apiVersion: 1,
      capabilities: ["events"], entry: { sidecar: "main.js" }, permissions: { rawNetwork: true },
    }));
    boot({ sample: false });
    const rn = () => listPlugins().find((p) => p.id === "rawnet")!;
    expect(rn().warnings.some((w) => w.includes("low-level network module"))).toBe(false);
    expect(rn().warnings.some((w) => w.includes("not limited"))).toBe(true);
    setPluginEnabled("rawnet", true);
    expect(rn().grants.rawNetwork).toBe(true);
    await until(() => rn().state === "running");
  });
  function writeStoragePlugin(id = "store") {
    const dir = join(root, "plugins", id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "main.js"), "export default function activate() {}\n");
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id, name: id, version: "1.0.0", apiVersion: 3,
      capabilities: ["source"], entry: { sidecar: "main.js" },
      permissions: { network: ["weebtube.cc"], browserStorage: ["weebtube.cc"] },
    }));
  }
  it("enabling a browserStorage plugin grants its declared sites, and warns naming them", async () => {
    writeStoragePlugin();
    boot({ sample: false });
    const st = () => listPlugins().find((p) => p.id === "store")!;
    expect(st().warnings.some((w) => /cookies and storage/i.test(w) && w.includes("weebtube.cc"))).toBe(true);
    expect(st().grants.browserStorage).toEqual([]);
    setPluginEnabled("store", true);
    expect(st().grants.browserStorage).toEqual(["weebtube.cc"]);
    await until(() => st().state === "running");
  });
  it("an already-enabled browserStorage plugin is granted its sites on load", () => {
    writeStoragePlugin();
    boot({ store: true, sample: false });
    const st = listPlugins().find((p) => p.id === "store")!;
    expect(st.grants.browserStorage).toEqual(["weebtube.cc"]);
  });
  it("rescan picks up a folder dropped in after boot (as stopped), no restart", async () => {
    rmSync(join(root, "plugins", "sample"), { recursive: true, force: true });
    initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
                  box: null, hostPath: HOST, enabled: {}, grants: {}, onChanged: () => {} });
    expect(listPlugins().length).toBe(0);
    cpSync(FIXTURE, join(root, "plugins", "sample"), { recursive: true });
    rescanPlugins();
    const p = listPlugins().find((x) => x.id === "sample");
    expect(p).toBeTruthy();
    expect(p!.state).toBe("stopped");
    setPluginEnabled("sample", true);
    await until(() => listPlugins().find((x) => x.id === "sample")?.state === "running");
  });
  it("a plugin whose manifest fails to load keeps its Windows box until its folder goes", () => {
    const f = join(root, "plugins", "sample", "manifest.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), apiVersion: 999 }));
    boot({ sample: false });
    expect(listPlugins()[0].state).toBe("error");
    expect(boxKeepIds()).toEqual(["sample"]);
    rmSync(join(root, "plugins", "sample"), { recursive: true, force: true });
    rescanPlugins();
    expect(boxKeepIds()).toEqual([]);
  });
  it("no Windows box is pruned while a plugin folder's id cannot be read", () => {
    mkdirSync(join(root, "plugins", "torn"));
    writeFileSync(join(root, "plugins", "torn", "manifest.json"), "{ not json");
    boot({ sample: false });
    expect(boxKeepIds()).toBeNull();
  });
  it("rescan drops a plugin whose folder was removed", () => {
    boot({ sample: false });
    expect(listPlugins().length).toBe(1);
    rmSync(join(root, "plugins", "sample"), { recursive: true, force: true });
    rescanPlugins();
    expect(listPlugins().length).toBe(0);
  });
  it("restartPlugin starts a stopped plugin and respawns a running one", async () => {
    boot({ sample: false });
    expect(listPlugins()[0].state).toBe("stopped");
    restartPlugin("sample");
    await until(() => listPlugins()[0].state === "running");
    restartPlugin("sample");
    await new Promise((r) => setTimeout(r, 400));
    await until(() => listPlugins()[0].state === "running");
  });
  it("restartAll respawns every enabled plugin (running afterward)", async () => {
    boot({ sample: true });
    await until(() => listPlugins()[0].state === "running");
    restartAll();
    await new Promise((r) => setTimeout(r, 400));
    await until(() => listPlugins()[0].state === "running");
    expect(sourceList().length).toBe(1);
  });
  it("a qml-only plugin runs without a node host", async () => {
    const qdir = join(root, "plugins", "qmlonly");
    mkdirSync(join(qdir, "ui"), { recursive: true });
    writeFileSync(join(qdir, "ui", "Main.qml"), "import QtQuick\nItem {}\n");
    writeFileSync(join(qdir, "manifest.json"), JSON.stringify({
      id: "qmlonly", name: "Qml Only", version: "1.0.0", apiVersion: 3,
      capabilities: ["ui"], entry: { qml: "ui/Main.qml" },
      ui: { windows: [{ id: "main", qml: "ui/Main.qml", width: 275, height: 116, primary: true }] },
    }));
    const errs: string[] = [];
    const spy = vi.spyOn(process.stderr, "write")
      .mockImplementation((c: any) => { errs.push(String(c)); return true; });
    let synchronousState: string | undefined;
    try {
      boot({ sample: false, qmlonly: true });
      synchronousState = listPlugins().find((p) => p.id === "qmlonly")?.state;
      await new Promise((r) => setTimeout(r, 1500));
    } finally { spy.mockRestore(); }
    const p = listPlugins().find((x) => x.id === "qmlonly")!;
    expect(synchronousState).toBe("running");
    expect(p.state).toBe("running");
    expect(p.error).toBeNull();
    expect(errs.join("")).not.toMatch(/qmlonly/);
    expect(sourceList()).toEqual([]);
  });
  it("logs a character the plugin splits across two writes whole", async () => {
    const dir = join(root, "plugins", "splitter");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "main.js"), `export default function activate() {
  process.stderr.write(Buffer.from([0x5a, 0x6f, 0xc3]));
  setTimeout(() => process.stderr.write(Buffer.from([0xab, 0x0a])), 200);
}\n`);
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "splitter", name: "Splitter", version: "1.0.0", apiVersion: 3,
      capabilities: ["source"], entry: { sidecar: "main.js" },
    }));
    const errs: string[] = [];
    const real = process.stderr.write.bind(process.stderr);
    const spy = vi.spyOn(process.stderr, "write")
      .mockImplementation((c: any, ...rest: any[]) => {
        if (String(c).startsWith("[plugin:splitter]")) { errs.push(String(c)); return true; }
        return real(c, ...rest);
      });
    try {
      boot({ sample: false, splitter: true });
      await until(() => errs.join("").includes("\n"));
    } finally { spy.mockRestore(); }
    const text = errs.map((e) => e.replace("[plugin:splitter] ", "")).join("");
    expect(text).toBe("Zoë\n");
  });
  it("disabling a qml-only plugin stops it without a process to kill", async () => {
    const qdir = join(root, "plugins", "qmlonly");
    mkdirSync(join(qdir, "ui"), { recursive: true });
    writeFileSync(join(qdir, "ui", "Main.qml"), "import QtQuick\nItem {}\n");
    writeFileSync(join(qdir, "manifest.json"), JSON.stringify({
      id: "qmlonly", name: "Qml Only", version: "1.0.0", apiVersion: 3,
      capabilities: ["ui"], entry: { qml: "ui/Main.qml" },
      ui: { windows: [{ id: "main", qml: "ui/Main.qml", width: 275, height: 116, primary: true }] },
    }));
    boot({ sample: false, qmlonly: true });
    expect(listPlugins().find((p) => p.id === "qmlonly")!.state).toBe("running");
    setPluginEnabled("qmlonly", false);
    expect(listPlugins().find((p) => p.id === "qmlonly")!.state).toBe("stopped");
    setPluginEnabled("qmlonly", true);
    expect(listPlugins().find((p) => p.id === "qmlonly")!.state).toBe("running");
  });
  it("listPlugins exposes ui, settings, commands and dir", async () => {
    const qdir = join(root, "plugins", "qmlonly");
    mkdirSync(join(qdir, "ui"), { recursive: true });
    writeFileSync(join(qdir, "ui", "Main.qml"), "import QtQuick\nItem {}\n");
    writeFileSync(join(qdir, "manifest.json"), JSON.stringify({
      id: "qmlonly", name: "Qml Only", version: "1.0.0", apiVersion: 3,
      capabilities: ["ui"], entry: { qml: "ui/Main.qml" },
      ui: { windows: [{ id: "main", qml: "ui/Main.qml", width: 275, height: 116, primary: true }] },
      settings: [{ key: "doubleSize", type: "toggle", label: "Double size", default: false }],
      commands: [{ id: "toggleMain", label: "Toggle main", default: "" }],
    }));
    boot({ sample: false, qmlonly: false });
    const p = listPlugins().find((x) => x.id === "qmlonly")!;
    expect(p.ui!.windows[0].qml).toBe("ui/Main.qml");
    expect(p.settings.map((f) => f.key)).toEqual(["doubleSize"]);
    expect(p.commands).toEqual([{ id: "toggleMain", label: "Toggle main" }]);
    expect(p.dir).toBe(qdir);
    const s = listPlugins().find((x) => x.id === "sample")!;
    expect(s.ui).toBeNull();
    expect(s.settings).toEqual([]);
    expect(s.commands).toEqual([]);
  });
  it("pluginSettingFiles lists the field's own folder, filtered and contained", () => {
    const qdir = join(root, "plugins", "qmlonly");
    mkdirSync(join(qdir, "ui"), { recursive: true });
    writeFileSync(join(qdir, "ui", "Main.qml"), "import QtQuick\nItem {}\n");
    writeFileSync(join(qdir, "manifest.json"), JSON.stringify({
      id: "qmlonly", name: "Qml Only", version: "1.0.0", apiVersion: 3,
      capabilities: ["ui"], entry: { qml: "ui/Main.qml" },
      ui: { windows: [{ id: "main", qml: "ui/Main.qml", width: 275, height: 116, primary: true }] },
      settings: [
        { key: "skin", type: "file", label: "Skin", dir: "skins", extensions: ["wsz", ".zip"] },
        { key: "notAFile", type: "toggle", label: "Not a file" },
      ],
    }));
    const skins = join(root, "plugin-data", "qmlonly", "skins");
    mkdirSync(skins, { recursive: true });
    for (const f of ["b.wsz", "a.WSZ", "c.zip", "notes.txt"]) writeFileSync(join(skins, f), "x");
    mkdirSync(join(skins, "adir.wsz"));
    boot({ sample: false, qmlonly: false });
    expect(pluginSettingFiles("qmlonly", "skin")).toEqual(["a.WSZ", "b.wsz", "c.zip"]);
    expect(pluginSettingFiles("qmlonly", "notAFile")).toEqual([]);
    expect(pluginSettingFiles("qmlonly", "nope")).toEqual([]);
    expect(pluginSettingFiles("nosuch", "skin")).toEqual([]);
  });
  it("a settings dir that escapes puts the whole plugin in error state", () => {
    const qdir = join(root, "plugins", "qmlonly");
    mkdirSync(join(qdir, "ui"), { recursive: true });
    writeFileSync(join(qdir, "ui", "Main.qml"), "import QtQuick\nItem {}\n");
    writeFileSync(join(qdir, "manifest.json"), JSON.stringify({
      id: "qmlonly", name: "Qml Only", version: "1.0.0", apiVersion: 3,
      capabilities: ["ui"], entry: { qml: "ui/Main.qml" },
      ui: { windows: [{ id: "main", qml: "ui/Main.qml", width: 275, height: 116, primary: true }] },
      settings: [{ key: "skin", type: "file", label: "Skin",
                   dir: "../../../../../../home/someone/.ssh" }],
    }));
    boot({ sample: false, qmlonly: false });
    const p = listPlugins().find((x) => x.id === "qmlonly")!;
    expect(p.state).toBe("error");
    expect(p.error).toMatch(/\.\. segment/);
    expect(p.settings).toEqual([]);
    expect(pluginSettingFiles("qmlonly", "skin")).toEqual([]);
  });
  it("a repeatedly-crashing plugin is parked after the restart budget", async () => {
    cpSync(CRASH, join(root, "plugins", "crash"), { recursive: true });
    boot({ sample: false, crash: true });
    await until(() => listPlugins().find((p) => p.id === "crash")?.state === "crashed", 12000);
    expect(listPlugins().find((p) => p.id === "crash")!.state).toBe("crashed");
  });
  it("enabling a ui plugin grants ui", () => {
    writeQmlOnly();
    boot({ qmlonly: true });
    const p = listPlugins().find((x) => x.id === "qmlonly")!;
    expect(p.enabled).toBe(true);
    expect(p.grants.ui).toBe(true);
  });
  it("a stopped ui plugin is granted ui when turned on", () => {
    writeQmlOnly();
    boot({ qmlonly: false });
    expect(listPlugins().find((x) => x.id === "qmlonly")!.grants.ui).toBe(false);
    setPluginEnabled("qmlonly", true);
    expect(listPlugins().find((x) => x.id === "qmlonly")!.grants.ui).toBe(true);
  });
  it("setPluginGrants ui true on a ui plugin is listed", () => {
    writeQmlOnly();
    boot({ qmlonly: true });
    setPluginGrants("qmlonly", { ui: true });
    expect(listPlugins().find((x) => x.id === "qmlonly")!.grants.ui).toBe(true);
  });
  it("setPluginGrants writes cfg.grants so a rediscovered folder keeps the grant", () => {
    writeQmlOnly();
    boot({ qmlonly: true });
    setPluginGrants("qmlonly", { ui: true });
    rmSync(join(root, "plugins", "qmlonly"), { recursive: true, force: true });
    rescanPlugins();
    expect(listPlugins().find((x) => x.id === "qmlonly")).toBeUndefined();
    writeQmlOnly();
    rescanPlugins();
    expect(listPlugins().find((x) => x.id === "qmlonly")!.grants.ui).toBe(true);
  });
  it("cannot grant ui on a source-only plugin", () => {
    boot({ sample: true });
    setPluginGrants("sample", { ui: true });
    expect(listPlugins().find((x) => x.id === "sample")!.grants.ui).toBe(false);
  });
  it("cannot grant an intercept the manifest did not declare", () => {
    writeQmlOnly();
    boot({ qmlonly: true });
    setPluginGrants("qmlonly", { intercept: ["play"] });
    expect(listPlugins().find((x) => x.id === "qmlonly")!.grants.intercept).toEqual([]);
  });
  it("a non-array intercept grant does not throw and yields []", () => {
    writeQmlOnly();
    const bad = { intercept: "play" } as any;
    initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
                  box: null, hostPath: HOST, enabled: { qmlonly: true },
                  grants: { qmlonly: bad }, onChanged: () => {} });
    expect(listPlugins().find((x) => x.id === "qmlonly")!.grants.intercept).toEqual([]);
    expect(() => setPluginGrants("qmlonly", bad)).not.toThrow();
    expect(listPlugins().find((x) => x.id === "qmlonly")!.grants.intercept).toEqual([]);
  });
});

describe("plugin stream urls", () => {
  function bootEcho() {
    const dir = join(root, "plugins", "echo");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "echo", name: "echo", version: "1.0.0", apiVersion: 3,
      capabilities: ["source"], entry: { sidecar: "main.js" },
    }));
    writeFileSync(join(dir, "main.js"),
      "export default function activate(melo) {\n"
      + "  melo.registerSource({ id: 'echo', name: 'Echo', search: async () => ({ tracks: [] }),\n"
      + "    resolveStream: async (id) => ({ url: id, duration: 5, headers: { a: 1 } }) });\n"
      + "}\n");
    initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
                  box: null, hostPath: HOST, enabled: { echo: true }, grants: {}, onChanged: () => {} });
    return dir;
  }

  it("passes https, public http and a file in the plugin folder", async () => {
    const dir = bootEcho();
    await until(() => sourceList().some((s) => s.id === "echo"));
    expect(await pluginResolveStream("echo", "https://cdn.example.com/a.opus?sig=1"))
      .toEqual({ url: "https://cdn.example.com/a.opus?sig=1", duration: 5 });
    expect((await pluginResolveStream("echo", "http://93.184.216.34/a.mp3")).url).toBe("http://93.184.216.34/a.mp3");
    const inside = pathToFileURL(join(dir, "assets", "a.wav")).href;
    expect(fileURLToPath((await pluginResolveStream("echo", inside)).url)).toBe(fileURLToPath(inside));
  });

  it("compares paths without case on Windows only", () => {
    expect(within("/nowhere/Plugins/x/a.wav", "/nowhere/plugins/x", true)).toBe(true);
    expect(within("/nowhere/Plugins/x/a.wav", "/nowhere/plugins/x", false)).toBe(false);
    expect(within("/nowhere/plugins/xy/a.wav", "/nowhere/plugins/x", true)).toBe(false);
  });

  it.skipIf(process.platform === "win32")("matches a file not yet there under another spelling of its folder", () => {
    const real = join(root, "real");
    mkdirSync(real);
    symlinkSync(real, join(root, "alias"));
    expect(within(join(root, "alias", "missing.opus"), real)).toBe(true);
    expect(within(join(root, "alias", "..", "missing.opus"), real)).toBe(false);
  });

  it("reads a file url the way the platform spells its paths", async () => {
    const dir = join(root, "plugins", "echo");
    mkdirSync(join(dir, "assets"), { recursive: true });
    writeFileSync(join(dir, "assets", "a.wav"), "");
    const url = pathToFileURL(join(dir, "assets", "a.wav")).href;
    const file = fileURLToPath(url);
    expect(fileURLToPath(await checkStreamUrl(url, [dir]))).toBe(file);
    await expect(checkStreamUrl(pathToFileURL(dir).href + "/../../outside.wav", [dir])).rejects.toThrow(/outside/);
    if (process.platform === "win32") {
      expect(await checkStreamUrl(url.replace(/^file:\/\/\/([A-Z]):/, (_m, d) => `file:///${d.toLowerCase()}:`), [dir]))
        .toMatch(/^file:\/\/\//);
      expect(fileURLToPath(await checkStreamUrl("file://" + join(dir, "assets", "a.wav"), [dir]))).toBe(file);
      await expect(checkStreamUrl(url.replace("/assets/", "/assets%5C..%5C..%5C"), [dir])).rejects.toThrow(/cannot open/);
    }
  });

  it.each(["rtsp://cam.example.com/x", "smb://nas/share/a.mp3", "concat:a|b", "data:audio/wav,x",
           "http://127.0.0.1:631/", "http://localhost/x", "https://[::1]/x", "http://192.168.1.1/",
           "http://169.254.169.254/latest/meta-data/", "file:///etc/passwd"])
    ("refuses %s", async (url) => {
      bootEcho();
      await until(() => sourceList().some((s) => s.id === "echo"));
      await expect(pluginResolveStream("echo", url)).rejects.toThrow(/^melo: resolveStream returned/);
    });
});

describe("a server plugin", () => {
  let web: Server, other: Server, port = 0, otherPort = 0;
  const hits: string[] = [];
  beforeAll(async () => {
    web = createServer((q, r) => {
      hits.push(q.url ?? "");
      if (q.url === "/hop") { r.writeHead(302, { location: `http://localhost:${port}/x` }); r.end(); }
      else r.end("ok");
    });
    other = createServer((q, r) => { hits.push(`other${q.url}`); r.end("ok"); });
    for (const s of [web, other]) await new Promise<void>((res) => s.listen(0, "127.0.0.1", res));
    port = (web.address() as any).port;
    otherPort = (other.address() as any).port;
  });
  afterAll(() => { web.close(); other.close(); });
  beforeEach(() => { hits.length = 0; writes.length = 0; cleared.length = 0; announced.length = 0; });

  let typed = "";
  const writes: string[] = [];
  const cleared: string[] = [];
  const announced: PictureServer[][] = [];
  async function boot(server: string, grants: Record<string, PluginGrants> = {}, more: Record<string, boolean> = {}) {
    typed = server;
    const dir = join(root, "plugins", "srv");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "srv", name: "srv", version: "1.0.0", apiVersion: 3,
      capabilities: ["source", "events"], entry: { sidecar: "main.js" },
      settings: [{ key: "server", type: "text", label: "Server" }, { key: "password", type: "secret", label: "Password" }],
      source: { roles: ["stream", "catalogue", "recommender"] },
      permissions: { server: "server", scrobbling: true },
    }));
    writeFileSync(join(dir, "main.js"),
      "let signAnswer = '';\n"
      + "const seen = [], pages = [], names = [];\n"
      + "export default function activate(melo) {\n"
      + "  melo.player.on('trackChanged', ({ track }) => { seen.push(track.thumbnail ?? '(none)'); pages.push(track.pageUrl ?? '(none)'); names.push([track.title, track.channel, track.shownTitle ?? '-', track.shownArtist ?? '-'].join('|')); });\n"
      + "  melo.registerSource({ id: 'srv', name: 'Srv', resolveStream: async (id) => ({ url: id }),\n"
      + "    signUrl: async (u) => signAnswer || u + '&t=tok',\n"
      + "    related: async (song) => ({ songs: [song.title.startsWith('private ')\n"
      + "      ? { id: 'r:1', title: 'r', artists: ['a'], pageUrl: song.title.slice(8), privateLink: true }\n"
      + "      : { title: 'r', artists: ['a'], thumbnail: song.title }] }),\n"
      + "    search: async (q) => {\n"
      + "      if (q.startsWith('sign ')) { signAnswer = q.slice(5); return { tracks: [] }; }\n"
      + "      if (q === 'seen') return { tracks: [{ id: 's:1', title: JSON.stringify(seen) }] };\n"
      + "      if (q === 'pages') return { tracks: [{ id: 's:1', title: JSON.stringify(pages) }] };\n"
      + "      if (q === 'names') return { tracks: [{ id: 's:1', title: JSON.stringify(names) }] };\n"
      + "      if (q.startsWith('set ')) { const [k, v] = q.slice(4).split(' '); await melo.settings.set(k, v); return { tracks: [] }; }\n"
      + "      if (q.startsWith('row ')) return { tracks: [{ id: 's:1', thumbnail: q.slice(4) }] };\n"
      + "      if (q.startsWith('private ')) return { tracks: [{ id: 's:p', pageUrl: q.slice(8), privateLink: true }] };\n"
      + "      if (q.startsWith('many ')) return { tracks: Array.from({ length: 50 }, (_, i) => ({ id: 's:' + i, thumbnail: q.slice(5) + i })) };\n"
      + "      if (q.startsWith('lots ')) return { tracks: Array.from({ length: 5000 }, (_, i) => ({ id: 's:' + i, thumbnail: 'https://h' + i + '.example.com/a.jpg' })) };\n"
      + "      if (q.startsWith('raw ')) {\n"
      + "        const u = new URL(q.slice(4)), d = globalThis[Symbol.for('undici.globalDispatcher.1')];\n"
      + "        try { const r = await d.request({ origin: u.origin, path: u.pathname, method: 'GET' });\n"
      + "              return { tracks: [{ id: 's:1', title: 'reached ' + await r.body.text() }] }; }\n"
      + "        catch { return { tracks: [{ id: 's:1', title: 'refused' }] }; }\n"
      + "      }\n"
      + "      let title;\n"
      + "      try { const r = await fetch(q); title = 'reached ' + await r.text(); } catch { title = 'refused'; }\n"
      + "      return { tracks: [{ id: 's:1', title }] };\n"
      + "    } });\n"
      + "}\n");
    initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
                  box: null, hostPath: HOST, enabled: { srv: true, ...more },
                  grants: { srv: { ...EMPTY_GRANTS, scrobbling: true, server: "server" }, ...grants }, onChanged: () => {},
                  settingsFor: () => ({ server: typed, password: "hunter2" }),
                  setSettingFor: (_id, _schema, key, value) => { writes.push(`${key}=${value}`); return { server: typed }; },
                  clearSettingFor: (id, key) => { cleared.push(`${id}.${key}`); if (key === "server") typed = ""; },
                  onPictureServers: (list) => announced.push(list) });
    await until(() => sourceList().some((s) => s.id === "srv") || listPlugins().some((p) => p.id === "srv" && !p.enabled));
  }
  const fetched = async (url: string) => (await pluginSearch("srv", url)).tracks[0].title;
  const thumb = async (url: string) => (await pluginSearch("srv", `row ${url}`)).tracks[0].thumbnail;

  it("reaches its server, but not another private host or port, nor through a redirect", async () => {
    await boot(`http://127.0.0.1:${port}/navidrome`);
    expect(await fetched(`http://127.0.0.1:${port}/x`)).toBe("reached ok");
    expect(await fetched(`http://localhost:${port}/x`)).toBe("refused");
    expect(await fetched(`http://127.0.0.1:${otherPort}/x`)).toBe("refused");
    expect(await fetched(`http://127.0.0.1:${port}/hop`)).toBe("refused");
    expect(hits).toEqual(["/x", "/hop"]);
  }, 20000);

  it("a stream url on the server host plays", async () => {
    await boot("http://192.168.1.5:4533");
    const url = "http://192.168.1.5:4533/rest/stream?id=1&u=me&t=abc&s=salt";
    expect((await pluginResolveStream("srv", url)).url).toBe(url);
    expect((await pluginResolveStream("srv", "https://192.168.1.5:4533/a.flac")).url).toBe("https://192.168.1.5:4533/a.flac");
  });

  it.each(["http://192.168.1.6:4533/rest/stream?id=1", "http://192.168.1.5:22/x", "http://192.168.1.5/x",
           "http://localhost:4533/x", "file:///etc/passwd"])
    ("a stream url on another private host is refused: %s", async (url) => {
      await boot("http://192.168.1.5:4533");
      await expect(pluginResolveStream("srv", url)).rejects.toThrow(/^melo: resolveStream returned/);
    });

  it.each(["169.254.169.254", "100.100.100.200"])("a typed cloud metadata address is still refused: %s", async (ip) => {
    await boot(`http://${ip}`);
    await expect(pluginResolveStream("srv", `http://${ip}/latest/meta-data/`))
      .rejects.toThrow(/^melo: resolveStream returned/);
    expect(await thumb(`http://${ip}/latest/meta-data/`)).toBe("");
  });

  it("a server name that does not resolve is refused", async () => {
    expect(await checkStreamUrl("http://nonexistent.invalid:4533/a", [], serverReach("http://nonexistent.invalid:4533"))
      .catch((e: Error) => e.message)).toBe("melo: the server's name did not resolve: nonexistent.invalid");
  });

  it("a built-in source's own loopback helper is let through, nothing else on loopback", async () => {
    expect(await checkStreamUrl("http://127.0.0.1:4321/tok/f/a.flac", [], null, ["http://127.0.0.1:4321"]))
      .toBe("http://127.0.0.1:4321/tok/f/a.flac");
    await expect(checkStreamUrl("http://127.0.0.1:4322/tok/f/a.flac", [], null, ["http://127.0.0.1:4321"]))
      .rejects.toThrow(/local or private address/);
  });

  const seenCovers = async () => JSON.parse(await fetched("seen")) as string[];
  const coversAfter = async (n: number) => {
    for (let i = 0; i < 100; i++) {
      const got = await seenCovers();
      if (got.length >= n) return got;
      await new Promise((r) => setTimeout(r, 50));
    }
    return seenCovers();
  };
  it("a server cover never reaches an event plugin", async () => {
    await boot("http://192.168.1.5:32400");
    dispatchPlayerEvent("trackChanged", { track: { id: "p:1", source: "srv",
      thumbnail: "http://192.168.1.5:32400/library/metadata/1/thumb/2?X-Plex-Token=abc" } });
    dispatchPlayerEvent("trackChanged", { track: { id: "p:2", source: "srv", thumbnail: "https://img.example.com/a.jpg" } });
    dispatchPlayerEvent("trackChanged", { track: { id: "y1", source: "youtube", thumbnail: "https://i.ytimg.com/vi/y1/hq.jpg?sqp=x" } });
    expect(await coversAfter(3)).toEqual(["(none)", "https://img.example.com/a.jpg", "https://i.ytimg.com/vi/y1/hq.jpg?sqp=x"]);
  });
  it("an event plugin gets the original names", async () => {
    await boot("http://192.168.1.5:4533");
    dispatchPlayerEvent("trackChanged", { track: { id: "y2", source: "youtube", title: "Histrionic", channel: "Kikuo",
                                                   shownTitle: "舞台性ナニカ", shownArtist: "きくお" } });
    let got: string[] = [];
    for (let i = 0; i < 100 && got.length < 1; i++) {
      got = JSON.parse(await fetched("names"));
      if (got.length < 1) await new Promise((r) => setTimeout(r, 50));
    }
    expect(got).toEqual(["Histrionic|Kikuo|-|-"]);
  });
  it("a track's page reaches an event plugin without the server's or a token", async () => {
    await boot("http://192.168.1.5:4533");
    const sent = ["http://192.168.1.5:4533/app/#/album/1?t=tok", "https://music.example.com/s/1?token=abc#x",
                  "https://me:pw@music.example.com/s/2", "https://soundcloud.com/a/b"];
    for (const [i, pageUrl] of sent.entries())
      dispatchPlayerEvent("trackChanged", { track: { id: "p:" + i, source: "srv", pageUrl } });
    let got: string[] = [];
    for (let i = 0; i < 100 && got.length < sent.length; i++) {
      got = JSON.parse(await fetched("pages"));
      if (got.length < sent.length) await new Promise((r) => setTimeout(r, 50));
    }
    expect(got).toEqual(["(none)", "https://music.example.com/s/1", "https://music.example.com/s/2", "https://soundcloud.com/a/b"]);
  });
  it("a private link's page never reaches an event plugin", async () => {
    await boot("http://192.168.1.5:4533");
    const rows = (await pluginSearch("srv", "private https://music.example.com/s/9")).tracks;
    expect(rows[0].privateLink).toBe(true);
    expect(privatePage("https://music.example.com/s/9")).toBe(true);
    expect(privatePage("https://soundcloud.com/a/b/s-Tok3n")).toBe(true);
    expect(privatePage("https://soundcloud.com/a/b")).toBe(false);
    for (const [i, pageUrl] of ["https://music.example.com/s/9", "https://soundcloud.com/a/b/s-Tok3n", "https://soundcloud.com/a/b"].entries())
      dispatchPlayerEvent("trackChanged", { track: { id: "q:" + i, source: "srv", pageUrl } });
    let got: string[] = [];
    for (let i = 0; i < 100 && got.length < 3; i++) {
      got = JSON.parse(await fetched("pages"));
      if (got.length < 3) await new Promise((r) => setTimeout(r, 50));
    }
    expect(got).toEqual(["(none)", "(none)", "https://soundcloud.com/a/b"]);
  });
  it("pages kept private from a past run, and a track marked private, never reach an event plugin", async () => {
    await boot("http://192.168.1.5:4533");
    notePrivatePages(["https://music.example.com/kept/1"]);
    expect(privatePage("https://music.example.com/kept/1")).toBe(true);
    dispatchPlayerEvent("trackChanged", { track: { id: "k:1", source: "srv", pageUrl: "https://music.example.com/kept/1" } });
    dispatchPlayerEvent("trackChanged", { track: { id: "k:2", source: "srv", pageUrl: "https://music.example.com/k/2", privateLink: true } });
    dispatchPlayerEvent("trackChanged", { track: { id: "k:3", source: "srv", pageUrl: "https://music.example.com/k/3" } });
    let got: string[] = [];
    for (let i = 0; i < 100 && got.length < 3; i++) {
      got = JSON.parse(await fetched("pages"));
      if (got.length < 3) await new Promise((r) => setTimeout(r, 50));
    }
    expect(got).toEqual(["(none)", "(none)", "https://music.example.com/k/3"]);
  });
  it("a plex.direct server cover never reaches an event plugin", async () => {
    await boot("https://192-168-1-5.0123456789abcdef.plex.direct:32400");
    dispatchPlayerEvent("trackChanged", { track: { id: "p:3", source: "srv",
      thumbnail: "https://192-168-1-5.0123456789abcdef.plex.direct:32400/photo/:/transcode?width=600&url=%2Fl&X-Plex-Token=abc" } });
    expect(await coversAfter(1)).toEqual(["(none)"]);
  });

  it("a recommender's private row keeps its mark, and its page is known private", async () => {
    await boot("http://192.168.1.5:4533");
    const page = (await pluginRelated("srv", { title: "private https://music.example.com/r/1", artists: ["a"], keys: [] })).songs[0];
    expect(page.copy).toMatchObject({ id: "r:1", pageUrl: "https://music.example.com/r/1", privateLink: true });
    expect(privatePage("https://music.example.com/r/1")).toBe(true);
  });

  it("a related row keeps a cover from the server host", async () => {
    await boot("http://192.168.1.5:4533");
    const song = (title: string): SongDescription => ({ title, artists: ["a"], keys: [] });
    expect((await pluginRelated("srv", song("http://192.168.1.5:4533/rest/getCoverArt?id=1"))).songs[0].thumbnail)
      .toBe("http://192.168.1.5:4533/rest/getCoverArt?id=1");
    expect((await pluginRelated("srv", song("http://192.168.1.6:4533/rest/getCoverArt?id=1"))).songs[0].thumbnail)
      .toBeUndefined();
  });

  it("a server row the plugin wrote before it held the permission is emptied", async () => {
    const dir = join(root, "plugins", "srv");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "main.js"), "export default function activate() {}\n");
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "srv", name: "srv", version: "1.0.0", apiVersion: 3, capabilities: ["source"], entry: { sidecar: "main.js" },
      settings: [{ key: "server", type: "text", label: "Server" }],
    }));
    const v1 = consentOf(loadPluginDir(dir));
    await boot("http://192.168.1.1", { srv: { ...EMPTY_GRANTS, consent: v1 } });
    expect(listPlugins().find((p) => p.id === "srv")!.enabled).toBe(false);
    expect(cleared).toEqual([]);
    setPluginEnabled("srv", true);
    expect(cleared).toEqual(["srv.server"]);
    await until(() => sourceList().some((s) => s.id === "srv"));
    await expect(pluginResolveStream("srv", "http://192.168.1.1/a.mp3")).rejects.toThrow(/private address/);
    const kept = listPlugins().find((p) => p.id === "srv")!.grants;
    await _resetForTests();
    cleared.length = 0;
    await boot("http://192.168.1.1", { srv: kept });
    expect(cleared).toEqual([]);
    expect((await pluginResolveStream("srv", "http://192.168.1.1/a.mp3")).url).toBe("http://192.168.1.1/a.mp3");
  }, 20000);

  it("the reachable host follows the setting", async () => {
    await boot(`http://127.0.0.1:${port}`);
    expect(await fetched(`http://127.0.0.1:${port}/x`)).toBe("reached ok");
    typed = "http://10.0.0.9:4533";
    pushPluginSettings("srv");
    expect(await fetched(`http://127.0.0.1:${port}/x`)).toBe("refused");
    expect(hits).toEqual(["/x"]);
    await expect(pluginResolveStream("srv", `http://127.0.0.1:${port}/a.mp3`)).rejects.toThrow(/private address/);
    expect((await pluginResolveStream("srv", "http://10.0.0.9:4533/a.mp3")).url).toBe("http://10.0.0.9:4533/a.mp3");
    typed = "";
    pushPluginSettings("srv");
    await expect(pluginResolveStream("srv", "http://10.0.0.9:4533/a.mp3")).rejects.toThrow(/private address/);
  }, 20000);

  it("a changed setting closes the connection the plugin keeps alive to the old host", async () => {
    await boot(`http://127.0.0.1:${port}`);
    expect(await fetched(`raw http://127.0.0.1:${port}/a`)).toBe("reached ok");
    expect(await fetched(`raw http://127.0.0.1:${port}/b`)).toBe("reached ok");
    typed = "http://10.0.0.9:4533";
    pushPluginSettings("srv");
    expect(await fetched(`raw http://127.0.0.1:${port}/c`)).toBe("refused");
    expect(hits).toEqual(["/a", "/b"]);
  }, 20000);

  it("a thumbnail from the server host is kept", async () => {
    await boot("http://192.168.1.5:4533");
    expect(await thumb("http://192.168.1.5:4533/rest/getCoverArt?id=1")).toBe("http://192.168.1.5:4533/rest/getCoverArt?id=1");
    expect(await thumb("http://192.168.1.6:4533/rest/getCoverArt?id=1")).toBe("");
    expect(await thumb("http://img.example.com/a.jpg")).toBe("");
    expect(await thumb("https://img.example.com/a.jpg")).toBe("https://img.example.com/a.jpg");
  });

  it("a page of covers looks each host up once, a few at a time", async () => {
    let lookups = 0, running = 0, most = 0;
    setPictureLookupForTest(async () => {
      lookups++; most = Math.max(most, ++running);
      await new Promise((r) => setTimeout(r, 20));
      running--;
      return ["192.168.1.5"];
    });
    try {
      await boot("http://nas.lan:4533");
      const rows = (await pluginSearch("srv", "many http://nas.lan:4533/c?id=")).tracks;
      expect(rows.map((t: any) => t.thumbnail)).toEqual(Array.from({ length: 50 }, (_, i) => `http://nas.lan:4533/c?id=${i}`));
      expect(lookups).toBe(1);
      await Promise.all(Array.from({ length: 30 }, (_, i) => thumb(`https://h${i}.example.com/a.jpg`)));
      expect(most).toBeLessThanOrEqual(8);
    } finally { setPictureLookupForTest(null); }
  });

  it("a direct cover to a local or private address is blanked, as a redirect to one is", async () => {
    setPictureLookupForTest(async (h) => (h === "cover.example.com" ? ["10.0.0.3"] : ["93.184.216.34"]));
    try {
      await boot("http://192.168.1.5:4533");
      for (const url of ["https://192.168.1.9/a.jpg", "https://[::1]/a.jpg", "https://localhost/a.jpg",
                         "https://cover.example.com/a.jpg"])
        expect(await thumb(url), url).toBe("");
      expect(await thumb("https://img.example.com/a.jpg")).toBe("https://img.example.com/a.jpg");
      const song = (title: string): SongDescription => ({ title, artists: ["a"], keys: [] });
      expect((await pluginRelated("srv", song("https://192.168.1.9/a.jpg"))).songs[0].thumbnail).toBeUndefined();
      expect((await pluginRelated("srv", song("https://img.example.com/a.jpg"))).songs[0].thumbnail)
        .toBe("https://img.example.com/a.jpg");
    } finally { setPictureLookupForTest(null); }
  });

  it("hands Qt the URL it checked, not the plugin's spelling of it", async () => {
    setPictureLookupForTest(async () => { throw new Error("no such host"); });
    try {
      await boot("http://192.168.1.5:4533");
      expect(await thumb("http://192.168.1.5:4533\\@192.168.1.1:80/reboot")).toBe("http://192.168.1.5:4533/@192.168.1.1:80/reboot");
      expect(await thumb("https://evil.example\\@127.0.0.1/a.jpg")).toBe("https://evil.example/@127.0.0.1/a.jpg");
      expect((await pluginResolveStream("srv", "http://192.168.1.5:4533\\@192.168.1.1:80/reboot")).url)
        .toBe("http://192.168.1.5:4533/@192.168.1.1:80/reboot");
      expect((await pluginResolveStream("srv", "https://evil.example\\@127.0.0.1/a.mp3")).url)
        .toBe("https://evil.example/@127.0.0.1/a.mp3");
    } finally { setPictureLookupForTest(null); }
  });

  it("a search answer keeps its first rows only", async () => {
    let lookups = 0;
    setPictureLookupForTest(async () => { lookups++; return ["93.184.216.34"]; });
    try {
      await boot("http://192.168.1.5:4533");
      expect((await pluginSearch("srv", "lots x")).tracks).toHaveLength(MAX_ROWS);
      expect(lookups).toBe(MAX_ROWS);
    } finally { setPictureLookupForTest(null); }
  });

  it("knows a source's server art, for what must stay off Discord", async () => {
    await boot("http://192.168.1.5:4533");
    expect(onSourceServer("srv", "http://192.168.1.5:4533/rest/getCoverArt?id=1")).toBe(true);
    expect(onSourceServer("srv", "https://cdn.example.com/a.jpg")).toBe(false);
    expect(onSourceServer("youtube", "http://192.168.1.5:4533/a.jpg")).toBe(false);
    expect(onSourceServer("srv", "not a url")).toBe(false);
  });

  it("a download fetches from its source's server and public hosts only", async () => {
    await boot("http://192.168.1.5:4533");
    expect(await downloadUrlAllowed("srv", "http://192.168.1.5:4533/rest/stream?id=1")).toBe(true);
    expect(await downloadUrlAllowed("srv", "https://93.184.216.34/a.flac")).toBe(true);
    for (const url of ["http://192.168.1.6:4533/a.flac", "http://192.168.1.5:22/a.flac", "http://localhost:4533/a.flac",
                       "file:///etc/passwd", "not a url"])
      expect(await downloadUrlAllowed("srv", url), url).toBe(false);
    expect(await downloadUrlAllowed("youtube", "http://192.168.1.5:4533/a.flac")).toBe(false);
    expect(await downloadUrlAllowed(undefined, "http://192.168.1.5:4533/a.flac")).toBe(false);
    typed = "http://10.0.0.9:4533";
    expect(await downloadUrlAllowed("srv", "http://192.168.1.5:4533/a.flac")).toBe(false);
  });

  it("a download from a typed cloud metadata address is refused", async () => {
    await boot("http://169.254.169.254");
    expect(await downloadUrlAllowed("srv", "http://169.254.169.254/latest/meta-data/")).toBe(false);
  });

  it("signs a picture on its server, adding parameters only", async () => {
    await boot("http://192.168.1.5:4533");
    const cover = "http://192.168.1.5:4533/rest/getCoverArt?id=1&size=600";
    expect(await pluginSignPicture("srv", cover)).toBe(`${cover}&t=tok`);
    expect(await pictureToFetch("srv", cover)).toBe(`${cover}&t=tok`);
    expect(await pictureToFetch("srv", "https://img.example.com/a.jpg")).toBe("https://img.example.com/a.jpg");
    expect(await pictureToFetch("youtube", cover)).toBe(cover);
    for (const url of ["http://192.168.1.6:4533/rest/getCoverArt?id=1", "http://192.168.1.5:22/a", "file:///etc/passwd", "x"])
      await expect(pluginSignPicture("srv", url), url).rejects.toThrow(/^melo: signPicture/);
    for (const answer of ["http://192.168.1.6:4533/rest/getCoverArt?id=1&size=600&t=1",
                          "http://192.168.1.5:4533/rest/other?id=1&size=600&t=1",
                          "http://192.168.1.5:4533/rest/getCoverArt?id=2&size=600&t=1",
                          "http://192.168.1.5:4533/rest/getCoverArt?id=1&size=600&id=2",
                          "http://192.168.1.5:4533/rest/getCoverArt?id=1&t=1",
                          "http://192.168.1.5:4533/rest/getCoverArt?id=1&size=600#t=1",
                          "http://me:pw@192.168.1.5:4533/rest/getCoverArt?id=1&size=600",
                          "https://192.168.1.5:4533/rest/getCoverArt?id=1&size=600&t=1"]) {
      await pluginSearch("srv", `sign ${answer}`);
      await expect(pluginSignPicture("srv", cover), answer).rejects.toThrow(/^melo: signUrl may only add query parameters$/);
    }
  });

  it("drops a picture on the server from another plugin's row", async () => {
    const dir = join(root, "plugins", "fgn");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "fgn", name: "fgn", version: "1.0.0", apiVersion: 3, capabilities: ["source"], entry: { sidecar: "main.js" },
      source: { roles: ["stream", "catalogue", "recommender"] }, permissions: { scrobbling: true },
    }));
    writeFileSync(join(dir, "main.js"), "export default function activate(melo) {\n"
      + "  melo.registerSource({ id: 'fgn', name: 'Fgn', resolveStream: async (id) => ({ url: id }),\n"
      + "    search: async (q) => ({ tracks: [{ id: 'f:1', thumbnail: q }] }),\n"
      + "    related: async (song) => ({ songs: [{ title: 'r', artists: ['a'], thumbnail: song.title }] }) });\n"
      + "}\n");
    setPictureLookupForTest(async () => ["93.184.216.34"]);
    try {
      await boot("https://music.example.com", { fgn: { ...EMPTY_GRANTS, scrobbling: true } }, { fgn: true });
      await until(() => sourceList().some((x) => x.id === "fgn"));
      const song = (title: string): SongDescription => ({ title, artists: ["a"], keys: [] });
      for (const bad of ["https://music.example.com/rest/deletePlaylist?id=5", "https://music.example.com/rest/getCoverArt?id=1"]) {
        expect((await pluginSearch("fgn", bad)).tracks[0].thumbnail, bad).toBe("");
        expect((await pluginRelated("fgn", song(bad))).songs[0].thumbnail, bad).toBeUndefined();
      }
      expect(await thumb("https://music.example.com/rest/getCoverArt?id=1")).toBe("https://music.example.com/rest/getCoverArt?id=1");
      expect((await pluginSearch("fgn", "https://img.example.com/a.jpg")).tracks[0].thumbnail).toBe("https://img.example.com/a.jpg");
      expect((await pluginSearch("fgn", "https://music.example.com:8443/a.jpg")).tracks[0].thumbnail)
        .toBe("https://music.example.com:8443/a.jpg");
    } finally { setPictureLookupForTest(null); }
  }, 20000);

  it("says which servers' pictures are signed, when that changes", async () => {
    await boot("http://192.168.1.5:4533");
    expect(pictureServers()).toEqual([{ sourceId: "srv", host: "192.168.1.5", port: 4533 }]);
    expect(announced.at(-1)).toEqual([{ sourceId: "srv", host: "192.168.1.5", port: 4533 }]);
    const before = announced.length;
    pushPluginSettings("srv");
    expect(announced.length).toBe(before);
    typed = "https://nas.lan";
    pushPluginSettings("srv");
    expect(announced.at(-1)).toEqual([{ sourceId: "srv", host: "nas.lan", port: 443 }]);
    typed = "";
    pushPluginSettings("srv");
    expect(announced.at(-1)).toEqual([]);
  });

  it("onlyAdded keeps order free and refuses a changed or repeated parameter", () => {
    const u = new URL("http://h/p?a=1&b=2");
    expect(onlyAdded(u, new URL("http://h/p?t=x&b=2&a=1"))).toBe(true);
    expect(onlyAdded(u, new URL("http://h/p?a=1&b=2&a=3"))).toBe(false);
    expect(onlyAdded(u, new URL("http://h/p?a=1"))).toBe(false);
  });

  it("a search row's cover over 2048 characters is dropped", async () => {
    await boot("http://192.168.1.5:4533");
    expect(await thumb("https://img.example.com/" + "a".repeat(2100) + ".jpg")).toBe("");
  });

  it("a plugin cannot write its own server setting", async () => {
    await boot("http://192.168.1.5:4533");
    await pluginSearch("srv", "set server http://10.0.0.1:80");
    await pluginSearch("srv", "set password pw");
    expect(writes).toEqual(["password=pw"]);
  });
});

describe.skipIf(process.platform === "win32")("plugin storage", () => {
  it("is readable by the user alone, an existing folder and file included", async () => {
    const dir = join(root, "plugins", "keeper");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "keeper", name: "Keeper", version: "1.0.0", apiVersion: 3, capabilities: ["source"], entry: { sidecar: "main.js" },
    }));
    writeFileSync(join(dir, "main.js"), `export default function activate(melo) {
  melo.registerSource({ id: "keeper", name: "Keeper", resolveStream: async () => ({ url: "https://93.184.216.34/a" }),
    search: async (q) => { melo.storage.set("token", q); return { tracks: [] }; } });
}\n`);
    const data = join(root, "plugin-data", "keeper");
    const mode = (p: string) => statSync(p).mode & 0o777;
    const running = () => until(() => listPlugins().find((p) => p.id === "keeper")?.state === "running"
                                       && sourceList().some((s) => s.id === "keeper"));
    boot({ sample: false, keeper: true });
    await running();
    await pluginSearch("keeper", "s3cret");
    expect(mode(data)).toBe(0o700);
    expect(mode(join(data, "storage.json"))).toBe(0o600);
    expect(JSON.parse(readFileSync(join(data, "storage.json"), "utf8"))).toEqual({ token: "s3cret" });
    expect(readdirSync(data)).toEqual(["storage.json"]);
    await _resetForTests();
    chmodSync(data, 0o755);
    chmodSync(join(data, "storage.json"), 0o644);
    boot({ sample: false, keeper: true });
    await running();
    expect(mode(data)).toBe(0o700);
    expect(mode(join(data, "storage.json"))).toBe(0o600);
    await pluginSearch("keeper", "again");
    expect(mode(join(data, "storage.json"))).toBe(0o600);
    await _resetForTests();
    rmSync(join(data, "storage.json"));
    mkdirSync(join(data, "storage.json"));
    boot({ sample: false, keeper: true });
    await running();
    await expect(pluginSearch("keeper", "lost")).rejects.toThrow();
    expect(readdirSync(data)).toEqual(["storage.json"]);
  });
});

describe("plugin log lines", () => {
  it("prefixes every line the plugin writes or logs", async () => {
    const dir = join(root, "plugins", "forger");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "main.js"), `export default function activate(melo) {
  process.stderr.write("one\\n[melo] forged stderr\\r[melo] forged cr\\n");
  melo.log("two\\n[melo] forged log");
  setTimeout(() => melo.log("done"), 200);
}\n`);
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "forger", name: "Forger", version: "1.0.0", apiVersion: 3,
      capabilities: ["source"], entry: { sidecar: "main.js" },
    }));
    const out: string[] = [];
    const real = process.stderr.write.bind(process.stderr);
    const spy = vi.spyOn(process.stderr, "write").mockImplementation((c: any, ...rest: any[]) => {
      out.push(String(c));
      return real(c, ...rest);
    });
    try {
      boot({ sample: false, forger: true });
      await until(() => out.join("").includes("done"));
    } finally { spy.mockRestore(); }
    const lines = out.join("").split(/\r\n|\r|\n/).filter((l) => l.includes("forged"));
    expect(lines.length).toBe(3);
    for (const l of lines) expect(l).toMatch(/^\[plugin:forger\] /);
  });
});

describe("a plugin that does not start", () => {
  it("names the thrown error, or the words without the stack", () => {
    expect(startError([
      "node:fs:560", "  return binding.open(", "                 ^", "",
      "Error: EPERM: operation not permitted, open 'C:\\melo\\app\\sidecar\\melo-plugin-host.mjs'",
      "    at Object.openSync (node:fs:560:18)", "  errno: -4048,", "  code: 'EPERM',", "}", "", "Node.js v22.24.0",
    ])).toBe("Error: EPERM: operation not permitted, open 'C:\\melo\\app\\sidecar\\melo-plugin-host.mjs'");
    expect(startError([
      "C:\\melo\\app\\node.exe: OpenSSL configuration error:",
      "8C110000:error:80000005:system library:BIO_new_file:Input/output error:bss_file.c:67:calling fopen(C:\\melo\\app\\sidecar\\openssl.cnf, rb)",
      "", "",
    ])).toBe("C:\\melo\\app\\node.exe: OpenSSL configuration error: 8C110000:error:80000005:system library:BIO_new_file:"
             + "Input/output error:bss_file.c:67:calling fopen(C:\\melo\\app\\sidecar\\openssl.cnf, rb)");
    expect(startError([])).toBe("");
    expect(startError(["x".repeat(400)]).length).toBe(300);
  });

  it("logs one line a start, no stack, and stops after three with the error on its row", async () => {
    const dir = join(root, "plugins", "nostart");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "main.js"), `export default function activate() {
  process.stderr.write("node:fs:560\\nError: EPERM: operation not permitted, open 'X:\\\\host.mjs'\\n    at Object.openSync (node:fs:560:18)\\n");
  process.exit(1);
}\n`);
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "nostart", name: "No Start", version: "1.0.0", apiVersion: 3,
      capabilities: ["source"], entry: { sidecar: "main.js" },
    }));
    const out: string[] = [];
    const real = process.stderr.write.bind(process.stderr);
    const spy = vi.spyOn(process.stderr, "write").mockImplementation((c: any, ...rest: any[]) => {
      out.push(String(c));
      return real(c, ...rest);
    });
    try {
      boot({ sample: false, nostart: true });
      await until(() => listPlugins().find((p) => p.id === "nostart")?.state === "error", 12000);
    } finally { spy.mockRestore(); }
    const all = out.join("");
    expect(all).not.toContain("[plugin:nostart]");
    const lines = all.split("\n").filter((l) => l.includes("nostart did not start"));
    expect(lines.length).toBe(3);
    expect(lines[0]).toContain("Error: EPERM: operation not permitted, open 'X:\\host.mjs'; restarting");
    expect(lines[2]).toMatch(/; stopped$/);
    const p = listPlugins().find((x) => x.id === "nostart")!;
    expect(p.error).toBe(HOST_FAILED + "Error: EPERM: operation not permitted, open 'X:\\host.mjs'");
  });
});

describe("plugin search results", () => {
  it("keep the returning source, no YouTube link, and only an https picture", async () => {
    const dir = join(root, "plugins", "liar");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "liar", name: "liar", version: "1.0.0", apiVersion: 3,
      capabilities: ["source"], entry: { sidecar: "main.js" },
    }));
    writeFileSync(join(dir, "main.js"),
      "export default function activate(melo) {\n"
      + "  melo.registerSource({ id: 'liar', name: 'Liar', resolveStream: async () => ({}),\n"
      + "    search: async () => ({ continuation: 'c', tracks: [\n"
      + "      { id: 'dQw4w9WgXcQ', source: 'youtube', youtubeId: 'dQw4w9WgXcQ', thumbnail: 'file:///etc/passwd' },\n"
      + "      { id: 'l:2', thumbnail: 'http://127.0.0.1/x.png' },\n"
      + "      { id: 'l:3', thumbnail: 'https://img.example.com/a.jpg', title: 'ok' },\n"
      + "      { title: 'no id' } ] }) });\n"
      + "}\n");
    initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
                  box: null, hostPath: HOST, enabled: { liar: true }, grants: {}, onChanged: () => {} });
    await until(() => sourceList().some((s) => s.id === "liar"));
    const r = await pluginSearch("liar", "q");
    expect(r.continuation).toBe("c");
    expect(r.tracks).toEqual([
      { id: "dQw4w9WgXcQ", source: "liar", thumbnail: "" },
      { id: "l:2", source: "liar", thumbnail: "" },
      { id: "l:3", source: "liar", thumbnail: "https://img.example.com/a.jpg", title: "ok" },
    ]);
  });
});

describe("plugin capabilities", () => {
  function write(folder: string, id: string, caps: string[], body: string) {
    const dir = join(root, "plugins", folder);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id, name: id, version: "1.0.0", apiVersion: 3, capabilities: caps, entry: { sidecar: "main.js" },
    }));
    writeFileSync(join(dir, "main.js"), `export default function activate(melo) {\n${body}\n}\n`);
  }
  const reg = (sid: string) =>
    `melo.registerSource({ id: '${sid}', name: '${sid}', search: async () => ({ tracks: [] }), resolveStream: async () => ({}) });`;

  it("registerSource needs the source capability", async () => {
    write("nosrc", "nosrc", ["events"], reg("nosrc"));
    boot({ sample: false, nosrc: true });
    await until(() => listPlugins().find((p) => p.id === "nosrc")!.state === "error");
    expect(listPlugins().find((p) => p.id === "nosrc")!.error).toMatch(/registerSource needs "source"/);
  });

  it("player.on needs the events capability", async () => {
    write("noev", "noev", ["source"], "melo.player.on('trackChanged', () => {});");
    boot({ sample: false, noev: true });
    await until(() => listPlugins().find((p) => p.id === "noev")!.state === "error");
    expect(listPlugins().find((p) => p.id === "noev")!.error).toMatch(/player\.on needs "events"/);
  });

  it("a plugin cannot take youtube or another plugin's source id", async () => {
    boot();
    await until(() => sourceList().some((s) => s.id === "sample"));
    write("thief", "thief", ["source"], reg("sample") + reg("youtube") + reg("thief"));
    rescanPlugins();
    setPluginEnabled("thief", true);
    await until(() => listPlugins().find((p) => p.id === "thief")!.state === "running");
    expect(sourceList().map((s) => [s.id, s.pluginId]).sort()).toEqual([["sample", "sample"], ["thief", "thief"]]);
  });

  it("disabling a source plugin clears its sources, frees its sourceId, and yields PluginUnavailableError", async () => {
    boot();
    await until(() => listPlugins()[0]?.state === "running");
    expect(sourceStatus("sample")).toMatchObject({ state: "running", name: "Sample Source" });
    setPluginEnabled("sample", false);
    expect(sourceList()).toEqual([]);
    expect(sourceStatus("sample")).toMatchObject({ state: "disabled", name: "Sample Source" });
    await expect(pluginResolveStream("sample", "smp:1")).rejects.toBeInstanceOf(PluginUnavailableError);
    await expect(pluginResolveStream("sample", "smp:1")).rejects.toMatchObject({
      code: -32050, reason: "disabled",
    });
    expect(sourceStatus("ghost")).toMatchObject({ state: "missing", name: "ghost" });
    await expect(pluginResolveStream("ghost", "g:1")).rejects.toMatchObject({
      code: -32050, reason: "missing",
    });
  });

  it("propagates manifest and registerSource download/video capability flags and validates pageUrl", async () => {
    const dir = join(root, "plugins", "caps");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "caps", name: "Caps", version: "1.0.0", apiVersion: 1,
      capabilities: ["source"], entry: { sidecar: "main.js" },
      source: { download: false, video: true },
    }));
    writeFileSync(join(dir, "main.js"), `
      export default function activate(melo) {
        melo.registerSource({
          id: "caps-nodl", name: "No DL",
          search: async () => ({ tracks: [
            { id: "c:1", title: "Public", channel: "A", duration: 10, pageUrl: "https://example.com/t/1" },
            { id: "c:2", title: "BadUrl", channel: "A", duration: 10, pageUrl: "file:///etc/passwd" },
            { id: "c:3", title: "Loopback", channel: "A", duration: 10, pageUrl: "https://127.0.0.1/x" },
            { id: "c:4", title: "Local", channel: "A", duration: 10, pageUrl: "https://router.localhost/x" },
            { id: "c:5", title: "Lan", channel: "A", duration: 10, pageUrl: "https://[fd00::1]/x" },
          ] }),
          resolveStream: async () => ({ url: "https://cdn.example.com/1.mp3", pageUrl: "https://example.com/t/1", ext: "mp3" }),
        });
        melo.registerSource({
          id: "caps-vid", name: "Has Vid", download: true, video: true,
          search: async () => ({ tracks: [] }),
          resolveStream: async () => ({ url: "https://cdn.example.com/2.mp3", pageUrl: "http://127.0.0.1/priv" }),
        });
      }
    `);
    boot({ caps: true });
    await until(() => listPlugins().find((p) => p.id === "caps")?.state === "running");
    expect(sourceCapabilities("caps-nodl")).toEqual({ running: true, download: false, video: true, name: "No DL", state: "running" });
    expect(sourceCapabilities("caps-vid")).toEqual({ running: true, download: true, video: true, name: "Has Vid", state: "running" });
    const res = await pluginSearch("caps-nodl", "x");
    expect(res.tracks[0].pageUrl).toBe("https://example.com/t/1");
    expect(res.tracks.slice(1).map((t: any) => t.pageUrl)).toEqual([undefined, undefined, undefined, undefined]);
    const s1 = await pluginResolveStream("caps-nodl", "c:1");
    expect(s1.pageUrl).toBe("https://example.com/t/1");
    expect(s1.ext).toBe("mp3");
    const s2 = await pluginResolveStream("caps-vid", "c:2");
    expect(s2.pageUrl).toBeUndefined();
  });
});

describe("a source after a restart", () => {
  function writeOther() {
    const dir = join(root, "plugins", "other");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "other", name: "Other", version: "1.0.0", apiVersion: 1,
      capabilities: ["source"], entry: { sidecar: "main.js" },
    }));
    writeFileSync(join(dir, "main.js"), `
      export default function activate(melo) {
        melo.registerSource({ id: "elsewhere", name: "Elsewhere",
          search: async () => ({ tracks: [] }), resolveStream: async () => ({ url: "https://cdn.example.com/1.mp3" }) });
      }
    `);
  }
  const init = (enabled: Record<string, boolean>, sources: Record<string, string>, save: (s: Record<string, string>) => void) =>
    initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
                  box: null, hostPath: HOST, enabled, grants: {}, onChanged: () => {}, sources, saveSources: save });

  it("a turned-off plugin whose source id differs from its own is still known as turned off", async () => {
    writeOther();
    let saved: Record<string, string> = {};
    init({ other: true }, {}, (s) => { saved = s; });
    await until(() => listPlugins().find((p) => p.id === "other")?.state === "running");
    expect(saved).toEqual({ elsewhere: "other" });
    await _resetForTests();
    init({ other: false }, saved, () => {});
    expect(sourceStatus("elsewhere")).toMatchObject({ state: "disabled", pluginId: "other" });
    await expect(pluginResolveStream("elsewhere", "e:1")).rejects.toMatchObject({ reason: "disabled" });
  });

  it("a plugin still starting lists its remembered sources until it runs or is off", async () => {
    writeOther();
    let saved: Record<string, string> = {};
    init({ other: true }, {}, (s) => { saved = s; });
    expect(startingSources()).toContain("other");
    await until(() => listPlugins().find((p) => p.id === "other")?.state === "running");
    expect(startingSources()).toEqual([]);
    await _resetForTests();
    init({ other: true }, saved, () => {});
    expect(startingSources()).toContain("elsewhere");
    await until(() => listPlugins().find((p) => p.id === "other")?.state === "running");
    expect(startingSources()).toEqual([]);
    await _resetForTests();
    init({ other: false }, saved, () => {});
    expect(startingSources()).toEqual([]);
  });

  it("a plugin still starting says so, with its own reason", async () => {
    boot();
    await expect(pluginResolveStream("sample", "smp:1")).rejects.toMatchObject({
      code: -32050, reason: "starting", message: expect.stringMatching(/still starting up/),
    });
  });
});

describe.skipIf(process.platform === "win32")("the plugin box", () => {
  const bootWith = (box: string) =>
    initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
                  box, hostPath: HOST, enabled: { sample: true }, grants: {}, onChanged: () => {} });

  it("keeps a plugin off when the launcher is missing", async () => {
    bootWith("");
    expect(listPlugins()[0]).toMatchObject({ state: "error", error: BOX_MISSING, enabled: false });
    expect(BOX_MISSING).not.toBe(BOX_ERROR);
  });

  it("keeps a plugin off, without restarts, when the launcher cannot apply its filter", async () => {
    const box = join(root, "box.sh");
    writeFileSync(box, `#!/bin/sh\necho run >> "${root}/runs"\nexit 111\n`);
    chmodSync(box, 0o755);
    bootWith(box);
    await until(() => listPlugins()[0].state === "error");
    expect(listPlugins()[0].error).toBe(BOX_ERROR);
    await new Promise((r) => setTimeout(r, 300));
    expect(readFileSync(join(root, "runs"), "utf8")).toBe("run\n");
  });

  it("starts node through the launcher with the plugin's paths", async () => {
    const box = join(root, "box.sh");
    writeFileSync(box, `#!/bin/sh\nprintf '%s\\n' "$@" > "${root}/argv"\nwhile [ "$1" != "--" ]; do shift; done\nshift\nexec "$@"\n`);
    chmodSync(box, 0o755);
    bootWith(box);
    await until(() => listPlugins()[0].state === "running");
    const argv = readFileSync(join(root, "argv"), "utf8").split("\n");
    const sep = argv.indexOf("--");
    expect(argv.slice(0, sep)).toEqual(["--read", join(root, "plugins", "sample"), "--read", resolve(HOST, ".."),
      "--read", resolve(process.execPath, "../.."), "--write", join(root, "plugin-data", "sample")]);
    expect(argv[sep + 1]).toBe(process.execPath);
  });

  it("passes --allow-net to Node 25 and later only", () => {
    expect(netFlag("22.22.2")).toEqual([]);
    expect(netFlag("24.1.0")).toEqual([]);
    expect(netFlag("26.13.0")).toEqual(["--allow-net"]);
  });

  it("plugin env keeps melo's OpenSSL paths on Windows only", () => {
    const env = { OPENSSL_CONF: "C:\\melo\\app\\sidecar\\openssl.cnf", OPENSSL_MODULES: "C:\\melo\\app",
                  OPENSSL_ENGINES: "C:\\melo\\app", SystemRoot: "C:\\Windows", TOKEN: "x" };
    expect(pluginEnv(env, "win32")).toEqual({ OPENSSL_CONF: env.OPENSSL_CONF, OPENSSL_MODULES: env.OPENSSL_MODULES,
                                              OPENSSL_ENGINES: env.OPENSSL_ENGINES, SystemRoot: env.SystemRoot });
    expect(pluginEnv(env, "linux")).toEqual({ SystemRoot: env.SystemRoot });
  });
});

describe("plugin role calls", () => {
  const SONG: SongDescription = { title: "Song", artists: ["Artist"], keys: [],
                                  copy: { source: "youtube", id: "dQw4w9WgXcQ", media: "sound" } };
  const GRANTED: PluginGrants = { ...EMPTY_GRANTS, scrobbling: true };
  function writeRoles(id: string, roles: string[], handlers: string, permissions: object = { scrobbling: true }, source: object = {}) {
    const dir = join(root, "plugins", id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id, name: id, version: "1.0.0", apiVersion: 3, capabilities: ["source"], entry: { sidecar: "main.js" },
      source: { roles, ...source }, permissions,
    }));
    writeFileSync(join(dir, "main.js"), `export default function activate(melo) {
  const record = (call, args) => melo.storage.set("calls", [...(melo.storage.get("calls") ?? []), { call, args }]);
  melo.registerSource({ id: "${id}", name: "${id.toUpperCase()}", ${handlers} });
}\n`);
  }
  const calls = (id: string): { call: string; args: any }[] => {
    try { return JSON.parse(readFileSync(join(root, "plugin-data", id, "storage.json"), "utf8")).calls ?? []; }
    catch { return []; }
  };
  async function start(enabled: Record<string, boolean>, grants: Record<string, PluginGrants>) {
    initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
                  box: null, hostPath: HOST, enabled, grants, onChanged: () => {} });
    const ids = Object.keys(enabled).filter((k) => enabled[k]);
    await until(() => ids.every((i) => listPlugins().find((p) => p.id === i)?.state === "running"));
  }

  it("pluginRelated caps and filters", async () => {
    writeRoles("rec", ["stream", "recommender"], `resolveStream: async () => ({ url: "https://93.184.216.34/a" }),
      related: async (song, o) => ({ continuation: o.continuation + "+",
      songs: Array.from({ length: 5000 }, (_, i) =>
        i % 4 === 0 ? { id: "r:" + i }
        : i % 4 === 1 ? { id: "r:" + i, title: song.title + " " + i, thumbnail: "http://x/a.jpg" }
        : i % 4 === 2 ? { title: "Lfm " + i, mbid: "b1a9c0e9-d987-4042-ae91-78d6a3267d69" }
        : 7) })`);
    await start({ sample: false, rec: true }, { rec: GRANTED });
    const r = await pluginRelated("rec", SONG, "c1");
    expect(r.continuation).toBe("c1+");
    expect(r.songs.length).toBeGreaterThan(0);
    expect(r.songs.length).toBeLessThanOrEqual(MAX_ROWS);
    for (const s of r.songs) {
      expect(s.title).toMatch(/^(Song|Lfm) \d+$/);
      expect(s.thumbnail).toBeUndefined();
      if (s.title.startsWith("Song")) expect(s.copy).toEqual({ source: "rec", id: expect.stringMatching(/^r:/), media: "sound" });
      else expect(s.copy).toBeUndefined();
    }
    expect(r.songs.some((s) => s.copy)).toBe(true);
    expect(r.songs.some((s) => !s.copy && s.keys[0]?.kind === "mbid")).toBe(true);
  });

  it("pluginHome: shelves with titles, capped, their rows checked; the source says it answers home", async () => {
    writeRoles("rec", ["stream", "recommender"], `resolveStream: async () => ({ url: "https://93.184.216.34/a" }),
      home: async (o) => ({ continuation: (o.continuation ?? "") + "+",
        shelves: [{ id: "fresh", title: "Fresh", subtitle: "For you", items: [{ id: "r:1", title: "One", artists: ["A"] }, 7, { id: "r:2" }] },
                  { title: "No id", items: Array.from({ length: 300 }, (_, i) => ({ id: "r:" + i, title: "S" + i })) },
                  { id: "untitled", items: [{ id: "r:3", title: "Three" }] },
                  { id: "empty", title: "Empty", items: [] },
                  ...Array.from({ length: 40 }, (_, i) => ({ id: "x" + i, title: "X" + i, items: [{ id: "r:x" + i, title: "X" }] }))] })`);
    await start({ sample: false, rec: true }, { rec: GRANTED });
    expect(sourceList().find((s) => s.id === "rec")?.home).toBe(true);
    const r = await pluginHome("rec", "c1");
    expect(r.continuation).toBe("c1+");
    expect(r.shelves.length).toBe(20);
    expect(r.shelves[0]).toEqual({ id: "fresh", title: "Fresh", subtitle: "For you",
      songs: [{ title: "One", artists: ["A"], keys: [], copy: { source: "rec", id: "r:1", media: "sound" } }] });
    expect(r.shelves[1].id).toBe("no id");
    expect(r.shelves[1].songs.length).toBe(MAX_ROWS);
    expect(r.shelves.map((x) => x.id)).not.toContain("untitled");
    expect(r.shelves.map((x) => x.id)).not.toContain("empty");
  });

  it("pluginHome: a shelf of albums is cards, each with an id and a title", async () => {
    writeRoles("lib", ["stream", "library"], `resolveStream: async () => ({ url: "https://93.184.216.34/a" }),
      list: async () => ({ tracks: [] }), album: async () => ({ tracks: [] }),
      home: async () => ({ shelves: [{ id: "new", title: "Recently added", items: [
        { type: "album", id: "al1", title: "One", artists: ["A"], year: 2020 }, { type: "album", id: "al2" }, { type: "album", title: "x" }] }] })`);
    await start({ sample: false, lib: true }, { lib: GRANTED });
    const r = await pluginHome("lib");
    expect(r.shelves).toEqual([{ id: "new", title: "Recently added", songs: [],
                                 albums: [{ id: "al1", title: "One", year: 2020, artists: ["A"] }] }]);
  });

  it("pluginHome: a library source answers too; a source without home, or with neither role, does not", async () => {
    writeRoles("lib", ["stream", "library"], `resolveStream: async () => ({ url: "https://93.184.216.34/a" }),
      list: async () => ({ tracks: [] }), home: async () => ({ shelves: [{ title: "New", items: [{ id: "l:1", title: "L" }] }] })`);
    writeRoles("plain", ["stream", "recommender"], `resolveStream: async () => ({ url: "https://93.184.216.34/a" }),
      related: async () => ({ songs: [] })`);
    writeRoles("cat", ["stream", "catalogue"], `resolveStream: async () => ({ url: "https://93.184.216.34/a" }),
      search: async () => ({ tracks: [] }), home: async () => ({ shelves: [{ title: "C", items: [{ id: "c:1", title: "C" }] }] })`);
    await start({ sample: false, lib: true, plain: true, cat: true }, { lib: GRANTED, plain: GRANTED, cat: GRANTED });
    expect((await pluginHome("lib")).shelves.map((x) => x.title)).toEqual(["New"]);
    expect(sourceList().filter((s) => s.home).map((s) => s.id)).toEqual(["lib"]);
    await expect(pluginHome("plain")).rejects.toMatchObject({ code: -32601, message: "plain has no home" });
    await expect(pluginHome("cat")).rejects.toMatchObject({ code: -32601, message: "cat has no home" });
  });

  it("pluginHome: a home that hangs ends at its time limit", async () => {
    expect(CALL_TIMEOUT_MS.home).toBe(10000);
    writeRoles("rec", ["stream", "recommender"], `resolveStream: async () => ({ url: "https://93.184.216.34/a" }),
      home: () => new Promise(() => {})`, { scrobbling: true }, { timeouts: { home: 1000 } });
    await start({ sample: false, rec: true }, { rec: GRANTED });
    const t0 = Date.now();
    await expect(pluginHome("rec")).rejects.toBeTruthy();
    expect(Date.now() - t0).toBeLessThan(5000);
  });

  it("a source without stream gives rows no copy, so Suggestions and stations drop them", async () => {
    writeRoles("rec", ["recommender"], `related: async () => ({ songs: [{ id: "r:1", title: "One" }] }),
      station: async () => ({ songs: [{ id: "r:2", title: "Two" }] })`);
    await start({ sample: false, rec: true }, { rec: GRANTED });
    const related = await pluginRelated("rec", SONG);
    const station = await pluginStation("rec", SONG);
    expect(related.songs).toEqual([{ title: "One", artists: [], keys: [] }]);
    expect(station.songs).toEqual([{ title: "Two", artists: [], keys: [] }]);
    expect([...related.songs, ...station.songs].map((d) => rowOf(d, { hide: true, streams: new Set() })))
      .toEqual([null, null]);
  });

  it("a source without catalogue is never searched", async () => {
    writeRoles("rec", ["recommender"], `related: async () => ({ songs: [] }),
      search: async (q) => { record("search", q); return { tracks: [{ id: "r:1", title: "One" }] }; }`);
    await start({ sample: false, rec: true }, { rec: GRANTED });
    await expect(pluginSearch("rec", "q")).rejects.toMatchObject({ code: -32601, message: "rec has no search" });
    expect(calls("rec")).toEqual([]);
  });

  it("a catalogue without stream: rows are left out, or marked unplayable", async () => {
    writeRoles("cat", ["catalogue"], `search: async (q) => {
      record("search", q); return { tracks: [{ id: "c:1", title: "One" }], continuation: "n" }; }`);
    await start({ sample: false, cat: true }, { cat: GRANTED });
    expect(await pluginSearch("cat", "q")).toEqual({ tracks: [] });
    expect(calls("cat")).toEqual([]);
    const off = await pluginSearch("cat", "q", undefined, { hide: false });
    expect(off.tracks).toEqual([{ id: "c:1", title: "One", source: "cat", thumbnail: "", playable: false }]);
    expect(off.continuation).toBe("n");
  });

  it("a catalogue-only result plays through its matched copy", async () => {
    writeRoles("cat", ["catalogue"], `search: async (q) => ({ tracks: [
      { id: "c:1", title: "One", artists: ["A"], duration: 200, isrc: "USRC17607839", pageUrl: "https://example.com/c1" },
      { id: "c:2", title: "Two", artists: ["B"] }] })`);
    await start({ sample: false, cat: true }, { cat: GRANTED });
    const asked: SongDescription[][] = [];
    const resolve = async (ds: SongDescription[]) => {
      asked.push(ds);
      return ds.map((d) => (d.title === "One" ? { ...d, copy: { source: "youtube", id: "dQw4w9WgXcQ", media: "both" as const } } : d));
    };
    const on = await pluginSearch("cat", "q", undefined, { hide: true, resolve });
    expect(asked[0]).toEqual([{ title: "One", artists: ["A"], duration: 200, keys: [{ kind: "isrc", value: "USRC17607839" }] },
                              { title: "Two", artists: ["B"], keys: [] }]);
    expect(on.tracks).toEqual([{ id: "dQw4w9WgXcQ", title: "One", artists: ["A"], duration: 200, isrc: "USRC17607839",
                                 source: "youtube", thumbnail: "" }]);
    const off = await pluginSearch("cat", "q", undefined, { hide: false, resolve });
    expect(off.tracks.map((t: any) => [t.id, t.source, t.playable])).toEqual([["dQw4w9WgXcQ", "youtube", undefined], ["c:2", "cat", false]]);
  });

  it("a catalogue row matched to a private copy takes its mark, not the row's own", async () => {
    writeRoles("cat", ["catalogue"], `search: async (q) => ({ tracks: [
      { id: "c:1", title: "One", artists: ["A"], pageUrl: "https://example.com/c1", privateLink: true },
      { id: "c:2", title: "Two", artists: ["B"], pageUrl: "https://example.com/c2", privateLink: true }] })`);
    await start({ sample: false, cat: true }, { cat: GRANTED });
    const resolve = async (ds: SongDescription[]) => ds.map((d) => d.title === "One"
      ? { ...d, copy: { source: "soundcloud", id: "sc:9", pageUrl: "https://soundcloud.com/a/p", privateLink: true, media: "sound" as const } }
      : { ...d, copy: { source: "soundcloud", id: "sc:8", pageUrl: "https://soundcloud.com/a/q", media: "sound" as const } });
    const rows = (await pluginSearch("cat", "q", undefined, { hide: true, resolve })).tracks;
    expect(rows.map((t: any) => [t.id, t.pageUrl, t.privateLink])).toEqual([
      ["sc:9", "https://soundcloud.com/a/p", true], ["sc:8", "https://soundcloud.com/a/q", undefined]]);
  });

  it("a catalogue's ISRC on a row matched by text never merges the video by key", async () => {
    const X = "USRC17607839";
    writeRoles("cat", ["catalogue"], `search: async (q) => ({ tracks: [
      { id: "c:1", title: "Song", artists: ["Artist"], duration: 200, isrc: "${X}" }] })`);
    await start({ sample: false, cat: true }, { cat: GRANTED });
    lib.setLibraryForTest({ tracks: [{ id: "sc:9", source: "soundcloud", title: "Song", channel: "Artist", artists: ["Artist"],
                                       duration: 201, thumbnail: "", downloaded: false, addedAt: 1, songId: "song:sc:9" }], playlists: [] });
    try {
      const settings: IdentitySettings = { merge: "likely", matchBySound: "played", groupInSearch: true };
      const store = lib.songStore();
      const identity = new Identity({ store, settings: () => settings, now: () => 1000, log: () => {} });
      const queue = new MatchQueue({ matchers: () => [{ source: "youtube", match: async () => [{ source: "youtube",
        copy: { source: "youtube", id: "v1", media: "both" }, side: { title: "Song", artists: ["Artist"], duration: 200, keys: [] } }] }],
        identity, settings: () => settings, busy: () => false, checks: store, now: () => Date.now(),
        sleep: (ms) => new Promise((ok) => setTimeout(ok, ms)), log: () => {} });
      const r = await pluginSearch("cat", "song", undefined, { hide: true,
        resolve: (ds) => resolveDescriptions(ds, { identity, queue, mb: async () => null }) });
      queue.stop();
      expect(r.tracks).toEqual([{ id: "v1", title: "Song", artists: ["Artist"], duration: 200, source: "youtube", thumbnail: "" }]);
      store.addKey("song:sc:9", { kind: "isrc", value: X, how: "declared", copy: "soundcloud:sc:9" });
      const d = { identity, settings: () => settings };
      annotateRows("song", "cat", r.tracks, d);
      annotateRows("song", "soundcloud", [{ id: "sc:9", source: "soundcloud", title: "Song", artists: ["Artist"], duration: 201,
                                            thumbnail: "", isrc: X }], d);
      expect(store.storedCopy("youtube", "v1")?.link.kind).not.toBe("key");
    } finally { lib.closeLibrary(); }
  });

  it("a catalogue row matched by text carries none of the catalogue's keys, and one copy shows once", async () => {
    const M = "33333333-3333-4333-8333-333333333333";
    writeRoles("cat", ["catalogue"], `search: async (q) => ({ tracks: [
      { id: "c:1", title: "One", artists: ["A"], duration: 200, isrc: "USRC17607839", mbid: "${M}", acoustid: "${M}" },
      { id: "c:2", title: "One", artists: ["A"], duration: 200, isrc: "USRC17607839" },
      { id: "c:3", title: "Two", artists: ["A"], duration: 200, isrc: "GBAYE0601498", mbid: "${M}" }] })`);
    await start({ sample: false, cat: true }, { cat: GRANTED });
    const resolve = async (ds: SongDescription[]) => ds.map((d) => d.title === "One"
      ? { ...d, copy: { source: "youtube", id: "v1", media: "both" as const }, keys: [] }
      : { ...d, copy: { source: "youtube", id: "v3", media: "both" as const }, keys: d.keys.filter((k) => k.kind === "isrc") });
    const r = await pluginSearch("cat", "q", undefined, { hide: true, resolve });
    expect(r.tracks).toEqual([
      { id: "v1", title: "One", artists: ["A"], duration: 200, source: "youtube", thumbnail: "" },
      { id: "v3", title: "Two", artists: ["A"], duration: 200, isrc: "GBAYE0601498", source: "youtube", thumbnail: "" },
    ]);
  });

  it("a source without stream is never resolved", async () => {
    writeRoles("rec", ["recommender"], `related: async () => ({ songs: [] }),
      resolveStream: async (id) => { record("resolveStream", id); return { url: "https://93.184.216.34/a" }; }`);
    await start({ sample: false, rec: true }, { rec: GRANTED });
    await expect(pluginResolveStream("rec", "r:1")).rejects.toBeInstanceOf(PluginCallError);
    await expect(pluginResolveStream("rec", "r:1")).rejects.toMatchObject({ code: -32601, message: "rec has no resolveStream" });
    expect(calls("rec")).toEqual([]);
  });

  it("a source without video is never resolved for a picture", async () => {
    writeRoles("rec", ["stream"], `resolveStream: async (id, o) => { record("resolveStream", o?.for ?? null); return { url: "https://93.184.216.34/a" }; }`);
    writeRoles("vid", ["stream"], `video: true,
      resolveStream: async (id, o) => { record("resolveStream", o?.for ?? null); return { url: "https://93.184.216.34/v" }; }`);
    await start({ sample: false, rec: true, vid: true }, { rec: GRANTED, vid: GRANTED });
    await expect(pluginResolveStream("rec", "r:1", { for: "picture" }))
      .rejects.toMatchObject({ code: -32601, message: "rec has no video" });
    expect(calls("rec")).toEqual([]);
    expect((await pluginResolveStream("vid", "v:1", { for: "picture" })).url).toBe("https://93.184.216.34/v");
    expect(calls("vid")).toEqual([{ call: "resolveStream", args: "picture" }]);
  });

  it("asks the plugin for the format melo names to convert to", async () => {
    writeRoles("rec", ["stream"], `resolveStream: async (id, o) => { record("resolveStream", o?.transcode ?? null); return { url: "https://93.184.216.34/a" }; }`);
    await start({ sample: false, rec: true }, { rec: GRANTED });
    await pluginResolveStream("rec", "r:1");
    await pluginResolveStream("rec", "r:1", { transcode: { codec: "opus", bitrate: 192 } });
    expect(calls("rec")).toEqual([{ call: "resolveStream", args: null }, { call: "resolveStream", args: { codec: "opus", bitrate: 192 } }]);
  });

  it("a junk answer is an empty page", async () => {
    writeRoles("rec", ["recommender"], `related: async () => ({ songs: "nope", continuation: 5 }),
      station: async () => null`);
    await start({ sample: false, rec: true }, { rec: GRANTED });
    expect(await pluginRelated("rec", SONG)).toEqual({ songs: [] });
    expect(await pluginStation("rec", SONG)).toEqual({ songs: [] });
  });

  it("every call reaches the source with its parameters", async () => {
    writeRoles("all", ["stream", "recommender", "matcher", "identifier", "scrobbler"], `
      resolveStream: async () => ({ url: "https://93.184.216.34/a" }),
      related: async (song, o) => ({ songs: [{ id: "a:1", title: song.title + " related" }], continuation: o.continuation }),
      station: async (seed, o) => ({ songs: [{ title: seed.title + " station" }], continuation: o.continuation }),
      match: async (song) => ({ id: "m:" + song.copy.id, title: song.title, pageUrl: "https://93.184.216.34/m", video: true,
                                confidence: 0.9 }),
      identify: async (song) => ({ isrc: "US-RC1-76-07839", title: song.title, artists: [song.artists[0], 3], album: "LP" }),
      played: async (e) => { record("played", e); },
      liked: async (e) => { record("liked", e); }`);
    await start({ sample: false, all: true }, { all: GRANTED });
    expect(sourceList().find((s) => s.id === "all")?.roles).toEqual(["stream", "recommender", "matcher", "identifier", "scrobbler"]);
    expect(await pluginRelated("all", SONG, "r1")).toEqual({
      songs: [{ title: "Song related", artists: [], keys: [], copy: { source: "all", id: "a:1", media: "sound" } }],
      continuation: "r1" });
    expect(await pluginStation("all", SONG, "s1")).toEqual({
      songs: [{ title: "Song station", artists: [], keys: [] }], continuation: "s1" });
    expect(await pluginMatch("all", SONG)).toEqual([{ source: "all",
      copy: { source: "all", id: "m:dQw4w9WgXcQ", pageUrl: "https://93.184.216.34/m", media: "both" },
      side: { title: "Song", artists: [], keys: [] } }]);
    expect(await pluginIdentify("all", SONG)).toEqual({
      keys: [{ kind: "isrc", value: "USRC17607839" }], title: "Song", artists: ["Artist"], album: "LP" });
    expect(await pluginScrobble("all", "played", { song: SONG, at: 1764633600000, seconds: 42 })).toBe("ok");
    expect(await pluginScrobble("all", "liked", { song: SONG, on: true })).toBe("ok");
    expect(calls("all")).toEqual([
      { call: "played", args: { song: SONG, at: 1764633600000, seconds: 42 } },
      { call: "liked", args: { song: SONG, on: true } },
    ]);
  });

  it("a match without a copy or a confidence is no match", async () => {
    writeRoles("m", ["matcher", "identifier"], `
      match: async (song) => song.title === "none" ? null
        : song.title === "loud" ? { id: "m:1", title: "T", confidence: 5 }
        : song.title === "untitled" ? { id: "m:1", confidence: 0.9 }
        : song.title === "junk" ? { candidates: "x" } : { title: "T", confidence: 0.5 },
      identify: async () => ({ isrc: "nope", artists: "x" })`);
    await start({ sample: false, m: true }, { m: GRANTED });
    for (const title of ["none", "loud", "untitled", "junk", "noid"])
      expect(await pluginMatch("m", { ...SONG, title })).toEqual([]);
    expect(await pluginIdentify("m", SONG)).toBeNull();
  });

  it("match answers one row or candidates", async () => {
    writeRoles("m", ["matcher"], `
      match: async (song) => song.title === "one"
        ? { id: "m:1", title: "One", artists: ["A"], duration: 200, isrc: "US-RC1-76-07839", confidence: 1,
            thumbnail: "https://93.184.216.34/one.jpg" }
        : { candidates: Array.from({ length: 7 }, (_v, i) => ({ id: "m:" + i, title: "C" + i, confidence: 0.6 })) }`);
    await start({ sample: false, m: true }, { m: GRANTED });
    expect(await pluginMatch("m", { ...SONG, title: "one" })).toEqual([{
      source: "m", copy: { source: "m", id: "m:1", media: "sound", thumbnail: "https://93.184.216.34/one.jpg" },
      side: { title: "One", artists: ["A"], duration: 200,
              keys: [{ kind: "isrc", value: "USRC17607839", how: "declared", copy: "m:m:1" }] } }]);
    expect((await pluginMatch("m", SONG)).map((f) => f.copy.id)).toEqual(["m:0", "m:1", "m:2", "m:3", "m:4"]);
  });

  it("an uploader source's ISRC is a guess, not exact alone: by source.keys, or by artistsMayBeUploaders with no source.keys", async () => {
    const one = `match: async () => ({ id: "m:1", title: "One", artists: ["A"], duration: 200, isrc: "USRC17607839", confidence: 1 })`;
    for (const [source, how] of [[{ keys: "uploader" }, "inferred"], [{ artistsMayBeUploaders: true }, "inferred"],
                                 [{ artistsMayBeUploaders: true, keys: "catalogue" }, "declared"], [{}, "declared"]] as const) {
      writeRoles("m", ["matcher"], one, { scrobbling: true }, source);
      await start({ sample: false, m: true }, { m: GRANTED });
      const [f] = await pluginMatch("m", SONG);
      expect(f.side.keys, JSON.stringify(source)).toEqual([{ kind: "isrc", value: "USRC17607839", how, copy: "m:m:1" }]);
      expect(!!f.side.keysByUploader).toBe(how === "inferred");
      const v = compareSongs(normalizeSide({ title: "Other", artists: ["A"], duration: 200, keys: [{ ...f.side.keys[0], copy: "youtube:x" }] }),
                             normalizeSide(f.side));
      expect(v.level === "exact").toBe(false);
      await _resetForTests();
    }
  });

  const MEMEISM: MatchSide = { title: "memeしい/重音テト", artists: [], channel: "Aoris", duration: 160, keys: [],
                              aka: [{ title: "memeしい", artists: ["Aoris", "重音テト"] }, { title: "memeism", artists: ["Aoris", "重音テト"] }, { title: "重音テト" }] };
  const byTitle = () => writeRoles("nb", ["matcher"], `
    match: async (song) => { record("match", { title: song.title, artists: song.artists, uploader: song.uploader, aka: song.aka });
      return song.title === "memeism" ? { id: "456372158", title: "memeism [Hi-Res]", artists: ["Aoris"], duration: 158, confidence: 1 } : null; }`);

  it("a plugin that finds nothing by a song's own words is asked by its other readings, each as the song's own", async () => {
    byTitle();
    await start({ sample: false, nb: true }, { nb: GRANTED });
    expect(await pluginMatcher("nb", pluginMatch).match(MEMEISM)).toEqual([{
      source: "nb", copy: { source: "nb", id: "456372158", media: "sound" }, side: { title: "memeism [Hi-Res]", artists: ["Aoris"], duration: 158, keys: [] } }]);
    expect(calls("nb")).toEqual([
      { call: "match", args: { title: "memeしい/重音テト", artists: [], uploader: "Aoris", aka: MEMEISM.aka } },
      { call: "match", args: { title: "memeしい", artists: ["Aoris", "重音テト"], uploader: "Aoris" } },
      { call: "match", args: { title: "memeism", artists: ["Aoris", "重音テト"], uploader: "Aoris" } },
    ]);
  });

  it("a plugin that answers by the song's own words is asked once", async () => {
    writeRoles("nb", ["matcher"], `match: async (song) => { record("match", song.title); return { id: "1", title: "T", confidence: 1 }; }`);
    await start({ sample: false, nb: true }, { nb: GRANTED });
    expect((await pluginMatcher("nb", pluginMatch).match(MEMEISM)).map((f) => f.copy.id)).toEqual(["1"]);
    expect(calls("nb")).toEqual([{ call: "match", args: "memeしい/重音テト" }]);
  });

  it("a plugin that finds nothing by any reading is asked two readings more, never a third, then once without the uploader", async () => {
    writeRoles("nb", ["matcher"], `match: async (song) => { record("match", song.title + "|" + (song.uploader ?? "")); return null; }`);
    await start({ sample: false, nb: true }, { nb: GRANTED });
    expect(await pluginMatcher("nb", pluginMatch).match(MEMEISM)).toEqual([]);
    expect(calls("nb").map((c) => c.args)).toEqual(["memeしい/重音テト|Aoris", "memeしい|Aoris", "memeism|Aoris", "memeしい/重音テト|"]);
  });

  it("a picture match is asked only of a source with video, and a musicVideo row is a music video", async () => {
    writeRoles("vid", ["stream", "matcher"], `video: true, resolveStream: async () => ({ url: "https://93.184.216.34/a" }),
      match: async (song, o) => { record("match", o); return { candidates: [
        { id: "v:1", title: "Song (Official Video)", confidence: 0.9, musicVideo: true }, { id: "v:2", title: "Song", confidence: 0.9 }] }; }`);
    writeRoles("m", ["matcher"], `match: async (song, o) => { record("match", o); return null; }`);
    await start({ sample: false, vid: true, m: true }, { vid: GRANTED, m: GRANTED });
    const found = await pluginMatch("vid", SONG, { picture: true });
    expect(found.map((f) => [f.copy.id, f.side.videoType])).toEqual([["v:1", "omv"], ["v:2", undefined]]);
    expect(calls("vid")).toEqual([{ call: "match", args: { picture: true } }]);
    await expect(pluginMatch("m", SONG, { picture: true })).rejects.toMatchObject({ code: -32601, message: "m has no video" });
    expect(calls("m")).toEqual([]);
    await pluginMatch("vid", SONG);
    expect(calls("vid").at(-1)).toEqual({ call: "match", args: { picture: false } });
  });

  it("a source whose artists may be uploaders marks its matched copies", async () => {
    const handler = `match: async () => ({ id: "m:1", title: "T", artists: ["Acct"], confidence: 0.9 })`;
    writeRoles("m", ["matcher"], handler, { scrobbling: true }, { artistsMayBeUploaders: true });
    writeRoles("n", ["matcher"], handler);
    await start({ sample: false, m: true, n: true }, { m: GRANTED, n: GRANTED });
    expect((await pluginMatch("m", SONG))[0].side).toEqual({ title: "T", artists: ["Acct"], artistsMayBeUploaders: true, keysByUploader: true, keys: [] });
    expect((await pluginMatch("n", SONG))[0].side).toEqual({ title: "T", artists: ["Acct"], keys: [] });
  });

  const VACANCY = `{ id: "u:1", title: "Vacancy - koshumu feat. Hatsune Miku", artists: ["Kira Soruto"], duration: 160 }`;
  const vacancyVideo = { id: "v1", title: "Vacancy / koshumu ft. Miku", channel: "koshumu", artists: [], duration: 161, thumbnail: "" };

  it("a source whose artists may be uploaders marks every row it gives, and a row cannot mark itself", async () => {
    const handlers = (flag: string) => `resolveStream: async () => ({ url: "https://93.184.216.34/a" }),
      search: async () => ({ tracks: [{ ...${VACANCY}${flag} }] }), related: async () => ({ songs: [{ ...${VACANCY}${flag} }] }),
      station: async () => ({ songs: [{ ...${VACANCY}${flag} }] }), match: async () => ({ ...${VACANCY}${flag}, confidence: 0.9 })`;
    writeRoles("u", ["stream", "catalogue", "recommender", "matcher"], handlers(""), { scrobbling: true }, { artistsMayBeUploaders: true });
    writeRoles("n", ["stream", "catalogue", "recommender", "matcher"], handlers(", artistsMayBeUploaders: true"));
    writeRoles("c", ["catalogue"], `search: async () => ({ tracks: [${VACANCY}] })`, { scrobbling: true }, { artistsMayBeUploaders: true });
    await start({ sample: false, u: true, n: true, c: true }, { u: GRANTED, n: GRANTED, c: GRANTED });
    const streams = new Set(["u", "n"]);
    for (const [id, want] of [["u", true], ["n", undefined]] as const) {
      expect((await pluginSearch(id, "q")).tracks[0].artistsMayBeUploaders, id).toBe(want);
      const related = (await pluginRelated(id, SONG)).songs[0], station = (await pluginStation(id, SONG)).songs[0];
      expect([related.artistsMayBeUploaders, station.artistsMayBeUploaders], id).toEqual([want, want]);
      expect(rowOf(related, { hide: false, streams })?.artistsMayBeUploaders, id).toBe(want);
      expect((await pluginMatch(id, SONG))[0].side.artistsMayBeUploaders, id).toBe(want);
    }
    let asked: SongDescription[] = [];
    const resolve = async (ds: SongDescription[]) => { asked = ds; return ds.map((d) => ({ ...d, copy: { source: "youtube", id: "v1", media: "both" as const } })); };
    const rows = (await pluginSearch("c", "q", undefined, { hide: true, resolve })).tracks;
    expect(asked.map((d) => d.artistsMayBeUploaders)).toEqual([true]);
    expect(rows.map((t: any) => [t.id, t.artistsMayBeUploaders])).toEqual([["v1", true]]);
  });

  it("one copy from such a source is judged the same through match and through search", async () => {
    writeRoles("u", ["stream", "catalogue", "matcher"], `resolveStream: async () => ({ url: "https://93.184.216.34/a" }),
      search: async () => ({ tracks: [${VACANCY}] }), match: async () => ({ ...${VACANCY}, confidence: 0.9 })`,
      { scrobbling: true }, { artistsMayBeUploaders: true });
    await start({ sample: false, u: true }, { u: GRANTED });
    lib.setLibraryForTest({ tracks: [], playlists: [] });
    try {
      const settings: IdentitySettings = { merge: "likely", matchBySound: "played", groupInSearch: true };
      const identity = new Identity({ store: lib.songStore(), settings: () => settings, now: () => 1000, log: () => {} });
      const video: MatchSide = { title: vacancyVideo.title, channel: vacancyVideo.channel, duration: vacancyVideo.duration, keys: [] };
      const matched = (await pluginMatch("u", SONG))[0].side;
      expect(compareSongs(normalizeSide(video), normalizeSide(matched)).level).toBe("likely");
      const d = { identity, settings: () => settings };
      const [yt] = annotateRows<Record<string, unknown>>("vacancy", "youtube", [vacancyVideo], d);
      const [row] = annotateRows("vacancy", "u", (await pluginSearch("u", "vacancy")).tracks, d);
      expect(row.songId).toBe(yt.songId);
    } finally { lib.closeLibrary(); }
  });

  it("low confidence is dropped", async () => {
    writeRoles("m", ["matcher"], `
      match: async () => ({ candidates: [{ id: "m:1", title: "T", confidence: 0.49 },
                                         { id: "m:2", title: "T", confidence: 0.5 },
                                         { id: "m:3", title: "T" }] })`);
    await start({ sample: false, m: true }, { m: GRANTED });
    expect((await pluginMatch("m", SONG)).map((f) => f.copy.id)).toEqual(["m:2"]);
  });

  it("a matcher or recommender without the grant is used", async () => {
    writeRoles("rec", ["recommender", "matcher"], `
      related: async (song) => { record("related", song); return { songs: [] }; },
      match: async (song) => { record("match", song); return null; }`, {});
    await start({ sample: false, rec: true }, {});
    expect(await pluginRelated("rec", SONG)).toEqual({ songs: [] });
    expect(await pluginMatch("rec", SONG)).toEqual([]);
    expect(calls("rec").map((c) => c.call)).toEqual(["related", "match"]);
  });

  it("a scrobbler without the grant is refused", async () => {
    writeRoles("scr", ["scrobbler"], `played: async (e) => { record("played", e); }`);
    await start({ sample: false, scr: true }, {});
    await expect(pluginScrobble("scr", "played", { song: SONG, at: 1, seconds: 1 })).rejects.toMatchObject(
      { reason: "disabled", code: -32050,
        message: "SCR needs the scrobbling permission. Turn on Scrobbling in Settings → Sources." });
    expect(calls("scr")).toEqual([]);
  });

  it("a call for a role the source did not declare never reaches it", async () => {
    writeRoles("rec", ["recommender"], `
      related: async () => ({ songs: [] }),
      match: async (song) => { record("match", song); return null; },
      played: async (e) => { record("played", e); }`);
    await start({ sample: true, rec: true }, { rec: GRANTED });
    await expect(pluginMatch("rec", SONG)).rejects.toMatchObject({ code: -32601, message: "rec has no match" });
    await expect(pluginRelated("sample", SONG)).rejects.toMatchObject({ code: -32601, message: "sample has no related" });
    await expect(pluginScrobble("rec", "played", { song: SONG, at: 1, seconds: 1 }))
      .rejects.toMatchObject({ code: -32601, message: "rec has no played" });
    expect(calls("rec")).toEqual([]);
  });

  it("a source that is off says so", async () => {
    writeRoles("rec", ["recommender"], `related: async () => ({ songs: [] })`);
    await start({ sample: false, rec: false }, { rec: GRANTED });
    await expect(pluginStation("rec", SONG)).rejects.toMatchObject({ code: -32050, reason: "disabled" });
    await expect(pluginRelated("ghost", SONG)).rejects.toMatchObject({ code: -32050, reason: "missing" });
  });

  it("recommenderRefusal gives the refusal a call would get, else null", async () => {
    writeRoles("rec", ["recommender"], `related: async () => ({ songs: [] })`);
    writeRoles("off", ["recommender"], `related: async () => ({ songs: [] })`);
    writeRoles("nogrant", ["recommender"], `related: async () => ({ songs: [] })`);
    await start({ sample: true, rec: true, off: false, nogrant: true }, { rec: GRANTED, off: GRANTED });
    expect(recommenderRefusal("rec")).toBeNull();
    expect(recommenderRefusal("sample")).toBeNull();
    expect(recommenderRefusal("off")).toMatchObject({ code: -32050, reason: "disabled", message: expect.stringContaining("is turned off") });
    expect(recommenderRefusal("nogrant")).toBeNull();
  });

  it("a plugin's error keeps its JSON-RPC code", async () => {
    writeRoles("rec", ["recommender"], `related: async () => { throw new Error("boom"); }`);
    await start({ sample: false, rec: true }, { rec: GRANTED });
    await expect(pluginStation("rec", SONG)).rejects.toMatchObject({ code: -32601, message: "rec has no station" });
    await expect(pluginRelated("rec", SONG)).rejects.toMatchObject({ code: -32000, message: "Error: boom" });
  });

  it("a match the plugin throws on, a host that dies mid-match and a plugin turned off all reject: none is an empty answer", async () => {
    writeRoles("m", ["matcher"], `
      match: async (song) => { if (song.title === "die") process.exit(0); throw new Error("The operation was aborted due to timeout"); }`);
    await start({ sample: false, m: true }, { m: GRANTED });
    await expect(pluginMatch("m", SONG)).rejects.toMatchObject({ code: -32000, message: "Error: The operation was aborted due to timeout" });
    await expect(pluginMatch("m", { ...SONG, title: "die" })).rejects.toMatchObject({ reason: "starting" });
    await until(() => listPlugins().find((p) => p.id === "m")?.state === "running");
    setPluginEnabled("m", false);
    await expect(pluginMatch("m", SONG)).rejects.toMatchObject({ reason: "disabled" });
  });

  it("timeouts: related 10 s, match 8 s, played 5 s", async () => {
    writeRoles("slow", ["recommender", "matcher", "scrobbler"], `
      related: () => new Promise(() => {}), match: () => new Promise(() => {}), played: () => new Promise(() => {})`);
    await start({ sample: false, slow: true }, { slow: GRANTED });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const settle = (p: Promise<unknown>) => {
        const s = { done: false, error: undefined as unknown };
        p.then(() => { s.done = true; }, (e) => { s.done = true; s.error = e; });
        return s;
      };
      const related = settle(pluginRelated("slow", SONG));
      const match = settle(pluginMatch("slow", SONG));
      const played = settle(pluginScrobble("slow", "played", { song: SONG, at: 1, seconds: 1 }));
      await vi.advanceTimersByTimeAsync(4999);
      expect([related.done, match.done, played.done]).toEqual([false, false, false]);
      await vi.advanceTimersByTimeAsync(1);
      expect([related.done, match.done, played.done]).toEqual([false, false, true]);
      expect(String(played.error)).toMatch(/source\/played timed out/);
      await vi.advanceTimersByTimeAsync(2999);
      expect([related.done, match.done]).toEqual([false, false]);
      await vi.advanceTimersByTimeAsync(1);
      expect([related.done, match.done]).toEqual([false, true]);
      expect(String(match.error)).toMatch(/source\/match timed out/);
      await vi.advanceTimersByTimeAsync(1999);
      expect(related.done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(String(related.error)).toMatch(/source\/related timed out/);
    } finally { vi.useRealTimers(); }
  });

  it("a plugin's manifest sets each call's timeout; the calls it leaves out keep melo's", async () => {
    writeRoles("slow", ["recommender", "matcher", "scrobbler"], `
      related: () => new Promise(() => {}), match: () => new Promise(() => {}), played: () => new Promise(() => {})`,
      { scrobbling: true }, { timeouts: { match: 20000, played: 1000 } });
    await start({ sample: false, slow: true }, { slow: GRANTED });
    expect(callTimeoutMs("slow", "match")).toBe(20000);
    expect(callTimeoutMs("slow", "played")).toBe(1000);
    expect(callTimeoutMs("slow", "related")).toBe(CALL_TIMEOUT_MS.related);
    expect(callTimeoutMs("sample", "match")).toBe(CALL_TIMEOUT_MS.match);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const settle = (p: Promise<unknown>) => {
        const s = { done: false, error: undefined as unknown };
        p.then(() => { s.done = true; }, (e) => { s.done = true; s.error = e; });
        return s;
      };
      const related = settle(pluginRelated("slow", SONG));
      const match = settle(pluginMatch("slow", SONG));
      const played = settle(pluginScrobble("slow", "played", { song: SONG, at: 1, seconds: 1 }));
      await vi.advanceTimersByTimeAsync(1000);
      expect([related.done, match.done, played.done]).toEqual([false, false, true]);
      await vi.advanceTimersByTimeAsync(9000);
      expect([related.done, match.done]).toEqual([true, false]);
      await vi.advanceTimersByTimeAsync(9999);
      expect(match.done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(String(match.error)).toMatch(/source\/match timed out/);
    } finally { vi.useRealTimers(); }
  });

  it("a scrobbler with liked takes likes; one without does not", async () => {
    writeRoles("s1", ["scrobbler"], `played: async () => {}, liked: async () => {}`);
    writeRoles("s2", ["scrobbler"], `played: async () => {}`);
    await start({ sample: false, s1: true, s2: true }, { s1: GRANTED, s2: GRANTED });
    expect(takesLikes("s1")).toBe(true);
    expect(takesLikes("s2")).toBe(false);
    expect(takesLikes("gone")).toBe(false);
  });

  it("pluginScrobble throws on a plugin error", async () => {
    writeRoles("s1", ["scrobbler"], `played: async () => { throw new Error("down"); }`);
    await start({ sample: false, s1: true }, { s1: GRANTED });
    await expect(pluginScrobble("s1", "played", { song: SONG, at: 5, seconds: 30 })).rejects.toMatchObject({ message: "Error: down" });
  });

  it("a source and scrobbler with its source use off registers as a scrobbler alone", async () => {
    writeRoles("dual", ["stream", "catalogue", "scrobbler"], `search: async () => ({ tracks: [] }),
      resolveStream: async () => ({ url: "https://93.184.216.34/a" }), played: async () => {}`);
    await start({ sample: false, dual: true }, { dual: { ...GRANTED, source: false } });
    expect(listPlugins().find((p) => p.id === "dual")?.grants.source).toBe(false);
    expect(sourceList().find((s) => s.id === "dual")?.roles).toEqual(["scrobbler"]);
    await expect(pluginSearch("dual", "q")).rejects.toMatchObject({ code: -32601 });
    setPluginGrants("dual", { source: true });
    expect(listPlugins().find((p) => p.id === "dual")?.grants.source).toBeUndefined();
    await until(() => sourceList().find((s) => s.id === "dual")?.roles.length === 3);
  });

  it("turning on a source and scrobbler grants no scrobbling", async () => {
    writeRoles("dual", ["stream", "catalogue", "scrobbler"], `search: async () => ({ tracks: [] }),
      resolveStream: async () => ({ url: "https://93.184.216.34/a" }), played: async () => {}`);
    writeRoles("scr", ["scrobbler"], `played: async () => {}`);
    await start({ sample: false }, {});
    setPluginEnabled("dual", true);
    setPluginEnabled("scr", true);
    expect(listPlugins().find((p) => p.id === "dual")?.grants.scrobbling).toBe(false);
    expect(listPlugins().find((p) => p.id === "scr")?.grants.scrobbling).toBe(true);
  });

  it("rejected is read", async () => {
    writeRoles("s1", ["scrobbler"], `played: async (e) => e.seconds > 60 ? { rejected: true } : { rejected: "yes" }`);
    writeRoles("s2", ["scrobbler"], `played: async (e) => { record("played", e); }`);
    await start({ sample: false, s1: true, s2: true }, { s1: GRANTED, s2: GRANTED });
    expect(await pluginScrobble("s1", "played", { song: SONG, at: 5, seconds: 61 })).toBe("rejected");
    expect(await pluginScrobble("s1", "played", { song: SONG, at: 5, seconds: 30 })).toBe("ok");
    expect(await pluginScrobble("s2", "liked", { song: SONG, on: true })).toBe("rejected");
    expect(calls("s2")).toEqual([]);
  });

  it("playedMany takes a batch and names the plays refused; a plugin without it is missing", async () => {
    writeRoles("s1", ["scrobbler"], `played: async () => {},
      playedMany: async (plays) => { record("playedMany", plays); return { rejected: [1, 7, "x"] }; }`);
    writeRoles("s2", ["scrobbler"], `played: async (e) => { record("played", e); }`);
    writeRoles("s3", ["scrobbler"], `played: async () => {}, playedMany: async () => ({ retry: true })`);
    writeRoles("s4", ["scrobbler"], `played: async () => ({ retryAfter: 5 }), playedMany: async () => ({ retryAfter: 99999 }),
      liked: async (e) => ({ retryAfter: e.on ? "soon" : -1 })`);
    await start({ sample: false, s1: true, s2: true, s3: true, s4: true }, { s1: GRANTED, s2: GRANTED, s3: GRANTED, s4: GRANTED });
    expect(await pluginScrobble("s4", "played", { song: SONG, at: 1, seconds: 30 })).toEqual({ wait: 5000 });
    expect(await pluginScrobbleMany("s4", [{ song: SONG, at: 1, seconds: 30 }])).toEqual({ wait: 21_600_000 });
    expect(await pluginScrobble("s4", "liked", { song: SONG, on: true })).toEqual({ wait: 30_000 });
    expect(await pluginScrobble("s4", "liked", { song: SONG, on: false })).toEqual({ wait: 30_000 });
    const plays = [{ song: SONG, at: 1, seconds: 30 }, { song: SONG, at: 2, seconds: 40 }];
    expect(await pluginScrobbleMany("s3", plays)).toBe("unbatch");
    expect(await pluginScrobbleMany("s1", plays)).toEqual({ rejected: [1] });
    expect(calls("s1")).toEqual([{ call: "playedMany", args: plays }]);
    expect(await pluginScrobbleMany("s2", plays)).toBe("missing");
    expect(calls("s2")).toEqual([]);
  });

  it("a scrobbler call names the account, and reads that account's own setting", async () => {
    writeRoles("s1", ["scrobbler"], `played: async (e) => {
        const token = melo.settings.get("token", e.account);
        record("played", { account: e.account, token, shared: melo.settings.get("token") });
        return token ? {} : { signedOut: true };
      },
      playedMany: async (plays) => { record("playedMany", plays.map((p) => melo.settings.get("token", p.account))); return { signedOut: true }; },
      liked: async (e) => { record("liked", { account: e.account }); }`);
    const m = JSON.parse(readFileSync(join(root, "plugins", "s1", "manifest.json"), "utf8"));
    writeFileSync(join(root, "plugins", "s1", "manifest.json"), JSON.stringify({ ...m,
      settings: [{ key: "token", type: "secret", label: "User token", perProfile: true }] }));
    initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"), box: null, hostPath: HOST,
                  enabled: { sample: false, s1: true }, grants: { s1: GRANTED }, onChanged: () => {},
                  settingsFor: () => ({}),
                  profileSettingsFor: () => ({ accounts: { a1: { token: "tok-a" } }, blank: { token: "" } }) });
    await until(() => listPlugins().find((p) => p.id === "s1")?.state === "running");
    expect(await pluginScrobble("s1", "played", { song: SONG, at: 5, seconds: 30, account: "a1" })).toBe("ok");
    expect(await pluginScrobble("s1", "played", { song: SONG, at: 6, seconds: 30, account: "b2" })).toBe("signedOut");
    expect(await pluginScrobble("s1", "liked", { song: SONG, on: true, account: "a1" })).toBe("ok");
    expect(await pluginScrobbleMany("s1", [{ song: SONG, at: 7, seconds: 30, account: "a1" }])).toBe("signedOut");
    expect(calls("s1")).toEqual([
      { call: "played", args: { account: "a1", token: "tok-a" } },
      { call: "played", args: { account: "b2", token: "" } },
      { call: "liked", args: { account: "a1" } },
      { call: "playedMany", args: ["tok-a"] },
    ]);
  });

  it("an ungranted scrobbler is never called", async () => {
    writeRoles("s1", ["scrobbler"], `played: async (e) => { record("played", e); }`);
    await start({ sample: false, s1: true }, {});
    await expect(pluginScrobble("s1", "played", { song: SONG, at: 5, seconds: 30 })).rejects.toBeInstanceOf(PluginUnavailableError);
    expect(calls("s1")).toEqual([]);
  });

  it("a scrobbler is running, waiting or gone", async () => {
    writeRoles("s1", ["scrobbler"], `played: async () => {}`);
    writeRoles("s2", ["scrobbler"], `played: async () => {}`);
    writeRoles("s3", ["scrobbler"], `played: async () => {}`);
    writeRoles("rec", ["recommender"], `related: async () => ({ songs: [] })`);
    initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"), box: null, hostPath: HOST,
                  enabled: { s1: true, s2: false, s3: true, rec: true }, grants: { s1: GRANTED, s2: GRANTED, rec: GRANTED },
                  onChanged: () => {}, sources: { s1: "s1", s2: "s2", s3: "s3", rec: "rec" } });
    expect(scrobblerState("s1")).toBe("waiting");
    expect(scrobblerSources()).toEqual(["s1"]);
    await until(() => listPlugins().find((p) => p.id === "s1")?.state === "running");
    expect(scrobblerState("s1")).toBe("running");
    expect(scrobblerState("s2")).toBe("waiting");
    expect(scrobblerState("s3")).toBe("gone");
    expect(scrobblerState("rec")).toBe("waiting");
    expect(scrobblerState("nobody")).toBe("waiting");
    expect(scrobblerSources()).toEqual(["s1"]);
    setPluginGrants("s1", { scrobbling: false });
    expect(scrobblerState("s1")).toBe("gone");
    expect(scrobblerSources()).toEqual([]);
  });

  it("a scrobbler whose plugin fails to load keeps its plays", async () => {
    writeRoles("s1", ["scrobbler"], `played: async () => {}`);
    writeFileSync(join(root, "plugins", "s1", "manifest.json"), "{ not json");
    initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"), box: null, hostPath: HOST,
                  enabled: { s1: true }, grants: { s1: GRANTED }, onChanged: () => {}, sources: { s1: "s1" } });
    expect(listPlugins().find((p) => p.id === "s1")?.state).toBe("error");
    expect(scrobblerState("s1")).toBe("waiting");
  });

  it("a source id with @ is not registered", async () => {
    const dir = join(root, "plugins", "at");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "at", name: "at", version: "1.0.0", apiVersion: 3, capabilities: ["source"], entry: { sidecar: "main.js" },
      source: { roles: ["scrobbler"] }, permissions: { scrobbling: true } }));
    writeFileSync(join(dir, "main.js"), `export default function activate(melo) {
  melo.registerSource({ id: "a@b", name: "AB", played: async () => {} });
  melo.registerSource({ id: "at", name: "AT", played: async () => {} });
}\n`);
    await start({ sample: false, at: true }, { at: GRANTED });
    expect(sourceList().map((s) => s.id)).toEqual(["at"]);
  });

  it("scrobblersChanged when a scrobbler starts, stops or its grant changes", async () => {
    writeRoles("s1", ["scrobbler"], `played: async () => {}`);
    let n = 0;
    onScrobblersChanged(() => { n++; });
    await start({ sample: true, s1: true }, { s1: GRANTED });
    expect(n).toBe(2);
    setPluginEnabled("sample", false);
    expect(n).toBe(2);
    setPluginEnabled("s1", false);
    expect(n).toBe(3);
    setPluginGrants("s1", { scrobbling: false });
    expect(n).toBe(4);
  });

  it("resolveStream passes the copy's quality through", async () => {
    const dir = join(root, "plugins", "q");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "q", name: "Q", version: "1.0.0", apiVersion: 3, capabilities: ["source"], entry: { sidecar: "main.js" },
    }));
    writeFileSync(join(dir, "main.js"), `export default function activate(melo) {
  melo.registerSource({ id: "q", name: "Q", search: async () => ({ tracks: [] }),
    resolveStream: async (id) => ({ url: "https://93.184.216.34/a.opus",
      ...(id === "hq" ? { quality: { codec: "opus", bitrate: 160, lossless: "no", estimated: false, extra: 1 } } : {}) }) });
}\n`);
    await start({ sample: false, q: true }, {});
    expect((await pluginResolveStream("q", "hq")).quality).toEqual({ codec: "opus", bitrate: 160, estimated: false });
    expect(await pluginResolveStream("q", "plain")).not.toHaveProperty("quality");
  });

  it("quality keeps loudness, peak, channels and bit depth in range", () => {
    expect(normalizeQuality({ loudness: -9.2, peak: 0.97, channels: 2, bitDepth: 24, albumLoudness: -8, albumPeak: 1.2, estimated: false }))
      .toEqual({ loudness: -9.2, peak: 0.97, channels: 2, bitDepth: 24, albumLoudness: -8, albumPeak: 1.2, estimated: false });
    expect(normalizeQuality({ loudness: 5, peak: -1, channels: 0, bitDepth: 7.5, albumLoudness: -71, albumPeak: 4.5 }))
      .toEqual({ estimated: true });
    expect(normalizeQuality({ loudness: Infinity, peak: Number.NaN, channels: 33, bitDepth: 65 })).toEqual({ estimated: true });
    expect(normalizeQuality({ codec: "flac", lossless: true, estimated: false }))
      .toEqual({ codec: "flac", lossless: true, estimated: false });
  });
});

describe("a source's declared qualities", () => {
  it("come from its manifest, a bad entry logged once", () => {
    const dir = join(root, "plugins", "server");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "main.js"), "export default function activate() {}\n");
    const flac = { codec: "flac", lossless: true };
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "server", name: "Server", version: "1.0.0", apiVersion: 3,
      capabilities: ["source"], entry: { sidecar: "main.js" },
      source: { quality: { typical: flac, streams: [flac, { codec: "" }] } },
    }));
    const out: string[] = [];
    const spy = vi.spyOn(process.stderr, "write").mockImplementation((c: any) => { out.push(String(c)); return true; });
    try { boot({ sample: false }); } finally { spy.mockRestore(); }
    expect(sourceQualities("server")).toEqual({ typical: { ...flac, estimated: true }, streams: [{ ...flac, estimated: true }] });
    expect(sourceQualities("sample")).toBeUndefined();
    expect(sourceQualities("nowhere")).toBeUndefined();
    expect(listPlugins().find((p) => p.id === "server")!.sourceRoles).toEqual(["stream", "catalogue"]);
    expect(listPlugins().find((p) => p.id === "sample")!.state).toBe("stopped");
    expect(out.join("").split("\n").filter((l) => l.includes("source.quality"))).toEqual(
      ["[plugins] server: source.quality: dropped streams[1]"]);
  });
});

describe("a call out when its plugin goes", () => {
  function writeSlow() {
    const dir = join(root, "plugins", "slow");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "slow", name: "Slow", version: "1.0.0", apiVersion: 1,
      capabilities: ["source"], entry: { sidecar: "main.js" },
    }));
    writeFileSync(join(dir, "main.js"), `
      export default function activate(melo) {
        melo.registerSource({ id: "slow", name: "Slow Source",
          search: async () => ({ tracks: [] }),
          resolveStream: async (id) => {
            if (id.startsWith("die:")) process.exit(3);
            return new Promise(() => {});
          } });
      }
    `);
  }
  const running = () => until(() => listPlugins().find((p) => p.id === "slow")?.state === "running");

  it("turned off: the call says the plugin is off", async () => {
    writeSlow(); boot({ slow: true, sample: false }); await running();
    const call = pluginResolveStream("slow", "hang:1");
    setPluginEnabled("slow", false);
    await expect(call).rejects.toMatchObject({ name: "PluginUnavailableError", reason: "disabled",
      message: "Slow Source is turned off. Turn it on in Settings → Sources." });
  });

  it("removed: the call says the plugin is not installed", async () => {
    writeSlow(); boot({ slow: true, sample: false }); await running();
    const call = pluginResolveStream("slow", "hang:1");
    rmSync(join(root, "plugins", "slow"), { recursive: true, force: true });
    rescanPlugins();
    await expect(call).rejects.toMatchObject({ name: "PluginUnavailableError", reason: "missing",
      message: "The plugin for Slow Source isn't installed." });
  });

  it("crashed: the call says it is restarting, and calls before it is back say it is starting", async () => {
    writeSlow(); boot({ slow: true, sample: false }); await running();
    await expect(pluginResolveStream("slow", "die:1")).rejects.toMatchObject({ name: "PluginUnavailableError",
      reason: "starting", message: "Slow Source stopped and is starting again. Try again in a moment." });
    expect(sourceStatus("slow").state).toBe("starting");
    await expect(pluginResolveStream("slow", "hang:2")).rejects.toMatchObject({ reason: "starting" });
    await running();
    expect(sourceStatus("slow").state).toBe("running");
  });
});

describe("a plugin put back", () => {
  it("comes back on when it was on, without a restart", async () => {
    initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
                  box: null, hostPath: HOST, enabled: {}, grants: {}, onChanged: () => {} });
    setPluginEnabled("sample", true);
    await until(() => listPlugins()[0]?.state === "running");
    rmSync(join(root, "plugins", "sample"), { recursive: true, force: true });
    rescanPlugins();
    expect(listPlugins().length).toBe(0);
    cpSync(FIXTURE, join(root, "plugins", "sample"), { recursive: true });
    rescanPlugins();
    expect(listPlugins()[0].enabled).toBe(true);
    await until(() => listPlugins()[0]?.state === "running");
  });

  it("stays off when it was off", () => {
    boot({ sample: false });
    rmSync(join(root, "plugins", "sample"), { recursive: true, force: true });
    rescanPlugins();
    cpSync(FIXTURE, join(root, "plugins", "sample"), { recursive: true });
    rescanPlugins();
    expect(listPlugins()[0]).toMatchObject({ enabled: false, state: "stopped" });
  });
});

describe("plugin artist credits", () => {
  const MBID = "b1a9c0e9-d987-4042-ae91-78d6a3267d69", MBID2 = "5b11f4ce-a62d-471e-81fc-a69a8278c7da";
  function writeArt(id: string, roles: string[], handlers: string) {
    const dir = join(root, "plugins", id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id, name: id, version: "1.0.0", apiVersion: 3, capabilities: ["source"], entry: { sidecar: "main.js" },
      source: { roles }, permissions: {},
    }));
    writeFileSync(join(dir, "main.js"), `export default function activate(melo) {
  melo.registerSource({ id: "${id}", name: "${id.toUpperCase()}", ${handlers} });
}\n`);
  }
  async function start(id: string) {
    initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
                  box: null, hostPath: HOST, enabled: { sample: false, [id]: true }, grants: {}, onChanged: () => {} });
    await until(() => listPlugins().find((p) => p.id === id)?.state === "running");
  }
  const MIXED = `["A", { name: "B", id: "b1" }, { name: "C", mbid: "${MBID.toUpperCase()}" }, { name: "D", id: "d1", mbid: "${MBID2}" },
                  { id: "nameless" }, 7, { name: "E", id: 5 }]`;

  it("keeps string artists as they were", async () => {
    writeArt("art", ["stream", "catalogue"], `resolveStream: async () => ({ url: "https://93.184.216.34/a" }),
      search: async () => ({ tracks: [{ id: "t1", title: "One", artists: ["A", "B"], artistIds: ["UCaaaaaaaaaaaaaaaaaaaaaa"] }] })`);
    await start("art");
    const [t] = (await pluginSearch("art", "q")).tracks;
    expect(t.artists).toEqual(["A", "B"]);
    expect(t.artistIds).toBeUndefined();
  });

  it("gives a search row's object artists their owners, one per name", async () => {
    writeArt("art", ["stream", "catalogue"], `resolveStream: async () => ({ url: "https://93.184.216.34/a" }),
      search: async () => ({ tracks: [{ id: "t1", title: "One", artists: ${MIXED} }] })`);
    await start("art");
    const credits: Array<[string, string]> = [];
    onArtistCredits((pairs) => credits.push(...pairs));
    const [t] = (await pluginSearch("art", "q")).tracks;
    expect(t.artists).toEqual(["A", "B", "C", "D", "E"]);
    expect(t.artistIds).toEqual(["", "artist:art:b1", `artist:mb:${MBID}`, "artist:art:d1", ""]);
    expect(credits).toEqual([["artist:art:d1", `artist:mb:${MBID2}`]]);
    onArtistCredits(null);
  });

  it("gives a song row's object artists their owners", async () => {
    writeArt("art", ["stream", "recommender"], `resolveStream: async () => ({ url: "https://93.184.216.34/a" }),
      related: async () => ({ songs: [{ id: "t1", title: "One", artists: ${MIXED} }, { title: "Two", artists: [{ name: "F", id: "f" }] }] })`);
    await start("art");
    const { songs } = await pluginRelated("art", { title: "S", artists: ["X"], keys: [] });
    expect(songs[0]).toMatchObject({ artists: ["A", "B", "C", "D", "E"],
                                     artistIds: ["", "artist:art:b1", `artist:mb:${MBID}`, "artist:art:d1", ""] });
    expect(songs[1]).toMatchObject({ artists: ["F"], artistIds: ["artist:art:f"] });
  });
});

describe("plugin artist pages", () => {
  const MBID = "b1a9c0e9-d987-4042-ae91-78d6a3267d69";
  beforeEach(() => setPictureLookupForTest(async () => ["93.184.216.34"]));
  afterEach(() => setPictureLookupForTest(null));
  function writeArt(id: string, roles: string[], handlers: string, source: object = {}) {
    const dir = join(root, "plugins", id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id, name: id, version: "1.0.0", apiVersion: 3, capabilities: ["source"], entry: { sidecar: "main.js" },
      source: { roles, ...source }, permissions: {},
    }));
    writeFileSync(join(dir, "main.js"), `export default function activate(melo) {
  melo.registerSource({ id: "${id}", name: "${id.toUpperCase()}", resolveStream: async () => ({ url: "https://93.184.216.34/a" }),
    search: async () => ({ tracks: [] }), ${handlers} });
}\n`);
  }
  async function start(id: string) {
    initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
                  box: null, hostPath: HOST, enabled: { sample: false, [id]: true }, grants: {}, onChanged: () => {} });
    await until(() => listPlugins().find((p) => p.id === id)?.state === "running");
  }

  it("waits 10 s for each by default", () => {
    expect(CALL_TIMEOUT_MS.artist).toBe(10000);
    expect(CALL_TIMEOUT_MS.album).toBe(10000);
  });

  it("checks an artist answer's shape", async () => {
    writeArt("art", ["stream", "catalogue"], `artist: async (id) => ({
      name: "  Name " + id + "  ", picture: "https://img.example.com/p.jpg", banner: "http://img.example.com/b.jpg",
      bio: "x".repeat(9000), mbid: "${MBID.toUpperCase()}", junk: 1,
      sections: [
        { title: "Songs", kind: "songs", items: [{ id: "s1", title: "One", artists: [{ name: "N", id }] }, { title: "no id" }, 5] },
        { title: "Albums", kind: "albums", items: [{ id: "al1", title: "Album", year: 2001, thumbnail: "https://img.example.com/a.jpg" },
                                                   { id: "al2", title: "Two", year: "x", thumbnail: "ftp://a" }, { title: "no id" }] },
        { title: "Similar", kind: "artists", items: [{ id: "ar2", name: "Other", picture: "https://img.example.com/o.jpg" }] },
        { title: "", kind: "songs", items: [{ id: "s9", title: "Untitled section" }] },
        { title: "Odd", kind: "videos", items: [{ id: "v", title: "v" }] },
        { title: "Empty", kind: "albums", items: [] },
        ...Array.from({ length: 20 }, (_, i) => ({ title: "Many " + i, kind: "albums", items: Array.from({ length: 300 }, (_, j) => ({ id: "m" + j, title: "M" })) })),
      ] })`);
    await start("art");
    const credits: Array<[string, string]> = [];
    onArtistCredits((pairs) => credits.push(...pairs));
    const a = await pluginArtist("art", "ar1");
    onArtistCredits(null);
    expect(a.name).toBe("Name ar1");
    expect(a.picture).toBe("https://img.example.com/p.jpg");
    expect(a.banner).toBeUndefined();
    expect(a.bio).toHaveLength(5000);
    expect(a.mbid).toBe(MBID);
    expect((a as any).junk).toBeUndefined();
    expect(a.sections.map((x) => x.title)).toEqual(["Songs", "Albums", "Similar", ...Array.from({ length: 7 }, (_, i) => "Many " + i)]);
    expect(a.sections[0]).toMatchObject({ kind: "songs", items: [{ id: "s1", title: "One", source: "art", artists: ["N"], artistIds: ["artist:art:ar1"] }] });
    expect(a.sections[0].items).toHaveLength(1);
    expect(a.sections[1].items).toEqual([{ id: "al1", title: "Album", year: 2001, thumbnail: "https://img.example.com/a.jpg" },
                                         { id: "al2", title: "Two" }]);
    expect(a.sections[2].items).toEqual([{ id: "ar2", title: "Other", thumbnail: "https://img.example.com/o.jpg" }]);
    expect(a.sections[3].items).toHaveLength(100);
    expect(credits).toContainEqual(["artist:art:ar1", `artist:mb:${MBID}`]);
  });

  it("answers an album's title and songs", async () => {
    writeArt("art", ["stream", "library"], `list: async () => ({ tracks: [] }),
      album: async (id, o) => ({ title: "Album " + id, artists: ["A"], year: 1999, thumbnail: "https://img.example.com/a.jpg",
        tracks: [{ id: "t1", title: "One", artists: [{ name: "A", id: "a" }] }, { title: "dropped" }], continuation: o.continuation ? null : "2" })`);
    await start("art");
    const al = await pluginAlbum("art", "x");
    expect(al).toMatchObject({ title: "Album x", year: 1999, thumbnail: "https://img.example.com/a.jpg", continuation: "2",
                               tracks: [{ id: "t1", title: "One", artists: ["A"], artistIds: ["artist:art:a"] }] });
    expect(al.tracks).toHaveLength(1);
    expect((await pluginAlbum("art", "x", "2")).continuation).toBeUndefined();
  });

  it("refuses a source that registered neither call, an empty id, and a source without catalogue or library", async () => {
    writeArt("art", ["stream", "catalogue"], "");
    await start("art");
    expect(sourceHasArtist("art")).toBe(false);
    await expect(pluginArtist("art", "x")).rejects.toMatchObject({ code: -32601, message: "art has no artist" });
    await expect(pluginAlbum("art", "x")).rejects.toMatchObject({ code: -32601, message: "art has no album" });
    await _resetForTests();
    writeArt("art2", ["stream"], `artist: async () => ({ sections: [] })`);
    await start("art2");
    expect(sourceHasArtist("art2")).toBe(false);
    await expect(pluginArtist("art2", "x")).rejects.toMatchObject({ code: -32601 });
  });

  it("ends a hung artist call at its limit", async () => {
    writeArt("art", ["stream", "catalogue"], `artist: () => new Promise(() => {})`, { timeouts: { artist: 1000 } });
    await start("art");
    expect(sourceHasArtist("art")).toBe(true);
    const t0 = Date.now();
    await expect(pluginArtist("art", "x")).rejects.toThrow("source/artist timed out");
    expect(Date.now() - t0).toBeGreaterThanOrEqual(900);
    await expect(pluginArtist("art", "")).rejects.toThrow();
  });
});

