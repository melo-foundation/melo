import { spawn, type ChildProcess } from "child_process";
import { createHash, randomBytes } from "crypto";
import { readdirSync, mkdirSync, readFileSync, lstatSync, realpathSync, chmodSync, rmSync } from "fs";
import { join, dirname, resolve, sep, basename } from "path";
import { createInterface } from "readline";
import { loadPluginDir, linkError, compareVersions, DEFAULT_ROLES, CALL_TIMEOUT_MS, type CallKind, type LoadedPlugin, type PluginManifest, type ScrobblerLimits } from "./manifest";
import type { UiBlock, SettingsField } from "./ui-manifest";
import { EMPTY_GRANTS, INTERCEPT_ACTIONS, fsAllowGlob, registrableDomain, storageSiteOf, rolesNeedScrobbling, seesWhatYouPlay, permissionWarnings,
         type PluginGrants, type PluginPermissions, type SourceRole, type ConsentSet } from "./permissions";
import type { CommandDecl } from "./commands";
import { log } from "../rpc";
import { serveChannel, isCloudMetadataAddress, isPrivateAddress, type ChannelHandle } from "./net-proxy";
import { serverReach, urlOnServer, networkHostAllowed, type ServerReach } from "./hosts";
import { isIP } from "net";
import { lookup as dnsLookup } from "dns/promises";
import { boxedCommand, pruneBoxes } from "./box-win";
import { publicUrl, publicHost, secretLink } from "../songs/urls";
import { normalizeDescription, normalizeQuality, listedQuality, normalizeIdentity, MAX_ROWS, MAX_URL,
         type SongDescription, type Identity, type SourceQualities, creditsOf, ownersOf, type Credit } from "../songs/model";
import type { Found } from "../songs/identity";
import { fileURLToPath } from "url";
import { filtersFor, shownFilters, type SearchFilters } from "./search-filters";
import type { Transcode } from "../decodable";

const INTERCEPT_SET = new Set<string>(INTERCEPT_ACTIONS);

export interface SourceInfo {
  id: string;
  name: string;
  download: boolean;
  video: boolean;
  roles: SourceRole[];
  home?: true;
  search?: Omit<SearchFilters, "send">;
}

export interface BuiltinSource {
  id: string; name: string; kind: string; roles: SourceRole[];
  settings: SettingsField[];
  check?: (s: Record<string, unknown>, account?: string) => Promise<{ ok: true; account?: string }>;
  search?: (query: string, s: Record<string, unknown>, o: { continuation?: string; filters?: Record<string, string> }) => Promise<unknown>;
  searchFilters?: SearchFilters;
  resolveStream?: (trackId: string, s: Record<string, unknown>) => Promise<unknown>;
  roots?: (s: Record<string, unknown>) => string[];
  pictures?: (s: Record<string, unknown>) => string[];
  origins?: (s: Record<string, unknown>) => string[];
  start?: (s: Record<string, unknown> | null) => void;
  list?: (s: Record<string, unknown>, o: { continuation?: string }) => Promise<unknown>;
  browse?: (s: Record<string, unknown>, o: BrowseAsk) => Promise<unknown>;
  locality?: "here" | "maybe";
  download?: boolean;
}

export class PluginUnavailableError extends Error {
  readonly code = -32050;
  readonly reason: "disabled" | "crashed" | "error" | "starting" | "missing";
  constructor(message: string, reason: "disabled" | "crashed" | "error" | "starting" | "missing") {
    super(message);
    this.name = "PluginUnavailableError";
    this.reason = reason;
  }
}

export class PluginCallError extends Error {
  constructor(message: string, readonly code: number, readonly plugin = "", readonly setting?: string) {
    super(message);
    this.name = "PluginCallError";
  }
}

export function settingOf(e: unknown): string | undefined {
  const s = e && typeof e === "object" ? (e as { setting?: unknown }).setting : undefined;
  return typeof s === "string" && /^[A-Za-z0-9_.-]{1,100}$/.test(s) ? s : undefined;
}

interface Runtime {
  loaded: LoadedPlugin;
  enabled: boolean;
  grants: PluginGrants;
  state: "running" | "stopped" | "crashed" | "error";
  error: string | null;
  proc: ChildProcess | null;
  sources: SourceInfo[];
  lastSources: SourceInfo[];
  events: string[];
  restarts: number[];
  nextId: number;
  pending: Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout; method?: string }>;
  hangs?: number[];
  early?: string[];
  up?: boolean;
  startFails?: number;
  dozing?: boolean;
  wakeAfter?: number;
  wakers?: ((ok: boolean) => void)[];
  probing?: boolean;
  storageRead: Record<string, number>;
  settingsOpen: boolean;
  settingsStale: boolean;
  closeChannel?: ChannelHandle;
  held?: boolean;
  signers?: Set<string>;
  likers?: Set<string>;
  checkers?: Set<string>;
  playlisters?: Set<string>;
  browsers?: Set<string>;
  librarians?: Set<string>;
  homers?: Set<string>;
  artistPages?: Set<string>;
  albumPages?: Set<string>;
  updatedFromOn?: boolean;
  local?: BuiltinSource;
  devFolder?: boolean;
  plugin?: string;
  suffix?: string;
  registeredAs?: string;
  registeredName?: string;
  removed?: boolean;
}

export interface InstanceRecord { plugin: string; name?: string; title?: string; server?: string; account?: string }

export interface PictureServer { sourceId: string; host: string; port: number }
let plugins = new Map<string, Runtime>();
export type ProfileSettings = { accounts: Record<string, Record<string, unknown>>; blank: Record<string, unknown> };
let cfg: { devFolders?: string[]; saveDevFolders?: (dirs: string[]) => void; builtins?: BuiltinSource[]; pluginsDir: string; bundledDir?: string; pluginDataRoot: string; hostPath: string; box: string | null; appVersion?: string;
           grants: Record<string, PluginGrants>; onChanged: () => void;
           enabled: Record<string, boolean>;
           settingsFor?: (id: string, schema: SettingsField[]) => Record<string, unknown>;
           profileSettingsFor?: (id: string, schema: SettingsField[]) => ProfileSettings;
           setSettingFor?: (id: string, schema: SettingsField[], key: string, value: unknown, slot?: string) => Record<string, unknown>;
           clearSettingFor?: (id: string, key: string) => void;
           onSettingsChanged?: (id: string) => void;
           onPictureServers?: (servers: PictureServer[]) => void;
           onApprove?: (id: string, url: string) => void;
           secretsPending?: (settings: SettingsField[]) => boolean;
           readBrowserStorage?: (origin: string, key: string) => Promise<string | null>;
           readBrowserStorageAll?: (origin: string, key: string) => Promise<string[]>;
           readBrowserCookie?: (origin: string, name: string) => Promise<string | null>;
           sources?: Record<string, string>;
           saveSources?: (sources: Record<string, string>) => void;
           instances: Record<string, InstanceRecord>;
           retired: Record<string, string>;
           saveInstances?: (instances: Record<string, InstanceRecord>, retired: Record<string, string>) => void } | null = null;

function privateData(dataDir: string): void {
  if (process.platform === "win32") return;
  try {
    chmodSync(dataDir, 0o700);
    const storage = join(dataDir, "storage.json");
    if (lstatSync(storage, { throwIfNoEntry: false })?.isFile()) chmodSync(storage, 0o600);
  } catch (e) {
    log(`[plugins] ${basename(dataDir)}: data folder not made private: ${(e as Error).message}`);
  }
}

function dropChannel(rt: Runtime): void {
  rt.closeChannel?.();
  rt.closeChannel = undefined;
}

export const BOX_UNAVAILABLE = 111;
export const BOX_ERROR = "Plugin sandbox unavailable";
export const BOX_MISSING = "Plugin sandbox missing";
export const HOST_FAILED = "host: ";
const EARLY_MAX = 200;

export function startError(lines: string[]): string {
  const ls = lines.map((l) => l.trim()).filter(Boolean);
  const thrown = ls.find((l) => /^[A-Za-z]*Error( \[[A-Z_]+\])?: /.test(l));
  const said = thrown ?? ls.filter((l) => !/^at |^\^+$|^node:[\w:]+$|^Node\.js v|^[{}]$|^\w+: .*,$/.test(l)).join(" ");
  return said.length > 300 ? said.slice(0, 299) + "\u2026" : said;
}

export interface PluginInfo {
  id: string; name: string; version: string; description?: string; author?: string;
  capabilities: string[]; permissions: PluginPermissions;
  warnings: string[]; enabled: boolean;
  grants: PluginGrants;
  state: Runtime["state"]; error: string | null;
  sources: SourceInfo[];
  sourceRoles: SourceRole[];
  listsQuality: boolean;
  storageRead: Record<string, number>;
  ui: UiBlock | null;
  settings: SettingsField[];
  commands: CommandDecl[];
  dir: string;
  bundled: boolean;
  entryQml: string | null;
  definition: string | null;
  backup: boolean;
  icon?: string; homepage?: string; license?: string;
  kind?: string;
  connect: string[];
  checks: boolean;
  browses: boolean;
  libraries: boolean;
  builtin: boolean;
  devFolder: boolean;
  held: boolean;
  plugin: string;
  multiInstance: boolean;
  instanceName: string;
  pluginName: string;
}

function sanitizeGrants(g: unknown, loaded: LoadedPlugin): PluginGrants {
  const r = g && typeof g === "object" && !Array.isArray(g) ? g as Record<string, unknown> : {};
  const capUi = loaded.manifest?.capabilities.includes("ui") === true;
  const declaredRn = loaded.manifest?.permissions?.rawNetwork === true;
  const declaredIc = new Set(loaded.manifest?.permissions?.intercept ?? []);
  const intercept = Array.isArray(r.intercept) ? r.intercept : [];
  const declaredSites = new Set(loaded.manifest?.permissions?.browserStorage ?? []);
  const consented = consentSetFrom(r.consented);
  const keepSites = (xs: unknown): string[] =>
    (Array.isArray(xs) ? xs : []).filter((s): s is string => typeof s === "string" && declaredSites.has(s));
  return {
    ui: capUi && r.ui === true,
    rawNetwork: declaredRn && r.rawNetwork === true,
    intercept: intercept.filter((a) => INTERCEPT_SET.has(a) && declaredIc.has(a)),
    browserStorage: keepSites(r.browserStorage),
    storageSeen: [...new Set([...keepSites(r.storageSeen), ...keepSites(r.browserStorage)])],
    scrobbling: loaded.manifest?.permissions?.scrobbling === true && r.scrobbling === true,
    ...(r.source === false && bothRoles(loaded) ? { source: false as const } : {}),
    ...(typeof r.consent === "string" ? { consent: r.consent } : {}),
    ...(consented ? { consented } : {}),
    ...(typeof r.server === "string" ? { server: r.server } : {}),
  };
}

const BUNDLED_DIR = "melo";

export function consentSetOf(loaded: LoadedPlugin): ConsentSet {
  const m = loaded.manifest, p = m?.permissions ?? {};
  const sorted = (xs?: readonly string[]) => [...(xs ?? [])].map(String).sort();
  return {
    dir: loaded.bundled ? BUNDLED_DIR : resolve(loaded.dir), ui: m?.capabilities.includes("ui") === true,
    network: sorted(p.network), rawNetwork: p.rawNetwork === true,
    intercept: sorted(p.intercept), browserStorage: sorted(p.browserStorage),
    ...(p.scrobbling === true ? { scrobbling: true as const } : {}),
    ...(p.server !== undefined ? { server: p.server } : {}),
    ...(seesWhatYouPlay(m?.capabilities ?? [], m?.source?.roles) ? { sees: true as const } : {}),
  };
}

function hashOf(set: ConsentSet): string {
  return createHash("sha256").update(JSON.stringify({
    dir: set.dir, ui: set.ui, network: set.network, rawNetwork: set.rawNetwork,
    intercept: set.intercept, browserStorage: set.browserStorage,
    ...(set.scrobbling === true ? { scrobbling: true } : {}),
    ...(set.server !== undefined ? { server: set.server } : {}),
    ...(set.sees === true ? { sees: true } : {}),
  })).digest("hex");
}

export function consentOf(loaded: LoadedPlugin): string {
  return hashOf(consentSetOf(loaded));
}

function consentSetFrom(raw: unknown): ConsentSet | undefined {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
  const strs = (v: unknown): string[] | null =>
    Array.isArray(v) && v.every((x) => typeof x === "string") ? v as string[] : null;
  if (!r || typeof r.dir !== "string" || typeof r.ui !== "boolean" || typeof r.rawNetwork !== "boolean") return undefined;
  const network = strs(r.network), intercept = strs(r.intercept), browserStorage = strs(r.browserStorage);
  if (!network || !intercept || !browserStorage) return undefined;
  if (r.scrobbling !== undefined && r.scrobbling !== true) return undefined;
  if (r.server !== undefined && typeof r.server !== "string") return undefined;
  if (r.sees !== undefined && r.sees !== true) return undefined;
  return { dir: r.dir, ui: r.ui, network, rawNetwork: r.rawNetwork, intercept, browserStorage,
           ...(r.scrobbling === true ? { scrobbling: true as const } : {}),
           ...(typeof r.server === "string" ? { server: r.server } : {}),
           ...(r.sees === true ? { sees: true as const } : {}) };
}

function narrower(now: ConsentSet, agreed: ConsentSet): boolean {
  const sub = (a: string[], b: string[]) => a.every((x) => b.includes(x));
  return now.dir === agreed.dir && now.server === agreed.server
    && (!now.ui || agreed.ui) && (!now.rawNetwork || agreed.rawNetwork) && (!now.scrobbling || agreed.scrobbling === true)
    && (!now.sees || agreed.sees === true)
    && sub(now.network, agreed.network) && sub(now.intercept, agreed.intercept) && sub(now.browserStorage, agreed.browserStorage);
}

function consentHolds(grants: PluginGrants, loaded: LoadedPlugin): boolean {
  if (loaded.bundled) return true;
  const had = grants.consent;
  if (had === undefined) return true;
  const now = consentSetOf(loaded);
  if (had === hashOf(now)) return true;
  const agreed = grants.consented;
  if (agreed) return hashOf(agreed) === had && narrower(now, agreed);
  const { sees: _sees, ...legacy } = now;
  return hashOf({ ...legacy, scrobbling: true }) === had;
}

export const CHANGED_WARNING = "Its folder or permissions changed since you turned it on.";

function grantOnEnable(id: string, rt: Runtime, turnedOn = false): void {
  const m = rt.loaded.manifest;
  if (!m) return;
  const consented = consentSetOf(rt.loaded);
  const patch: Partial<PluginGrants> = { consent: hashOf(consented), consented };
  const serverKey = m.permissions?.server;
  if (serverKey !== undefined && rt.grants.server !== serverKey && cfg?.clearSettingFor) {
    cfg.clearSettingFor(id, serverKey);
    cfg.onSettingsChanged?.(id);
  }
  if (m.capabilities.includes("ui")) patch.ui = true;
  if (m.permissions?.rawNetwork) patch.rawNetwork = true;
  if (m.permissions?.browserStorage?.length) patch.browserStorage = m.permissions.browserStorage;
  if (turnedOn && m.permissions?.scrobbling === true && !bothRoles(rt.loaded)) patch.scrobbling = true;
  const { server: _was, ...kept } = rt.grants;
  rt.grants = sanitizeGrants({ ...kept, ...patch, ...(serverKey !== undefined ? { server: serverKey } : {}) }, rt.loaded);
  if (cfg) cfg.grants[id] = rt.grants;
  for (const [k, r] of [...plugins].filter(([k, r]) => k !== id && pluginIdOf(k, r) === pluginIdOf(id, rt))) {
    r.grants = sanitizeGrants({ ...r.grants, ...consentFrom(rt.grants) }, r.loaded);
    if (cfg) cfg.grants[k] = r.grants;
  }
}

function startEnabled(id: string, rt: Runtime): void {
  if (!consentHolds(rt.grants, rt.loaded)) {
    rt.enabled = false;
    rt.state = "stopped";
    rt.grants = sanitizeGrants({ intercept: rt.grants.intercept, consent: rt.grants.consent,
                                 consented: rt.grants.consented, server: rt.grants.server }, rt.loaded);
    rt.loaded = { ...rt.loaded, warnings: [CHANGED_WARNING, ...rt.loaded.warnings] };
    log(`[plugins] ${id} turned off: its folder or permissions changed`);
    return;
  }
  grantOnEnable(id, rt);
  spawnPlugin(id);
}

