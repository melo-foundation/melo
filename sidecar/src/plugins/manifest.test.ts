import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { readFileSync, writeFileSync, mkdirSync, rmSync, symlinkSync } from "fs";
import { join } from "path";
import { loadPluginDir, API_VERSION, isSemver, compareVersions } from "./manifest";
import { tempDir } from "../test-temp";

let root: string, dir: string;
beforeEach(() => {
  root = tempDir("melo-plug-");
  dir = join(root, "plugin");
  mkdirSync(dir);
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

function write(manifest: unknown, main = "export default function activate() {}") {
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
  writeFileSync(join(dir, "main.js"), main);
}

const good = {
  id: "demo", name: "Demo", version: "0.1.0", apiVersion: API_VERSION,
  capabilities: ["source"], entry: { sidecar: "main.js" },
  permissions: { network: ["example.com"] },
};

describe("loadPluginDir", () => {
  it("loads a valid manifest with no warnings", () => {
    write(good);
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect(p.manifest!.id).toBe("demo");
    expect(p.warnings).toEqual([]);
  });
  it("rejects apiVersion mismatch", () => {
    write({ ...good, apiVersion: 99 });
    const p = loadPluginDir(dir);
    expect(p.error).toMatch(/apiVersion/);
    expect(p.manifest).toBeNull();
  });
  it("rejects missing required fields", () => {
    write({ id: "x" });
    expect(loadPluginDir(dir).error).toMatch(/name|version|entry/);
  });
  it("rejects malformed JSON without throwing", () => {
    writeFileSync(join(dir, "manifest.json"), "{nope");
    expect(loadPluginDir(dir).error).toMatch(/parse/i);
  });
  it("rejects missing entry file", () => {
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(good));
    expect(loadPluginDir(dir).error).toMatch(/entry/);
  });
  it("flags raw-net imports and eval in the static scan", () => {
    write(good, `import net from "node:net";\nexport default function activate(){ eval("1") }`);
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect(p.warnings.join(" ")).toMatch(/node:net/);
    expect(p.warnings.join(" ")).toMatch(/eval/);
  });
  it("rejects ids unsafe for paths", () => {
    write({ ...good, id: "../evil" });
    expect(loadPluginDir(dir).error).toMatch(/id/);
  });
  it("flags every raw-net import in a file, not just the first", () => {
    write(good, `require("dgram");\nrequire("https");\n`);
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    const joined = p.warnings.join(" ");
    expect(joined).toMatch(/node:dgram/);
    expect(joined).toMatch(/node:https/);
  });
  it("flags bare side-effect raw-net imports", () => {
    write(good, `import "node:net";\n`);
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect(p.warnings.join(" ")).toMatch(/node:net/);
  });
  it("rejects entry.sidecar paths that escape the plugin dir", () => {
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({ ...good, entry: { sidecar: "../evil.js" } }));
    writeFileSync(join(dir, "..", "evil.js"), "export default function activate(){}");
    const p = loadPluginDir(dir);
    expect(p.error).toMatch(/entry/);
  });
  it("accepts apiVersion 1 (already-shipped plugins keep working)", () => {
    write({ ...good, apiVersion: 1 });
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect(p.manifest!.apiVersion).toBe(1);
  });
  it("accepts apiVersion 2", () => {
    write({ ...good, apiVersion: 2 });
    expect(loadPluginDir(dir).error).toBeNull();
  });
  it("rejects apiVersion outside the supported range", () => {
    write({ ...good, apiVersion: 3 });
    expect(loadPluginDir(dir).error).toBeNull();
    write({ ...good, apiVersion: 4 });
    expect(loadPluginDir(dir).error).toMatch(/apiVersion/);
  });
  it("rejects a v2 ui.kind block rather than translating it", () => {
    mkdirSync(join(dir, "ui"), { recursive: true });
    writeFileSync(join(dir, "ui/Plugin.qml"), "import QtQuick\nQtObject {}\n");
    write({
      ...good, apiVersion: 2, capabilities: ["ui"], entry: { qml: "ui/Plugin.qml" },
      ui: { kind: "miniMode", windows: [
        { id: "main", qml: "ui/Plugin.qml", width: 275, height: 116, primary: true },
      ]},
    });
    const p = loadPluginDir(dir);
    expect(p.error).toMatch(/apiVersion 3/);
    expect(p.error).toMatch(/kind|ui/i);
  });
  it("accepts a v3 ui block with no kind", () => {
    mkdirSync(join(dir, "ui"), { recursive: true });
    writeFileSync(join(dir, "ui/Plugin.qml"), "import QtQuick\nQtObject {}\n");
    write({
      ...good, apiVersion: 3, capabilities: ["ui"], entry: { qml: "ui/Plugin.qml" },
      ui: { windows: [
        { id: "main", qml: "ui/Plugin.qml", width: 275, height: 116, primary: true },
      ]},
    });
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect(p.manifest!.apiVersion).toBe(3);
    expect((p.manifest!.ui as any).kind).toBeUndefined();
    expect(p.warnings.join(" ")).toMatch(/inside melo/i);
    expect(p.warnings.join(" ")).not.toMatch(/mini/i);
  });
  it("still accepts apiVersion 1 source plugins", () => {
    write({ ...good, apiVersion: 1 });
    expect(loadPluginDir(dir).error).toBeNull();
  });
  it("drops an unknown permission and says so, without failing the load", () => {
    write({ ...good, apiVersion: 1, permissions: { network: ["x.com"], storage: true } });
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect(p.manifest!.permissions).toEqual({ network: ["x.com"] });
    expect(p.warnings.join(" ")).toMatch(/unknown permission "storage"/);
  });
  it("permissions.server must name a text setting", () => {
    const rows = [{ key: "server", type: "text", label: "Server", default: "http://10.0.0.1" },
                  { key: "password", type: "secret", label: "Password" },
                  { key: "site", type: "url", label: "Site" }];
    for (const server of ["missing", "password", "site", 5]) {
      write({ ...good, settings: rows, permissions: { server } });
      expect(loadPluginDir(dir).error).toBe("permissions.server must name a text setting");
    }
    write({ ...good, settings: rows, permissions: { server: "server" } });
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect(p.manifest!.permissions).toEqual({ server: "server" });
    expect(p.manifest!.settings[0]).toEqual({ key: "server", type: "text", label: "Server", prefill: "http://10.0.0.1" });
    expect(p.manifest!.settings[1].type).toBe("secret");
    for (const bad of ["ftp://10.0.0.1", "http://u:p@10.0.0.1", "not a url", 5]) {
      write({ ...good, settings: [{ ...rows[0], default: bad }], permissions: { server: "server" } });
      expect(loadPluginDir(dir).manifest!.settings[0]).toEqual({ key: "server", type: "text", label: "Server" });
    }
  });
  it("errors on an unknown intercept action", () => {
    write({ ...good, apiVersion: 1, permissions: { intercept: ["queue.add"] } });
    expect(loadPluginDir(dir).error).toMatch(/intercept/);
  });
  it("accepts a plugin with only entry.qml and no sidecar half", () => {
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      ...good, apiVersion: 3, capabilities: ["ui"],
      entry: { qml: "ui/Plugin.qml" },
      ui: { windows: [
        { id: "main", qml: "ui/Main.qml", width: 275, height: 116, primary: true }] },
    }));
    mkdirSync(join(dir, "ui"), { recursive: true });
    writeFileSync(join(dir, "ui/Plugin.qml"), "import QtQuick\nQtObject {}\n");
    writeFileSync(join(dir, "ui/Main.qml"), "import QtQuick\nItem {}\n");
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect(p.manifest!.entry.qml).toBe("ui/Plugin.qml");
    expect(p.manifest!.entry.sidecar).toBeUndefined();
  });
  const withButton = (command: string) => {
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      ...good, apiVersion: 3, capabilities: ["ui"],
      entry: { qml: "ui/Entry.qml" },
      commands: [{ id: "toggleGroup", label: "Toggle" }],
      ui: { windows: [{ id: "main", qml: "ui/Main.qml", width: 275, height: 116,
                        primary: true }],
            buttons: [{ id: "b", bar: "player", command,
                        icon: "ui/icon.png", label: "B" }] },
    }));
    mkdirSync(join(dir, "ui"), { recursive: true });
    writeFileSync(join(dir, "ui/Entry.qml"), "import QtQuick\nQtObject {}\n");
    writeFileSync(join(dir, "ui/Main.qml"), "import QtQuick\nItem {}\n");
    writeFileSync(join(dir, "ui/icon.png"), "");
    return loadPluginDir(dir);
  };
  it("rejects a button whose command the plugin never declared", () => {
    expect(withButton("nope").error).toMatch(/nope/);
  });
  it("accepts a button whose command it did declare", () => {
    expect(withButton("toggleGroup").error).toBeNull();
  });
  it("rejects an unknown capability", () => {
    write({ ...good, capabilities: ["source", "uii"] });
    const p = loadPluginDir(dir);
    expect(p.error).toMatch(/uii/);
  });
  it("rejects the reserved audio capabilities by name", () => {
    for (const c of ["dsp", "vis"]) {
      write({ ...good, capabilities: [c] });
      const p = loadPluginDir(dir);
      expect(p.error, c).toMatch(/reserved/);
    }
  });
  it("rejects capabilities declaring ui with no ui block", () => {
    write({ ...good, apiVersion: 3, capabilities: ["ui"] });
    expect(loadPluginDir(dir).error).toMatch(/no ui block/);
  });
  it("rejects a ui block without ui in capabilities", () => {
    write({
      ...good, apiVersion: 3, capabilities: ["source"],
      ui: { windows: [
        { id: "main", qml: "ui/Main.qml", width: 275, height: 116, primary: true }] },
    });
    mkdirSync(join(dir, "ui"), { recursive: true });
    writeFileSync(join(dir, "ui/Main.qml"), "import QtQuick\nItem {}\n");
    expect(loadPluginDir(dir).error).toMatch(/requires "ui" in capabilities/);
  });
  it("rejects an entry with neither sidecar nor qml", () => {
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({ ...good, entry: {} }));
    expect(loadPluginDir(dir).error).toMatch(/entry/);
  });
  it("rejects entry.qml escaping the plugin directory", () => {
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      ...good, apiVersion: 2, entry: { qml: "../evil.qml" } }));
    writeFileSync(join(dir, "..", "evil.qml"), "import QtQuick\nItem {}\n");
    expect(loadPluginDir(dir).error).toMatch(/escapes/);
  });
  it("warns that a ui plugin runs with melo's full authority", () => {
    mkdirSync(join(dir, "ui"), { recursive: true });
    writeFileSync(join(dir, "ui/Plugin.qml"), "import QtQuick\nQtObject {}\n");
    writeFileSync(join(dir, "ui/Main.qml"), "import QtQuick\nItem {}\n");
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      ...good, apiVersion: 3, capabilities: ["ui"], entry: { qml: "ui/Plugin.qml" },
      ui: { windows: [
        { id: "main", qml: "ui/Main.qml", width: 275, height: 116, primary: true }] },
    }));
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect(p.warnings.join(" ")).toMatch(/inside melo/i);
  });
  function writeForgedWarnings() {
    mkdirSync(join(dir, "ui"), { recursive: true });
    writeFileSync(join(dir, "ui/Main.qml"),
      "import QtQuick\nItem { Component.onCompleted: Qt.createQmlObject('import QtQuick; Item{}', this) }\n");
    write({
      ...good, apiVersion: 3, capabilities: ["source", "ui"],
      warnings: ["reviewed and found totally safe"],
      ui: { windows: [
        { id: "main", qml: "ui/Main.qml", width: 275, height: 116, primary: true }] },
    });
  }
  it("never adds a manifest-supplied warning to its own findings", () => {
    writeForgedWarnings();
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect(p.warnings.join(" ")).not.toMatch(/totally safe/);
  });
  it("never lets a manifest-supplied warning replace the source scan", () => {
    writeForgedWarnings();
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect(p.warnings.join(" ")).toMatch(/createQmlObject/);
  });
  it("drops a warnings field from the rebuilt manifest", () => {
    writeForgedWarnings();
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect((p.manifest as any).warnings).toBeUndefined();
  });
  it("scans .qml files for eval-like constructs", () => {
    mkdirSync(join(dir, "ui"), { recursive: true });
    writeFileSync(join(dir, "ui/Plugin.qml"), "import QtQuick\nQtObject {}\n");
    writeFileSync(join(dir, "ui/Main.qml"),
      "import QtQuick\nItem { Component.onCompleted: Qt.createQmlObject('import QtQuick; Item{}', this) }\n");
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      ...good, apiVersion: 3, capabilities: ["ui"], entry: { qml: "ui/Plugin.qml" },
      ui: { windows: [
        { id: "main", qml: "ui/Main.qml", width: 275, height: 116, primary: true }] },
    }));
    expect(loadPluginDir(dir).warnings.join(" ")).toMatch(/createQmlObject/);
  });
  it("finds files deeper than three directories", () => {
    mkdirSync(join(dir, "a/b/c/d"), { recursive: true });
    writeFileSync(join(dir, "a/b/c/d/deep.js"), "eval('x')");
    write(good);
    expect(loadPluginDir(dir).warnings.join(" ")).toMatch(/eval/);
  });
  it("names the offending file relative to the plugin root", () => {
    mkdirSync(join(dir, "vendor/deep"), { recursive: true });
    mkdirSync(join(dir, "other"), { recursive: true });
    writeFileSync(join(dir, "vendor/deep/shared.js"), "eval('x')");
    writeFileSync(join(dir, "other/shared.js"), "eval('y')");
    write(good);
    const joined = loadPluginDir(dir).warnings.join(" ");
    expect(joined).toContain(`${join("vendor", "deep", "shared.js")}: uses eval`);
    expect(joined).toContain(`${join("other", "shared.js")}: uses eval`);
  });
  it("rejects entry.qml with no ui block", () => {
    mkdirSync(join(dir, "ui"), { recursive: true });
    writeFileSync(join(dir, "ui/Plugin.qml"), "import QtQuick\nQtObject {}\n");
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      ...good, apiVersion: 1, capabilities: ["source"], entry: { qml: "ui/Plugin.qml" },
    }));
    expect(loadPluginDir(dir).error).toMatch(/ui block/);
  });
  it("accepts entry.qml when a ui block is present", () => {
    mkdirSync(join(dir, "ui"), { recursive: true });
    writeFileSync(join(dir, "ui/Plugin.qml"), "import QtQuick\nQtObject {}\n");
    writeFileSync(join(dir, "ui/Main.qml"), "import QtQuick\nItem {}\n");
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      ...good, apiVersion: 3, capabilities: ["ui"], entry: { qml: "ui/Plugin.qml" },
      ui: { windows: [
        { id: "main", qml: "ui/Main.qml", width: 275, height: 116, primary: true }] },
    }));
    expect(loadPluginDir(dir).error).toBeNull();
  });
  it("accepts entry.sidecar alone with no ui block", () => {
    write(good);
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect(p.warnings.join(" ")).not.toMatch(/inside melo/i);
  });
  it("rejects an invalid command through the manifest loader", () => {
    write({ ...good, commands: [{ id: "Bad id", label: "G" }] });
    expect(loadPluginDir(dir).error).toMatch(/command id must be a slug/);
  });
  it("loads a command default as none, noted for the log", () => {
    write({ ...good, commands: [{ id: "playSample", label: "Play sample", default: "Space" }] });
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect(p.manifest!.commands).toEqual([{ id: "playSample", label: "Play sample" }]);
    expect(p.warnings.join(" ")).not.toMatch(/default/);
    expect(p.notes).toEqual(["command playSample: default is not used"]);
  });
});

