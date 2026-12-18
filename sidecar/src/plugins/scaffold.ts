import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { homedir } from "os";
import { dirname, join, resolve, sep } from "path";
import { fileURLToPath } from "url";
import { KIT_FILES, definitionHosts, definitionMain, idProblem, newId, scaffold, type ScaffoldOptions } from "../../../scripts/plugin-kit/create-melo-plugin/template.mjs";
import { listPlugins, loadFolder, meloFolders, reloadPlugin } from "./manager";
import { validateDefinition } from "./definition/validate";
import { CALL_KINDS } from "./manifest";
import { manifestFilterKeys } from "./search-filters";

function manifestTimeoutsProblem(t: Record<string, unknown>): string {
  for (const [call, ms] of Object.entries(t)) {
    if (!(CALL_KINDS as readonly string[]).includes(call)) return `source.timeouts: unknown call "${call}"`;
    if (typeof ms !== "number" || !Number.isInteger(ms) || ms < 1000 || ms > 60000) return `source.timeouts.${call} must be 1000 to 60000 ms`;
  }
  return "";
}

export function newPluginsFolder(home = homedir()): string { return join(home, "melo-plugins"); }

function kitFiles(): { kit: Record<string, string> } | { error: string } {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const dir of [here, resolve(here, "../../../scripts/plugin-kit/plugin-test/dist"), resolve(here, "../../dist")]) {
    if (!KIT_FILES.every((n) => existsSync(join(dir, n)))) continue;
    try { return { kit: Object.fromEntries(KIT_FILES.map((n) => [n, readFileSync(join(dir, n), "utf8")])) }; }
    catch (e) { return { error: `Could not read melo's test kit: ${(e as Error).message}` }; }
  }
  return { error: "melo's test kit is missing. Reinstall melo." };
}

const inside = (dir: string, root: string) => dir === root || dir.startsWith(root.endsWith(sep) ? root : root + sep);

export function newPlugin(o: ScaffoldOptions, dir: string): { id: string; dir: string; pluginDir: string; loadError?: string } | { error: string } {
  const at = resolve(dir);
  const taken = listPlugins().flatMap((p) => [p.id, (p as { plugin?: string }).plugin ?? p.id]);
  const why = idProblem(String(o.id ?? ""), taken);
  if (why) return { error: why };
  if (meloFolders().some((r) => inside(at, resolve(r)))) return { error: "Pick a folder outside melo's own." };
  if (existsSync(join(at, "plugin", "manifest.json"))) return { error: "That folder holds a plugin already." };
  const read = kitFiles();
  if ("error" in read) return read;
  let files: Record<string, string>;
  try { files = scaffold({ ...o, kit: read.kit }); } catch (e) { return { error: (e as Error).message }; }
  try {
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(dirname(join(at, rel)), { recursive: true });
      writeFileSync(join(at, rel), text);
    }
  } catch (e) { return { error: `Could not write ${at}: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}` }; }
  const pluginDir = join(at, "plugin");
  try { loadFolder(pluginDir); } catch (e) { return { id: String(o.id), dir: at, pluginDir, loadError: (e as Error).message }; }
  return { id: String(o.id), dir: at, pluginDir };
}

export function newPluginIn(o: ScaffoldOptions, parent: string, at = Date.now()) {
  const root = resolve(parent);
  const known = new Set(listPlugins().flatMap((p) => [p.id, (p as { plugin?: string }).plugin ?? p.id]));
  let id: string;
  try { id = newId(o, { at, taken: (x) => known.has(x) || existsSync(join(root, x)) }); }
  catch (e) { return { error: (e as Error).message }; }
  return newPlugin({ ...o, id }, join(root, id));
}

const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const pluginOf = (id: string, dir?: string): { dir: string; definition: string | null } | undefined => {
  const p = listPlugins().find((x) => x.id === id);
  let at = p?.dir;
  if (!at && dir) { try { if (readJson(join(dir, "manifest.json"))?.id === id) at = dir; } catch { } }
  if (!at) return undefined;
  let rel: unknown = p?.definition;
  try { rel = readJson(join(at, "manifest.json"))?.entry?.definition ?? rel; } catch { }
  return { dir: at, definition: typeof rel === "string" && rel ? rel : null };
};

