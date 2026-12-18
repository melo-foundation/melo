import { chmodSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync } from "fs";
import { join } from "path";
import { dataDir, musicDir } from "./env";
import { mergeLibraryFrom } from "./library";
import { listProfiles, validProfileName } from "./guest-cookies";
import { loadSettings, saveSettings, type SettingsV2 } from "./settings";
import { accountSlot, slotWith } from "./plugins/accounts";
import { BROWSER_ORDER } from "./browsers";
import { adoptPlugins, listPlugins, type InstanceRecord } from "./plugins/manager";
import type { MergeCounts } from "./library-db";

export interface ImportCounts extends MergeCounts {
  profiles: number;
  plugins: number;
  slots: Record<string, string>;
}

function settingsOf(dir: string): Partial<SettingsV2> {
  try {
    const s = JSON.parse(readFileSync(join(dir, "settings.v2.json"), "utf-8"));
    return s && typeof s === "object" && !Array.isArray(s) ? s : {};
  } catch { return {}; }
}

const sameName = (a: string, b: string) => a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase();

export function importProfiles(dir: string): string[] {
  const from = join(dir, "guest-cookies"), to = join(dataDir(), "guest-cookies");
  let names: string[] = [];
  try { names = readdirSync(from).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).filter(validProfileName); }
  catch { return []; }
  const have = listProfiles();
  const added: string[] = [];
  for (const name of names) {
    if (have.some((h) => sameName(h, name)) || sameName(name, "Default")) continue;
    mkdirSync(to, { recursive: true, mode: 0o700 });
    for (const ext of [".json", ".txt"]) {
      const src = join(from, name + ext);
      if (!existsSync(src) || !lstatSync(src).isFile()) continue;
      copyFileSync(src, join(to, name + ext));
      try { chmodSync(join(to, name + ext), 0o600); } catch { }
    }
    have.push(name);
    added.push(name);
  }
  return added;
}

function manifestId(dir: string): string {
  try {
    const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf-8"));
    return typeof m?.id === "string" ? m.id : "";
  } catch { return ""; }
}

function ourPluginIds(): Set<string> {
  const ids = new Set<string>();
  for (const p of listPlugins()) { ids.add(p.id); ids.add(p.plugin); }
  const dir = join(dataDir(), "plugins");
  try {
    for (const e of readdirSync(dir, { withFileTypes: true }))
      if (e.isDirectory()) { ids.add(e.name); const id = manifestId(join(dir, e.name)); if (id) ids.add(id); }
  } catch { }
  return ids;
}

function reslot(values: Record<string, unknown>, id: string, slots: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) {
    const at = k.lastIndexOf("@");
    const to = at > 0 ? slots[`${id}@${k.slice(at + 1)}`] : undefined;
    out[to ? `${k.slice(0, at)}@${to}` : k] = v;
  }
  return out;
}

