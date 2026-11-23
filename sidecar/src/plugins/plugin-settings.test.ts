// melo.settings in a running plugin: its own values at start, the new bag after a
// write, a changed event per key, the store's values again after any restart,
// and nothing of any other plugin's.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { execSync } from "child_process";
import { initPlugins, pluginSearch, pushPluginSettings, restartPlugin, sourceList, _resetForTests } from "./manager";

const HOST = resolve(__dirname, "../../dist/melo-plugin-host.mjs");
let root: string;
beforeAll(() => { execSync("npm run build", { cwd: resolve(__dirname, "../..") }); }, 120000);
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "melo-pset-"));
  for (const id of ["alpha", "beta"]) writeSettingsPlugin(id);
});
afterEach(async () => { await _resetForTests(); rmSync(root, { recursive: true, force: true }); });

// search answers with what the plugin can see: its token, and every change event
function writeSettingsPlugin(id: string) {
  const dir = join(root, "plugins", id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "main.js"), `
export default function activate(melo) {
  const seenAtStart = melo.settings.get("token");
  const leaked = process.argv.some((a) => a.includes(seenAtStart))
              || Object.values(process.env).some((v) => v && v.includes(seenAtStart));
  const changes = [];
  melo.settings.on("changed", (key, value) => changes.push([key, value]));
  melo.registerSource({
    id: "${id}", name: "${id}",
    search: async (q) => {
      if (q === "crash") setTimeout(() => process.exit(3), 10);
      return { tracks: [{ id: JSON.stringify({ seenAtStart, leaked, now: melo.settings.get("token"),
                                               all: melo.settings.all(), changes }),
                          source: "${id}", title: "t" }], continuation: null };
    },
    resolveStream: async () => ({ url: "file:///x" }),
  });
}
`);
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({
    id, name: id, version: "1.0.0", apiVersion: 1,
    capabilities: ["source"], entry: { sidecar: "main.js" },
    settings: [{ key: "token", type: "text", label: "Token" }],
  }));
}

let stored: Record<string, Record<string, unknown>>;
beforeEach(() => { stored = { alpha: { token: "a-secret" }, beta: { token: "b-secret" } }; });
function boot(settingsFor: (id: string, schema?: any) => Record<string, unknown> = (id) => ({ ...(stored[id] ?? {}) })) {
  initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
                box: null, hostPath: HOST, enabled: { alpha: true, beta: true }, grants: {}, onChanged: () => {},
                settingsFor });
}
const until = (pred: () => boolean, ms = 8000) => new Promise<void>((res, rej) => {
  const t0 = Date.now();
  const iv = setInterval(() => {
    if (pred()) { clearInterval(iv); res(); }
    else if (Date.now() - t0 > ms) { clearInterval(iv); rej(new Error("timeout")); }
  }, 50);
});
async function seen(id: string) {
  const r = await pluginSearch(id, "q");
  return JSON.parse(r.tracks[0].id);
}
// polls until the (possibly restarting) plugin reports what `ok` wants
async function seenWhen(id: string, ok: (v: any) => boolean) {
  let last: any;
  for (let i = 0; i < 100; i++) {
    try { last = await seen(id); if (ok(last)) return last; } catch {}
    await new Promise((r) => setTimeout(r, 50));
  }
  return last;
}

describe("melo.settings", () => {
  it("has the plugin's own values when it starts", async () => {
    boot();
    await until(() => sourceList().length === 2);
    expect((await seen("alpha")).seenAtStart).toBe("a-secret");
    expect((await seen("beta")).seenAtStart).toBe("b-secret");
  });

  it("follows a write and says which key changed", async () => {
    boot();
    await until(() => sourceList().length === 2);
    stored.alpha.token = "pasted";
    pushPluginSettings("alpha");
    let a = await seen("alpha");
    for (let i = 0; i < 20 && a.now !== "pasted"; i++) { await new Promise((r) => setTimeout(r, 50)); a = await seen("alpha"); }
    expect(a.now).toBe("pasted");
    expect(a.changes).toEqual([["token", "pasted"]]);
    // the other plugin is told nothing
    const b = await seen("beta");
    expect(b.now).toBe("b-secret");
    expect(b.changes).toEqual([]);
  });

  it("never shows another plugin's settings", async () => {
    boot();
    await until(() => sourceList().length === 2);
    const a = await seen("alpha");
    expect(a.now).toBe("a-secret");
    expect(a.all).toEqual({ token: "a-secret" });
  });

  it("keeps the values out of argv and the environment", async () => {
    boot();
    await until(() => sourceList().length === 2);
    const a = await seen("alpha");
    expect(a.seenAtStart).toBe("a-secret");
    expect(a.leaked).toBe(false);
  });

  it("starts with the store's values again after a restart", async () => {
    boot();
    await until(() => sourceList().length === 2);
    stored.alpha.token = "while-stopped";        // written with no push
    restartPlugin("alpha");
    const a = await seenWhen("alpha", (v) => v.seenAtStart === "while-stopped");
    expect(a.seenAtStart).toBe("while-stopped");
    expect(a.changes).toEqual([]);
  });

  it("starts with the store's values again after a crash", async () => {
    boot();
    await until(() => sourceList().length === 2);
    stored.alpha.token = "after-crash";
    await pluginSearch("alpha", "crash");
    const a = await seenWhen("alpha", (v) => v.seenAtStart === "after-crash");
    expect(a.seenAtStart).toBe("after-crash");
  });

  // The write lands inside spawn's read of the store: the read returns the old
  // bag, the write's push comes before the spawn bag is on the pipe.
  it("keeps a write that lands while spawn reads the store", async () => {
    let raced = false;
    boot((id) => {
      const before = { ...(stored[id] ?? {}) };
      if (id === "alpha" && !raced) {
        raced = true;
        stored.alpha.token = "raced";
        pushPluginSettings("alpha");
      }
      return before;
    });
    await until(() => sourceList().length === 2);
    expect(raced).toBe(true);
    const a = await seenWhen("alpha", (v) => v.now === "raced");
    expect(a.now).toBe("raced");
  });
});