export function definitionOf(id: string, dir?: string): { manifest: unknown; definition: unknown; dir: string } | { error: string } {
  const p = pluginOf(id, dir);
  if (!p?.definition) return { error: "This plugin has no definition." };
  try {
    return { manifest: readJson(join(p.dir, "manifest.json")), definition: readJson(join(p.dir, p.definition)), dir: p.dir };
  } catch (e) { return { error: `Could not read ${p.definition}: ${(e as Error).message}` }; }
}

export function saveDefinition(id: string, def: Record<string, unknown>, dir?: string,
                               timeouts?: Record<string, number>): { plugins: unknown } | { error: string } {
  const p = pluginOf(id, dir);
  if (!p?.definition) return { error: "This plugin has no definition." };
  const at = join(p.dir, "manifest.json");
  let m: any;
  try { m = readJson(at); } catch (e) { return { error: `Could not read manifest.json: ${(e as Error).message}` }; }
  const network: string[] = Array.isArray(m.permissions?.network) ? m.permissions.network : [];
  const added = definitionHosts(def).filter((h) => !network.includes(h));
  const caps: string[] = Array.isArray(m.capabilities) ? m.capabilities : [];
  const events = def.playing !== undefined && !caps.includes("events");
  let next = added.length || events ? { ...m, ...(events ? { capabilities: [...caps, "events"] } : {}),
                                        permissions: { ...m.permissions, network: [...network, ...added] } } : m;
  const timed = timeouts !== undefined && m.source && JSON.stringify(m.source.timeouts ?? {}) !== JSON.stringify(timeouts);
  if (timed) {
    const { timeouts: _t, ...source } = next.source;
    next = { ...next, source: Object.keys(timeouts).length ? { ...source, timeouts } : source };
    const why = manifestTimeoutsProblem(timeouts);
    if (why) return { error: why };
  }
  const why = validateDefinition(def, {
    file: p.definition, network: next.permissions?.network ?? [],
    serverKey: typeof next.permissions?.server === "string" ? next.permissions.server : undefined,
    settingKeys: Array.isArray(next.settings) ? next.settings.map((r: any) => r?.key) : [],
    roles: Array.isArray(next.source?.roles) ? next.source.roles : ["stream", "catalogue"],
    hasCode: typeof next.entry?.sidecar === "string",
    capabilities: Array.isArray(next.capabilities) ? next.capabilities : [], filterKeys: manifestFilterKeys(next),
  });
  if (why) return { error: why };
  try {
    if (next !== m) writeFileSync(at, JSON.stringify(next, null, 2) + "\n");
    writeFileSync(join(p.dir, p.definition), JSON.stringify(def, null, 2) + "\n");
  } catch (e) { return { error: `Could not write ${p.dir}: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}` }; }
  return { plugins: reloadPlugin(id) };
}

export function editCode(id: string, dir?: string): { path: string; plugins: unknown } | { error: string } {
  const p = pluginOf(id, dir);
  if (!p) return { error: "No such plugin." };
  const at = join(p.dir, "manifest.json");
  let m: any;
  try { m = readJson(at); } catch (e) { return { error: `Could not read manifest.json: ${(e as Error).message}` }; }
  const rel = typeof m.entry?.sidecar === "string" ? m.entry.sidecar : "main.js";
  const path = join(p.dir, rel);
  try {
    if (!existsSync(path)) writeFileSync(path, definitionMain(String(m.name ?? id)));
    if (m.entry?.sidecar !== rel) writeFileSync(at, JSON.stringify({ ...m, entry: { ...m.entry, sidecar: rel } }, null, 2) + "\n");
  } catch (e) { return { error: `Could not write ${p.dir}: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}` }; }
  return { path, plugins: reloadPlugin(id) };
}