function claimedId(dir: string, name: string): string {
  try {
    const f = join(dir, "manifest.json");
    if (!lstatSync(f).isFile()) return name;
    const id = JSON.parse(readFileSync(f, "utf8"))?.id;
    return typeof id === "string" && id ? id : name;
  } catch { return name; }
}

function duplicateIds(root: string, names: string[]): Map<string, string[]> {
  const byId = new Map<string, string[]>();
  for (const name of names) {
    const id = claimedId(join(root, name), name);
    byId.set(id, [...(byId.get(id) ?? []), name]);
  }
  return new Map([...byId].filter(([, dirs]) => dirs.length > 1));
}

function duplicateRow(dir: string, id: string, dirs: string[]): Runtime {
  return {
    loaded: { dir, manifest: null, warnings: [], error: null },
    enabled: false, grants: EMPTY_GRANTS, state: "error",
    error: `duplicate plugin id "${id}": also in ${dirs.filter((d) => d !== basename(dir)).join(", ")}; keep one folder`,
    proc: null, sources: [], lastSources: [], events: [], restarts: [], nextId: 1, pending: new Map(), storageRead: {},
    settingsOpen: false, settingsStale: false,
  };
}

const RETIRED: Record<string, string> = {
  "discord-presence": "built into melo, Settings → General → Discord Rich Presence",
};
const retiredLogged = new Set<string>();
function retired(dir: string, name: string): boolean {
  let id = "";
  try {
    const m = JSON.parse(readFileSync(join(dir, name, "manifest.json"), "utf8"));
    if (typeof m?.id === "string") id = m.id;
  } catch { return false; }
  if (!Object.hasOwn(RETIRED, id)) return false;
  if (!retiredLogged.has(name)) { retiredLogged.add(name); log(`[plugins] ${id} not loaded: ${RETIRED[id]}`); }
  return true;
}

function scanBundled(dir: string | undefined): Map<string, LoadedPlugin> {
  const out = new Map<string, LoadedPlugin>();
  if (!dir) return out;
  let names: string[] = [];
  try { names = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort(); } catch {}
  for (const name of names) {
    const read = loadLogged(join(dir, name));
    const m = read.manifest, agree = m ? new Set(permissionWarnings({
      capabilities: m.capabilities, permissions: m.permissions ?? {}, roles: m.source?.roles })) : new Set<string>();
    const loaded: LoadedPlugin = { ...read, warnings: read.warnings.filter((w) => !agree.has(w)), bundled: true };
    out.set(loaded.manifest?.id ?? name, loaded);
  }
  return out;
}

function bothRoles(loaded: LoadedPlugin): boolean {
  const roles = loaded.manifest?.source?.roles ?? [];
  return roles.includes("scrobbler") && roles.some((r) => r !== "scrobbler");
}

function scrobblerOnly(loaded: LoadedPlugin): boolean {
  return (loaded.manifest?.source?.roles ?? []).includes("scrobbler");
}

const shadowedLogged = new Set<string>();
function shadowed(dir: string, name: string, bundled: ReadonlySet<string>): boolean {
  const id = claimedId(join(dir, name), name);
  if (!bundled.has(id)) return false;
  if (!shadowedLogged.has(name)) { shadowedLogged.add(name); log(`[plugins] ${name} not loaded: melo ships ${id}`); }
  return true;
}

function bundledIds(): Set<string> {
  return new Set([...plugins].filter(([, rt]) => rt.loaded.bundled).map(([id]) => id));
}

const pluginIdOf = (id: string, rt: Runtime): string => rt.plugin ?? id;
const multiInstance = (rt: Runtime): boolean => rt.loaded.manifest?.sources?.multiInstance === true;

function instancesOf(pluginId: string): Array<[string, Runtime]> {
  return [...plugins].filter(([id, rt]) => pluginIdOf(id, rt) === pluginId && !rt.removed);
}

function newRuntime(loaded: LoadedPlugin, enabled: boolean, grants: unknown, extra: Partial<Runtime> = {}): Runtime {
  return {
    loaded, enabled, grants: sanitizeGrants(grants, loaded),
    state: loaded.error ? "error" : "stopped", error: loaded.error,
    proc: null, sources: [], lastSources: [], events: [], restarts: [], nextId: 1, pending: new Map(), storageRead: {},
    settingsOpen: false, settingsStale: false, ...extra,
  };
}

function consentFrom(grants: PluginGrants): Partial<PluginGrants> {
  return { ...(grants.consent !== undefined ? { consent: grants.consent } : {}),
           ...(grants.consented ? { consented: grants.consented } : {}),
           ...(grants.server !== undefined ? { server: grants.server } : {}) };
}

function addInstances(pluginId: string, first: Runtime): void {
  if (!cfg) return;
  first.plugin = pluginId;
  if (!multiInstance(first)) return;
  for (const [id, rec] of Object.entries(cfg.instances)) {
    if (rec?.plugin !== pluginId || id === pluginId || plugins.has(id) || !id.startsWith(`${pluginId}.`)) continue;
    const rt = newRuntime(first.loaded, cfg.enabled[id] === true, cfg.grants[id] ?? consentFrom(first.grants),
                          { plugin: pluginId, suffix: id.slice(pluginId.length + 1), devFolder: first.devFolder });
    plugins.set(id, rt);
    if (rt.enabled && !rt.loaded.error) startEnabled(id, rt);
  }
  if (Object.hasOwn(cfg.retired, pluginId) && instancesOf(pluginId).length > 1) {
    first.removed = true;
    first.enabled = false;
    stopRuntime(first, "instance removed");
  }
  if (instancesOf(pluginId).length > 1) renameInstances(pluginId);
}

function ownSourceId(rt: Runtime, registered: string): string {
  return rt.suffix ? `${registered}.${rt.suffix}` : registered;
}

function serverHost(id: string, rt: Runtime): string {
  const key = rt.loaded.manifest?.permissions?.server;
  if (!key) return "";
  try { return new URL(String(settingsOf(id, rt)[key] ?? "")).host; } catch { return ""; }
}

export function instanceName(id: string, auto = false): string {
  const rt = plugins.get(id);
  if (!rt) return id;
  const base = rt.registeredName ?? rt.loaded.manifest?.name ?? id;
  if (!multiInstance(rt)) return base;
  const pid = pluginIdOf(id, rt), all = instancesOf(pid), rec = cfg?.instances[id];
  const given = auto ? undefined : rec;
  if (given?.title) return given.title;
  if (all.length <= 1 && !given?.name) return base;
  const label = given?.name || [rec?.server, serverHost(id, rt), rec?.account].find((x) => x && x !== base)
    || String(all.findIndex(([k]) => k === id) + 1);
  return `${base} · ${label}`;
}

function refreshNames(pluginId: string): boolean {
  let changed = false;
  for (const [id, rt] of instancesOf(pluginId)) {
    const name = instanceName(id);
    if (rt.sources.some((x) => x.name !== name)) changed = true;
    rt.sources = rt.sources.map((x) => ({ ...x, name }));
    if (rt.lastSources.length) rt.lastSources = rt.lastSources.map((x) => ({ ...x, name }));
  }
  return changed;
}

function renameInstances(pluginId: string): void {
  refreshNames(pluginId);
  for (const [id] of instancesOf(pluginId)) pushPluginSettings(id, false);
}

function siblingSources(id: string, rt: Runtime): Set<string> {
  const out = new Set<string>();
  for (const [k, r] of [...plugins].filter(([k, r]) => k !== id && pluginIdOf(k, r) === pluginIdOf(id, rt)))
    for (const x of sourceIdsOf(k, r)) out.add(x);
  return out;
}

const wrapId = (rt: Runtime, sourceId: string, raw: string): string => rt.suffix ? `${sourceId}:${raw}` : raw;
const unwrapId = (rt: Runtime, sourceId: string, id: string): string =>
  rt.suffix && id.startsWith(`${sourceId}:`) ? id.slice(sourceId.length + 1) : id;

function copyForPlugin(id: string, rt: Runtime, song: any): any {
  const c = song?.copy;
  if (!c || typeof c !== "object") return song;
  const own = rt.sources.find((x) => x.id === c.source);
  if (own) return { ...song, copy: { ...c, source: rt.registeredAs ?? c.source, id: unwrapId(rt, own.id, String(c.id ?? "")) } };
  if (siblingSources(id, rt).has(String(c.source))) { const { copy: _c, ...rest } = song; return rest; }
  return song;
}

function toPlugin(id: string, rt: Runtime, params: any): any {
  if (!rt.suffix && !multiInstance(rt)) return params;
  const sourceId = typeof params?.sourceId === "string" ? params.sourceId : "";
  const out = { ...params, ...(rt.registeredAs && rt.sources.some((x) => x.id === sourceId) ? { sourceId: rt.registeredAs } : {}) };
  if (typeof params?.trackId === "string") out.trackId = unwrapId(rt, sourceId, params.trackId);
  if (params?.song) out.song = copyForPlugin(id, rt, params.song);
  if (params?.seed) out.seed = copyForPlugin(id, rt, params.seed);
  return out;
}

function fromPlugin(rt: Runtime, sourceId: string, rows: unknown[]): unknown[] {
  if (!rt.suffix) return rows;
  return rows.map((r: any) => r && typeof r === "object" && typeof r.id === "string" && r.id
    ? { ...r, id: wrapId(rt, sourceId, r.id) } : r);
}

export function initPlugins(opts: { pluginsDir: string; pluginDataRoot: string; hostPath: string;
                                    builtins?: BuiltinSource[];
                                    devFolders?: string[];
                                    saveDevFolders?: (dirs: string[]) => void;
                                    bundledDir?: string;
                                    box: string | null;
                                    appVersion?: string;
                                    enabled: Record<string, boolean>;
                                    grants: Record<string, PluginGrants>; onChanged: () => void;
                                    settingsFor?: (id: string, schema: SettingsField[]) => Record<string, unknown>;
                                    profileSettingsFor?: (id: string, schema: SettingsField[]) => ProfileSettings;
                                    setSettingFor?: (id: string, schema: SettingsField[], key: string, value: unknown, slot?: string) => Record<string, unknown>;
                                    clearSettingFor?: (id: string, key: string) => void;
                                    onSettingsChanged?: (id: string) => void;
                                    onPictureServers?: (servers: PictureServer[]) => void;
                                    onApprove?: (id: string, url: string) => void;
                                    secretsPending?: (settings: SettingsField[]) => boolean;
                                    readBrowserStorage?: (origin: string, key: string) => Promise<string | null>;
                                    readBrowserStorageAll?: (origin: string, key: string) => Promise<string[]>;
                                    readBrowserCookie?: (origin: string, name: string) => Promise<string | null>;
                                    saveGrants?: (grants: Record<string, PluginGrants>) => void;
                                    sources?: Record<string, string>;
                                    saveSources?: (sources: Record<string, string>) => void;
                                    instances?: Record<string, InstanceRecord>;
                                    retired?: Record<string, string>;
                                    saveInstances?: (instances: Record<string, InstanceRecord>, retired: Record<string, string>) => void }): void {
  lastServers = "";
  lastScrobblers = null;
  cfg = { ...opts, enabled: { ...opts.enabled }, onChanged: () => { opts.onChanged(); announceServers(); announceScrobblers(); },
          sources: { ...(opts.sources ?? {}) }, instances: { ...(opts.instances ?? {}) }, retired: { ...(opts.retired ?? {}) } };
  mkdirSync(opts.pluginsDir, { recursive: true });
  let dirs: string[] = [];
  try { dirs = readdirSync(opts.pluginsDir, { withFileTypes: true })
          .filter((e) => e.isDirectory()).map((e) => e.name).sort(); } catch {}
  for (const b of opts.builtins ?? []) {
    const loaded: LoadedPlugin = { dir: join(opts.pluginDataRoot, b.id), warnings: [], error: null, bundled: true, manifest: {
      id: b.id, name: b.name, version: opts.appVersion ?? "", apiVersion: 3, author: "melo", capabilities: ["source"],
      entry: {}, source: { roles: [...b.roles], download: false, video: false }, sources: { kind: b.kind as never },
      settings: b.settings, permissions: {}, commands: [] } };
    const rt: Runtime = {
      loaded, enabled: opts.enabled[b.id] === true, grants: sanitizeGrants(opts.grants[b.id], loaded),
      state: "stopped", error: null, local: b,
      proc: null, sources: [], lastSources: [], events: [], restarts: [], nextId: 1, pending: new Map(), storageRead: {},
      settingsOpen: false, settingsStale: false,
    };
    plugins.set(b.id, rt);
    if (rt.enabled) startEnabled(b.id, rt);
  }
  const bundled = scanBundled(opts.bundledDir);
  for (const [id, loaded] of bundled) {
    const rt: Runtime = {
      loaded, enabled: opts.enabled[id] ?? !(scrobblerOnly(loaded) || loaded.manifest?.sources?.kind === "server"),
      grants: sanitizeGrants(opts.grants[id], loaded),
      state: loaded.error ? "error" : "stopped", error: loaded.error,
      proc: null, sources: [], lastSources: [], events: [], restarts: [], nextId: 1, pending: new Map(), storageRead: {},
      settingsOpen: false, settingsStale: false,
    };
    plugins.set(id, rt);
    if (rt.enabled && !loaded.error) startEnabled(id, rt);
    addInstances(id, rt);
  }
  const shipped = new Set(bundled.keys());
  dirs = dirs.filter((name) => !retired(opts.pluginsDir, name) && !shadowed(opts.pluginsDir, name, shipped));
  const dups = duplicateIds(opts.pluginsDir, dirs);
  for (const name of dirs) {
    const dupId = [...dups].find(([, ds]) => ds.includes(name));
    if (dupId) {
      plugins.set(`dir:${name}`, logDuplicate(duplicateRow(join(opts.pluginsDir, name), dupId[0], dupId[1])));
      continue;
    }
    const loaded = loadLogged(join(opts.pluginsDir, name));
    const id = loaded.manifest?.id ?? name;
    const rt: Runtime = {
      loaded, enabled: opts.enabled[id] === true,
      grants: sanitizeGrants(opts.grants[id], loaded),
      state: loaded.error ? "error" : "stopped", error: loaded.error,
      proc: null, sources: [], lastSources: [], events: [], restarts: [], nextId: 1, pending: new Map(), storageRead: {},
      settingsOpen: false, settingsStale: false,
    };
    plugins.set(id, rt);
    if (rt.enabled && !loaded.error) startEnabled(id, rt);
    addInstances(id, rt);
  }
  cfg.devFolders = [];
  for (const dir of opts.devFolders ?? []) {
    try { addFolder(dir, opts.enabled); } catch (e) { log(`[plugins] ${dir} not loaded: ${(e as Error).message}`); }
  }
  opts.saveGrants?.(opts.grants);
  pruneRemovedBoxes();
  announceScrobblers();
}

function spawnPlugin(id: string): void {
  const rt = plugins.get(id);
  if (!rt || !cfg || !rt.loaded.manifest || rt.removed) return;
  rt.dozing = false;
  rt.held = cfg.secretsPending?.(rt.loaded.manifest.settings) === true;
  if (rt.held) { cfg.onChanged(); return; }
  if (rt.local) {
    const b = rt.local;
    rt.state = "running";
    rt.error = null;
    rt.sources = [{ id: b.id, name: b.name, download: b.download === true, video: false, roles: [...b.roles],
                    ...(b.searchFilters && b.roles.includes("catalogue") ? { search: shownFilters(b.searchFilters) } : {}) }];
    rt.lastSources = rt.sources;
    rt.checkers = new Set(b.check ? [b.id] : []);
    b.start?.(settingsOf(id, rt));
    cfg.onChanged();
    return;
  }
  if (!rt.loaded.manifest.entry.sidecar && !rt.loaded.manifest.entry.definition) {
    rt.state = "running";
    rt.error = null;
    rt.sources = [];
    rt.events = [];
    cfg.onChanged();
    return;
  }
  const dataDir = join(cfg.pluginDataRoot, id);
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const linked = linkError(rt.loaded.dir) ?? linkError(dataDir, "the plugin's data folder");
  if (linked) {
    rt.enabled = false;
    rt.state = "error";
    rt.error = linked;
    log(`[plugins] ${id} not started: ${linked}`);
    cfg.onChanged();
    return;
  }
  privateData(dataDir);

  if (cfg.box === "") {
    rt.enabled = false;
    rt.state = "error";
    rt.error = BOX_MISSING;
    log(`[plugins] ${id} not started: melo-plugin-box is missing`);
    cfg.onChanged();
    return;
  }
  dropChannel(rt);
  const { proc: p, closeChannel } = boxedHost(id, rt.loaded.dir, dataDir, rt.grants, rt.loaded.manifest.permissions?.network ?? [],
                                              () => serverOf(rt));
  if (closeChannel) rt.closeChannel = closeChannel;
  p.stdin!.on("error", () => {});
  rt.proc = p;
  rt.early = [];
  rt.up = false;
  rt.settingsOpen = false;
  rt.settingsStale = false;
  writeSettings(p, settingsOf(id, rt), profileSettingsOf(id, rt), id);
  rt.settingsOpen = true;
  if (rt.settingsStale) pushPluginSettings(id);
  rt.error = null;
  createInterface({ input: p.stdout! }).on("line", (line) => onHostLine(id, line));
  createInterface({ input: p.stderr! }).on("line", (line) => {
    if (rt.proc === p && !rt.up && rt.early && rt.early.length < EARLY_MAX) rt.early.push(line);
    else process.stderr.write(`[plugin:${id}] ${line}\n`);
  });
  p.on("error", (e) => { if (rt.proc === p) { log(`[plugins] ${id} spawn error: ${e}`); onExit(id, -1); } });
  p.on("exit", (code) => { if (rt.proc === p) onExit(id, code ?? -1); });
  cfg.onChanged();
}