// Through the real store: the child gets pluginSettings(id, schema), so an
// undeclared stored key, an undeclared write and another plugin's keys never
// reach it, and an unset key arrives as its default.
describe("melo.settings through the settings store", () => {
  let store: typeof import("./settings-store");
  beforeEach(async () => {
    const dir = join(root, "plugins", "alpha");
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "alpha", name: "alpha", version: "1.0.0", apiVersion: 1,
      capabilities: ["source"], entry: { sidecar: "main.js" },
      settings: [{ key: "token", type: "text", label: "Token" },
                 { key: "mode", type: "select", label: "Mode", default: "a",
                   options: [{ label: "A", value: "a" }, { label: "B", value: "b" }] },
                 { key: "go", type: "action", label: "Go" }],
    }));
    const data = join(root, "data");
    mkdirSync(data, { recursive: true });
    writeFileSync(join(data, "settings.v2.json"), JSON.stringify({ plugins: { enabled: {}, grants: {}, settings: {
      alpha: { token: "a-secret", stray: "undeclared" }, beta: { token: "b-secret" } } } }));
    vi.resetModules();
    const { setEnv } = await import("../env");
    setEnv({ dataDir: data, musicDir: join(root, "music"), ytdlpPath: "", osPrefersDark: true, appVersion: "test" });
    store = await import("./settings-store");
  });
  const schemaOf = (id: string) => (id === "alpha"
    ? [{ key: "token", type: "text", label: "Token" },
       { key: "mode", type: "select", label: "Mode", default: "a",
         options: [{ label: "A", value: "a" }, { label: "B", value: "b" }] },
       { key: "go", type: "action", label: "Go" }]
    : [{ key: "token", type: "text", label: "Token" }]) as any;

  it("delivers only the plugin's own schema keys, defaulted", async () => {
    boot((id: string, schema?: any) => store.pluginSettings(id, schema));
    await until(() => sourceList().length === 2);
    expect((await seen("alpha")).all).toEqual({ token: "a-secret", mode: "a" });
    expect((await seen("beta")).all).toEqual({ token: "b-secret" });
  });

  it("pushes the stored bag after a write, and nothing for an undeclared key", async () => {
    boot((id: string, schema?: any) => store.pluginSettings(id, schema));
    await until(() => sourceList().length === 2);
    store.setPluginSetting("alpha", schemaOf("alpha"), "mode", "b");
    pushPluginSettings("alpha");
    store.setPluginSetting("alpha", schemaOf("alpha"), "evil", "x");
    pushPluginSettings("alpha");
    const a = await seenWhen("alpha", (v) => v.all.mode === "b");
    expect(a.all).toEqual({ token: "a-secret", mode: "b" });
    expect(a.changes).toEqual([["mode", "b"]]);
    const b = await seen("beta");
    expect(b.all).toEqual({ token: "b-secret" });
    expect(b.changes).toEqual([]);
  });
});

describe("melo.settings.set", () => {
  // A plugin that writes its own `token` when searched for "write", then reports
  // its current value and the change events it saw.
  function writeWriterPlugin() {
    const dir = join(root, "plugins", "writer");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "main.js"), `
export default function activate(melo) {
  const changes = [];
  melo.settings.on("changed", (key, value) => changes.push([key, value]));
  melo.registerSource({
    id: "writer", name: "writer",
    search: async (q) => {
      if (q === "write") await melo.settings.set("token", "from-plugin");
      return { tracks: [{ id: JSON.stringify({ now: melo.settings.get("token"), changes }),
                          source: "writer", title: "t" }], continuation: null };
    },
    resolveStream: async () => ({ url: "file:///x" }),
  });
}
`);
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "writer", name: "writer", version: "1.0.0", apiVersion: 1,
      capabilities: ["source"], entry: { sidecar: "main.js" },
      settings: [{ key: "token", type: "text", label: "Token" }],
    }));
  }

  it("persists a plugin's own write, tells the shell, and delivers it back to the plugin", async () => {
    writeWriterPlugin();
    const store: Record<string, unknown> = { token: "initial" };
    const settingsChanged: string[] = [];
    initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
      box: null, hostPath: HOST, enabled: { writer: true }, grants: {}, onChanged: () => {},
      onSettingsChanged: (id) => { settingsChanged.push(id); },   // -> C++ refreshes that plugin's QML bridge
      settingsFor: (id) => (id === "writer" ? { ...store } : {}),
      setSettingFor: (id, _schema, key, value) => {
        if (id === "writer") store[key] = value;    // the store the Settings UI reads
        return { ...store };
      } });
    await until(() => sourceList().some((s) => s.id === "writer"));

    await pluginSearch("writer", "write");           // the plugin writes its own setting
    expect(store.token).toBe("from-plugin");         // persisted in melo's settings store
    // the shell is told which plugin changed, so its MeloUiSettings re-fetches
    expect(settingsChanged).toContain("writer");

    // pushed back to the plugin: its get() and changed event follow
    let a = await seen("writer");
    for (let i = 0; i < 20 && a.now !== "from-plugin"; i++) { await new Promise((r) => setTimeout(r, 50)); a = await seen("writer"); }
    expect(a.now).toBe("from-plugin");
    expect(a.changes).toContainEqual(["token", "from-plugin"]);
  });
});