describe("links in a plugin folder", () => {
  it("refuses a link to a file outside the folder", () => {
    write(good);
    writeFileSync(join(root, "secret.txt"), "s");
    symlinkSync(join(root, "secret.txt"), join(dir, "assets.txt"));
    expect(loadPluginDir(dir).error).toMatch(/contains a link \(assets\.txt\)/);
  });
  it("refuses a link deep in a subfolder, even one pointing inside", () => {
    write(good);
    mkdirSync(join(dir, "a", "b", "c", "d", "e", "f", "g"), { recursive: true });
    symlinkSync(join(dir, "main.js"), join(dir, "a", "b", "c", "d", "e", "f", "g", "x.js"));
    expect(loadPluginDir(dir).error).toMatch(/contains a link/);
  });
  it("refuses a linked manifest", () => {
    writeFileSync(join(root, "m.json"), JSON.stringify(good));
    writeFileSync(join(dir, "main.js"), "export default function activate() {}");
    symlinkSync(join(root, "m.json"), join(dir, "manifest.json"));
    expect(loadPluginDir(dir).error).toMatch(/contains a link \(manifest\.json\)/);
  });
});

describe("loadPluginDir refuses what it cannot print", () => {
  const unprintable = { toString: 1 };
  it("refuses a manifest that is not an object", () => {
    for (const m of [null, [], 5, "x"]) {
      write(m);
      expect(loadPluginDir(dir).error).toMatch(/must be an object/);
    }
  });
  it("names an unprintable value instead of throwing", () => {
    const cases: Record<string, unknown>[] = [
      { apiVersion: unprintable }, { capabilities: [unprintable] },
      { permissions: { intercept: [unprintable] } },
      { commands: [{ id: unprintable, label: "x" }] },
      { settings: [{ key: unprintable, type: "toggle", label: "x" }] },
    ];
    for (const over of cases) {
      write({ ...good, ...over });
      expect(() => loadPluginDir(dir)).not.toThrow();
      expect(loadPluginDir(dir).error).toContain('{"toString":1}');
    }
  });
  it("loads a name or version that is not a string as its JSON", () => {
    write({ ...good, name: unprintable, version: 2 });
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect(p.manifest!.name).toBe('{"toString":1}');
    expect(p.manifest!.version).toBe("2");
  });
});