function boxedHost(id: string, pluginDir: string, dataDir: string, grants: PluginGrants, network: string[],
                   server: () => ServerReach | null, mode?: "try"): { proc: ChildProcess; closeChannel?: ChannelHandle } {
  const c = cfg!;
  const distDir = dirname(c.hostPath);
  const nodeArgs = ["--permission", ...netFlag(),
     `--allow-fs-read=${fsAllowGlob(pluginDir)}`,
     `--allow-fs-read=${fsAllowGlob(dataDir)}`,
     `--allow-fs-read=${fsAllowGlob(distDir)}`,
     `--allow-fs-write=${fsAllowGlob(dataDir)}`,
     c.hostPath, pluginDir, dataDir, JSON.stringify(grants), ...(mode ? [mode] : [])];
  const win = process.platform === "win32";
  const { command: cmd, args } = c.box === null ? { command: process.execPath, args: nodeArgs }
    : win ? boxedCommand(c.box!, id, { node: process.execPath, distDir, pluginDir, dataDir }, grants.rawNetwork, nodeArgs)
    : { command: c.box!, args: [
    ...(grants.rawNetwork ? ["--raw-network"] : []),
    "--read", pluginDir, "--read", distDir, "--read", dirname(dirname(process.execPath)),
    "--write", dataDir, "--", process.execPath, ...nodeArgs] };
  const channel = grants.rawNetwork ? "ignore" : win ? "overlapped" : "pipe";
  const proc = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe", channel], windowsHide: true, env: pluginEnv() });
  const closeChannel = !grants.rawNetwork && proc.stdio[3]
    ? serveChannel(proc.stdio[3] as any, { network, server,
        onRefuse: (target, why) => log(`[plugin:${id}] network: refused ${target}: ${why}`) })
    : undefined;
  return { proc, ...(closeChannel ? { closeChannel } : {}) };
}

export function spawnTryHost(o: { dir: string; dataDir: string; network: string[]; server: () => ServerReach | null }):
    { proc: ChildProcess; closeChannel?: ChannelHandle } {
  if (!cfg) throw new Error("plugins are not running");
  if (cfg.box === "") throw new Error(BOX_MISSING);
  mkdirSync(o.dataDir, { recursive: true, mode: 0o700 });
  privateData(o.dataDir);
  const grants: PluginGrants = { ui: false, rawNetwork: false, intercept: [], browserStorage: [], storageSeen: [], scrobbling: true };
  return boxedHost("try", o.dir, o.dataDir, grants, o.network, o.server, "try");
}

export function tryRoot(): string {
  if (!cfg) throw new Error("plugins are not running");
  return join(cfg.pluginDataRoot, ".try");
}

export function netFlag(version = process.versions.node): string[] {
  return Number(version.split(".")[0]) >= 25 ? ["--allow-net"] : [];
}

const PLUGIN_ENV_KEYS = ["LANG", "LC_ALL", "LC_CTYPE", "LC_MESSAGES", "TZ", "SystemRoot"];
const WIN_PLUGIN_ENV_KEYS = ["OPENSSL_CONF", "OPENSSL_MODULES", "OPENSSL_ENGINES"];
export function pluginEnv(env: NodeJS.ProcessEnv = process.env,
                          platform: NodeJS.Platform = process.platform): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  const keys = platform === "win32" ? [...PLUGIN_ENV_KEYS, ...WIN_PLUGIN_ENV_KEYS] : PLUGIN_ENV_KEYS;
  for (const k of keys) if (env[k] !== undefined) out[k] = env[k];
  return out;
}

function serverOf(rt: Runtime): ServerReach | null {
  const m = rt.loaded.manifest, key = m?.permissions?.server;
  return m && key ? serverReach(settingsOf(keyOf(rt) ?? m.id, rt)[key]) : null;
}

function settingsOf(id: string, rt: Runtime): Record<string, unknown> {
  try { return cfg?.settingsFor?.(id, rt.loaded.manifest?.settings ?? []) ?? {}; }
  catch { return {}; }
}

function profileSettingsOf(id: string, rt: Runtime): ProfileSettings {
  const schema = rt.loaded.manifest?.settings ?? [];
  if (!schema.some((f) => f.perProfile)) return { accounts: {}, blank: {} };
  try { return cfg?.profileSettingsFor?.(id, schema) ?? { accounts: {}, blank: {} }; }
  catch { return { accounts: {}, blank: {} }; }
}

function writeSettings(p: ChildProcess, values: Record<string, unknown>, profiles: ProfileSettings, id: string): void {
  const instance = { id, name: instanceName(id) };
  try { p.stdin?.write(JSON.stringify({ jsonrpc: "2.0", method: "settings", params: { values, ...profiles, instance } }) + "\n"); }
  catch { }
}

export function pushPluginSettings(id: string, names = true): void {
  const rt = plugins.get(id);
  if (names && rt && multiInstance(rt) && refreshNames(pluginIdOf(id, rt))) {
    for (const [k] of instancesOf(pluginIdOf(id, rt))) if (k !== id) pushPluginSettings(k, false);
    cfg?.onChanged();
  }
  rt?.closeChannel?.recheck();
  announceServers();
  if (rt?.local && rt.state === "running") { rt.local.start?.(settingsOf(id, rt)); return; }
  if (!rt?.proc || rt.proc.exitCode !== null) return;
  if (!rt.settingsOpen) { rt.settingsStale = true; return; }
  writeSettings(rt.proc, settingsOf(id, rt), profileSettingsOf(id, rt), id);
}

function onHostLine(id: string, line: string): void {
  const rt = plugins.get(id);
  if (!rt || !line.trim()) return;
  let msg: any;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.method === "registered") {
    const taken = new Set(["youtube", ...[...plugins.values()].filter((o) => o !== rt && o.state === "running").flatMap((o) => o.sources.map((x) => x.id))]);
    const manifestSource = rt.loaded.manifest?.source;
    let registered: any[] = Array.isArray(msg.params?.sources) ? msg.params.sources : [];
    if (multiInstance(rt)) {
      for (const x of registered.slice(1)) log(`[plugins] ${id}: source id "${String(x?.id)}" is not its first; one source an instance`);
      registered = registered.slice(0, 1).filter((x: any) => typeof x?.id === "string" && x.id);
      rt.registeredAs = registered[0]?.id;
      rt.registeredName = typeof registered[0]?.name === "string" && registered[0].name ? registered[0].name : registered[0]?.id;
      registered = registered.map((x: any) => ({ ...x, id: ownSourceId(rt, x.id) }));
    }
    rt.sources = registered.filter((x: any) => {
      if (typeof x?.id !== "string" || !x.id || taken.has(x.id)) {
        log(`[plugins] ${id}: source id "${String(x?.id)}" is taken; not registered`);
        return false;
      }
      if (x.id.includes("@")) {
        log(`[plugins] ${id}: source id "${x.id}" has an @; not registered`);
        return false;
      }
      return true;
    });
    rt.signers = new Set(rt.sources.filter((x: any) => x.signs === true).map((x: any) => x.id as string));
    rt.likers = new Set(rt.sources.filter((x: any) => x.likes === true).map((x: any) => x.id as string));
    rt.checkers = new Set(rt.sources.filter((x: any) => x.checks === true).map((x: any) => x.id as string));
    rt.playlisters = new Set(rt.sources.filter((x: any) => x.playlists === true).map((x: any) => x.id as string));
    rt.browsers = new Set(rt.sources.filter((x: any) => x.browses === true).map((x: any) => x.id as string));
    rt.librarians = new Set(rt.sources.filter((x: any) => x.libraries === true).map((x: any) => x.id as string));
    rt.artistPages = new Set(rt.sources.filter((x: any) => x.artists === true).map((x: any) => x.id as string));
    rt.albumPages = new Set(rt.sources.filter((x: any) => x.albums === true).map((x: any) => x.id as string));
    rt.homers = new Set(rt.sources.filter((x: any) => x.homes === true).map((x: any) => x.id as string));
    rt.sources = rt.sources.map((x: any): SourceInfo => {
      const roles = (manifestSource?.roles ?? DEFAULT_ROLES).filter((r) => rt.grants.source !== false || r === "scrobbler");
      return {
        id: x.id,
        name: multiInstance(rt) ? instanceName(id) : typeof x.name === "string" && x.name ? x.name : x.id,
        download: typeof x.download === "boolean" ? x.download : (manifestSource?.download ?? true),
        video: typeof x.video === "boolean" ? x.video : (manifestSource?.video ?? false),
        roles,
        ...(rt.homers!.has(x.id) && HOME_ROLES.some((r) => roles.includes(r)) ? { home: true as const } : {}),
        ...(manifestSource?.search && roles.includes("catalogue") ? { search: shownFilters(manifestSource.search) } : {}),
      };
    });
    if (rt.sources.length) rt.lastSources = rt.sources;
    rememberSources(id, rt.sources);
    rt.events = msg.params.events ?? [];
    rt.state = "running";
    rt.up = true;
    rt.startFails = 0;
    for (const l of rt.early ?? []) process.stderr.write(`[plugin:${id}] ${l}\n`);
    rt.early = undefined;
    settleWake(rt, true);
    cfg?.onChanged();
  } else if (msg.method === "auth/approve" && msg.id !== undefined) {
    try {
      const url = approvable(rt, msg.params?.url);
      cfg?.onApprove?.(id, url);
      replyToHost(rt, msg.id, { result: { ok: true } });
    } catch (e) { replyToHost(rt, msg.id, { error: { code: -32000, message: (e as Error).message } }); }
  } else if (msg.method === "auth/browserStorage" && msg.id !== undefined) {
    void handleBrowserStorage(id, rt, msg.params).then(
      (value) => replyToHost(rt, msg.id, { result: { value } }),
      (e) => replyToHost(rt, msg.id, { error: { code: -32000, message: String(e?.message ?? e) } }));
  } else if (msg.method === "auth/browserCookie" && msg.id !== undefined) {
    void handleBrowserCookie(id, rt, msg.params).then(
      (value) => replyToHost(rt, msg.id, { result: { value } }),
      (e) => replyToHost(rt, msg.id, { error: { code: -32000, message: String(e?.message ?? e) } }));
  } else if (msg.method === "auth/browserStorageAll" && msg.id !== undefined) {
    void handleBrowserStorageAll(id, rt, msg.params).then(
      (values) => replyToHost(rt, msg.id, { result: { values } }),
      (e) => replyToHost(rt, msg.id, { error: { code: -32000, message: String(e?.message ?? e) } }));
  } else if (msg.method === "settings/set" && msg.id !== undefined) {
    const values = setOwnSetting(id, String(msg.params?.key ?? ""), msg.params?.value,
                                 typeof msg.params?.account === "string" ? msg.params.account : undefined);
    replyToHost(rt, msg.id, { result: { ok: true, values } });
    cfg?.onSettingsChanged?.(id);
  } else if (msg.method === "fatal") {
    rt.enabled = false;
    rt.state = "error";
    rt.error = String(msg.params?.error ?? "plugin failed to load");
    log(`[plugins] ${id} failed to load: ${rt.error}`);
    settleWake(rt, false);
    cfg?.onChanged();
  } else if (msg.method === "named") {
    const name = typeof msg.params?.name === "string" ? msg.params.name.trim() : "";
    if (name && name.length <= 100 && multiInstance(rt) && rt.registeredName !== undefined && rt.registeredName !== name) {
      rt.registeredName = name;
      renameInstances(pluginIdOf(id, rt));
      cfg?.onChanged();
    }
  } else if (msg.method === "log") {
    for (const line of String(msg.params?.msg ?? "").split(/\r\n|\r|\n/)) log(`[plugin:${id}]`, line);
  } else if (msg.id !== undefined) {
    const pend = rt.pending.get(msg.id);
    if (!pend) return;
    rt.pending.delete(msg.id);
    clearTimeout(pend.timer);
    if (msg.error) pend.reject(new PluginCallError(String(msg.error.message ?? "plugin error"),
                                                   typeof msg.error.code === "number" ? msg.error.code : -32000, id,
                                                   settingOf(msg.error.data)));
    else pend.resolve(msg.result);
  }
}

export function setOwnSetting(id: string, key: string, value: unknown, slot?: string): Record<string, unknown> {
  const rt = plugins.get(id);
  if (!rt) return {};
  const values = key && key !== rt.loaded.manifest?.permissions?.server && cfg?.setSettingFor
    ? cfg.setSettingFor(id, rt.loaded.manifest?.settings ?? [], key, value, slot)
    : settingsOf(id, rt);
  pushPluginSettings(id);
  return values;
}

export function releaseHeldPlugins(): void {
  for (const [id, rt] of plugins)
    if (rt.held) { rt.held = false; if (rt.enabled && !rt.proc) spawnPlugin(id); }
}

function rememberSources(id: string, sources: SourceInfo[]): void {
  if (!cfg?.sources) return;
  const fresh = sources.filter((x) => cfg!.sources![x.id] !== id);
  if (!fresh.length) return;
  for (const x of fresh) cfg.sources[x.id] = id;
  cfg.saveSources?.({ ...cfg.sources });
}

process.on("exit", () => { for (const rt of plugins.values()) rt.proc?.kill(); });

function onExit(id: string, code: number): void {
  const rt = plugins.get(id);
  if (!rt) return;
  rt.proc = null;
  dropChannel(rt);
  settleWake(rt, false);
  const why = rt.up ? "" : startError(rt.early ?? []);
  rt.startFails = rt.up ? 0 : (rt.startFails ?? 0) + 1;
  rt.early = undefined;
  if (rt.sources.length) rt.lastSources = rt.sources;
  const name = shownName(rt);
  const parked = rt.restarts.filter((t) => Date.now() - t < 60000).length >= 3;
  failPending(rt, parked ? new PluginUnavailableError(`${name} isn't running. Check it in Settings → Sources.`, "crashed")
                         : new PluginUnavailableError(`${name} stopped and is starting again. Try again in a moment.`, "starting"));
  if (!rt.enabled) {
    rt.sources = [];
    rt.events = [];
    rt.state = rt.state === "error" ? "error" : "stopped";
    cfg?.onChanged();
    return;
  }
  if (code === BOX_UNAVAILABLE && rt.state !== "running") {
    rt.enabled = false;
    rt.sources = [];
    rt.events = [];
    rt.state = "error";
    rt.error = BOX_ERROR;
    log(`[plugins] ${id} not started: the plugin sandbox could not be applied${why ? `: ${why}` : ""}`);
    cfg?.onChanged();
    return;
  }
  const now = Date.now();
  rt.restarts = rt.restarts.filter((t) => now - t < 60000);
  if (why && rt.startFails >= 3) {
    rt.sources = [];
    rt.events = [];
    rt.state = "error";
    rt.error = HOST_FAILED + why;
    log(`[plugins] ${id} did not start (code ${code}): ${why}; stopped`);
  } else if (rt.restarts.length >= 3 || rt.startFails >= 3) {
    rt.sources = [];
    rt.events = [];
    rt.state = "crashed";
    rt.error = `exited (code ${code}) too often; parked`;
    log(`[plugins] ${id} crashed too often; parked`);
  } else {
    rt.restarts.push(now);
    log(why ? `[plugins] ${id} did not start (code ${code}): ${why}; restarting`
            : `[plugins] ${id} exited (code ${code}); restarting`);
    rt.sources = [];
    rt.events = [];
    rt.state = "stopped";
    spawnPlugin(id);
    return;
  }
  cfg?.onChanged();
}

