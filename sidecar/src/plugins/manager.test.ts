import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, cpSync, rmSync, writeFileSync, mkdirSync, symlinkSync, readFileSync, chmodSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { pathToFileURL, fileURLToPath } from "url";
import { execSync } from "child_process";
import { initPlugins, listPlugins, setPluginEnabled, setPluginGrants, pluginSearch,
         pluginResolveStream, dispatchPlayerEvent, sourceList, restartPlugin,
         rescanPlugins, restartAll, pluginSettingFiles, _resetForTests, CHANGED_WARNING,
         BOX_ERROR, netFlag, pluginEnv, checkStreamUrl, within } from "./manager";
import type { PluginGrants } from "./permissions";

const HOST = resolve(__dirname, "../../dist/melo-plugin-host.mjs");
const FIXTURE = resolve(__dirname, "../../test-fixtures/sample-source");
const BROKEN = resolve(__dirname, "../../test-fixtures/broken-source");
const CRASH = resolve(__dirname, "../../test-fixtures/crash-source");
let root: string;
beforeAll(() => { execSync("npm run build", { cwd: resolve(__dirname, "../..") }); }, 120000);
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "melo-mgr-"));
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


// Two directories, one id: neither loads, so a folder named to sort first
// cannot take over the grants the user gave the other.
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
    const root = mkdtempSync(join(tmpdir(), "melo-dup-"));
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
    const root = mkdtempSync(join(tmpdir(), "melo-dup-"));
    writeTwin(root, "twin");
    initPlugins({ pluginsDir: root, pluginDataRoot: mkdtempSync(join(tmpdir(), "melo-dupdata-")),
                  box: null, hostPath: HOST, enabled: { twin: true }, grants: {}, onChanged: () => {} });
    await until(() => listPlugins()[0].state === "running");
    writeTwin(root, "a-twin");
    const list = rescanPlugins();
    expect(list.map((p) => p.id).sort()).toEqual(["dir:a-twin", "dir:twin"]);
    rmSync(join(root, "a-twin"), { recursive: true, force: true });
    const healed = rescanPlugins();
    expect(healed.map((p) => [p.id, p.enabled, p.state])).toEqual([["twin", false, "stopped"]]);
    rmSync(root, { recursive: true, force: true });
  });
});

// Grants hold what the user agreed to: the folder and the permission fields.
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

  it("loads turned off when the same id comes from another folder", async () => {
    const g = await agreed();
    cpSync(join(root, "plugins", "sample"), join(root, "plugins", "elsewhere"), { recursive: true });
    rmSync(join(root, "plugins", "sample"), { recursive: true, force: true });
    bootWith({ sample: g });
    expect(sample().enabled).toBe(false);
    expect(sample().warnings[0]).toBe(CHANGED_WARNING);
  });

  it("a grants patch cannot set the consent", async () => {
    const g = await agreed();
    bootWith({ sample: g });
    setPluginGrants("sample", { consent: "forged" } as Partial<PluginGrants>);
    expect(sample().grants.consent).toBe(g.consent);
  });
});