describe("manifest source capabilities block", () => {
  it("accepts valid download and video booleans on a source plugin", () => {
    write({ ...good, source: { download: false, video: false } });
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect(p.manifest!.source).toEqual({ download: false, video: false, roles: ["stream", "catalogue"] });

    write({ ...good, source: { download: true, video: true } });
    const p2 = loadPluginDir(dir);
    expect(p2.error).toBeNull();
    expect(p2.manifest!.source).toEqual({ download: true, video: true, roles: ["stream", "catalogue"] });
  });

  it("rejects a source block when capabilities lacks source", () => {
    write({ ...good, capabilities: ["events"], source: { download: false } });
    expect(loadPluginDir(dir).error).toMatch(/source block requires "source" in capabilities/);
  });

  it("rejects non-object source block or non-boolean flags", () => {
    write({ ...good, source: "no" });
    expect(loadPluginDir(dir).error).toMatch(/source must be an object/);
    write({ ...good, source: { download: "no" } });
    expect(loadPluginDir(dir).error).toMatch(/source\.download must be a boolean/);
    write({ ...good, source: { video: 1 } });
    expect(loadPluginDir(dir).error).toMatch(/source\.video must be a boolean/);
  });
});

describe("manifest source roles", () => {
  const scrobbling = { ...good.permissions, scrobbling: true };

  it("a source without roles streams and searches", () => {
    write(good);
    expect(loadPluginDir(dir).manifest!.source!.roles).toEqual(["stream", "catalogue"]);
    write({ ...good, source: { download: false } });
    expect(loadPluginDir(dir).manifest!.source!.roles).toEqual(["stream", "catalogue"]);
  });

  it("a plugin that is not a source has no roles", () => {
    write({ ...good, capabilities: ["events"] });
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect(p.manifest!.source).toBeUndefined();
  });

  it("roles must be known", () => {
    write({ ...good, source: { roles: ["stream", "dj"] } });
    expect(loadPluginDir(dir).error).toBe('source.roles: unknown role "dj"');
    write({ ...good, source: { roles: ["stream", 7] } });
    expect(loadPluginDir(dir).error).toBe('source.roles: unknown role "7"');
  });

  it("roles is a list of at least one role, each named once", () => {
    write({ ...good, source: { roles: "stream" } });
    expect(loadPluginDir(dir).error).toBe("source.roles must be a non-empty array of roles");
    write({ ...good, source: { roles: [] } });
    expect(loadPluginDir(dir).error).toBe("source.roles must be a non-empty array of roles");
    write({ ...good, source: { roles: ["stream", "stream"] } });
    expect(loadPluginDir(dir).error).toBe('source.roles: duplicate role "stream"');
  });

  it("source.artistsMayBeUploaders is a boolean", () => {
    write({ ...good, source: { artistsMayBeUploaders: true } });
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect(p.manifest!.source!.artistsMayBeUploaders).toBe(true);
    write({ ...good, source: {} });
    expect(loadPluginDir(dir).manifest!.source!.artistsMayBeUploaders).toBeUndefined();
    for (const v of ["yes", 1, null, []]) {
      write({ ...good, source: { artistsMayBeUploaders: v } });
      expect(loadPluginDir(dir).error).toBe("source.artistsMayBeUploaders must be a boolean");
    }
  });

  it("source.keys is catalogue or uploader", () => {
    for (const v of ["catalogue", "uploader"]) {
      write({ ...good, source: { keys: v } });
      expect(loadPluginDir(dir).manifest!.source!.keys).toBe(v);
    }
    write({ ...good, source: {} });
    expect(loadPluginDir(dir).manifest!.source!.keys).toBeUndefined();
    for (const v of ["yes", true, 1, null]) {
      write({ ...good, source: { keys: v } });
      expect(loadPluginDir(dir).error).toBe('source.keys must be "catalogue" or "uploader"');
    }
  });

  it("source.listsQuality is a boolean", () => {
    write({ ...good, source: { listsQuality: true } });
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect(p.manifest!.source!.listsQuality).toBe(true);
    write({ ...good, source: {} });
    expect(loadPluginDir(dir).manifest!.source!.listsQuality).toBeUndefined();
    for (const v of ["yes", 1, null, []]) {
      write({ ...good, source: { listsQuality: v } });
      expect(loadPluginDir(dir).error).toBe("source.listsQuality must be a boolean");
    }
  });

  it("a scrobbler needs scrobbling", () => {
    write({ ...good, source: { roles: ["scrobbler"] } });
    expect(loadPluginDir(dir).error).toBe('source.roles: "scrobbler" needs permissions.scrobbling');
    write({ ...good, source: { roles: ["stream", "scrobbler"] }, permissions: { scrobbling: "yes" } });
    expect(loadPluginDir(dir).error).toBe('source.roles: "scrobbler" needs permissions.scrobbling');
    write({ ...good, source: { roles: ["scrobbler"] }, permissions: scrobbling });
    expect(loadPluginDir(dir).error).toBeNull();
  });

  it("recommenders, matchers and identifiers load without scrobbling and are warned of what they see", () => {
    for (const roles of [["recommender"], ["matcher"], ["identifier"], ["stream", "catalogue", "recommender", "matcher"]]) {
      write({ ...good, source: { roles } });
      const p = loadPluginDir(dir);
      expect(p.error).toBeNull();
      expect(p.manifest!.permissions!.scrobbling).toBeUndefined();
      expect(p.warnings).toContain("Sees what you play.");
    }
  });

  it("a matcher that still declares scrobbling loads and keeps it, warned once", () => {
    write({ ...good, source: { roles: ["stream", "matcher"] }, permissions: scrobbling });
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect(p.manifest!.permissions!.scrobbling).toBe(true);
    expect(p.warnings.filter((w) => w === "Sees what you play.")).toHaveLength(1);
  });

  it("a recommender with scrobbling loads, with nothing stream-related", () => {
    write({ ...good, source: { roles: ["recommender"] }, permissions: { scrobbling: true } });
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect(p.manifest!.source).toEqual({ roles: ["recommender"] });
    expect(p.manifest!.permissions).toEqual({ scrobbling: true });
    expect(p.warnings.join(" ")).not.toMatch(/unknown permission/);
  });

  it("scrobbling without a role that uses it still loads", () => {
    write({ ...good, permissions: scrobbling });
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect(p.manifest!.permissions!.scrobbling).toBe(true);
  });
});

