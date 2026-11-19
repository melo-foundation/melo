// melo.settings in a running plugin: its own values at start, the new bag after a
// write, a changed event per key, and nothing of any other plugin's.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { execSync } from "child_process";
import { initPlugins, pluginSearch, pushPluginSettings, sourceList, _resetForTests } from "./manager";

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
  const changes = [];
  melo.settings.on("changed", (key, value) => changes.push([key, value]));
  melo.registerSource({
    id: "${id}", name: "${id}",
    search: async () => ({ tracks: [{ id: JSON.stringify({ seenAtStart, now: melo.settings.get("token"),
                                                           other: melo.settings.get("beta"), changes }),
                                      source: "${id}", title: "t" }], continuation: null }),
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

const stored: Record<string, Record<string, unknown>> = {
  alpha: { token: "a-secret" },
  beta: { token: "b-secret" },
};
function boot() {
  initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
                hostPath: HOST, enabled: { alpha: true, beta: true }, grants: {}, onChanged: () => {},
                settingsFor: (id) => stored[id] ?? {} });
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
    pushPluginSettings("alpha", { token: "pasted" });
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
    expect(a.other).toBeUndefined();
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
      hostPath: HOST, enabled: { writer: true }, grants: {}, onChanged: () => {},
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