function approvable(rt: Runtime, raw: unknown): string {
  let u: URL;
  try { u = new URL(String(raw ?? "")); } catch { throw new Error("melo: auth.approve takes an https:// address"); }
  const key = rt.loaded.manifest?.permissions?.server;
  const row = key ? String(settingsOf(keyOf(rt) ?? rt.loaded.manifest!.id, rt)[key] ?? "") : "";
  const onRow = urlOnServer(serverReach(row), u);
  const httpRow = onRow && /^http:/i.test(row.trim());
  if ((u.protocol !== "https:" && !(u.protocol === "http:" && httpRow)) || u.username || u.password)
    throw new Error("melo: auth.approve takes an https:// address");
  if (!onRow && !networkHostAllowed(rt.loaded.manifest?.permissions?.network ?? [], u.hostname))
    throw new Error(`melo: ${u.hostname} is not one of this plugin's network hosts`);
  return u.href;
}

function replyToHost(rt: Runtime, id: number, body: object): void {
  try { rt.proc?.stdin?.write(JSON.stringify({ jsonrpc: "2.0", id, ...body }) + "\n"); } catch { }
}

async function handleBrowserStorage(id: string, rt: Runtime, params: any): Promise<string | null> {
  const { origin, site, key } = gateBrowserStorage(rt, params);
  const value = cfg?.readBrowserStorage ? await cfg.readBrowserStorage(origin, key) : null;
  rt.storageRead = { ...rt.storageRead, [site]: Date.now() };
  log(`[plugin:${id}] browser storage ${site}: ${value === null ? "miss" : "hit"}`);
  cfg?.onChanged();
  return value;
}

async function handleBrowserCookie(id: string, rt: Runtime, params: any): Promise<string | null> {
  const { origin, site, key } = gateBrowserStorage(rt, params);
  const value = cfg?.readBrowserCookie ? await cfg.readBrowserCookie(origin, key) : null;
  rt.storageRead = { ...rt.storageRead, [site]: Date.now() };
  log(`[plugin:${id}] browser cookie ${site}: ${value === null ? "miss" : "hit"}`);
  cfg?.onChanged();
  return value;
}

async function handleBrowserStorageAll(id: string, rt: Runtime, params: any): Promise<string[]> {
  const { origin, site, key } = gateBrowserStorage(rt, params);
  const values = cfg?.readBrowserStorageAll ? await cfg.readBrowserStorageAll(origin, key) : [];
  rt.storageRead = { ...rt.storageRead, [site]: Date.now() };
  log(`[plugin:${id}] browser storage ${site}: ${values.length} value(s)`);
  cfg?.onChanged();
  return values;
}

function gateBrowserStorage(rt: Runtime, params: any): { origin: string; site: string; key: string } {
  const origin = String(params?.origin ?? ""), key = String(params?.key ?? "");
  let host: string;
  try { host = new URL(origin).hostname; } catch { throw new Error(`melo: ${origin} is not an origin`); }
  const site = storageSiteOf(host, rt.grants.browserStorage);
  if (!site) throw new Error(`melo: browser storage for ${registrableDomain(host)} is not granted`);
  return { origin, site, key };
}

const timeoutOf = (m: PluginManifest | null | undefined, kind: CallKind): number => m?.source?.timeouts?.[kind] ?? CALL_TIMEOUT_MS[kind];

function callLocal(rt: Runtime, method: string, params: any, kind: CallKind): Promise<any> {
  const b = rt.local!, id = b.id, s = settingsOf(id, rt);
  const run = (): Promise<unknown> | undefined =>
    method === "source/search" ? b.search?.(String(params.query ?? ""), s, { continuation: params.continuation, filters: params.filters ?? {} })
    : method === "source/resolveStream" ? b.resolveStream?.(String(params.trackId ?? ""), s)
    : method === "source/check" ? b.check?.(s, params.account)
    : method === "source/list" ? b.list?.(s, { continuation: params.continuation })
    : method === "source/browse" ? b.browse?.(s, browseAsk(params))
    : undefined;
  const p = run();
  if (!p) return Promise.reject(new PluginCallError(`${id} has no ${method.slice("source/".length)}`, -32601, id));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${method} timed out`)), timeoutOf(rt.loaded.manifest, kind));
    p.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
  });
}

function callPlugin(rt: Runtime, method: string, params: object, kind: CallKind): Promise<any> {
  const id = keyOf(rt);
  if (id !== undefined) params = toPlugin(id, rt, params);
  return callRaw(rt, method, params, kind);
}

function keyOf(rt: Runtime): string | undefined {
  for (const [k, r] of plugins) if (r === rt) return k;
  return undefined;
}

function callRaw(rt: Runtime, method: string, params: object, kind: CallKind): Promise<any> {
  if (rt.local) return rt.state === "running" ? callLocal(rt, method, params, kind) : Promise.reject(new Error("plugin not running"));
  if ((rt.dozing || (rt.wakers?.length ?? 0) > 0) && rt.enabled && rt.state === "running") return wake(rt, kind).then(() => callRaw(rt, method, params, kind));
  if (!rt.proc || rt.state !== "running") return Promise.reject(new Error("plugin not running"));
  const id = rt.nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      rt.pending.delete(id);
      reject(new Error(`${method} timed out`));
      probe(rt);
    }, timeoutOf(rt.loaded.manifest, kind));
    rt.pending.set(id, { resolve, reject, timer, method });
    rt.proc!.stdin!.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
}

const HANG_LIMIT = 3, HANG_WINDOW_MS = 5 * 60_000;
let hangGraceMs = 3000, hangBackoffMs = 10_000;

function probe(rt: Runtime): void {
  const p = rt.proc;
  if (!p || rt.probing) return;
  rt.probing = true;
  const id = rt.nextId++, sent = performance.now();
  const done = () => { rt.probing = false; rt.pending.delete(id); };
  const check = () => {
    const left = hangGraceMs - (performance.now() - sent);
    if (left > 0) { pend.timer = setTimeout(check, left); return; }
    setImmediate(() => { if (rt.pending.get(id) === pend) { done(); if (rt.proc === p) onHung(rt, p); } });
  };
  const pend = { resolve: done, reject: done, timer: setTimeout(check, hangGraceMs) };
  rt.pending.set(id, pend);
  try { p.stdin!.write(JSON.stringify({ jsonrpc: "2.0", id, method: "ping" }) + "\n"); } catch { }
}

function onHung(rt: Runtime, p: ChildProcess): void {
  const id = keyOf(rt) ?? "?";
  rt.proc = null;
  dropChannel(rt);
  p.kill("SIGKILL");
  for (const [, pend] of rt.pending) { clearTimeout(pend.timer); pend.reject(new Error(`${pend.method ?? "call"} timed out`)); }
  rt.pending.clear();
  const now = Date.now();
  rt.hangs = [...(rt.hangs ?? []).filter((t) => now - t < HANG_WINDOW_MS), now];
  if (rt.hangs.length >= HANG_LIMIT) {
    if (rt.sources.length) rt.lastSources = rt.sources;
    rt.sources = [];
    rt.events = [];
    rt.dozing = false;
    rt.state = "crashed";
    rt.error = `stopped answering ${HANG_LIMIT} times; stopped`;
    log(`[plugins] ${id} stopped answering ${HANG_LIMIT} times in ${HANG_WINDOW_MS / 60_000} min; stopped`);
  } else {
    rt.dozing = true;
    rt.wakeAfter = now + hangBackoffMs * (rt.hangs.length - 1);
    log(`[plugins] ${id} stopped answering; killed, starts again on its next call`);
  }
  cfg?.onChanged();
}

function wake(rt: Runtime, kind: CallKind): Promise<void> {
  if (Date.now() < (rt.wakeAfter ?? 0))
    return Promise.reject(new PluginUnavailableError(`${shownName(rt)} stopped answering. Try again in a moment.`, "starting"));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { settle(false); }, timeoutOf(rt.loaded.manifest, kind));
    const settle = (ok: boolean) => {
      clearTimeout(timer);
      rt.wakers = (rt.wakers ?? []).filter((w) => w !== settle);
      if (ok) resolve();
      else reject(new PluginUnavailableError(`${shownName(rt)} stopped and is starting again. Try again in a moment.`, "starting"));
    };
    rt.wakers = [...(rt.wakers ?? []), settle];
    if (!rt.proc) {
      const id = keyOf(rt);
      if (id !== undefined) spawnPlugin(id);
      rt.dozing = false;
      if (!rt.proc) settleWake(rt, false);
    }
  });
}

function settleWake(rt: Runtime, ok: boolean): void {
  const w = rt.wakers;
  rt.wakers = [];
  for (const settle of w ?? []) settle(ok);
}

function bySource(sourceId: string): Runtime | undefined {
  for (const rt of plugins.values())
    if (rt.state === "running" && rt.sources.some((s) => s.id === sourceId)) return rt;
  return undefined;
}

function onOwnHelper(sourceId: string | undefined, u: URL): boolean {
  if (!sourceId || u.protocol !== "http:" || u.hostname !== "127.0.0.1") return false;
  const rt = [...plugins.values()].find((r) => r.local && r.sources.some((s) => s.id === sourceId));
  return !!rt?.local?.origins?.(settingsOf(rt.local.id, rt)).includes(u.origin);
}

export function onSourceServer(sourceId: string | undefined, url: string): boolean {
  if (!sourceId) return false;
  const rt = [...plugins.values()].find((r) => [...r.sources, ...r.lastSources].some((s) => s.id === sourceId));
  if (!rt) return false;
  try { return urlOnServer(serverOf(rt), new URL(url)); } catch { return false; }
}

function loadLogged(dir: string, was: string | null = null, rowId?: string): LoadedPlugin {
  const loaded = withMinMelo(loadPluginDir(dir));
  for (const note of loaded.notes ?? []) log(`[plugins] ${loaded.manifest?.id ?? basename(dir)}: ${note}`);
  if (loaded.error && loaded.error !== was) log(`[plugins] ${rowId ?? basename(dir)} not loaded: ${loaded.error}`);
  return loaded;
}

export function needsNewer(loaded: LoadedPlugin, appVersion = cfg?.appVersion): string | null {
  const min = loaded.manifest?.minMelo;
  return min && appVersion && compareVersions(appVersion, min) < 0 ? `Needs melo ${min} or later.` : null;
}
function withMinMelo(loaded: LoadedPlugin): LoadedPlugin {
  const newer = loaded.error ? null : needsNewer(loaded);
  return newer ? { ...loaded, error: newer } : loaded;
}

function logDuplicate(rt: Runtime, was?: string | null): Runtime {
  if (rt.error !== was) log(`[plugins] ${basename(rt.loaded.dir)} not loaded: ${rt.error}`);
  return rt;
}

export type SourceStatus =
  | { state: "running"; pluginId: string; name: string; source: SourceInfo }
  | { state: "disabled" | "crashed" | "error" | "starting" | "missing"; pluginId: string; name: string };

export function sourceStatus(sourceId: string): SourceStatus {
  for (const [pid, rt] of plugins) {
    if (rt.state === "running") {
      const s = rt.sources.find((x) => x.id === sourceId);
      if (s) return { state: "running", pluginId: pid, name: s.name, source: s };
    }
  }
  for (const [pid, rt] of plugins) {
    if (rt.removed) continue;
    const prev = rt.lastSources.find((x) => x.id === sourceId);
    const isSource = rt.loaded.manifest?.capabilities.includes("source") === true;
    const matchesPlugin = !!prev || (isSource && (pid === sourceId || cfg?.sources?.[sourceId] === pid));
    if (!matchesPlugin) continue;
    const name = prev?.name ?? rt.loaded.manifest?.name ?? pid;
    if (!rt.enabled) return { state: "disabled", pluginId: pid, name };
    if (rt.state === "crashed") return { state: "crashed", pluginId: pid, name };
    if (rt.state === "error") return { state: "error", pluginId: pid, name };
    return { state: "starting", pluginId: pid, name };
  }
  return { state: "missing", pluginId: "", name: sourceId };
}

export function sourceLocality(sourceId: string): "here" | "maybe" | "internet" {
  const st = sourceStatus(sourceId);
  if (st.state === "missing") return "internet";
  const rt = plugins.get(st.pluginId);
  if (rt?.local) return rt.local.locality ?? "internet";
  return rt?.loaded.manifest?.sources?.mayBeLocal === true ? "maybe" : "internet";
}

export function sourceQualities(sourceId: string): SourceQualities | undefined {
  const st = sourceStatus(sourceId);
  return st.state === "missing" ? undefined : plugins.get(st.pluginId)?.loaded.manifest?.source?.quality;
}

export function callTimeoutMs(sourceId: string, kind: CallKind): number {
  return timeoutOf(plugins.get(sourceStatus(sourceId).pluginId)?.loaded.manifest, kind);
}

export function sourceCapabilities(sourceId: string): { running: boolean; download: boolean; video: boolean; name: string;
                                                         state: SourceStatus["state"] } {
  const st = sourceStatus(sourceId);
  if (st.state === "running")
    return { running: true, download: st.source.download, video: st.source.video, name: st.source.name, state: "running" };
  return { running: false, download: false, video: false, name: st.name, state: st.state };
}

export function listPlugins(): PluginInfo[] {
  return [...plugins.entries()].filter(([, rt]) => !rt.removed).map(([id, rt]) => ({
    id, name: multiInstance(rt) ? instanceName(id) : rt.loaded.manifest?.name ?? id,
    version: rt.loaded.manifest?.version ?? "",
    description: rt.loaded.manifest?.description, author: rt.loaded.manifest?.author,
    capabilities: rt.loaded.manifest?.capabilities ?? [],
    permissions: rt.loaded.manifest?.permissions ?? {},
    warnings: rt.loaded.warnings, enabled: rt.enabled, grants: rt.grants,
    state: rt.state, error: rt.error, sources: rt.sources,
    sourceRoles: [...rt.loaded.manifest?.source?.roles ?? []],
    listsQuality: rt.loaded.manifest?.source?.listsQuality === true,
    storageRead: rt.storageRead,
    ui: rt.loaded.manifest?.ui ?? null,
    settings: rt.loaded.manifest?.settings ?? [],
    commands: rt.loaded.manifest?.commands ?? [],
    dir: rt.loaded.dir,
    bundled: rt.loaded.bundled === true,
    entryQml: rt.loaded.manifest?.entry?.qml ?? null,
    definition: rt.loaded.manifest?.entry?.definition ?? null,
    backup: !id.startsWith("dir:") && !!cfg
      && lstatSync(join(dirname(cfg.pluginsDir), "plugin-backup", pluginIdOf(id, rt), "manifest.json"), { throwIfNoEntry: false })?.isFile() === true,
    ...(rt.loaded.manifest?.icon ? { icon: rt.loaded.manifest.icon } : {}),
    ...(rt.loaded.manifest?.homepage ? { homepage: rt.loaded.manifest.homepage } : {}),
    ...(rt.loaded.manifest?.license ? { license: rt.loaded.manifest.license } : {}),
    ...(rt.loaded.manifest?.sources ? { kind: rt.loaded.manifest.sources.kind } : {}),
    connect: (rt.loaded.manifest?.settings ?? []).filter((f) => f.connect).map((f) => f.key),
    checks: (rt.checkers?.size ?? 0) > 0 && rt.state === "running",
    browses: rt.state === "running" && (rt.local ? typeof rt.local.browse === "function" : (rt.browsers?.size ?? 0) > 0),
    libraries: rt.state === "running" && !rt.local && (rt.librarians?.size ?? 0) > 0,
    builtin: rt.local !== undefined,
    devFolder: rt.devFolder === true,
    held: rt.held === true,
    plugin: pluginIdOf(id, rt),
    multiInstance: multiInstance(rt),
    instanceName: cfg?.instances[id]?.name ?? "",
    pluginName: rt.loaded.manifest?.name ?? id,
  }));
}

export function pluginSettingFiles(id: string, key: string): string[] {
  const rt = plugins.get(id);
  const field = rt?.loaded.manifest?.settings.find((f) => f.key === key && f.type === "file");
  if (!cfg || !field) return [];
  const root = resolve(join(cfg.pluginDataRoot, id));
  const abs = resolve(join(root, field.dir ?? ""));
  if (abs !== root && !abs.startsWith(root + sep)) return [];
  const exts = (field.extensions ?? []).map((e) => e.toLowerCase().replace(/^\./, ""));
  try {
    return readdirSync(abs, { withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => e.name)
      .filter((n) => exts.length === 0
                     || exts.includes((n.split(".").pop() ?? "").toLowerCase()))
      .sort();
  } catch { return []; }
}

export function setPluginEnabled(id: string, on: boolean): PluginInfo[] {
  const rt = plugins.get(id);
  if (!rt) return listPlugins();
  if (rt.loaded.error) {
    if (!on && rt.enabled) {
      rt.enabled = false;
      cfg?.onChanged();
    }
    return listPlugins();
  }
  const was = rt.enabled;
  rt.enabled = on;
  if (cfg) cfg.enabled[id] = on;
  rt.restarts = [];
  rt.hangs = [];
  rt.dozing = false;
  if (on) grantOnEnable(id, rt, !was);
  if (on && !rt.proc) spawnPlugin(id);
  else if (!on) {
    if (rt.sources.length) rt.lastSources = rt.sources;
    rt.sources = [];
    rt.events = [];
    dropChannel(rt);
    failPending(rt, new PluginUnavailableError(
      `${shownName(rt)} is turned off. Turn it on in Settings → Sources.`, "disabled"));
    rt.proc?.kill();
    rt.local?.start?.(null);
    rt.state = "stopped";
  }
  cfg?.onChanged();
  return listPlugins();
}

export function setPluginGrants(id: string, patch: Partial<PluginGrants>): PluginInfo[] {
  const rt = plugins.get(id);
  if (rt && !rt.loaded.error) {
    const before = JSON.stringify(rt.grants);
    const { consent: _ignored, consented: _set, server: _server, ...asked } = patch;
    rt.grants = sanitizeGrants({ ...rt.grants, ...asked }, rt.loaded);
    if (cfg) cfg.grants[id] = rt.grants;
    if (rt.enabled && JSON.stringify(rt.grants) !== before) doRestart(id);
    cfg?.onChanged();
  }
  return listPlugins();
}

export function rescanPlugins(): PluginInfo[] {
  if (!cfg) return listPlugins();
  let entries: string[] = [];
  try { entries = readdirSync(cfg.pluginsDir, { withFileTypes: true })
          .filter((e) => e.isDirectory()).map((e) => e.name).sort(); } catch {}
  const shipped = bundledIds();
  entries = entries.filter((name) => !retired(cfg!.pluginsDir, name) && !shadowed(cfg!.pluginsDir, name, shipped));
  const seen = new Set<string>(shipped);
  const dupWas = new Map<string, string | null>();
  for (const [k, rt] of [...plugins]) if (k.startsWith("dir:")) { dupWas.set(k, rt.error); plugins.delete(k); }
  const dups = duplicateIds(cfg.pluginsDir, entries);
  for (const [id, dirs] of dups) {
    for (const [k, rt] of [...plugins].filter(([k, r]) => k !== id && pluginIdOf(k, r) === id)) {
      rt.enabled = false;
      stopRuntime(rt, "plugin removed");
      plugins.delete(k);
    }
    const rt = plugins.get(id);
    if (rt) {
      rt.enabled = false;
      dropChannel(rt);
      failPending(rt, new PluginUnavailableError(`The plugin for ${shownName(rt)} isn't installed.`, "missing"));
      rt.proc?.kill();
      plugins.delete(id);
    }
    for (const name of dirs) {
      plugins.set(`dir:${name}`, logDuplicate(duplicateRow(join(cfg.pluginsDir, name), id, dirs), dupWas.get(`dir:${name}`)));
      seen.add(`dir:${name}`);
    }
  }
  const dupDirs = new Set([...dups.values()].flat());
  const existingByDir = new Map<string, string>();
  for (const [id, rt] of plugins) {
    if (id.startsWith("dir:") || rt.suffix) continue;
    existingByDir.set(resolve(rt.loaded.dir), id);
  }
  for (const name of entries) {
    if (dupDirs.has(name)) continue;
    const pluginDir = resolve(join(cfg.pluginsDir, name));
    const existingId = existingByDir.get(pluginDir);
    if (existingId !== undefined) {
      seen.add(existingId);
      const rt = plugins.get(existingId);
      if (rt?.loaded.error) {
        const loaded = loadLogged(pluginDir, rt.loaded.error, existingId);
        for (const [k, r] of [...plugins].filter(([k, r]) => pluginIdOf(k, r) === existingId)) {
          r.loaded = loaded;
          r.error = loaded.error;
          if (loaded.error) {
            r.state = "error";
          } else {
            r.grants = sanitizeGrants(r.grants, loaded);
            if (r.enabled && !r.removed) startEnabled(k, r);
            else { r.state = "stopped"; r.error = null; }
          }
        }
        if (!loaded.error) addInstances(existingId, rt);
      }
      continue;
    }
    const loaded = loadLogged(pluginDir);
    const id = loaded.manifest?.id ?? name;
    seen.add(id);
    if (plugins.has(id)) continue;
    const rt: Runtime = {
      loaded, enabled: cfg.enabled[id] === true,
      grants: sanitizeGrants(cfg.grants[id], loaded),
      state: loaded.error ? "error" : "stopped", error: loaded.error,
      proc: null, sources: [], lastSources: [], events: [], restarts: [], nextId: 1, pending: new Map(), storageRead: {},
      settingsOpen: false, settingsStale: false,
    };
    plugins.set(id, rt);
    if (rt.enabled && !loaded.error) startEnabled(id, rt);
    addInstances(id, rt);
  }
  for (const [id, rt] of [...plugins]) {
    if (!seen.has(pluginIdOf(id, rt)) && !rt.devFolder && !rt.local && !rt.loaded.bundled) {
      rt.enabled = false;
      dropChannel(rt);
      failPending(rt, new PluginUnavailableError(`The plugin for ${shownName(rt)} isn't installed.`, "missing"));
      rt.proc?.kill();
      plugins.delete(id);
    }
  }
  pruneRemovedBoxes();
  cfg.onChanged();
  return listPlugins();
}