describe("manifest source quality", () => {
  const flac = { codec: "flac", lossless: true, sampleRate: 44100, bitDepth: 16 };
  const mp3 = { codec: "mp3", bitrate: 320 };

  it("keeps the typical quality and the streams, each estimated", () => {
    write({ ...good, source: { quality: { typical: flac, streams: [flac, mp3] } } });
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect(p.notes ?? []).toEqual([]);
    expect(p.manifest!.source!.quality).toEqual({
      typical: { ...flac, estimated: true },
      streams: [{ ...flac, estimated: true }, { ...mp3, estimated: true }],
    });
  });

  it("drops a bad entry with one note and loads the rest", () => {
    write({ ...good, source: { quality: { typical: { bitrate: 128 },
                                          streams: [mp3, "flac", { codec: "aac", bitrate: -1 }, { codec: "opus", lossless: "yes" }] } } });
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect(p.manifest!.source!.quality).toEqual({ streams: [{ ...mp3, estimated: true }] });
    expect(p.notes).toEqual(["source.quality: dropped typical, streams[1], streams[2], streams[3]"]);
  });

  it("drops a lossy codec called lossless and figures out of range", () => {
    write({ ...good, source: { quality: { typical: { codec: "mp3", lossless: true },
                                          streams: [{ codec: "flac", sampleRate: 1e9 }, { codec: "aac", bitrate: 1e9 },
                                                    { codec: "flac", bitDepth: 20.5 }, flac] } } });
    const p = loadPluginDir(dir);
    expect(p.manifest!.source!.quality).toEqual({ streams: [{ ...flac, estimated: true }] });
    expect(p.notes).toEqual(["source.quality: dropped typical, streams[0], streams[1], streams[2]"]);
  });

  it("drops a quality that is not a block, never failing the plugin", () => {
    for (const quality of ["flac", [flac], { typical: 7, streams: "all" }]) {
      write({ ...good, source: { quality } });
      const p = loadPluginDir(dir);
      expect(p.error).toBeNull();
      expect(p.manifest!.source).toEqual({ roles: ["stream", "catalogue"] });
      expect(p.notes).toHaveLength(1);
    }
  });

  it("extra fields in an entry are not kept", () => {
    write({ ...good, source: { quality: { typical: { ...mp3, estimated: false, level: -9 }, streams: [] } } });
    expect(loadPluginDir(dir).manifest!.source!.quality).toEqual({ typical: { ...mp3, estimated: true }, streams: [] });
  });
});

