import { readFileSync } from "fs";
import { join } from "path";
import { MAX_DEFINITION, validateDefinition } from "./validate";
import { definitionRuntime, type Runtime } from "./roles";
import { checkPath } from "./path";
import type { CoreEnv, SettingRow } from "./core";
import { tryDefinition, type Kept, type TryAnswer, type TryAsk } from "./trial";
import { manifestFilterKeys } from "../search-filters";

const kept = new Map<string, Kept>();

export interface HostOptions {
  dir: string;
  manifest: any;
  fetch: typeof fetch;
  settings: CoreEnv["settings"];
  storage: CoreEnv["storage"];
  browser?: CoreEnv["browser"];
}

const markup = () => import("./markup");

export async function loadDefinition(o: HostOptions): Promise<Runtime> {
  const m = o.manifest ?? {};
  const rel = String(m.entry?.definition ?? "");
  const text = readFileSync(join(o.dir, rel), "utf8");
  if (Buffer.byteLength(text) > MAX_DEFINITION) throw new Error(`${rel} is over ${MAX_DEFINITION / 1024} KB`);
  const def = JSON.parse(text);
  const rows: SettingRow[] = Array.isArray(m.settings) ? m.settings.filter((r: any) => r && typeof r.key === "string") : [];
  const html = /"answer"\s*:\s*"html"/.test(text) ? (await markup()).readers.html : null;
  const why = validateDefinition(def, {
    file: rel, network: Array.isArray(m.permissions?.network) ? m.permissions.network : [],
    serverKey: typeof m.permissions?.server === "string" ? m.permissions.server : undefined,
    browserStorage: Array.isArray(m.permissions?.browserStorage) ? m.permissions.browserStorage : [],
    settingKeys: rows.map((r) => r.key), roles: Array.isArray(m.source?.roles) ? m.source.roles : ["stream", "catalogue"],
    hasCode: typeof m.entry?.sidecar === "string",
    capabilities: Array.isArray(m.capabilities) ? m.capabilities : [], filterKeys: manifestFilterKeys(m),
    ...(html ? { htmlCheck: (p: string) => checkPath(html, p) } : {}),
  });
  if (why) throw new Error(why);
  return definitionRuntime(def, {
    id: String(m.id ?? ""), name: String(m.name ?? m.id ?? ""), fetch: o.fetch, settings: o.settings, rows,
    serverKey: typeof m.permissions?.server === "string" ? m.permissions.server : undefined,
    network: Array.isArray(m.permissions?.network) ? m.permissions.network.map(String) : [],
    storage: o.storage, markup, ...(o.browser ? { browser: o.browser } : {}),
  });
}

export async function tryDraft(def: unknown, ask: TryAsk, o: Omit<HostOptions, "dir">): Promise<TryAnswer> {
  const m = o.manifest ?? {};
  const rows: SettingRow[] = Array.isArray(m.settings) ? m.settings.filter((r: any) => r && typeof r.key === "string") : [];
  const html = /"answer"\s*:\s*"html"/.test(JSON.stringify(def ?? {})) ? (await markup()).readers.html : null;
  return tryDefinition(def, ask, {
    id: String(m.id ?? ""), name: String(m.name ?? m.id ?? ""), fetch: o.fetch, settings: o.settings, rows,
    serverKey: typeof m.permissions?.server === "string" ? m.permissions.server : undefined,
    network: Array.isArray(m.permissions?.network) ? m.permissions.network.map(String) : [],
    storage: o.storage, markup, manifest: m, kept, ...(o.browser ? { browser: o.browser } : {}),
    ...(html ? { htmlCheck: (p: string) => checkPath(html, p) } : {}),
  });
}

export { probeServer } from "./probe";