export function adoptPlugins(r: { enabled: Record<string, boolean>; grants: Record<string, PluginGrants>;
                                  sources: Record<string, string>; instances: Record<string, InstanceRecord>;
                                  retired: Record<string, string> }): PluginInfo[] {
  if (!cfg) return listPlugins();
  cfg.enabled = { ...r.enabled, ...cfg.enabled };
  cfg.grants = { ...r.grants, ...cfg.grants };
  cfg.sources = { ...r.sources, ...cfg.sources };
  cfg.instances = { ...r.instances, ...cfg.instances };
  cfg.retired = { ...r.retired, ...cfg.retired };
  return rescanPlugins();
}

export function boxKeepIds(): string[] | null {
  if (!cfg) return null;
  let names: string[] = [];
  try { names = readdirSync(cfg.pluginsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); }
  catch { return null; }
  const ids = new Set<string>();
  for (const name of names) {
    const id = claimedId(join(cfg.pluginsDir, name), "");
    if (!id) return null;
    ids.add(id);
  }
  for (const [iid, rec] of Object.entries(cfg.instances)) if (ids.has(rec?.plugin)) ids.add(iid);
  return [...ids].sort();
}

function pruneRemovedBoxes(): void {
  if (process.platform !== "win32" || !cfg?.box) return;
  const ids = boxKeepIds();
  if (ids) pruneBoxes(cfg.box, ids, log);
}

function doRestart(id: string): void {
  const rt = plugins.get(id);
  if (!rt || rt.loaded.error) return;
  rt.enabled = true;
  grantOnEnable(id, rt);
  rt.restarts = [];
  rt.hangs = [];
  if (rt.proc) rt.proc.kill();
  else spawnPlugin(id);
}
export function restartPlugin(id: string): PluginInfo[] {
  doRestart(id);
  cfg?.onChanged();
  return listPlugins();
}
export function restartAll(): PluginInfo[] {
  for (const [id, rt] of plugins)
    if (!rt.loaded.error && (rt.enabled || rt.state === "crashed")) doRestart(id);
  cfg?.onChanged();
  return listPlugins();
}

export function pluginRoots(): { pluginsDir: string; root: string } | null {
  return cfg ? { pluginsDir: cfg.pluginsDir, root: dirname(cfg.pluginsDir) } : null;
}

export function pluginIdFor(id: string): string {
  const rt = plugins.get(id);
  return rt ? pluginIdOf(id, rt) : id;
}

export function installedPlugin(id: string): { dir: string; name: string; version: string; warnings: string[]; enabled: boolean;
                                               bundled: boolean; grows: (next: LoadedPlugin) => boolean } | null {
  const rt = plugins.get(id);
  if (!rt || id.startsWith("dir:")) return null;
  return {
    dir: rt.loaded.dir, name: rt.loaded.manifest?.name ?? id, version: rt.loaded.manifest?.version ?? "",
    warnings: rt.loaded.warnings, enabled: rt.enabled, bundled: rt.loaded.bundled === true,
    grows: (next) => rt.grants.consent !== undefined && !consentHolds(rt.grants, { ...next, dir: rt.loaded.dir }),
  };
}

function stopRuntime(rt: Runtime, why: string): void {
  if (rt.sources.length) rt.lastSources = rt.sources;
  rt.sources = [];
  rt.events = [];
  dropChannel(rt);
  for (const [, pend] of rt.pending) { clearTimeout(pend.timer); pend.reject(new Error(why)); }
  rt.pending.clear();
  const p = rt.proc;
  rt.proc = null;
  p?.kill();
  rt.dozing = false;
  settleWake(rt, false);
  rt.state = "stopped";
}

export function replacePlugin(id: string, move: (dir: string) => void, o: { agreed?: boolean; fromUpdate?: boolean } = {}): PluginInfo[] {
  const first = plugins.get(id);
  if (!first || !cfg) return listPlugins();
  const all = [...plugins].filter(([k, r]) => pluginIdOf(k, r) === pluginIdOf(id, first));
  const on = new Map(all.map(([k, rt]) => [k, rt.enabled || (!o.fromUpdate && rt.updatedFromOn === true)]));
  for (const [, rt] of all) { rt.enabled = false; stopRuntime(rt, "plugin updating"); }
  cfg.onChanged();
  move(first.loaded.dir);
  const loaded = loadLogged(first.loaded.dir);
  for (const [k, rt] of all) {
    const was = on.get(k) === true;
    rt.loaded = loaded;
    rt.error = loaded.error;
    rt.restarts = [];
    rt.updatedFromOn = o.fromUpdate ? was : undefined;
    if (loaded.error) { rt.state = "error"; rt.enabled = was; continue; }
    rt.grants = sanitizeGrants(rt.grants, loaded);
    rt.enabled = was && !rt.removed;
    if (rt.enabled && o.agreed) { grantOnEnable(k, rt, true); spawnPlugin(k); }
    else if (rt.enabled) startEnabled(k, rt);
    cfg.grants[k] = rt.grants;
  }
  cfg.onChanged();
  return listPlugins();
}

const SUFFIX_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";
function newSuffix(): string {
  const bytes = randomBytes(6);
  return [...bytes].map((b) => SUFFIX_CHARS[b % SUFFIX_CHARS.length]).join("");
}

function saveInstances(): void {
  if (cfg) cfg.saveInstances?.({ ...cfg.instances }, { ...cfg.retired });
}

export function addInstance(of: string): { id: string } | { error: string } {
  const first = plugins.get(pluginIdFor(of));
  if (!cfg || !first || first.loaded.error) return { error: "Not installed" };
  if (!multiInstance(first)) return { error: `${first.loaded.manifest?.name ?? of} can be added once` };
  const pid = pluginIdFor(of);
  let id = "";
  do id = `${pid}.${newSuffix()}`; while (plugins.has(id) || Object.hasOwn(cfg.instances, id) || Object.hasOwn(cfg.retired, id));
  const agreed = instancesOf(pid).map(([, r]) => r.grants).find((g) => g.consent !== undefined) ?? first.grants;
  cfg.instances[id] = { plugin: pid };
  cfg.enabled[id] = false;
  const rt = newRuntime(first.loaded, false, consentFrom(agreed), { plugin: pid, suffix: id.slice(pid.length + 1),
                                                                     devFolder: first.devFolder });
  plugins.set(id, rt);
  cfg.grants[id] = rt.grants;
  saveInstances();
  renameInstances(pid);
  cfg.onChanged();
  return { id };
}

export function removeInstance(id: string): { sources: string[] } | { error: string } {
  const rt = plugins.get(id);
  if (!cfg || !rt || rt.removed) return { error: "Not installed" };
  const pid = pluginIdOf(id, rt);
  if (!multiInstance(rt) || instancesOf(pid).length < 2) return { error: "The last one cannot be removed" };
  const sources = sourceIdsOf(id, rt);
  for (const x of [id, ...sources]) cfg.retired[x] = instanceName(id);
  rt.enabled = false;
  stopRuntime(rt, "instance removed");
  rt.local?.start?.(null);
  rt.lastSources = [];
  delete cfg.instances[id];
  delete cfg.enabled[id];
  delete cfg.grants[id];
  if (cfg.sources) {
    for (const [sid, owner] of Object.entries(cfg.sources)) if (owner === id) delete cfg.sources[sid];
    cfg.saveSources?.({ ...cfg.sources });
  }
  if (id === pid) rt.removed = true; else plugins.delete(id);
  rmSync(join(cfg.pluginDataRoot, id), { recursive: true, force: true });
  saveInstances();
  renameInstances(pid);
  cfg.onChanged();
  return { sources };
}

export function renameInstance(id: string, name: string): PluginInfo[] {
  const rt = plugins.get(id);
  if (!cfg || !rt || rt.removed || !multiInstance(rt)) return listPlugins();
  const pid = pluginIdOf(id, rt), clean = name.trim().slice(0, 100);
  const head = `${rt.registeredName ?? rt.loaded.manifest?.name ?? id} · `;
  const { name: _was, title: _had, ...rest } = cfg.instances[id] ?? { plugin: pid };
  const own = !clean || clean === instanceName(id, true) ? {}
    : clean.startsWith(head) && clean.length > head.length ? { name: clean.slice(head.length) } : { title: clean };
  cfg.instances[id] = { ...rest, plugin: pid, ...own };
  saveInstances();
  renameInstances(pid);
  cfg.onChanged();
  return listPlugins();
}

function noteChecked(id: string, server: string | undefined, account: string | undefined): void {
  const rt = plugins.get(id);
  if (!cfg || !rt || !multiInstance(rt)) return;
  const pid = pluginIdOf(id, rt), was = cfg.instances[id] ?? { plugin: pid };
  const next: InstanceRecord = { ...was, plugin: pid, ...(server ? { server } : {}), ...(account ? { account } : {}) };
  if (JSON.stringify(next) === JSON.stringify(was)) return;
  cfg.instances[id] = next;
  saveInstances();
  renameInstances(pid);
  cfg.onChanged();
}

function addFolder(dir: string, enabled: Record<string, boolean> = {}): void {
  if (!cfg) return;
  const at = resolve(dir);
  const loaded = loadLogged(at);
  if (loaded.error || !loaded.manifest) throw new Error(loaded.error ?? "manifest.json missing");
  const id = loaded.manifest.id, had = plugins.get(id);
  if (had) throw new Error(`${had.loaded.manifest?.name ?? id} is already installed.`);
  const rt: Runtime = {
    loaded, enabled: enabled[id] === true, grants: sanitizeGrants(cfg.grants[id], loaded),
    state: "stopped", error: null, devFolder: true,
    proc: null, sources: [], lastSources: [], events: [], restarts: [], nextId: 1, pending: new Map(), storageRead: {},
    settingsOpen: false, settingsStale: false,
  };
  plugins.set(id, rt);
  cfg.devFolders = [...(cfg.devFolders ?? []).filter((d) => d !== at), at];
  if (rt.enabled) startEnabled(id, rt);
  addInstances(id, rt);
}

export function meloFolders(): string[] {
  if (!cfg) return [];
  return [cfg.pluginsDir, cfg.pluginDataRoot, dirname(cfg.pluginsDir) + sep + "plugin-backup", dirname(dirname(cfg.hostPath)),
          ...(cfg.bundledDir ? [cfg.bundledDir] : []), ...(cfg.box ? [dirname(cfg.box)] : [])];
}