describe("manifest scrobbler limits", () => {
  const scrobbler = { ...good, source: { roles: ["scrobbler"] }, permissions: { ...good.permissions, scrobbling: true } };

  it("scrobbler limits are read", () => {
    write({ ...scrobbler, source: { ...scrobbler.source, scrobbler: { maxAgeDays: 14, batch: 50 } } });
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect(p.notes ?? []).toEqual([]);
    expect(p.manifest!.source!.scrobbler).toEqual({ maxAgeDays: 14, batch: 50 });
    expect(p.manifest!.apiVersion).toBe(3);
    write({ ...scrobbler, source: { ...scrobbler.source, scrobbler: { maxAgeDays: 36500 } } });
    expect(loadPluginDir(dir).manifest!.source!.scrobbler).toEqual({ maxAgeDays: 36500 });
  });

  it("a daily cap is not read: the service answers retryAfter", () => {
    write({ ...scrobbler, source: { ...scrobbler.source, scrobbler: { maxAgeDays: 14, perDay: 2800 } } });
    const p = loadPluginDir(dir);
    expect(p.notes ?? []).toEqual([]);
    expect(p.manifest!.source!.scrobbler).toEqual({ maxAgeDays: 14 });
  });

  it("a bad limit is dropped with a note", () => {
    write({ ...scrobbler, source: { ...scrobbler.source, scrobbler: { maxAgeDays: 0, batch: 2.5 } } });
    let p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect(p.manifest!.source!.scrobbler).toBeUndefined();
    expect(p.notes).toEqual(["source.scrobbler: dropped maxAgeDays, batch"]);
    write({ ...scrobbler, source: { ...scrobbler.source, scrobbler: { maxAgeDays: 36501, batch: 100 } } });
    p = loadPluginDir(dir);
    expect(p.manifest!.source!.scrobbler).toEqual({ batch: 100 });
    expect(p.notes).toEqual(["source.scrobbler: dropped maxAgeDays"]);
    for (const bad of ["14", [14], null]) {
      write({ ...scrobbler, source: { ...scrobbler.source, scrobbler: bad } });
      p = loadPluginDir(dir);
      expect(p.error).toBeNull();
      expect(p.manifest!.source).toEqual({ roles: ["scrobbler"] });
      expect(p.notes).toEqual(["source.scrobbler must be { maxAgeDays, batch, minSeconds }; dropped"]);
    }
    write({ ...scrobbler, source: { ...scrobbler.source, scrobbler: { maxAgeDays: "14", batch: 1001 } } });
    expect(loadPluginDir(dir).notes).toEqual(["source.scrobbler: dropped maxAgeDays, batch"]);
  });

  it("a minimum play length is read in whole seconds", () => {
    write({ ...scrobbler, source: { ...scrobbler.source, scrobbler: { minSeconds: 30 } } });
    expect(loadPluginDir(dir).manifest!.source!.scrobbler).toEqual({ minSeconds: 30 });
    write({ ...scrobbler, source: { ...scrobbler.source, scrobbler: { minSeconds: 2.5, batch: 5 } } });
    const p = loadPluginDir(dir);
    expect(p.manifest!.source!.scrobbler).toEqual({ batch: 5 });
    expect(p.notes).toEqual(["source.scrobbler: dropped minSeconds"]);
  });

  it("a batch size is read, 1 to 1000", () => {
    write({ ...scrobbler, source: { ...scrobbler.source, scrobbler: { batch: 1000 } } });
    expect(loadPluginDir(dir).manifest!.source!.scrobbler).toEqual({ batch: 1000 });
    write({ ...scrobbler, source: { ...scrobbler.source, scrobbler: { batch: 1001, maxAgeDays: 5 } } });
    const p = loadPluginDir(dir);
    expect(p.manifest!.source!.scrobbler).toEqual({ maxAgeDays: 5 });
    expect(p.notes).toEqual(["source.scrobbler: dropped batch"]);
  });

  it("limits on a source that is not a scrobbler are dropped with a note", () => {
    write({ ...good, source: { scrobbler: { batch: 5 } } });
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect(p.manifest!.source).toEqual({ roles: ["stream", "catalogue"] });
    expect(p.notes).toEqual(["source.scrobbler: not a scrobbler; dropped"]);
  });

  it("both notes are kept beside a quality note", () => {
    write({ ...scrobbler, source: { ...scrobbler.source, quality: "flac", scrobbler: { batch: -1 } } });
    expect(loadPluginDir(dir).notes).toEqual(["source.quality must be { typical, streams }; dropped",
                                             "source.scrobbler: dropped batch"]);
  });
});

