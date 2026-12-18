import { win32 } from "node:path";
import { isIP } from "node:net";
import { show } from "../show";
import { getDomain, getPublicSuffix } from "tldts";
export { networkHostAllowed } from "./hosts";

export const INTERCEPT_ACTIONS = ["play", "pause", "stop", "next", "prev", "toggleCompact",
                                  "toggleQueue", "toggleEq", "toggleVisualizer",
                                  "toggleSearch", "openSettings", "togglePin"] as const;
export type InterceptAction = typeof INTERCEPT_ACTIONS[number];
const INTERCEPT_SET = new Set<string>(INTERCEPT_ACTIONS);

export const SOURCE_ROLES = ["stream", "catalogue", "recommender", "matcher", "identifier", "scrobbler", "library"] as const;
export type SourceRole = typeof SOURCE_ROLES[number];
const SCROBBLING_ROLES = new Set<SourceRole>(["scrobbler"]);
const SEEING_ROLES = new Set<SourceRole>(["recommender", "matcher", "identifier", "scrobbler"]);

export function seesWhatYouPlay(capabilities: readonly string[], roles: readonly SourceRole[] = []): boolean {
  return capabilities.includes("events") || roles.some((r) => SEEING_ROLES.has(r));
}

export function rolesNeedScrobbling(roles: SourceRole[]): boolean {
  return roles.some((r) => SCROBBLING_ROLES.has(r));
}

export interface PluginPermissions {
  network?: string[];
  rawNetwork?: boolean;
  intercept?: InterceptAction[];
  browserStorage?: string[];
  scrobbling?: boolean;
  server?: string;
}
export interface PluginGrants {
  ui: boolean;
  rawNetwork: boolean;
  intercept: InterceptAction[];
  browserStorage: string[];
  storageSeen: string[];
  scrobbling: boolean;
  source?: boolean;
  consent?: string;
  consented?: ConsentSet;
  server?: string;
}
export interface ConsentSet {
  dir: string; ui: boolean; network: string[]; rawNetwork: boolean;
  intercept: string[]; browserStorage: string[]; scrobbling?: true; server?: string;
  sees?: true;
}
export const EMPTY_GRANTS: PluginGrants =
  { ui: false, rawNetwork: false, intercept: [], browserStorage: [], storageSeen: [], scrobbling: false };

const KNOWN_PERMISSIONS = new Set(["network", "rawNetwork", "intercept", "browserStorage", "scrobbling", "server"]);

export const REFUSED_STORAGE_SITES = [
  "google.com", "accounts.google.com", "myaccount.google.com", "googleapis.com",
  "gmail.com", "youtube.com", "youtu.be",
  "microsoft.com", "login.microsoftonline.com", "live.com", "login.live.com",
  "account.microsoft.com", "outlook.com",
  "apple.com", "appleid.apple.com", "icloud.com",
];

const HOST_NAME = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

const within = (host: string, site: string): boolean => host === site || host.endsWith("." + site);

export function isRefusedStorageSite(site: string): boolean {
  return REFUSED_STORAGE_SITES.some((r) => within(site, r) || within(r, site));
}

const PSL = { allowPrivateDomains: true };
export function registrableDomain(host: string): string {
  const h = host.toLowerCase();
  return getDomain(h, PSL) ?? h;
}

export function isPublicSuffix(site: string): boolean {
  const s = site.toLowerCase();
  return getPublicSuffix(s, PSL) === s || getDomain(s, PSL) === null;
}

const stripWildcard = (h: string): string => (h.startsWith("*.") ? h.slice(2) : h).toLowerCase();

export function storageSiteOf(host: string, grantedSites: string[]): string | null {
  const h = host.toLowerCase();
  return grantedSites.find((s) => within(h, s.toLowerCase())) ?? null;
}

export const SERVER_ERROR = "permissions.server must name a text setting";

function networkEntry(written: string): string | null {
  const raw = written.trim();
  if (isIP(raw) === 4) return raw;
  if (isIP(raw) === 6) {
    if (raw.includes("%")) return null;
    try { return new URL(`http://[${raw}]/`).hostname.slice(1, -1); } catch { return null; }
  }
  const h = raw.toLowerCase();
  return HOST_NAME.test(h.startsWith("*.") ? h.slice(2) : h) ? raw : null;
}

