import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fc from "fast-check";
import { writeFileSync, mkdirSync, rmSync, readFileSync } from "fs";
import { join, resolve, sep } from "path";
import { loadPluginDir } from "./manifest";
import { INTERCEPT_ACTIONS } from "./permissions";
import { tempDir } from "../test-temp";

const RUNS = Number(process.env.FC_RUNS ?? 300);

let root: string, dir: string;
const base = JSON.parse(readFileSync(join(__dirname, "..", "..", "..", "tests", "fixtures", "skin-plugin", "manifest.json"), "utf8"));
beforeAll(() => {
  root = tempDir("melo-plugfuzz-");
  dir = join(root, "plugin");
  mkdirSync(join(dir, "ui"), { recursive: true });
  for (const f of ["ui/window.qml", "ui/icon.png", "ui/Vis.qml", "ui/fill.qsb", "main.js"]) writeFileSync(join(dir, f), "");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

export const hostile = fc.constantFrom<unknown>(
  { toString: 1 }, { toString: {}, valueOf: 1 }, { valueOf: [] , toString: null }, null, [], [[]], {},
  "__proto__", "constructor", "../..", "/etc/passwd", "..\\..", "ui/../../x", "", " ", "a".repeat(300),
  "url", "source", "http://192.168.1.50:8096", "file:///etc/passwd", "javascript:alert(1)", "http://user:pass@host/",
  0, -1, 1.5, 2147483647, 2147483648, 1e300, -0, 16384, 16385, true, false);
export const anyValue = fc.oneof(fc.jsonValue({ maxDepth: 3 }), hostile, hostile);

type Path = (string | number)[];
const PATHS: Path[] = [
  ["id"], ["name"], ["version"], ["apiVersion"], ["entry"], ["entry", "qml"], ["entry", "sidecar"],
  ["capabilities"], ["capabilities", 0], ["author"], ["description"],
  ["ui"], ["ui", "windows"], ["ui", "windows", 0], ["ui", "windows", 0, "id"], ["ui", "windows", 0, "qml"],
  ["ui", "windows", 0, "width"], ["ui", "windows", 0, "height"], ["ui", "windows", 1, "snapTo"],
  ["ui", "windows", 0, "shade"], ["ui", "windows", 0, "shade", "height"], ["ui", "windows", 2, "resize"],
  ["ui", "windows", 2, "resize", "axes"], ["ui", "windows", 2, "resize", "stepH"],
  ["ui", "windows", 2, "resize", "minWidth"], ["ui", "windows", 0, "backing"], ["ui", "windows", 0, "primary"],
  ["ui", "buttons"], ["ui", "buttons", 0], ["ui", "buttons", 0, "id"], ["ui", "buttons", 0, "bar"],
  ["ui", "buttons", 0, "command"], ["ui", "buttons", 0, "label"], ["ui", "buttons", 0, "icon"],
  ["ui", "slots"], ["ui", "slots", "visualizer"], ["ui", "fills"], ["ui", "fills", 0],
  ["ui", "snap"], ["ui", "snap", "distance"],
  ["settings"], ["settings", 0], ["settings", 0, "key"], ["settings", 0, "type"], ["settings", 0, "label"],
  ["settings", 0, "default"], ["settings", 0, "dir"], ["settings", 0, "extensions"], ["settings", 2, "options"], ["settings", 2, "options", 0],
  ["settings", 1, "from"], ["settings", 4, "placeholder"], ["settings", 4, "type"], ["settings", 4, "default"],
  ["source"], ["source", "download"], ["source", "video"],
  ["permissions"], ["permissions", "intercept"], ["permissions", "intercept", 0], ["permissions", "network"],
  ["permissions", "network", 0], ["permissions", "browserStorage"], ["permissions", "rawNetwork"],
  ["commands"], ["commands", 0], ["commands", 0, "id"], ["commands", 0, "label"], ["commands", 0, "default"],
  ["minMelo"], ["homepage"], ["license"], ["icon"], ["sources"], ["sources", "kind"], ["settings", 0, "connect"],
];

function setAt(obj: any, path: Path, value: unknown): any {
  const out = structuredClone(obj);
  let cur = out;
  for (let i = 0; i < path.length - 1; i++) {
    const k = path[i];
    if (cur[k] === null || typeof cur[k] !== "object") cur[k] = typeof path[i + 1] === "number" ? [] : {};
    cur = cur[k];
  }
  cur[path[path.length - 1]] = value;
  return out;
}

const mutated = fc.oneof(
  { weight: 1, arbitrary: anyValue },
  { weight: 6, arbitrary: fc.array(fc.tuple(fc.constantFrom(...PATHS), anyValue), { minLength: 1, maxLength: 4 })
      .map((ms) => ms.reduce((m, [p, v]) => setAt(m, p, v), base)) },
);

const inside = (rel: string) => {
  const abs = resolve(join(dir, rel));
  return abs === resolve(dir) || abs.startsWith(resolve(dir) + sep);
};
const MAX_EDGE = 16384;
const edge = (n: unknown, min = 1) => typeof n === "number" && Number.isInteger(n) && n >= min && n <= MAX_EDGE;

describe("plugin manifest, any input", () => {
  it("loads or refuses, never throws, and what loads is within the shell's limits", () => {
    fc.assert(fc.property(mutated, (m) => {
      writeFileSync(join(dir, "manifest.json"), JSON.stringify(m) ?? "null");
      const p = loadPluginDir(dir);
      expect(typeof (p.error ?? "")).toBe("string");
      if (p.error !== null) return;
      const man = p.manifest!;
      for (const w of man.ui?.windows ?? []) {
        expect(inside(w.qml)).toBe(true);
        expect(edge(w.width) && edge(w.height)).toBe(true);
        if (w.shade) expect(edge(w.shade.height)).toBe(true);
        for (const k of ["stepH", "stepW", "minHeight", "minWidth"] as const)
          if (w.resize?.[k] !== undefined) expect(edge(w.resize[k])).toBe(true);
      }
      for (const b of man.ui?.buttons ?? []) expect(inside(b.icon)).toBe(true);
      for (const rel of Object.values(man.ui?.slots ?? {})) expect(inside(rel as string)).toBe(true);
      for (const a of man.permissions?.intercept ?? []) expect(INTERCEPT_ACTIONS).toContain(a);
      for (const s of man.settings)
        if (s.type === "file") expect(s.dir!.split(/[\\/]/)).not.toContain("..");
      for (const s of man.settings)
        if (s.type === "url" && s.default !== undefined && s.default !== "") {
          const u = new URL(String(s.default));
          expect(["http:", "https:"]).toContain(u.protocol);
          expect(u.username).toBe("");
          expect(u.password).toBe("");
        }
      if (man.source !== undefined) {
        expect(man.capabilities).toContain("source");
        if (man.source.download !== undefined) expect(typeof man.source.download).toBe("boolean");
        if (man.source.video !== undefined) expect(typeof man.source.video).toBe("boolean");
      }
      for (const s of man.settings) expect(typeof s.label).toBe("string");
      if (man.homepage !== undefined) expect(new URL(man.homepage).protocol).toBe("https:");
      if (man.icon !== undefined) expect(inside(man.icon)).toBe(true);
      if (man.author !== undefined) expect(typeof man.author).toBe("string");
    }), { numRuns: RUNS });
  }, 600_000);
});