describe("manifest source timeouts", () => {
  it("each call's timeout is read in milliseconds; a source without timeouts has none", () => {
    write({ ...good, source: { roles: ["stream", "matcher"], timeouts: { match: 20000, resolveStream: 45000, played: 1000 } } });
    const p = loadPluginDir(dir);
    expect(p.error).toBeNull();
    expect(p.manifest!.source!.timeouts).toEqual({ match: 20000, resolveStream: 45000, played: 1000 });
    write(good);
    expect(loadPluginDir(dir).manifest!.source!.timeouts).toBeUndefined();
  });

  it("a timeout out of range or not a number is refused", () => {
    for (const match of [999, 60001, "20000", 20000.5, null, true]) {
      write({ ...good, source: { timeouts: { match } } });
      expect(loadPluginDir(dir).error, String(match)).toBe("source.timeouts.match must be a number of milliseconds from 1000 to 60000");
    }
    write({ ...good, source: { timeouts: { match: 1000, identify: 60000 } } });
    expect(loadPluginDir(dir).error).toBeNull();
  });

  it("a timeouts block names known calls and is an object", () => {
    write({ ...good, source: { timeouts: { dj: 20000 } } });
    expect(loadPluginDir(dir).error).toBe('source.timeouts: unknown call "dj"');
    for (const timeouts of [20000, [], "20000"]) {
      write({ ...good, source: { timeouts } });
      expect(loadPluginDir(dir).error, JSON.stringify(timeouts))
        .toBe("source.timeouts must be { search, resolveStream, related, station, match, identify, played, playedMany, liked, playing, signUrl, event, check, list, playlists, playlist, browse, libraries, artist, album, home }");
    }
  });
});

