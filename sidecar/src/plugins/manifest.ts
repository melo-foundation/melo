import { readFileSync, existsSync, readdirSync } from "fs";
import { show } from "../show";
import { join, relative, resolve, sep } from "path";
import { validateUi, validateSettings, type UiBlock, type SettingsField } from "./ui-manifest";
import { validatePermissions, permissionWarnings, unknownPermissionKeys, rolesNeedScrobbling,
         SOURCE_ROLES, SERVER_ERROR, type PluginPermissions, type SourceRole } from "./permissions";
export type { SourceRole } from "./permissions";
import { validateCommands, type CommandDecl } from "./commands";
import type { Quality, SourceQualities } from "../songs/model";
import { checkQuality } from "../songs/quality";
import { isSemver } from "./semver";
import { MAX_DEFINITION, validateDefinition } from "./definition/validate";
import { searchFilters, filterKeys, type SearchFilters } from "./search-filters";
export { isSemver, compareVersions } from "./semver";

export const API_VERSION = 3;
export const SUPPORTED_API_VERSIONS = [1, 2, 3];

export const DEFAULT_ROLES: readonly SourceRole[] = ["stream", "catalogue"];
export interface SourceBlock {
  download?: boolean;
  video?: boolean;
  roles: SourceRole[];
  artistsMayBeUploaders?: boolean;
  keys?: "catalogue" | "uploader";
  listsQuality?: boolean;
  quality?: SourceQualities;
  scrobbler?: ScrobblerLimits;
  timeouts?: Partial<Record<CallKind, number>>;
  search?: SearchFilters;
}
export interface ScrobblerLimits { maxAgeDays?: number; batch?: number; minSeconds?: number }
export const CALL_KINDS = ["search", "resolveStream", "related", "station", "match", "identify", "played", "playedMany", "liked", "playing", "signUrl", "event", "check", "list", "playlists", "playlist", "browse", "libraries", "artist", "album", "home"] as const;
export type CallKind = typeof CALL_KINDS[number];
export const CALL_TIMEOUT_MS: Record<CallKind, number> = {
  search: 10000, resolveStream: 30000, related: 10000, station: 10000, match: 8000, identify: 8000,
  played: 5000, playedMany: 30000, liked: 5000, playing: 5000, signUrl: 5000, event: 5000, check: 15000,
  list: 30000, playlists: 15000, playlist: 30000, browse: 15000, libraries: 15000,
  artist: 10000, album: 10000, home: 10000,
};
const MIN_TIMEOUT_MS = 1000, MAX_TIMEOUT_MS = 60000;
const TIMEOUTS_ERROR = `source.timeouts must be { ${CALL_KINDS.join(", ")} }`;
export const SOURCE_KINDS = ["service", "server", "scrobbler", "folder", "station", "feed"] as const;
export type SourceKind = typeof SOURCE_KINDS[number];
export interface PluginManifest {
  id: string; name: string; version: string; apiVersion: number;
  author?: string; description?: string;
  minMelo?: string;
  homepage?: string; license?: string;
  icon?: string;
  sources?: { kind: SourceKind; multiInstance?: true; mayBeLocal?: true };
  capabilities: string[];
  entry: { sidecar?: string; qml?: string; definition?: string };
  ui?: UiBlock;
  source?: SourceBlock;
  settings: SettingsField[];
  permissions?: PluginPermissions;
  commands: CommandDecl[];
}
export interface LoadedPlugin {
  dir: string;
  manifest: PluginManifest | null;
  warnings: string[];
  error: string | null;
  notes?: string[];
  bundled?: boolean;
}

function declaredQuality(raw: unknown): Quality | undefined {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const { fields, bad } = checkQuality(raw as Record<string, unknown>);
  return fields.codec && !bad.length ? { ...fields, estimated: true } : undefined;
}