export function importPlugins(dir: string, theirs: Partial<SettingsV2>, slots: Record<string, string>): string[] {
  const from = join(dir, "plugins"), to = join(dataDir(), "plugins");
  const have = ourPluginIds();
  const added: string[] = [];
  let entries: string[] = [];
  try { entries = readdirSync(from, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort(); }
  catch { }
  for (const name of entries) {
    const id = manifestId(join(from, name));
    if (!id || have.has(id) || existsSync(join(to, name))) continue;
    mkdirSync(to, { recursive: true });
    cpSync(join(from, name), join(to, name), { recursive: true, filter: (p) => !lstatSync(p).isSymbolicLink() });
    const data = join(dir, "plugin-data", id), ourData = join(dataDir(), "plugin-data", id);
    if (existsSync(data) && !existsSync(ourData))
      cpSync(data, ourData, { recursive: true, filter: (p) => !lstatSync(p).isSymbolicLink() });
    have.add(id);
    added.push(id);
  }
  if (!added.length) return added;
  const tp = theirs.plugins ?? { enabled: {} };
  const instances: Record<string, InstanceRecord> = {};
  for (const [k, r] of Object.entries(tp.instances ?? {})) if (added.includes(r?.plugin)) instances[k] = r;
  const ids = new Set([...added, ...Object.keys(instances)]);
  const pick = <T>(m: Record<string, T> | undefined) =>
    Object.fromEntries(Object.entries(m ?? {}).filter(([k]) => ids.has(k))) as Record<string, T>;
  const retired = Object.fromEntries(Object.entries(tp.retired ?? {}).filter(([k]) => added.some((a) => k === a || k.startsWith(`${a}.`))));
  const sources = Object.fromEntries(Object.entries(tp.sources ?? {}).filter(([, p]) => ids.has(p)));
  const settings = Object.fromEntries(Object.entries(pick(tp.settings)).map(([k, v]) => [k, reslot(v ?? {}, k, slots)]));
  const ours = loadSettings().plugins ?? { enabled: {} };
  const records = { enabled: pick(tp.enabled), grants: pick(tp.grants), sources, instances, retired };
  saveSettings({ plugins: {
    ...ours,
    enabled: { ...records.enabled, ...ours.enabled },
    grants: { ...records.grants, ...(ours.grants ?? {}) },
    settings: { ...settings, ...(ours.settings ?? {}) },
    sources: { ...sources, ...(ours.sources ?? {}) },
    instances: { ...instances, ...(ours.instances ?? {}) },
    retired: { ...retired, ...(ours.retired ?? {}) },
  } });
  adoptPlugins(records);
  return added;
}

export function slotMap(theirs: Partial<SettingsV2>, profiles: string[]): Record<string, string> {
  const salt = theirs.accountSalt;
  if (typeof salt !== "string" || !/^[0-9a-f]{64}$/.test(salt)) return {};
  const plugins = new Set<string>(listPlugins().map((p) => p.id));
  const tp = theirs.plugins;
  for (const m of [tp?.enabled, tp?.settings, tp?.grants, tp?.instances]) for (const k of Object.keys(m ?? {})) plugins.add(k);
  const keys = new Set<string>(["none", ...profiles.map((p) => `guest:${p}`), ...BROWSER_ORDER.map((b) => `browser:${b}`)]);
  if (typeof theirs.browser === "string" && theirs.browser) keys.add(`browser:${theirs.browser}`);
  const out: Record<string, string> = {};
  for (const id of plugins) for (const key of keys) {
    const n = theirs.accountEpochs?.[key];
    const epoch = typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : 0;
    const from = slotWith(salt, epoch, id, key), to = accountSlot(id, key);
    if (from !== to) out[`${id}@${from}`] = to;
  }
  return out;
}

const turn = () => new Promise<void>((ok) => setImmediate(ok));

export async function importFromMelo(dir: string, step: (done: number, of: number) => void = () => {}): Promise<ImportCounts> {
  const theirs = settingsOf(dir);
  step(0, 3);
  await turn();
  const lib = mergeLibraryFrom(dir, typeof theirs.downloadPath === "string" && theirs.downloadPath
    ? theirs.downloadPath : join(musicDir(), "melo"));
  step(1, 3);
  await turn();
  const added = importProfiles(dir);
  let profiles: string[] = ["Default"];
  try {
    profiles = [...new Set(["Default", ...readdirSync(join(dir, "guest-cookies")).filter((f) => f.endsWith(".json"))
      .map((f) => f.slice(0, -5)).filter(validProfileName)])];
  } catch { }
  const slots = slotMap(theirs, profiles);
  step(2, 3);
  await turn();
  const plugins = importPlugins(dir, theirs, slots);
  step(3, 3);
  process.stderr.write(`[import] from ${dir}: ${added.length} profiles, ${plugins.length} plugins\n`);
  return { ...lib, profiles: added.length, plugins: plugins.length, slots };
}