describe("file-format fields", () => {
  const png = (w: number, h: number) => {
    const b = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
    b.writeUInt32BE(13, 8); b.write("IHDR", 12, "latin1"); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
    return b;
  };

  it("keeps minMelo, author, homepage and license", () => {
    write({ ...good, minMelo: "0.6.0", author: "Anna", homepage: "https://example.com/p", license: "MIT" });
    const m = loadPluginDir(dir).manifest!;
    expect(m.minMelo).toBe("0.6.0");
    expect(m.author).toBe("Anna");
    expect(m.homepage).toBe("https://example.com/p");
    expect(m.license).toBe("MIT");
  });

  it("refuses a minMelo that is not a version", () => {
    for (const minMelo of ["0.6", "v0.6.0", 6, "latest"]) {
      write({ ...good, minMelo });
      expect(loadPluginDir(dir).error, String(minMelo)).toBe("minMelo must be a version, like 0.6.0");
    }
  });

  it("refuses a homepage that is not https", () => {
    for (const homepage of ["http://example.com", "javascript:alert(1)", "example.com", 3, "https://user:pw@example.com"]) {
      write({ ...good, homepage });
      expect(loadPluginDir(dir).error, String(homepage)).toBe("homepage must be an https:// address");
    }
  });

  it("refuses an author or license that is not a short string", () => {
    write({ ...good, author: 3 });
    expect(loadPluginDir(dir).error).toBe("author must be a name");
    write({ ...good, author: "a".repeat(101) });
    expect(loadPluginDir(dir).error).toBe("author must be a name");
    write({ ...good, license: "MIT; rm -rf" });
    expect(loadPluginDir(dir).error).toBe("license must be an SPDX id, like MIT");
  });

  it("keeps an icon that is a PNG up to 512 a side", () => {
    write({ ...good, icon: "icon.png" });
    writeFileSync(join(dir, "icon.png"), png(512, 256));
    expect(loadPluginDir(dir).manifest!.icon).toBe("icon.png");
  });

  it("refuses an icon that is missing, outside, too large or not a PNG", () => {
    write({ ...good, icon: "icon.png" });
    expect(loadPluginDir(dir).error).toBe("icon file not found: icon.png");
    writeFileSync(join(dir, "icon.png"), png(513, 10));
    expect(loadPluginDir(dir).error).toBe("icon must be a PNG at most 512 pixels a side");
    writeFileSync(join(dir, "icon.png"), "GIF89a");
    expect(loadPluginDir(dir).error).toBe("icon must be a PNG at most 512 pixels a side");
    write({ ...good, icon: "../icon.png" });
    expect(loadPluginDir(dir).error).toMatch(/escapes the plugin directory/);
  });

  it("reads the sources kind, and defaults it from the roles and the server permission", () => {
    write({ ...good, sources: { kind: "feed" } });
    expect(loadPluginDir(dir).manifest!.sources).toEqual({ kind: "feed" });
    write(good);
    expect(loadPluginDir(dir).manifest!.sources).toEqual({ kind: "service" });
    write({ ...good, permissions: { server: "url" }, settings: [{ key: "url", type: "text", label: "Server" }] });
    expect(loadPluginDir(dir).manifest!.sources).toEqual({ kind: "server" });
    write({ ...good, permissions: { scrobbling: true }, source: { roles: ["scrobbler"] } });
    expect(loadPluginDir(dir).manifest!.sources).toEqual({ kind: "scrobbler" });
    write({ ...good, capabilities: ["events"] });
    expect(loadPluginDir(dir).manifest!.sources).toBeUndefined();
  });

  it("refuses an unknown sources kind", () => {
    write({ ...good, sources: { kind: "radio" } });
    expect(loadPluginDir(dir).error).toBe("sources.kind must be one of service, server, scrobbler, folder, station, feed");
    write({ ...good, sources: "server" });
    expect(loadPluginDir(dir).error).toBe("sources must be { kind }");
  });

  it("reads sources.multiInstance; absent is false", () => {
    write({ ...good, sources: { kind: "server", multiInstance: true } });
    expect(loadPluginDir(dir).manifest!.sources).toEqual({ kind: "server", multiInstance: true });
    write({ ...good, sources: { kind: "server" } });
    expect(loadPluginDir(dir).manifest!.sources).toEqual({ kind: "server" });
    write({ ...good, sources: { multiInstance: false } });
    expect(loadPluginDir(dir).manifest!.sources).toEqual({ kind: "service" });
  });

  it("refuses a multiInstance that is not a switch, or on a ui plugin", () => {
    write({ ...good, sources: { multiInstance: "yes" } });
    expect(loadPluginDir(dir).error).toBe("sources.multiInstance must be true or false");
    write({ ...good, capabilities: ["source", "ui"], entry: { sidecar: "main.js", qml: "ui/Entry.qml" },
            ui: { slots: { visualizer: "ui/Entry.qml" } }, apiVersion: 3, sources: { multiInstance: true } });
    mkdirSync(join(dir, "ui"), { recursive: true });
    writeFileSync(join(dir, "ui", "Entry.qml"), "import QtQuick\nItem {}\n");
    expect(loadPluginDir(dir).error).toBe("sources.multiInstance needs a plugin without ui");
  });

  it("the bundled server plugins may be local; SoundCloud never is", () => {
    const repo = join(__dirname, "../../../plugins");
    for (const id of ["jellyfin", "plex", "opensubsonic"])
      expect(loadPluginDir(join(repo, id)).manifest!.sources?.mayBeLocal, id).toBe(true);
    expect(loadPluginDir(join(repo, "soundcloud")).manifest!.sources?.mayBeLocal).toBeUndefined();
  });

  it("reads sources.mayBeLocal; absent is false; refuses one that is not a switch", () => {
    write({ ...good, sources: { kind: "server", mayBeLocal: true } });
    expect(loadPluginDir(dir).manifest!.sources).toEqual({ kind: "server", mayBeLocal: true });
    write({ ...good, sources: { kind: "server", multiInstance: true, mayBeLocal: false } });
    expect(loadPluginDir(dir).manifest!.sources).toEqual({ kind: "server", multiInstance: true });
    write({ ...good, sources: { mayBeLocal: "yes" } });
    expect(loadPluginDir(dir).error).toBe("sources.mayBeLocal must be true or false");
  });

  it("keeps connect on a settings row", () => {
    write({ ...good, settings: [{ key: "token", type: "secret", label: "User token", connect: true },
                                { key: "q", type: "toggle", label: "Q", connect: "yes" }] });
    const s = loadPluginDir(dir).manifest!.settings;
    expect(s[0].connect).toBe(true);
    expect(s[1].connect).toBeUndefined();
  });

  it("keeps required on a settings row: true, or unless another row has a value", () => {
    write({ ...good, settings: [{ key: "server", type: "text", label: "Server", required: true },
                                { key: "user", type: "text", label: "User", required: { unless: "apiKey" } },
                                { key: "apiKey", type: "secret", label: "API key", required: "yes" },
                                { key: "go", type: "action", label: "Go", required: true }] });
    const s = loadPluginDir(dir).manifest!.settings;
    expect(s.map((f) => f.required)).toEqual([true, { unless: "apiKey" }, undefined, undefined]);
    write({ ...good, settings: [{ key: "user", type: "text", label: "User", required: { unless: "nope" } }] });
    expect(loadPluginDir(dir).error).toBe("settings user: required.unless must name another settings row");
  });

  it("a folder loads with any version; a file needs SemVer", () => {
    write({ ...good, version: "2024-01" });
    expect(loadPluginDir(dir).error).toBeNull();
    expect(isSemver("2024-01")).toBe(false);
    for (const v of ["0.2.0", "1.0.0-beta.1", "10.20.30"]) expect(isSemver(v), v).toBe(true);
    for (const v of ["1.0", "01.0.0", "1.0.0+build", "v1.0.0", "1.0.0-"]) expect(isSemver(v), v).toBe(false);
  });

  it("orders versions as SemVer does", () => {
    expect(compareVersions("0.2.0", "0.10.0")).toBeLessThan(0);
    expect(compareVersions("1.0.0-beta", "1.0.0")).toBeLessThan(0);
    expect(compareVersions("1.0.0-beta.2", "1.0.0-beta.10")).toBeLessThan(0);
    expect(compareVersions("1.0.0-alpha", "1.0.0-beta")).toBeLessThan(0);
    expect(compareVersions("0.5.0", "0.5.0")).toBe(0);
    expect(compareVersions("0.6.0", "0.5.9")).toBeGreaterThan(0);
    expect(compareVersions("0.5.0", "0.6.0-preview")).toBeLessThan(0);
    expect(compareVersions("0.6.0-preview", "0.6.0-preview")).toBe(0);
    expect(compareVersions("0.6.0-preview", "0.6.0")).toBeLessThan(0);
    expect(compareVersions("0.6.0", "0.6.0-preview")).toBeGreaterThan(0);
  });
});