function sourceQualities(raw: unknown): { quality?: SourceQualities; note?: string } {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw))
    return { note: "source.quality must be { typical, streams }; dropped" };
  const r = raw as Record<string, unknown>;
  const dropped: string[] = [];
  const typical = r.typical === undefined ? undefined : declaredQuality(r.typical);
  if (r.typical !== undefined && !typical) dropped.push("typical");
  const streams: Quality[] = [];
  if (Array.isArray(r.streams)) {
    r.streams.forEach((x, i) => {
      const q = declaredQuality(x);
      if (q) streams.push(q); else dropped.push(`streams[${i}]`);
    });
  } else if (r.streams !== undefined) dropped.push("streams");
  const note = dropped.length ? `source.quality: dropped ${dropped.join(", ")}` : undefined;
  if (!typical && !streams.length) return { ...(note ? { note } : {}) };
  return { quality: { ...(typical ? { typical } : {}), streams }, ...(note ? { note } : {}) };
}

const SCROBBLER_LIMITS = { maxAgeDays: 36_500, batch: 1000, minSeconds: 86_400 } as const;

function scrobblerLimits(raw: unknown): { limits?: ScrobblerLimits; note?: string } {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw))
    return { note: "source.scrobbler must be { maxAgeDays, batch, minSeconds }; dropped" };
  const r = raw as Record<string, unknown>;
  const limits: ScrobblerLimits = {}, dropped: string[] = [];
  for (const [k, max] of Object.entries(SCROBBLER_LIMITS) as Array<[keyof ScrobblerLimits, number]>) {
    const v = r[k];
    if (v === undefined) continue;
    if (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= max) limits[k] = v;
    else dropped.push(k);
  }
  return { ...(Object.keys(limits).length ? { limits } : {}),
           ...(dropped.length ? { note: `source.scrobbler: dropped ${dropped.join(", ")}` } : {}) };
}