export function loadFolder(dir: string): PluginInfo[] {
  addFolder(dir);
  cfg?.saveDevFolders?.(cfg.devFolders ?? []);
  cfg?.onChanged();
  return listPlugins();
}

export function unloadFolder(id: string): PluginInfo[] {
  const rt = plugins.get(id);
  if (!rt?.devFolder || !cfg) return listPlugins();
  forgetPlugin(id);
  cfg.devFolders = (cfg.devFolders ?? []).filter((d) => d !== resolve(rt.loaded.dir));
  cfg.saveDevFolders?.(cfg.devFolders);
  return listPlugins();
}

export function reloadPlugin(id: string): PluginInfo[] {
  return replacePlugin(id, () => {});
}

export function forgetPlugin(id: string): void {
  const rt = plugins.get(id);
  if (!rt) return;
  const pid = pluginIdOf(id, rt);
  for (const [k, r] of [...plugins].filter(([k, r]) => pluginIdOf(k, r) === pid)) {
    r.enabled = false;
    stopRuntime(r, "plugin removed");
    plugins.delete(k);
  }
  cfg?.onChanged();
}

export interface EntryCheck { key: string; value?: string; error?: string }
export type CheckResult = { ok: true; account?: string; server?: string; entries?: EntryCheck[] } | { ok: false; error: string; setting?: string; entries?: EntryCheck[] };

const str200 = (v: unknown) => typeof v === "string" && v.length <= 200 ? v : undefined;
function entriesOf(r: unknown): { entries?: EntryCheck[] } {
  const e = r && typeof r === "object" ? (r as { entries?: unknown }).entries : undefined;
  if (!Array.isArray(e)) return {};
  return { entries: e.filter((x) => x && typeof x === "object" && typeof x.key === "string").map((x) => ({
    key: x.key, ...(str200(x.value) ? { value: x.value } : {}), ...(str200(x.error) ? { error: x.error } : {}) })) };
}

const errorText = (e: unknown): string => / timed out$/.test(String((e as Error)?.message)) ? "No answer." : String((e as Error)?.message ?? e).replace(/^(\w*Error: )+/, "").split("\n")[0].slice(0, 300);