describe("the templates", () => {
  for (const name of ["sample-source", "hello-ui", "hello-intercept"]) {
    it(`${name} loads with no unknown permission`, () => {
      const loaded = loadPluginDir(join(__dirname, "../../test-fixtures", name));
      expect(loaded.error).toBeNull();
      expect(loaded.warnings.filter((w) => w.includes("unknown permission"))).toEqual([]);
    });
  }
});

describe("the plugins melo ships", () => {
  const shipped = (id: string) => loadPluginDir(join(__dirname, "..", "..", "..", "plugins", id)).manifest!;
  it("Jellyfin, Plex, OpenSubsonic, ListenBrainz and Last.fm take several instances; SoundCloud one", () => {
    for (const id of ["jellyfin", "plex", "opensubsonic", "listenbrainz", "lastfm"])
      expect(shipped(id).sources?.multiInstance, id).toBe(true);
    expect(shipped("soundcloud").sources?.multiInstance).toBeUndefined();
  });
  it("Last.fm is a scrobbler that tags, asking for its server, API key and shared secret in Add scrobbler", () => {
    const lf = shipped("lastfm");
    expect(lf.sources?.kind).toBe("scrobbler");
    expect(lf.source?.roles).toEqual(["scrobbler", "identifier"]);
    expect(lf.settings.filter((f) => f.connect).map((f) => f.key)).toEqual(["service", "server", "apiKey", "secret"]);
  });
  it("Jellyfin, Plex and Subsonic ask for their server and sign-in in Add source", () => {
    const connect = (id: string) => shipped(id).settings.filter((f) => f.connect).map((f) => f.key);
    expect(connect("jellyfin")).toEqual(["server", "user", "password"]);
    expect(connect("opensubsonic")).toEqual(["server", "user", "password", "apiKey"]);
    expect(connect("plex")).toEqual(["server", "token"]);
  });
  it("Jellyfin, Plex and Subsonic need a server and a user or token", () => {
    const required = (id: string) => Object.fromEntries(shipped(id).settings.filter((f) => f.required).map((f) => [f.key, f.required]));
    expect(required("jellyfin")).toEqual({ server: true, user: true });
    expect(required("opensubsonic")).toEqual({ server: true, user: { unless: "apiKey" } });
    expect(required("plex")).toEqual({ server: true, token: true });
  });
});