const RAW_NET = /(require\(\s*["']|from\s*["']|import\(\s*["']|import\s*["'])(node:)?(net|tls|dgram|http2?|https)["']/g;
const EVALISH = /\beval\s*\(|new\s+Function\s*\(|process\.binding|process\.dlopen|process\.getBuiltinModule/;
const QML_EVALISH = /Qt\.createQmlObject\s*\(|Qt\.createComponent\s*\(\s*["']file:/;

function scanSource(dir: string): string[] {
  const warnings: string[] = [];
  const walk = (d: string, depth: number) => {
    if (depth > 6) return;
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) { walk(join(d, e.name), depth + 1); continue; }
      const isJs = /\.(mjs|cjs|js)$/.test(e.name);
      const isQml = /\.qml$/.test(e.name);
      if (!isJs && !isQml) continue;
      const abs = join(d, e.name);
      const rel = relative(dir, abs);
      const src = readFileSync(abs, "utf8");
      if (isJs) {
        const seenModules = new Set<string>();
        for (const m of src.matchAll(RAW_NET)) {
          const mod = m[3];
          if (seenModules.has(mod)) continue;
          seenModules.add(mod);
          warnings.push(`${rel}: imports low-level network module (node:${mod}) — the network allowlist can't be enforced`);
        }
        if (EVALISH.test(src)) warnings.push(`${rel}: uses eval/new Function/process.binding/process.getBuiltinModule — code can't be statically reviewed`);
      }
      if (isQml && QML_EVALISH.test(src))
        warnings.push(`${rel}: uses Qt.createQmlObject or loads QML from a file path — code can't be statically reviewed`);
    }
  };
  try { walk(dir, 0); } catch { }
  return warnings;
}

export function findLink(dir: string): string | null {
  const walk = (d: string): string | null => {
    let entries;
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { return null; }
    for (const e of entries) {
      const abs = join(d, e.name);
      if (e.isSymbolicLink()) return relative(dir, abs);
      if (e.isDirectory()) { const hit = walk(abs); if (hit) return hit; }
    }
    return null;
  };
  return walk(dir);
}

export function linkError(dir: string, what = "the plugin folder"): string | null {
  const link = findLink(dir);
  return link === null ? null : `${what} contains a link (${link}); remove it to load this plugin`;
}

function pngSize(file: string): { w: number; h: number } | null {
  let b: Buffer;
  try { b = readFileSync(file); } catch { return null; }
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length < 24 || sig.some((x, i) => b[i] !== x) || b.toString("latin1", 12, 16) !== "IHDR") return null;
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

const MAX_ICON = 512;
const SPDX = /^[A-Za-z0-9.+-]+(?: (?:AND|OR|WITH) [A-Za-z0-9.+-]+)*$/;

function checkFileFields(m: any, dir: string, checkRel: (rel: string | undefined, what: string) => string | null):
    string | { fields: Partial<PluginManifest>; kind?: SourceKind; multiInstance?: true; mayBeLocal?: true } {
  const fields: Partial<PluginManifest> = {};
  if (m.minMelo !== undefined) {
    if (!isSemver(m.minMelo)) return "minMelo must be a version, like 0.6.0";
    fields.minMelo = m.minMelo;
  }
  if (m.author !== undefined && (typeof m.author !== "string" || !m.author.trim() || m.author.length > 100))
    return "author must be a name";
  if (m.homepage !== undefined) {
    let u: URL | null = null;
    try { u = typeof m.homepage === "string" && m.homepage.length <= 2048 ? new URL(m.homepage) : null; } catch {}
    if (!u || u.protocol !== "https:" || !u.hostname || u.username || u.password)
      return "homepage must be an https:// address";
    fields.homepage = m.homepage;
  }
  if (m.license !== undefined) {
    if (typeof m.license !== "string" || m.license.length > 64 || !SPDX.test(m.license))
      return "license must be an SPDX id, like MIT";
    fields.license = m.license;
  }
  if (m.icon !== undefined) {
    const err = checkRel(m.icon, "icon");
    if (err) return err;
    const size = pngSize(join(dir, m.icon));
    if (!size || size.w < 1 || size.h < 1 || size.w > MAX_ICON || size.h > MAX_ICON)
      return `icon must be a PNG at most ${MAX_ICON} pixels a side`;
    fields.icon = m.icon;
  }
  let kind: SourceKind | undefined;
  let multiInstance = false, mayBeLocal = false;
  if (m.sources !== undefined) {
    if (m.sources === null || typeof m.sources !== "object" || Array.isArray(m.sources)) return "sources must be { kind }";
    if (m.sources.kind !== undefined) {
      if (!(SOURCE_KINDS as readonly unknown[]).includes(m.sources.kind))
        return `sources.kind must be one of ${SOURCE_KINDS.join(", ")}`;
      kind = m.sources.kind;
    }
    if (m.sources.multiInstance !== undefined && typeof m.sources.multiInstance !== "boolean")
      return "sources.multiInstance must be true or false";
    if (m.sources.multiInstance === true && Array.isArray(m.capabilities) && m.capabilities.includes("ui"))
      return "sources.multiInstance needs a plugin without ui";
    multiInstance = m.sources.multiInstance === true;
    if (m.sources.mayBeLocal !== undefined && typeof m.sources.mayBeLocal !== "boolean")
      return "sources.mayBeLocal must be true or false";
    mayBeLocal = m.sources.mayBeLocal === true;
  }
  return { fields, ...(kind ? { kind } : {}), ...(multiInstance ? { multiInstance: true as const } : {}),
           ...(mayBeLocal ? { mayBeLocal: true as const } : {}) };
}

function definitionError(file: string, rel: string, facts: { network: string[]; serverKey?: string; settingKeys: string[];
                                                            roles: string[]; hasCode: boolean; capabilities: string[];
                                                            filterKeys: string[] }): string | null {
  let text: string;
  try { text = readFileSync(file, "utf8"); } catch { return `${rel} cannot be read`; }
  if (Buffer.byteLength(text) > MAX_DEFINITION) return `${rel} is over ${MAX_DEFINITION / 1024} KB`;
  let def: unknown;
  try { def = JSON.parse(text); } catch (e) { return `${rel} parse error: ${(e as Error).message}`; }
  return validateDefinition(def, { file: rel, ...facts });
}

export function loadPluginDir(dir: string): LoadedPlugin {
  const out: LoadedPlugin = { dir, manifest: null, warnings: [], error: null };
  const linked = linkError(dir);
  if (linked) { out.error = linked; return out; }
  let raw: string;
  try { raw = readFileSync(join(dir, "manifest.json"), "utf8"); }
  catch { out.error = "manifest.json missing"; return out; }
  let m: any;
  try { m = JSON.parse(raw); } catch (e) { out.error = `manifest.json parse error: ${e}`; return out; }
  if (m === null || typeof m !== "object" || Array.isArray(m)) { out.error = "manifest.json must be an object"; return out; }

  for (const k of ["id", "name", "version", "apiVersion", "entry"])
    if (m[k] === undefined) { out.error = `manifest missing required field: ${k} (need id/name/version/apiVersion/entry)`; return out; }
  if (typeof m.id !== "string" || !/^[a-z0-9][a-z0-9_-]*$/i.test(m.id)) {
    out.error = "manifest id must be a path-safe slug ([a-z0-9_-])"; return out;
  }
  if (!SUPPORTED_API_VERSIONS.includes(m.apiVersion)) {
    out.error = `apiVersion ${show(m.apiVersion)} unsupported (this melo speaks ${SUPPORTED_API_VERSIONS.join(", ")})`;
    return out;
  }
  const resolvedDir = resolve(dir);
  const checkRel = (rel: string | undefined, what: string): string | null => {
    if (rel === undefined) return null;
    if (typeof rel !== "string" || rel.length === 0) return `${what} must be a non-empty string`;
    const abs = resolve(join(dir, rel));
    const within = abs === resolvedDir || abs.startsWith(resolvedDir + sep);
    if (!within) return `${what} escapes the plugin directory: ${rel}`;
    if (!existsSync(abs)) return `${what} file not found: ${rel}`;
    return null;
  };
  const entrySidecar: string | undefined = m.entry?.sidecar;
  const entryQml: string | undefined = m.entry?.qml;
  const entryDefinition: string | undefined = m.entry?.definition;
  if (entrySidecar === undefined && entryQml === undefined && entryDefinition === undefined) {
    out.error = "entry needs at least one of: sidecar, qml, definition"; return out;
  }
  for (const [rel, what] of [[entrySidecar, "entry.sidecar"], [entryQml, "entry.qml"], [entryDefinition, "entry.definition"]] as const) {
    const err = checkRel(rel, what);
    if (err) { out.error = err; return out; }
  }
  const uiRes = validateUi(m.ui, dir, m.apiVersion);
  if (uiRes.error) { out.error = uiRes.error; return out; }
  const setRes = validateSettings(m.settings);
  if (setRes.error) { out.error = setRes.error; return out; }
  const permRes = validatePermissions(m.permissions);
  if (permRes.error) { out.error = permRes.error; return out; }
  const serverKey = permRes.permissions.server;
  if (serverKey !== undefined) {
    const row = setRes.settings.find((f) => f.key === serverKey);
    if (row?.type !== "text") { out.error = SERVER_ERROR; return out; }
    const d = row.default;
    delete row.default;
    let u: URL | null = null;
    try { u = typeof d === "string" && !/\s/.test(d) ? new URL(d) : null; } catch { u = null; }
    if (u && (u.protocol === "http:" || u.protocol === "https:") && u.hostname && !u.username && !u.password)
      row.prefill = d as string;
  }
  const commandRes = validateCommands(m.commands);
  if (commandRes.error) { out.error = commandRes.error; return out; }
  const notes = [...commandRes.notes];
  const declared = new Set(commandRes.commands.map((c) => c.id));
  for (const b of uiRes.ui?.buttons ?? []) {
    if (declared.has(b.command)) continue;
    out.error = `button ${b.id}: command is not one this plugin declares: ${b.command}`;
    return out;
  }
  const caps: string[] = Array.isArray(m.capabilities) ? m.capabilities : [];
  const KNOWN_CAPS = ["source", "events", "ui"];
  const RESERVED_CAPS = ["dsp", "vis"];
  for (const c of caps) {
    if (KNOWN_CAPS.includes(c)) continue;
    out.error = RESERVED_CAPS.includes(c)
      ? `capabilities: "${show(c)}" is reserved and not implemented`
      : `capabilities: unknown capability: ${show(c)}`;
    return out;
  }
  if (caps.includes("ui") && !uiRes.ui) {
    out.error = 'capabilities includes "ui" but there is no ui block'; return out;
  }
  if (uiRes.ui && !caps.includes("ui")) {
    out.error = 'a ui block requires "ui" in capabilities'; return out;
  }
  if (entryQml !== undefined && !uiRes.ui) {
    out.error = "entry.qml requires a ui block (the qml entry is the root for the declared windows)"; return out;
  }
  const fileFields = checkFileFields(m, dir, checkRel);
  if (typeof fileFields === "string") { out.error = fileFields; return out; }
  let sourceBlock: SourceBlock | undefined;
  if (m.source !== undefined) {
    if (m.source === null || typeof m.source !== "object" || Array.isArray(m.source)) {
      out.error = "source must be an object"; return out;
    }
    if (!caps.includes("source")) {
      out.error = 'a source block requires "source" in capabilities'; return out;
    }
    const sb: SourceBlock = { roles: [...DEFAULT_ROLES] };
    if (m.source.download !== undefined) {
      if (typeof m.source.download !== "boolean") {
        out.error = "source.download must be a boolean"; return out;
      }
      sb.download = m.source.download;
    }
    if (m.source.video !== undefined) {
      if (typeof m.source.video !== "boolean") {
        out.error = "source.video must be a boolean"; return out;
      }
      sb.video = m.source.video;
    }
    if (m.source.roles !== undefined) {
      if (!Array.isArray(m.source.roles) || m.source.roles.length === 0) {
        out.error = "source.roles must be a non-empty array of roles"; return out;
      }
      const roles: SourceRole[] = [];
      for (const r of m.source.roles) {
        if (typeof r !== "string" || !(SOURCE_ROLES as readonly string[]).includes(r)) {
          out.error = `source.roles: unknown role "${show(r)}"`; return out;
        }
        if (roles.includes(r as SourceRole)) {
          out.error = `source.roles: duplicate role "${r}"`; return out;
        }
        roles.push(r as SourceRole);
      }
      const needs = roles.find((r) => rolesNeedScrobbling([r]));
      if (needs && !permRes.permissions.scrobbling) {
        out.error = `source.roles: "${needs}" needs permissions.scrobbling`; return out;
      }
      if (roles.includes("library") && !roles.includes("stream")) {
        out.error = 'source.roles: "library" needs "stream"'; return out;
      }
      sb.roles = roles;
    }
    if (m.source.artistsMayBeUploaders !== undefined) {
      if (typeof m.source.artistsMayBeUploaders !== "boolean") {
        out.error = "source.artistsMayBeUploaders must be a boolean"; return out;
      }
      sb.artistsMayBeUploaders = m.source.artistsMayBeUploaders;
    }
    if (m.source.keys !== undefined) {
      if (m.source.keys !== "catalogue" && m.source.keys !== "uploader") {
        out.error = 'source.keys must be "catalogue" or "uploader"'; return out;
      }
      sb.keys = m.source.keys;
    }
    if (m.source.listsQuality !== undefined) {
      if (typeof m.source.listsQuality !== "boolean") {
        out.error = "source.listsQuality must be a boolean"; return out;
      }
      sb.listsQuality = m.source.listsQuality;
    }
    if (m.source.quality !== undefined) {
      const { quality, note } = sourceQualities(m.source.quality);
      if (quality) sb.quality = quality;
      if (note) notes.push(note);
    }
    if (m.source.scrobbler !== undefined && !(sb.roles ?? DEFAULT_ROLES).includes("scrobbler")) {
      notes.push("source.scrobbler: not a scrobbler; dropped");
    } else if (m.source.scrobbler !== undefined) {
      const { limits, note } = scrobblerLimits(m.source.scrobbler);
      if (limits) sb.scrobbler = limits;
      if (note) notes.push(note);
    }
    if (m.source.timeouts !== undefined) {
      if (m.source.timeouts === null || typeof m.source.timeouts !== "object" || Array.isArray(m.source.timeouts)) {
        out.error = TIMEOUTS_ERROR; return out;
      }
      const timeouts: Partial<Record<CallKind, number>> = {};
      for (const [call, ms] of Object.entries(m.source.timeouts)) {
        if (!(CALL_KINDS as readonly string[]).includes(call)) { out.error = `source.timeouts: unknown call "${show(call)}"`; return out; }
        if (typeof ms !== "number" || !Number.isInteger(ms) || ms < MIN_TIMEOUT_MS || ms > MAX_TIMEOUT_MS) {
          out.error = `source.timeouts.${call} must be a number of milliseconds from ${MIN_TIMEOUT_MS} to ${MAX_TIMEOUT_MS}`; return out;
        }
        timeouts[call as CallKind] = ms;
      }
      if (Object.keys(timeouts).length) sb.timeouts = timeouts;
    }
    if (m.source.search !== undefined) {
      const { filters, note } = searchFilters(m.source.search);
      if (filters && !(sb.roles ?? DEFAULT_ROLES).includes("catalogue")) notes.push("source.search: not a catalogue; dropped");
      else if (filters) sb.search = filters;
      if (note) notes.push(note);
    }
    sourceBlock = sb;
  } else if (caps.includes("source")) {
    sourceBlock = { roles: [...DEFAULT_ROLES] };
  }
  if (entryDefinition !== undefined) {
    if (!caps.includes("source")) { out.error = 'entry.definition needs "source" in capabilities'; return out; }
    const why = definitionError(join(dir, entryDefinition), entryDefinition, {
      network: permRes.permissions.network ?? [], serverKey: permRes.permissions.server,
      settingKeys: setRes.settings.map((f) => f.key), roles: sourceBlock?.roles ?? [...DEFAULT_ROLES], hasCode: entrySidecar !== undefined,
      capabilities: caps, filterKeys: filterKeys(sourceBlock?.search),
    });
    if (why) { out.error = why; return out; }
  } else if (caps.includes("source") && entrySidecar === undefined) {
    out.error = "a source plugin needs entry.sidecar or entry.definition"; return out;
  }
  if (notes.length) out.notes = notes;
  const kind: SourceKind | undefined = !sourceBlock ? undefined
    : fileFields.kind ?? (sourceBlock.roles.length === 1 && sourceBlock.roles[0] === "scrobbler" ? "scrobbler"
      : permRes.permissions.server !== undefined ? "server" : "service");
  out.manifest = {
    id: m.id, name: show(m.name), version: show(m.version), apiVersion: m.apiVersion,
    author: m.author, description: m.description,
    ...fileFields.fields,
    ...(kind ? { sources: { kind, ...(fileFields.multiInstance ? { multiInstance: true as const } : {}),
                            ...(fileFields.mayBeLocal ? { mayBeLocal: true as const } : {}) } } : {}),
    capabilities: caps,
    entry: { sidecar: entrySidecar, qml: entryQml, ...(entryDefinition !== undefined ? { definition: entryDefinition } : {}) },
    ui: uiRes.ui ?? undefined,
    ...(sourceBlock ? { source: sourceBlock } : {}),
    settings: setRes.settings,
    permissions: permRes.permissions,
    commands: commandRes.commands,
  };
  const unknownPerms = unknownPermissionKeys(m.permissions).map((k) =>
    `manifest.json: unknown permission "${k}" — ignored, and grants nothing`);
  out.warnings = [...permissionWarnings({
    capabilities: caps, permissions: permRes.permissions, roles: out.manifest?.source?.roles,
  }), ...unknownPerms,
     ...scanSource(dir).filter((w) => !(permRes.permissions?.rawNetwork && w.includes("low-level network module")))];
  return out;
}