export function unknownPermissionKeys(raw: unknown): string[] {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return [];
  return Object.keys(raw as Record<string, unknown>).filter((k) => !KNOWN_PERMISSIONS.has(k));
}

export function validatePermissions(raw: unknown):
    { permissions: PluginPermissions; error: string | null } {
  if (raw === undefined || raw === null) return { permissions: {}, error: null };
  if (typeof raw !== "object" || Array.isArray(raw))
    return { permissions: {}, error: "permissions must be an object" };
  const r = raw as Record<string, unknown>;
  const out: PluginPermissions = {};
  if (r.network !== undefined) {
    if (!Array.isArray(r.network) || r.network.some((h) => typeof h !== "string"))
      return { permissions: {}, error: "permissions.network must be an array of strings" };
    const network: string[] = [];
    for (const h of r.network as string[]) {
      const entry = networkEntry(h);
      if (entry === null) return { permissions: {}, error: `permissions.network: ${h} is not a host name` };
      network.push(entry);
    }
    out.network = network;
  }
  if (r.rawNetwork === true) out.rawNetwork = true;
  if (r.intercept !== undefined) {
    if (!Array.isArray(r.intercept))
      return { permissions: {}, error: "permissions.intercept must be an array of action ids" };
    const seen = new Set<string>();
    const intercept: InterceptAction[] = [];
    for (const a of r.intercept) {
      if (typeof a !== "string" || !INTERCEPT_SET.has(a))
        return { permissions: {}, error: `permissions.intercept: unknown action: ${show(a)}` };
      if (seen.has(a))
        return { permissions: {}, error: `permissions.intercept: duplicate action: ${a}` };
      seen.add(a);
      intercept.push(a as InterceptAction);
    }
    out.intercept = intercept;
  }
  if (r.browserStorage !== undefined) {
    if (!Array.isArray(r.browserStorage) || r.browserStorage.some((s) => typeof s !== "string"))
      return { permissions: {}, error: "permissions.browserStorage must be an array of site strings" };
    const hosts = (out.network ?? []).map(stripWildcard);
    const playable = new Set<string>();
    for (const h of hosts) { playable.add(h); playable.add(registrableDomain(h)); }
    const sites: string[] = [];
    for (const raw of r.browserStorage as string[]) {
      const site = raw.toLowerCase().trim();
      if (!HOST_NAME.test(site))
        return { permissions: {}, error: `permissions.browserStorage: ${raw} is not a host name` };
      if (isRefusedStorageSite(site))
        return { permissions: {}, error: `permissions.browserStorage: ${raw} can never be granted` };
      if (isPublicSuffix(site))
        return { permissions: {}, error: `permissions.browserStorage: ${raw} is a public suffix, not a site` };
      if (!playable.has(site))
        return { permissions: {}, error: `permissions.browserStorage: ${raw} is not a site this plugin's network hosts play from` };
      if (!sites.includes(site)) sites.push(site);
    }
    out.browserStorage = sites;
  }
  if (r.scrobbling === true) out.scrobbling = true;
  if (r.server !== undefined) {
    if (typeof r.server !== "string") return { permissions: {}, error: SERVER_ERROR };
    out.server = r.server;
  }
  return { permissions: out, error: null };
}

export function permissionWarnings(p: {
  capabilities: string[]; permissions: PluginPermissions; roles?: readonly SourceRole[];
}): string[] {
  const w: string[] = [];
  if (p.capabilities.includes("ui"))
    w.push("Runs with melo's full authority: its own code inside melo, "
           + "your files, and the network. Nothing sandboxes this grant.");
  if (p.permissions.rawNetwork)
    w.push("Network access is not limited to the sites it lists.");
  if (p.permissions.browserStorage?.length)
    w.push(`Reads your browser's cookies and storage for ${p.permissions.browserStorage.join(", ")}.`);
  for (const a of p.permissions.intercept ?? [])
    w.push(`Handles ${a} instead of melo.`);
  if (seesWhatYouPlay(p.capabilities, p.roles)) w.push("Sees what you play.");
  return w;
}

export function fsAllowGlob(dir: string, platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? win32.join(dir, "*") : `${dir}/*`;
}
