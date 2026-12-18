import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { cpSync, readFileSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { loadPluginDir } from "./manifest";
import { tempDir } from "../test-temp";

const FIX = join(__dirname, "../../test-fixtures/definitions");
let dir: string;
beforeEach(() => { dir = tempDir("melo-defman-"); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const copy = (name: string) => { cpSync(join(FIX, name, "plugin"), dir, { recursive: true }); return dir; };
const manifest = () => JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
const rewrite = (f: (m: any) => void) => { const m = manifest(); f(m); writeFileSync(join(dir, "manifest.json"), JSON.stringify(m)); };
const definition = (f: (d: any) => void) => {
  const d = JSON.parse(readFileSync(join(dir, "source.json"), "utf8"));
  f(d);
  writeFileSync(join(dir, "source.json"), JSON.stringify(d));
};

describe("entry.definition", () => {
  it("loads both worked examples", () => {
    for (const name of ["internet-archive", "navidrome"]) {
      rmSync(dir, { recursive: true, force: true });
      const p = loadPluginDir(copy(name));
      expect(p.error, name).toBeNull();
      expect(p.manifest!.entry).toEqual({ definition: "source.json", sidecar: undefined, qml: undefined });
      expect(p.warnings, name).toEqual(["Sees what you play."]);
    }
  });

  it("refuses a now-playing request without events", () => {
    copy("navidrome");
    definition((d) => { d.playing = { request: { method: "POST", url: "{base}/scrobble", query: { id: "{song.title}" } } }; });
    expect(loadPluginDir(dir).error).toBe('source.json: playing: needs "events" in the manifest\'s capabilities');
    rewrite((m) => { m.capabilities = ["source", "events"]; });
    expect(loadPluginDir(dir).error).toBeNull();
  });

  it("names a fault in the definition with its place", () => {
    copy("navidrome");
    definition((d) => { d.search.request.url = "{base}/search3?q={qeury}"; });
    expect(loadPluginDir(dir).error).toBe("source.json: search.request.url: unknown placeholder {qeury}");
  });

  it("refuses a definition that is missing, not JSON, too big, or outside the folder", () => {
    copy("internet-archive");
    rewrite((m) => { m.entry.definition = "nope.json"; });
    expect(loadPluginDir(dir).error).toBe("entry.definition file not found: nope.json");
    rewrite((m) => { m.entry.definition = "../x.json"; });
    expect(loadPluginDir(dir).error).toMatch(/^entry.definition escapes the plugin directory/);
    rewrite((m) => { m.entry.definition = "source.json"; });
    writeFileSync(join(dir, "source.json"), "{ nope");
    expect(loadPluginDir(dir).error).toMatch(/^source.json parse error/);
    writeFileSync(join(dir, "source.json"), JSON.stringify({ format: 1, pad: "x".repeat(300 * 1024) }));
    expect(loadPluginDir(dir).error).toBe("source.json is over 256 KB");
  });

  it("checks literal hosts against the manifest's network list", () => {
    copy("internet-archive");
    rewrite((m) => { m.permissions.network = ["example.org"]; });
    expect(loadPluginDir(dir).error).toBe("source.json: search.request.url: archive.org is not in permissions.network");
  });

  it("needs a block for each declared role, unless entry.sidecar covers it", () => {
    copy("internet-archive");
    rewrite((m) => { m.source.roles = ["catalogue", "stream", "recommender"]; });
    expect(loadPluginDir(dir).error).toBe("source.json: a recommender source needs related");
    writeFileSync(join(dir, "main.js"), "export default function activate() {}");
    rewrite((m) => { m.entry.sidecar = "main.js"; });
    expect(loadPluginDir(dir).error).toBeNull();
  });

  it("needs the source capability", () => {
    copy("internet-archive");
    rewrite((m) => { m.capabilities = []; delete m.source; });
    expect(loadPluginDir(dir).error).toBe('entry.definition needs "source" in capabilities');
  });

  it("a source plugin needs code or a definition", () => {
    copy("internet-archive");
    rewrite((m) => { delete m.entry.definition; m.entry.qml = "x.qml"; });
    writeFileSync(join(dir, "x.qml"), "import QtQuick\nItem {}\n");
    expect(loadPluginDir(dir).error).toMatch(/entry.qml requires a ui block|a source plugin needs entry.sidecar or entry.definition/);
    rewrite((m) => { m.entry = {}; });
    expect(loadPluginDir(dir).error).toBe("entry needs at least one of: sidecar, qml, definition");
  });
});