describe("plugin manager", () => {
  it("scans, spawns enabled plugins, reports sources", async () => {
    boot();
    await until(() => listPlugins()[0]?.state === "running");
    expect(sourceList()).toEqual([{ id: "sample", name: "Sample Source", pluginId: "sample" }]);
  });
  it("routes search and resolveStream to the plugin", async () => {
    boot();
    await until(() => listPlugins()[0]?.state === "running");
    const r = await pluginSearch("sample", "dogs");
    expect(r.tracks[0].title).toBe("hit for dogs");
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
  it("the second plugin in stable directory order loses a colliding key default", () => {
    writeCommandPlugin("b-second", "second");
    writeCommandPlugin("a-first", "first");
    boot({ sample: false, first: false, second: false });

    const first = listPlugins().find((p) => p.id === "first")!;
    const second = listPlugins().find((p) => p.id === "second")!;
    expect(first.commands[0].default).toBe("KeyX");
    expect(first.warnings).not.toContain("first.doThing: default key already taken");
    expect(second.commands[0].default).toBe("");
    expect(second.warnings).toContain("second.doThing: default key already taken");
  });
  it("rescan preserves an existing key owner when a new folder sorts first", () => {
    writeCommandPlugin("z-owner", "owner");
    boot({ sample: false, owner: false });
    expect(listPlugins().find((p) => p.id === "owner")!.commands[0].default).toBe("KeyX");

    writeCommandPlugin("a-new", "newcomer");
    rescanPlugins();

    const owner = listPlugins().find((p) => p.id === "owner")!;
    const newcomer = listPlugins().find((p) => p.id === "newcomer")!;
    expect(owner.commands[0].default).toBe("KeyX");
    expect(owner.warnings).not.toContain("owner.doThing: default key already taken");
    expect(newcomer.commands[0].default).toBe("");
    expect(newcomer.warnings).toContain("newcomer.doThing: default key already taken");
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
    expect(b.enabled).toBe(false);   // fatal disables, no restart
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
    // the ⚠ line is on the plugin's own row, naming the site — no per-site toggle
    expect(st().warnings.some((w) => /cookies and storage/i.test(w) && w.includes("weebtube.cc"))).toBe(true);
    expect(st().grants.browserStorage).toEqual([]);   // off: not granted yet
    setPluginEnabled("store", true);
    expect(st().grants.browserStorage).toEqual(["weebtube.cc"]);   // enabling grants it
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
    // enable it live — no app/sidecar restart
    setPluginEnabled("sample", true);
    await until(() => listPlugins().find((x) => x.id === "sample")?.state === "running");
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
    restartPlugin("sample");   // restart while running -> kill + respawn
    await new Promise((r) => setTimeout(r, 400));
    await until(() => listPlugins()[0].state === "running");
  });
  it("restartAll respawns every enabled plugin (running afterward)", async () => {
    boot({ sample: true });
    await until(() => listPlugins()[0].state === "running");
    restartAll();
    await new Promise((r) => setTimeout(r, 400));
    await until(() => listPlugins()[0].state === "running");
    expect(sourceList().length).toBe(1);   // source re-registered after respawn
  });
  it("a qml-only plugin runs without a node host", async () => {
    // No entry.sidecar at all. Spawning a host for it would hand plugin-host.ts
    // an undefined path to join(), which throws ERR_INVALID_ARG_TYPE, kills the
    // child, and lands the plugin in crashed after the restart budget.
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
      // running immediately: a spawned host only reports `registered` later
      synchronousState = listPlugins().find((p) => p.id === "qmlonly")?.state;
      await new Promise((r) => setTimeout(r, 1500));
    } finally { spy.mockRestore(); }
    const p = listPlugins().find((x) => x.id === "qmlonly")!;
    expect(synchronousState).toBe("running");
    expect(p.state).toBe("running");
    expect(p.error).toBeNull();
    // nothing was spawned, so no host stderr and no exit/restart log for it
    expect(errs.join("")).not.toMatch(/qmlonly/);
    // and it contributes no sources despite being "running"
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
    expect(p.commands).toEqual([{ id: "toggleMain", label: "Toggle main", default: "" }]);
    expect(p.dir).toBe(qdir);
    // a sidecar plugin with neither block still reports the empty shapes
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
    mkdirSync(join(skins, "adir.wsz"));           // directories are not options
    boot({ sample: false, qmlonly: false });
    expect(pluginSettingFiles("qmlonly", "skin")).toEqual(["a.WSZ", "b.wsz", "c.zip"]);
    expect(pluginSettingFiles("qmlonly", "notAFile")).toEqual([]); // wrong type
    expect(pluginSettingFiles("qmlonly", "nope")).toEqual([]);     // unknown key
    expect(pluginSettingFiles("nosuch", "skin")).toEqual([]);      // unknown plugin
  });
  // validateSettings rejects the whole manifest when a settings `dir`
  // traverses, which also covers melo's Settings page, where the same string
  // is concatenated into a file:// URL and opened with no check at all.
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
    // persisted settings JSON / RPC body are unchecked at runtime
    const bad = { intercept: "play" } as any;
    initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
                  box: null, hostPath: HOST, enabled: { qmlonly: true },
                  grants: { qmlonly: bad }, onChanged: () => {} });
    expect(listPlugins().find((x) => x.id === "qmlonly")!.grants.intercept).toEqual([]);
    expect(() => setPluginGrants("qmlonly", bad)).not.toThrow();
    expect(listPlugins().find((x) => x.id === "qmlonly")!.grants.intercept).toEqual([]);
  });
});

// A plugin's stream URL reaches GStreamer and ffmpeg, which open any URI scheme
// they have a handler for.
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
    // Windows spells the same file more than one way (%7E or ~): compare the file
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
    // ".." is folded by the URL parser before the check
    await expect(checkStreamUrl(pathToFileURL(dir).href + "/../../outside.wav", [dir])).rejects.toThrow(/outside/);
    if (process.platform === "win32") {
      // drive letter in either case, backslashes, and file://C:\ without the third slash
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

// A plugin must not be able to write a line that reads as melo's own.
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
});

// the Linux launcher's contract; Windows: box-win.test.ts and tests/pluginbox
describe.skipIf(process.platform === "win32")("the plugin box", () => {
  const bootWith = (box: string) =>
    initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
                  box, hostPath: HOST, enabled: { sample: true }, grants: {}, onChanged: () => {} });

  it("keeps a plugin off when the launcher is missing", async () => {
    bootWith("");
    expect(listPlugins()[0]).toMatchObject({ state: "error", error: BOX_ERROR, enabled: false });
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