export async function pluginCheck(id: string, account?: string): Promise<CheckResult> {
  const rt = plugins.get(id);
  if (!rt || id.startsWith("dir:")) return { ok: false, error: "Not installed" };
  const until = Date.now() + CALL_TIMEOUT_MS.check;
  while (rt.enabled && rt.state === "stopped" && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
  if (rt.state !== "running") return { ok: false, error: rt.error ?? (rt.enabled ? "Starting…" : "Off") };
  let named: string | undefined, server: string | undefined;
  let entries: { entries?: EntryCheck[] } = {};
  for (const s of rt.sources) {
    try {
      if (rt.checkers?.has(s.id)) {
        const r = await callPlugin(rt, "source/check", { sourceId: s.id, ...(account ? { account } : {}) }, "check");
        const a = r && typeof r === "object" ? (r as { account?: unknown }).account : undefined;
        const n = r && typeof r === "object" ? (r as { server?: unknown }).server : undefined;
        if (named === undefined && typeof a === "string" && a.trim() && a.length <= 200) named = a.trim();
        if (server === undefined && typeof n === "string" && n.trim() && n.length <= 200) server = n.trim();
        if (rt.local) entries = entriesOf(r);
      } else if (s.roles.includes("catalogue")) {
        await callPlugin(rt, "source/search", { sourceId: s.id, query: "a" }, "search");
      }
    } catch (e) {
      const setting = settingOf(e);
      return { ok: false, error: errorText(e), ...(setting ? { setting } : {}), ...(rt.local ? entriesOf(e) : {}) };
    }
  }
  noteChecked(id, server, named);
  return { ok: true, ...(named !== undefined ? { account: named } : {}), ...(server !== undefined ? { server } : {}), ...entries };
}

export function startingSources(): string[] {
  const out = new Set<string>();
  for (const [pid, rt] of plugins) {
    if (!rt.enabled || rt.state === "running" || rt.state === "crashed" || rt.state === "error") continue;
    if (rt.loaded.manifest?.capabilities.includes("source") !== true) continue;
    out.add(pid);
    for (const x of rt.lastSources) if (x.roles.includes("stream")) out.add(x.id);
    for (const [sid, owner] of Object.entries(cfg?.sources ?? {})) if (owner === pid) out.add(sid);
  }
  return [...out];
}

export function sourceList(): (SourceInfo & { pluginId: string; unset?: true })[] {
  const out: (SourceInfo & { pluginId: string; unset?: true })[] = [];
  for (const [pid, rt] of plugins)
    if (rt.state === "running") {
      const unset = notSetUp(rt);
      for (const s of rt.sources) out.push(unset ? { ...s, pluginId: pid, unset: true } : { ...s, pluginId: pid });
    }
  return out;
}

function notSetUp(rt: Runtime): boolean {
  const rows = rt.loaded.manifest?.settings ?? [];
  if (!rows.some((f) => f.required)) return false;
  const v = settingsOf(keyOf(rt) ?? rt.loaded.manifest!.id, rt);
  const empty = (k: string) => {
    const f = rows.find((x) => x.key === k);
    return v[k] === undefined ? f?.type !== "secret" : String(v[k] ?? "").trim() === "";
  };
  return rows.some((f) => f.required && empty(f.key) && (f.required === true || empty(f.required.unless)));
}

export function sourceServerHost(sourceId: string): string {
  const rt = bySource(sourceId);
  return (rt && serverOf(rt)?.host) ?? "";
}

export async function pluginSearch(sourceId: string, query: string, continuation?: string,
                                   o: { hide: boolean; resolve?(songs: SongDescription[]): Promise<SongDescription[]>; filters?: unknown } = { hide: true }): Promise<any> {
  const rt = bySource(sourceId);
  if (!rt) throw new Error(`no source ${sourceId}`);
  if (!hasRole(rt, sourceId, "catalogue")) throw new PluginCallError(`${sourceId} has no search`, -32601);
  const plays = hasRole(rt, sourceId, "stream");
  if (!plays && o.hide && !o.resolve) return { tracks: [] };
  if (notSetUp(rt)) return { tracks: [] };
  const filters = filtersFor(rt.local ? rt.local.searchFilters : rt.loaded.manifest?.source?.search, o.filters);
  const r = await callPlugin(rt, "source/search", { sourceId, query, continuation, ...(Object.keys(filters).length ? { filters } : {}) }, "search");
  const tracks = fromPlugin(rt, sourceId, Array.isArray(r?.tracks) ? r.tracks.slice(0, MAX_ROWS) : []);
  const server = serverOf(rt), others = otherServers(rt);
  const uploaders = mayBeUploaders(rt);
  const pictures = rt.local?.pictures?.(settingsOf(rt.local.id, rt)) ?? [];
  const rows = await Promise.all(tracks.filter((t: any) => t && typeof t.id === "string" && t.id)
                                       .map((t: any) => pluginTrack(t, sourceId, server, others, uploaders, pictures, keysByUploader(rt))));
  if (plays) return { ...r, tracks: rows };
  return { ...r, tracks: await matchedRows(rows, o.hide, o.resolve) };
}

export const LIST_ROWS = 500;
const LIST_PLAYLISTS = 500;
export interface ListPage { tracks: Record<string, unknown>[]; continuation?: string; total?: number }
export interface PlaylistRow { id: string; title: string; thumbnail?: string; count?: number }

async function listPage(rt: Runtime, sourceId: string, r: any): Promise<ListPage> {
  const raw = fromPlugin(rt, sourceId, Array.isArray(r?.tracks) ? r.tracks.slice(0, LIST_ROWS) : []);
  const server = serverOf(rt), others = otherServers(rt);
  const uploaders = mayBeUploaders(rt);
  const pictures = rt.local?.pictures?.(settingsOf(rt.local.id, rt)) ?? [];
  const tracks = await Promise.all(raw.filter((t: any) => t && typeof t === "object" && typeof t.id === "string" && t.id
                                                         && t.id.length <= 256 && typeof t.title === "string")
                                     .map((t: any) => pluginTrack(t, sourceId, server, others, uploaders, pictures, keysByUploader(rt))));
  const cursor = r?.continuation, total = r?.total;
  return { tracks, ...(typeof cursor === "string" && cursor && cursor.length <= MAX_CURSOR ? { continuation: cursor } : {}),
           ...(Number.isSafeInteger(total) && total >= 0 ? { total } : {}) };
}

export async function pluginList(sourceId: string, continuation?: string, libraries?: string[]): Promise<ListPage> {
  const rt = libraryRole(sourceId, "list");
  return listPage(rt, sourceId, await callPlugin(rt, "source/list", { sourceId, continuation, ...librariesAsk(libraries) }, "list"));
}

export async function pluginPlaylists(sourceId: string, continuation?: string): Promise<{ playlists: PlaylistRow[]; continuation?: string }> {
  const rt = libraryRole(sourceId, "playlists");
  const r = await callPlugin(rt, "source/playlists", { sourceId, continuation }, "playlists");
  const server = serverOf(rt), others = otherServers(rt);
  const rows = (Array.isArray(r?.playlists) ? r.playlists.slice(0, LIST_PLAYLISTS) : []).flatMap((p: any) => {
    const id = typeof p?.id === "string" ? p.id : "", title = typeof p?.title === "string" ? p.title.trim().slice(0, 500) : "";
    return id && id.length <= 256 && title ? [{ p, id, title }] : [];
  });
  const playlists: PlaylistRow[] = await Promise.all(rows.map(async ({ p, id, title }: any) => {
    const thumbnail = typeof p.thumbnail === "string" && p.thumbnail.length <= MAX_URL && await pictureAllowed(server, p.thumbnail, others)
      ? new URL(p.thumbnail).href : "";
    return { id, title, ...(thumbnail ? { thumbnail } : {}), ...(Number.isSafeInteger(p.count) && p.count >= 0 ? { count: p.count } : {}) };
  }));
  const cursor = r?.continuation;
  return { playlists, ...(typeof cursor === "string" && cursor && cursor.length <= MAX_CURSOR ? { continuation: cursor } : {}) };
}

export function sourceHasCall(sourceId: string, call: "playlists" | "playlist" | "browse" | "libraries"): boolean {
  const rt = bySource(sourceId);
  if (!rt) return false;
  if (call === "libraries") return !rt.local && rt.librarians?.has(sourceId) === true;
  if (call === "browse") return rt.local ? typeof rt.local.browse === "function" : rt.browsers?.has(sourceId) === true;
  return !rt.local && rt.playlisters?.has(sourceId) === true;
}

export interface BrowseAsk { artist?: string; album?: string; continuation?: string; libraries?: string[] }
export interface BrowseRow { id: string; title: string }
export interface BrowsePage { artists?: BrowseRow[]; albums?: BrowseRow[]; tracks?: Record<string, unknown>[];
                              continuation?: string; total?: number }
const browseAsk = (p: any): BrowseAsk => ({
  ...(typeof p?.album === "string" && p.album ? { album: p.album.slice(0, 256) }
      : typeof p?.artist === "string" && p.artist ? { artist: p.artist.slice(0, 256) } : {}),
  ...(typeof p?.continuation === "string" && p.continuation ? { continuation: p.continuation.slice(0, MAX_CURSOR) } : {}),
  ...librariesAsk(p?.libraries),
});
const librariesAsk = (v: unknown): { libraries?: string[] } => Array.isArray(v)
  ? { libraries: v.filter((x): x is string => typeof x === "string" && !!x && x.length <= 256).slice(0, 100) } : {};

export async function pluginLibraries(sourceId: string): Promise<BrowseRow[]> {
  const rt = libraryRole(sourceId, "libraries");
  return browseRows((await callPlugin(rt, "source/libraries", { sourceId }, "libraries"))?.libraries);
}
const browseRows = (v: unknown): BrowseRow[] => (Array.isArray(v) ? v.slice(0, LIST_ROWS) : []).flatMap((x: any) => {
  const id = typeof x?.id === "string" ? x.id : "", title = typeof x?.title === "string" ? x.title.trim().slice(0, 500) : "";
  return id && id.length <= 256 && title ? [{ id, title }] : [];
});

export async function pluginBrowse(sourceId: string, o: BrowseAsk): Promise<BrowsePage> {
  const rt = libraryRole(sourceId, "browse");
  const ask = browseAsk(o);
  const r = await callPlugin(rt, "source/browse", { sourceId, ...ask }, "browse");
  if (ask.album) return listPage(rt, sourceId, r);
  const cursor = r?.continuation, total = r?.total;
  return { ...(ask.artist ? { albums: browseRows(r?.albums) } : { artists: browseRows(r?.artists) }),
           ...(typeof cursor === "string" && cursor && cursor.length <= MAX_CURSOR ? { continuation: cursor } : {}),
           ...(Number.isSafeInteger(total) && total >= 0 ? { total } : {}) };
}

export async function pluginPlaylist(sourceId: string, id: string, continuation?: string): Promise<ListPage> {
  const rt = libraryRole(sourceId, "playlist");
  return listPage(rt, sourceId, await callPlugin(rt, "source/playlist", { sourceId, id, continuation }, "playlist"));
}

function libraryRole(sourceId: string, call: "list" | "playlists" | "playlist" | "browse" | "libraries"): Runtime {
  const rt = roleSource(sourceId, "library", call);
  if (rt.local && call !== "list" && !(call === "browse" && rt.local.browse)) throw new PluginCallError(`${sourceId} has no ${call}`, -32601);
  return rt;
}

export interface ArtistSection { title: string; kind: "songs" | "albums" | "artists"; items: Record<string, unknown>[] }
export interface ArtistAnswer { name?: string; picture?: string; banner?: string; bio?: string; mbid?: string; sections: ArtistSection[] }
export interface AlbumPage extends ListPage { title?: string; year?: number; thumbnail?: string }
const ARTIST_SECTIONS = 10, SECTION_ITEMS = 100, BIO_CHARS = 5000;
const SECTION_KINDS = new Set(["songs", "albums", "artists"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function sourceHasArtist(sourceId: string): boolean {
  const rt = bySource(sourceId);
  return !!rt && !rt.local && rt.artistPages?.has(sourceId) === true
    && (hasRole(rt, sourceId, "catalogue") || hasRole(rt, sourceId, "library"));
}

function pageSource(sourceId: string, call: "artist" | "album"): Runtime {
  const rt = bySource(sourceId);
  if (!rt) throw unavailable(sourceId);
  const has = call === "artist" ? rt.artistPages : rt.albumPages;
  if (rt.local || !has?.has(sourceId) || !(hasRole(rt, sourceId, "catalogue") || hasRole(rt, sourceId, "library")))
    throw new PluginCallError(`${sourceId} has no ${call}`, -32601);
  return rt;
}
const askId = (id: string): string => {
  if (typeof id !== "string" || !id || id.length > 256) throw new PluginCallError("no such id", -32602);
  return id;
};
const textOf = (v: unknown, max = 500): string => typeof v === "string" ? v.trim().slice(0, max) : "";
async function pictureOf(rt: Runtime, v: unknown): Promise<string | undefined> {
  return typeof v === "string" && v.length <= MAX_URL && await pictureAllowed(serverOf(rt), v, otherServers(rt)) ? new URL(v).href : undefined;
}
async function cardOf(rt: Runtime, x: any): Promise<Record<string, unknown> | null> {
  const id = typeof x?.id === "string" && x.id && x.id.length <= 256 ? x.id : "";
  const title = textOf(x?.title) || textOf(x?.name);
  if (!id || !title) return null;
  const thumbnail = await pictureOf(rt, x.thumbnail ?? x.picture);
  return { id, title, ...(Number.isInteger(x.year) && x.year > 0 && x.year < 10000 ? { year: x.year } : {}),
           ...(thumbnail ? { thumbnail } : {}) };
}

export async function pluginArtist(sourceId: string, id: string): Promise<ArtistAnswer> {
  const rt = pageSource(sourceId, "artist");
  const r = await callPlugin(rt, "source/artist", { sourceId, id: askId(id) }, "artist");
  const raw = (Array.isArray(r?.sections) ? r.sections : []).filter((x: any) =>
    textOf(x?.title) && SECTION_KINDS.has(x?.kind) && Array.isArray(x?.items));
  const sections: ArtistSection[] = [];
  for (const x of raw) {
    if (sections.length >= ARTIST_SECTIONS) break;
    const items = x.items.slice(0, SECTION_ITEMS);
    const kept = x.kind === "songs" ? (await listPage(rt, sourceId, { tracks: items })).tracks
      : (await Promise.all(items.map((it: unknown) => cardOf(rt, it)))).filter((c): c is Record<string, unknown> => c !== null);
    if (kept.length) sections.push({ title: textOf(x.title), kind: x.kind, items: kept });
  }
  const name = textOf(r?.name), bio = textOf(r?.bio, BIO_CHARS);
  const mbid = typeof r?.mbid === "string" && UUID_RE.test(r.mbid.toLowerCase()) ? r.mbid.toLowerCase() : "";
  const [picture, banner] = await Promise.all([pictureOf(rt, r?.picture), pictureOf(rt, r?.banner)]);
  if (mbid) noteCredits([{ name: name || id, owner: `artist:${sourceId}:${id}`, mbid }]);
  return { ...(name ? { name } : {}), ...(picture ? { picture } : {}), ...(banner ? { banner } : {}), ...(bio ? { bio } : {}),
           ...(mbid ? { mbid } : {}), sections };
}

export async function pluginAlbum(sourceId: string, id: string, continuation?: string): Promise<AlbumPage> {
  const rt = pageSource(sourceId, "album");
  const r = await callPlugin(rt, "source/album", { sourceId, id: askId(id), continuation }, "album");
  const page = await listPage(rt, sourceId, r);
  const title = textOf(r?.title), thumbnail = await pictureOf(rt, r?.thumbnail);
  return { ...page, ...(title ? { title } : {}), ...(Number.isInteger(r?.year) && r.year > 0 && r.year < 10000 ? { year: r.year } : {}),
           ...(thumbnail ? { thumbnail } : {}) };
}

async function matchedRows(rows: Record<string, unknown>[], hide: boolean,
                           resolve?: (songs: SongDescription[]) => Promise<SongDescription[]>): Promise<Record<string, unknown>[]> {
  const songs = (await Promise.all(rows.map((t) => normalizeDescription(t, null))))
    .map((d, i) => d && rows[i].artistsMayBeUploaders === true ? { ...d, artistsMayBeUploaders: true as const } : d)
    .map((d, i) => d && rows[i].keysByUploader === true ? { ...d, keysByUploader: true as const } : d);
  let matched: (SongDescription | null)[] = songs;
  if (resolve) {
    const asked = songs.filter((d): d is SongDescription => d !== null);
    try {
      const out = await resolve(asked);
      let at = 0;
      if (out.length === asked.length) matched = songs.map((d) => (d ? out[at++] : null));
    } catch (e) { log(`[plugins] matching search rows: ${String((e as Error)?.message ?? e).split("\n")[0]}`); }
  }
  const shown = new Set<string>();
  return rows.flatMap((t, i): Record<string, unknown>[] => {
    const m = matched[i], copy = m?.copy;
    if (!copy) return hide ? [] : [{ ...t, playable: false }];
    const key = `${copy.source}:${copy.id}`;
    if (shown.has(key)) return [];
    shown.add(key);
    const { pageUrl: _p, privateLink: _l, isrc, mbid, acoustid, ...rest } = t;
    const through = (kind: string, v: unknown) => v !== undefined && m.keys.some((k) => k.kind === kind) ? { [kind]: v } : {};
    return [{ ...rest, ...through("isrc", isrc), ...through("mbid", mbid), ...through("acoustid", acoustid),
              id: copy.id, source: copy.source, ...(copy.pageUrl ? { pageUrl: copy.pageUrl } : {}),
              ...(copy.pageUrl && copy.privateLink ? { privateLink: true } : {}) }];
  });
}

const privatePages = new Set<string>();
function notePrivate(row: unknown, page: unknown): void {
  if ((row as any)?.privateLink !== true || typeof page !== "string" || !page) return;
  try { privatePages.add(new URL(page).href); } catch { return; }
  while (privatePages.size > 2000) privatePages.delete(privatePages.values().next().value!);
}
export function notePrivatePages(urls: string[]): void {
  for (const u of urls) notePrivate({ privateLink: true }, u);
}
export function privatePage(url: string): boolean {
  if (secretLink(url)) return true;
  try { return privatePages.has(new URL(url).href); } catch { return false; }
}

let creditsHeard: ((pairs: Array<[string, string]>) => void) | null = null;
export function onArtistCredits(f: ((pairs: Array<[string, string]>) => void) | null): void { creditsHeard = f; }
function noteCredits(credits: Credit[]): void {
  const pairs = credits.flatMap((c): Array<[string, string]> =>
    c.mbid && c.owner && !c.owner.startsWith("artist:mb:") ? [[c.owner, `artist:mb:${c.mbid}`]] : []);
  if (pairs.length && creditsHeard) creditsHeard(pairs);
}

export async function pluginTrack(t: Record<string, unknown>, sourceId: string,
                                  server: ServerReach | null = null,
                                  others: ServerReach[] = [], uploaders = false,
                                  pictures: string[] = [], typedKeys = false): Promise<Record<string, unknown>> {
  const { youtubeId: _y, pageUrl: rawPage, artistsMayBeUploaders: _u, keysByUploader: _k, quality: rawQuality, artists: rawArtists,
          artistIds: _a, uploaded: rawUploaded, ...rest } = t;
  const uploaded = typeof rawUploaded === "string" && rawUploaded.length <= 40 && Number.isFinite(Date.parse(rawUploaded))
    ? new Date(Date.parse(rawUploaded)).toISOString() : undefined;
  const quality = listedQuality(rawQuality);
  const credits = creditsOf(rawArtists, sourceId), artistIds = ownersOf(credits);
  noteCredits(credits);
  const thumb = typeof t.thumbnail === "string" && t.thumbnail.length <= MAX_URL
    && (fileWithin(t.thumbnail, pictures) || await pictureAllowed(server, t.thumbnail, others)) ? new URL(t.thumbnail).href : "";
  const pageUrl = typeof rawPage === "string" && /^https:\/\//i.test(rawPage) && await publicUrl(rawPage)
    ? new URL(rawPage).href : undefined;
  notePrivate(t, pageUrl);
  const { live: rawLive, ...kept } = rest;
  const live = rawLive === true;
  if (live) delete kept.duration;
  return { ...kept, ...(live ? { live: true } : {}), ...(Array.isArray(rawArtists) ? { artists: credits.map((c) => c.name) } : {}), ...(artistIds ? { artistIds } : {}),
           source: sourceId, thumbnail: thumb, ...(pageUrl ? { pageUrl } : {}),
           ...(uploaders ? { artistsMayBeUploaders: true } : {}), ...(typedKeys ? { keysByUploader: true } : {}),
           ...(quality ? { quality } : {}), ...(uploaded ? { uploaded } : {}) };
}

const mayBeUploaders = (rt: Runtime) => rt.loaded.manifest?.source?.artistsMayBeUploaders === true;
export const uploaderKeys = (block: { keys?: "catalogue" | "uploader"; artistsMayBeUploaders?: boolean } | undefined): boolean =>
  block?.keys === "uploader" || (block?.keys === undefined && block?.artistsMayBeUploaders === true);
const keysByUploader = (rt: Runtime) => uploaderKeys(rt.loaded.manifest?.source);

function unavailable(sourceId: string): PluginUnavailableError {
  const st = sourceStatus(sourceId);
  if (st.state === "disabled")
    return new PluginUnavailableError(`${st.name} is turned off. Turn it on in Settings → Sources.`, "disabled");
  if (st.state === "crashed" || st.state === "error")
    return new PluginUnavailableError(`${st.name} isn't running. Check it in Settings → Sources.`, st.state);
  if (st.state === "starting" && plugins.get(st.pluginId)?.held)
    return new PluginUnavailableError(`${st.name} is waiting for the keyring. Unlock it, then try again.`, "starting");
  if (st.state === "starting")
    return new PluginUnavailableError(`${st.name} is still starting up. Try again in a moment.`, "starting");
  if (cfg && Object.hasOwn(cfg.retired, sourceId)) return new PluginUnavailableError(`${cfg.retired[sourceId]} was removed.`, "missing");
  return new PluginUnavailableError(`The plugin for ${sourceId} isn't installed.`, "missing");
}

function shownName(rt: Runtime): string {
  return rt.sources[0]?.name ?? rt.lastSources[0]?.name ?? rt.loaded.manifest?.name ?? "the plugin";
}

function failPending(rt: Runtime, why: PluginUnavailableError): void {
  for (const [, pend] of rt.pending) { clearTimeout(pend.timer); pend.reject(why); }
  rt.pending.clear();
}

function hasRole(rt: Runtime, sourceId: string, role: SourceRole): boolean {
  return rt.sources.find((s) => s.id === sourceId)?.roles.includes(role) === true;
}

function roleSource(sourceId: string, role: SourceRole, call: string): Runtime {
  const rt = bySource(sourceId);
  if (!rt) throw unavailable(sourceId);
  const source = rt.sources.find((s) => s.id === sourceId)!;
  if (!source.roles.includes(role)) throw new PluginCallError(`${sourceId} has no ${call}`, -32601);
  if (rolesNeedScrobbling([role]) && !rt.grants.scrobbling)
    throw new PluginUnavailableError(`${source.name} needs the scrobbling permission. Turn on Scrobbling in Settings → Sources.`, "disabled");
  return rt;
}

export function recommenderRefusal(sourceId: string): PluginUnavailableError | null {
  try { roleSource(sourceId, "recommender", "related"); return null; }
  catch (e) { return e instanceof PluginUnavailableError ? e : null; }
}

const MAX_CURSOR = 8192;

export interface SongPage { songs: SongDescription[]; continuation?: string }

async function songPage(r: any, rt: Runtime, sourceId: string): Promise<SongPage> {
  const rows: unknown[] = fromPlugin(rt, sourceId, Array.isArray(r?.songs) ? r.songs.slice(0, MAX_ROWS) : []);
  const plays = hasRole(rt, sourceId, "stream");
  const server = serverOf(rt), others = otherServers(rt);
  const songs = (await Promise.all(rows.map((row: any) =>
    normalizeDescription(row, plays && typeof row?.id === "string" && row.id ? sourceId : null,
                         (u) => pictureAllowed(server, u, others), sourceId))))
    .filter((d): d is SongDescription => d !== null);
  for (const row of rows) noteCredits(creditsOf((row as any)?.artists, sourceId));
  for (const d of songs) if (d.copy?.privateLink) notePrivate(d.copy, d.copy.pageUrl);
  if (mayBeUploaders(rt)) for (const d of songs) d.artistsMayBeUploaders = true;
  if (keysByUploader(rt)) for (const d of songs) d.keysByUploader = true;
  const cursor = r?.continuation;
  return { songs, ...(typeof cursor === "string" && cursor && cursor.length <= MAX_CURSOR ? { continuation: cursor } : {}) };
}

export async function pluginRelated(sourceId: string, song: SongDescription, continuation?: string): Promise<SongPage> {
  const rt = roleSource(sourceId, "recommender", "related");
  return songPage(await callPlugin(rt, "source/related", { sourceId, song, continuation }, "related"), rt, sourceId);
}

export async function pluginStation(sourceId: string, seed: SongDescription, continuation?: string): Promise<SongPage> {
  const rt = roleSource(sourceId, "recommender", "station");
  return songPage(await callPlugin(rt, "source/station", { sourceId, seed, continuation }, "station"), rt, sourceId);
}

const HOME_ROLES: readonly SourceRole[] = ["recommender", "library"];
const MAX_SHELVES = 20;
const MAX_SHELF_TEXT = 200;

export interface HomeShelf { id: string; title: string; subtitle?: string; songs: SongDescription[]; albums?: Record<string, unknown>[] }
export interface HomePage { shelves: HomeShelf[]; continuation?: string }

const shelfText = (v: unknown): string => typeof v === "string" ? v.trim().slice(0, MAX_SHELF_TEXT) : "";

export async function pluginHome(sourceId: string, continuation?: string): Promise<HomePage> {
  const rt = bySource(sourceId);
  if (!rt) throw unavailable(sourceId);
  const info = rt.sources.find((s) => s.id === sourceId)!;
  if (!info.home) throw new PluginCallError(`${sourceId} has no home`, -32601);
  const r: any = await callPlugin(rt, "source/home", { sourceId, continuation }, "home");
  const shelves: HomeShelf[] = [];
  for (const raw of Array.isArray(r?.shelves) ? r.shelves : []) {
    if (shelves.length >= MAX_SHELVES) break;
    const title = shelfText(raw?.title);
    if (!title) continue;
    const items: unknown[] = Array.isArray(raw?.items) ? raw.items.slice(0, MAX_ROWS) : [];
    const subtitle = shelfText(raw?.subtitle);
    const head = { id: shelfText(raw?.id) || title.toLowerCase(), title, ...(subtitle ? { subtitle } : {}) };
    if (items.length && items.every((x: any) => x?.type === "album")) {
      const albums = (await Promise.all(items.map(async (x: any) => {
        const card = await cardOf(rt, x);
        const artists = Array.isArray(x?.artists) ? x.artists.filter((a: unknown) => typeof a === "string" && a).slice(0, 10) : [];
        return card && artists.length ? { ...card, artists } : card;
      }))).filter((c): c is Record<string, unknown> => c !== null);
      if (albums.length) shelves.push({ ...head, songs: [], albums });
      continue;
    }
    const page = await songPage({ songs: items }, rt, sourceId);
    if (!page.songs.length) continue;
    shelves.push({ ...head, songs: page.songs });
  }
  const cursor = r?.continuation;
  return { shelves, ...(typeof cursor === "string" && cursor && cursor.length <= MAX_CURSOR ? { continuation: cursor } : {}) };
}

const MAX_CANDIDATES = 5;
const MIN_CONFIDENCE = 0.5;

export async function pluginMatch(sourceId: string, song: SongDescription, o: { picture?: boolean } = {}): Promise<Found[]> {
  const rt = roleSource(sourceId, "matcher", "match");
  if (o.picture && !rt.sources.find((s) => s.id === sourceId)?.video) throw new PluginCallError(`${sourceId} has no video`, -32601);
  const r = await callPlugin(rt, "source/match", { sourceId, song, ...(o.picture ? { picture: true } : {}) }, "match");
  const uploaders = mayBeUploaders(rt), typed = keysByUploader(rt);
  const server = serverOf(rt), others = otherServers(rt);
  const pictures = rt.local?.pictures?.(settingsOf(rt.local.id, rt)) ?? [];
  const rows: unknown[] = fromPlugin(rt, sourceId, r && typeof r === "object" && "candidates" in r
    ? (Array.isArray(r.candidates) ? r.candidates.slice(0, MAX_CANDIDATES) : []) : [r]);
  const out: Found[] = [];
  for (const row of rows) {
    const confidence = (row as any)?.confidence;
    if (typeof confidence !== "number" || !(confidence >= MIN_CONFIDENCE && confidence <= 1)) continue;
    const d = await normalizeDescription(row, sourceId, (u) => fileWithin(u, pictures) ? Promise.resolve(true) : pictureAllowed(server, u, others));
    if (!d?.copy) continue;
    notePrivate(row, d.copy.pageUrl);
    const copyKey = `${sourceId}:${d.copy.id}`;
    out.push({ source: sourceId, copy: { ...d.copy, ...(d.thumbnail ? { thumbnail: d.thumbnail } : {}) }, side: {
      title: d.title, artists: d.artists, ...(uploaders ? { artistsMayBeUploaders: true } : {}),
      ...(typed ? { keysByUploader: true } : {}),
      ...(d.duration !== undefined ? { duration: d.duration } : {}),
      ...((row as any)?.musicVideo === true ? { videoType: "omv" as const } : {}),
      keys: d.keys.map((k) => ({ ...k, how: typed ? "inferred" as const : "declared" as const, copy: copyKey })),
    } });
  }
  return out;
}

export async function pluginIdentify(sourceId: string, song: SongDescription): Promise<Identity | null> {
  const rt = roleSource(sourceId, "identifier", "identify");
  return normalizeIdentity(await callPlugin(rt, "source/identify", { sourceId, song }, "identify"), sourceId);
}

function retryAfterOf(r: unknown): number | undefined {
  if (!r || typeof r !== "object" || !("retryAfter" in r)) return undefined;
  const s = (r as { retryAfter?: unknown }).retryAfter;
  return typeof s === "number" && Number.isFinite(s) && s >= 0 ? Math.min(s, 21_600) * 1000 : 30_000;
}

export async function pluginScrobble(sourceId: string, call: "played" | "liked", params: object):
    Promise<"ok" | "rejected" | "signedOut" | { wait: number }> {
  const rt = roleSource(sourceId, "scrobbler", call);
  try {
    const r = await callPlugin(rt, `source/${call}`, { sourceId, ...params }, call);
    if (r && typeof r === "object" && (r as { signedOut?: unknown }).signedOut === true) return "signedOut";
    const wait = retryAfterOf(r);
    if (wait !== undefined) return { wait };
    return r && typeof r === "object" && (r as { rejected?: unknown }).rejected === true ? "rejected" : "ok";
  } catch (e) {
    if (e instanceof PluginCallError && e.code === -32601) return "rejected";
    throw e;
  }
}

export async function pluginNowPlaying(sourceId: string, params: object): Promise<boolean> {
  const rt = roleSource(sourceId, "scrobbler", "playing");
  try { await callPlugin(rt, "source/playing", { sourceId, ...params }, "playing"); return true; }
  catch (e) {
    if (e instanceof PluginCallError && e.code === -32601) return false;
    throw e;
  }
}

export async function pluginScrobbleMany(sourceId: string, plays: object[]):
    Promise<{ rejected: number[] } | { wait: number } | "missing" | "signedOut" | "unbatch"> {
  const rt = roleSource(sourceId, "scrobbler", "playedMany");
  try {
    const r = await callPlugin(rt, "source/playedMany", { sourceId, plays }, "playedMany");
    if (r && typeof r === "object" && (r as { signedOut?: unknown }).signedOut === true) return "signedOut";
    if (r && typeof r === "object" && (r as { retry?: unknown }).retry === true) return "unbatch";
    const wait = retryAfterOf(r);
    if (wait !== undefined) return { wait };
    const refused = r && typeof r === "object" ? (r as { rejected?: unknown }).rejected : undefined;
    return { rejected: Array.isArray(refused)
      ? [...new Set(refused.filter((i): i is number => Number.isInteger(i) && i >= 0 && i < plays.length))] : [] };
  } catch (e) {
    if (e instanceof PluginCallError && e.code === -32601) return "missing";
    throw e;
  }
}

function scrobblerPlugins(): Array<[string, Runtime]> {
  return [...plugins].filter(([, rt]) => !rt.removed && !rt.loaded.error && rt.loaded.manifest?.source?.roles?.includes("scrobbler") === true);
}

function sourceIdsOf(pid: string, rt: Runtime): string[] {
  if (rt.state === "running") return rt.sources.map((s) => s.id);
  return [...new Set([...rt.lastSources.map((s) => s.id),
                      ...Object.entries(cfg?.sources ?? {}).filter(([, p]) => p === pid).map(([id]) => id)])];
}

export function scrobblerSources(): string[] {
  return scrobblerPlugins().filter(([, rt]) => rt.enabled && rt.grants.scrobbling)
    .flatMap(([pid, rt]) => sourceIdsOf(pid, rt));
}

export function pluginOfSource(sourceId: string): string | undefined {
  return [...plugins].find(([pid, rt]) => sourceIdsOf(pid, rt).includes(sourceId))?.[0];
}

export function scrobblerState(sourceId: string): "running" | "waiting" | "gone" {
  const found = [...plugins].find(([pid, rt]) => sourceIdsOf(pid, rt).includes(sourceId));
  if (!found) return "waiting";
  const [, rt] = found;
  if (rt.loaded.error || rt.loaded.manifest?.source?.roles?.includes("scrobbler") !== true) return "waiting";
  if (!rt.grants.scrobbling) return "gone";
  return rt.state === "running" ? "running" : "waiting";
}

export function takesLikes(sourceId: string): boolean {
  return [...plugins.values()].some((rt) => rt.state === "running" && rt.likers?.has(sourceId) === true);
}

export function scrobblerLimits(sourceId: string): ScrobblerLimits {
  const rt = [...plugins].find(([pid, r]) => sourceIdsOf(pid, r).includes(sourceId))?.[1];
  return { ...(rt?.loaded.error ? {} : rt?.loaded.manifest?.source?.scrobbler ?? {}) };
}

const scrobblerListeners: Array<() => void> = [];
let lastScrobblers: string | null = null;

export function onScrobblersChanged(f: () => void): void {
  scrobblerListeners.push(f);
}

function announceScrobblers(): void {
  if (!cfg) return;
  const key = JSON.stringify(scrobblerPlugins().map(([pid, rt]) =>
    [pid, rt.enabled, rt.grants.scrobbling, rt.state === "running", sourceIdsOf(pid, rt)]));
  if (key === lastScrobblers) return;
  lastScrobblers = key;
  for (const f of scrobblerListeners) {
    try { f(); } catch (e) { log(`[plugins] scrobblers changed: ${String((e as Error)?.message ?? e)}`); }
  }
}

export async function pluginResolveStream(sourceId: string, trackId: string,
                                          o: { listen?: boolean; for?: "picture"; transcode?: Transcode } = {}): Promise<any> {
  const rt = roleSource(sourceId, "stream", "resolveStream");
  if (o.for === "picture" && !rt.sources.find((s) => s.id === sourceId)?.video)
    throw new PluginCallError(`${sourceId} has no video`, -32601);
  const purpose = o.for === "picture" ? { for: "picture" } : o.listen ? { for: "listen" } : {};
  const r = await callPlugin(rt, "source/resolveStream", { sourceId, trackId, ...purpose, ...(o.transcode ? { transcode: o.transcode } : {}) },
                            "resolveStream");
  const roots = rt.local ? rt.local.roots?.(settingsOf(rt.local.id, rt)) ?? []
    : [rt.loaded.dir, ...(cfg ? [join(cfg.pluginDataRoot, keyOf(rt) ?? rt.loaded.manifest?.id ?? "")] : [])];
  const origins = rt.local?.origins?.(settingsOf(rt.local.id, rt)) ?? [];
  const url = await checkStreamUrl(r?.url, roots, serverOf(rt), origins);
  const out: Record<string, unknown> = { url };
  for (const k of ["duration", "title", "channel", "video"]) if (r?.[k] !== undefined) out[k] = r[k];
  if (r?.live === true) { out.live = true; delete out.duration; }
  if (typeof r?.mime === "string" && r.mime.length <= 128) out.mime = r.mime;
  if (typeof r?.ext === "string" && /^[a-z0-9]{2,5}$/i.test(r.ext)) out.ext = r.ext.toLowerCase();
  const quality = normalizeQuality(r?.quality);
  if (quality) out.quality = quality;
  if (typeof r?.pageUrl === "string" && r.pageUrl.length > 0 && await publicUrl(r.pageUrl))
    out.pageUrl = new URL(r.pageUrl).href;
  notePrivate(r, out.pageUrl);
  return out;
}

function realOrResolved(p: string): string {
  let head = resolve(p), tail = "";
  for (;;) {
    try { return join(realpathSync.native(head), tail); } catch { }
    const up = dirname(head);
    if (up === head) return resolve(p);
    tail = join(basename(head), tail);
    head = up;
  }
}
function fileWithin(raw: string, roots: string[]): boolean {
  if (!roots.length) return false;
  let path: string;
  try { const u = new URL(raw); if (u.protocol !== "file:") return false; path = fileURLToPath(u); } catch { return false; }
  return roots.some((r) => within(path, r));
}

export function within(path: string, root: string, win = process.platform === "win32"): boolean {
  let p = realOrResolved(path), r = realOrResolved(root);
  if (win) { p = p.toLowerCase(); r = r.toLowerCase(); }
  return p === r || p.startsWith(r.endsWith(sep) ? r : r + sep);
}

const LOOKUP_TTL = 60_000, LOOKUP_LIMIT = 8;
type HostLookup = (host: string) => Promise<string[]>;
const systemLookup: HostLookup = async (h) => (await dnsLookup(h, { all: true })).map((a) => a.address);
let hostLookup = systemLookup;
const looked = new Map<string, { at: number; addrs: Promise<string[] | null> }>();
let lookingUp = 0;
const waiting: (() => void)[] = [];

export function setPictureLookupForTest(f: HostLookup | null): void {
  hostLookup = f ?? systemLookup;
  looked.clear();
}

async function limited<T>(job: () => Promise<T>): Promise<T> {
  if (lookingUp < LOOKUP_LIMIT) lookingUp++;
  else await new Promise<void>((r) => waiting.push(r));
  try { return await job(); }
  finally { const next = waiting.shift(); if (next) next(); else lookingUp--; }
}

function addressesOf(host: string): Promise<string[] | null> {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (isIP(h)) return Promise.resolve([h]);
  const hit = looked.get(h);
  if (hit && Date.now() - hit.at < LOOKUP_TTL) return hit.addrs;
  const addrs = limited(() => hostLookup(h)).then((a) => (a.length ? a : null), () => null);
  looked.delete(h);
  looked.set(h, { at: Date.now(), addrs });
  if (looked.size > 256) looked.delete(looked.keys().next().value as string);
  return addrs;
}

async function notMetadata(host: string): Promise<boolean> {
  const addrs = await addressesOf(host);
  return addrs !== null && !addrs.some(isCloudMetadataAddress);
}

function otherServers(rt: Runtime): ServerReach[] {
  return [...plugins.values()].filter((o) => o !== rt).map(serverOf).filter((x): x is ServerReach => x !== null);
}

async function pictureAllowed(server: ServerReach | null, raw: string, others: ServerReach[] = []): Promise<boolean> {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (urlOnServer(server, u)) return notMetadata(u.hostname);
  if (others.some((o) => urlOnServer(o, u))) return false;
  if (u.protocol !== "https:") return false;
  const h = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost")) return false;
  const addrs = await addressesOf(h);
  return addrs === null || !addrs.some(isPrivateAddress);
}

let lastServers = "";

export function pictureServers(): PictureServer[] {
  const out: PictureServer[] = [];
  for (const rt of plugins.values()) {
    if (rt.state !== "running") continue;
    const server = serverOf(rt);
    if (!server) continue;
    for (const s of rt.sources) if (rt.signers?.has(s.id)) out.push({ sourceId: s.id, host: server.host, port: server.port });
  }
  return out;
}

function announceServers(): void {
  if (!cfg?.onPictureServers) return;
  const now = pictureServers(), key = JSON.stringify(now);
  if (key === lastServers) return;
  lastServers = key;
  cfg.onPictureServers(now);
}

export function onlyAdded(url: URL, signed: URL): boolean {
  if (signed.protocol !== url.protocol || signed.host !== url.host || signed.pathname !== url.pathname
      || signed.username || signed.password || signed.hash) return false;
  const left = [...signed.searchParams];
  const had = new Set<string>();
  for (const [k, v] of url.searchParams) {
    had.add(k);
    const i = left.findIndex(([lk, lv]) => lk === k && lv === v);
    if (i < 0) return false;
    left.splice(i, 1);
  }
  return left.every(([k]) => !had.has(k));
}

export async function pluginSignPicture(sourceId: string, url: string): Promise<string> {
  const rt = bySource(sourceId);
  if (!rt) throw unavailable(sourceId);
  if (!rt.signers?.has(sourceId)) throw new PluginCallError(`${sourceId} has no signUrl`, -32601);
  let u: URL;
  try { u = new URL(url); } catch { throw new PluginCallError("melo: signPicture needs a URL", -32602); }
  if (u.href.length > MAX_URL || !urlOnServer(serverOf(rt), u) || !(await notMetadata(u.hostname)))
    throw new PluginCallError("melo: signPicture takes a picture on the plugin's server", -32602);
  const r = await callPlugin(rt, "source/signUrl", { sourceId, url: u.href }, "signUrl");
  let signed: URL | null = null;
  try { signed = typeof r === "string" && r.length <= MAX_URL ? new URL(r) : null; } catch { }
  if (!signed || !onlyAdded(u, signed)) throw new PluginCallError("melo: signUrl may only add query parameters", -32603);
  return signed.href;
}

export async function pictureToFetch(sourceId: string | undefined, url: string): Promise<string> {
  if (!sourceId || !pictureServers().some((p) => p.sourceId === sourceId)) return url;
  let u: URL;
  try { u = new URL(url); } catch { return url; }
  const rt = bySource(sourceId);
  return rt && urlOnServer(serverOf(rt), u) ? pluginSignPicture(sourceId, url) : url;
}

export async function downloadUrlAllowed(sourceId: string | undefined, url: string): Promise<boolean> {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (onOwnHelper(sourceId, u)) return true;
  if (onSourceServer(sourceId, u.href)) return notMetadata(u.hostname);
  return publicUrl(u.href);
}

export async function checkStreamUrl(raw: unknown, roots: string[], server: ServerReach | null = null,
                                     origins: string[] = []): Promise<string> {
  let u: URL;
  try { u = new URL(String(raw ?? "")); } catch { throw new Error("melo: resolveStream returned no valid url"); }
  if (u.protocol === "http:" && u.hostname === "127.0.0.1" && origins.includes(u.origin)) return u.href;
  if (urlOnServer(server, u)) {
    const addrs = await addressesOf(u.hostname);
    if (addrs === null) throw new Error(`melo: the server's name did not resolve: ${u.hostname}`);
    if (!addrs.some(isCloudMetadataAddress)) return u.href;
    throw new Error(`melo: resolveStream returned a local or private address: ${u.hostname}`);
  }
  if (u.protocol === "https:" || u.protocol === "http:") {
    if (!(await publicHost(u.hostname)))
      throw new Error(`melo: resolveStream returned a local or private address: ${u.hostname}`);
    return u.href;
  }
  if (u.protocol === "file:") {
    let path: string;
    try { path = fileURLToPath(u); } catch { throw new Error("melo: resolveStream returned a file url melo cannot open"); }
    if (!roots.some((r) => within(path, r)))
      throw new Error("melo: resolveStream returned a file outside the plugin's folder and data dir");
    return u.href;
  }
  throw new Error(`melo: resolveStream returned a ${u.protocol} url; use https`);
}
function withoutServerUrls(payload: unknown): unknown {
  const p = payload as { track?: Record<string, unknown> } | null;
  const t = p && typeof p === "object" ? p.track : undefined;
  if (!t || typeof t !== "object") return payload;
  const source = typeof t.source === "string" ? t.source : undefined;
  const onServer = (k: string) => typeof t[k] === "string" && onSourceServer(source, t[k] as string);
  const page = typeof t.pageUrl === "string" && t.privateLink !== true && !onServer("pageUrl") && !privatePage(t.pageUrl)
    ? barePage(t.pageUrl) : null;
  if (!onServer("thumbnail") && !onServer("albumArt") && (t.pageUrl === undefined || page === t.pageUrl)) return payload;
  const track = { ...t };
  if (onServer("thumbnail")) delete track.thumbnail;
  if (onServer("albumArt")) delete track.albumArt;
  if (page) track.pageUrl = page;
  else delete track.pageUrl;
  return { ...p, track };
}
function barePage(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    u.username = ""; u.password = ""; u.search = ""; u.hash = "";
    return u.href;
  } catch { return null; }
}

function withoutShownNames(payload: unknown): unknown {
  const p = payload as { track?: Record<string, unknown> } | null;
  const t = p && typeof p === "object" ? p.track : undefined;
  if (!t || typeof t !== "object" || !("shownTitle" in t || "shownArtist" in t || "streamTitle" in t)) return payload;
  const { shownTitle: _t, shownArtist: _a, streamTitle: _s, ...track } = t;
  return { ...p, track };
}

export function dispatchPlayerEvent(type: string, payload: unknown): void {
  const sent = withoutServerUrls(withoutShownNames(payload));
  for (const rt of plugins.values())
    if (rt.state === "running" && rt.events.includes(type))
      callPlugin(rt, "event", { type, payload: sent }, "event").catch(() => {});
}

export async function _resetForTests(): Promise<void> {
  for (const rt of plugins.values()) rt.enabled = false;
  for (const rt of plugins.values()) rt.proc?.kill();
  plugins = new Map();
  cfg = null;
  lastServers = "";
  lastScrobblers = null;
  scrobblerListeners.length = 0;
  retiredLogged.clear();
  shadowedLogged.clear();
  privatePages.clear();
  await new Promise((r) => setTimeout(r, 100));
}

export function _pidForTests(id: string): number | undefined { return plugins.get(id)?.proc?.pid; }
export function _hangTimingForTests(t: { graceMs?: number; backoffMs?: number } = {}): void {
  hangGraceMs = t.graceMs ?? 3000;
  hangBackoffMs = t.backoffMs ?? 10_000;
}
