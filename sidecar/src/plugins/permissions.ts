import { win32 } from "node:path";
import { show } from "../show";
import { getDomain, getPublicSuffix } from "tldts";
export { networkHostAllowed } from "./hosts";

// Twin of src/plugins/InterceptMap.cpp kActions; keep both lists identical,
// do not DRY at runtime. The first six are playback and the compact toggle;
// the rest are melo's chrome buttons, whose commands offer here before acting,
// so a granted plugin can answer the EQ button instead of melo. Only
// play/pause/stop/next/prev have call-through (MeloUi.player.*); the others
// are handled or declined, and declining lets melo act.
export const INTERCEPT_ACTIONS = ["play", "pause", "stop", "next", "prev", "toggleCompact",
                                  "toggleQueue", "toggleEq", "toggleVisualizer",
                                  "toggleSearch", "openSettings", "togglePin"] as const;
export type InterceptAction = typeof INTERCEPT_ACTIONS[number];
const INTERCEPT_SET = new Set<string>(INTERCEPT_ACTIONS);

export interface PluginPermissions {
  network?: string[];
  rawNetwork?: boolean;
  intercept?: InterceptAction[];
  browserStorage?: string[];     // sites whose browser storage the plugin may read
}
export interface PluginGrants {
  ui: boolean;
  rawNetwork: boolean;
  intercept: InterceptAction[];
  browserStorage: string[];      // sites the user turned on, a subset of the manifest's
  storageSeen: string[];         // sites the user has answered, so an update's new site re-asks
  consent?: string;              // consentOf() the plugin had when the user turned it on
}
export const EMPTY_GRANTS: PluginGrants =
  { ui: false, rawNetwork: false, intercept: [], browserStorage: [], storageSeen: [] };

// The keys the schema knows. An unknown key is not an error (a plugin written
// for a newer melo should run on an older one with less) but it is reported,
// because a typo grants nothing while its author believes it did.
const KNOWN_PERMISSIONS = new Set(["network", "rawNetwork", "intercept", "browserStorage"]);

// Sign-in domains melo never hands to a plugin, whatever the manifest says:
// melo reads YouTube's Google cookies itself, and no plugin has a reason for
// an account provider's whole sign-in. A backstop under the per-site rules.
export const REFUSED_STORAGE_SITES = [
  "google.com", "accounts.google.com", "myaccount.google.com", "googleapis.com",
  "gmail.com", "youtube.com", "youtu.be",
  "microsoft.com", "login.microsoftonline.com", "live.com", "login.live.com",
  "account.microsoft.com", "outlook.com",
  "apple.com", "appleid.apple.com", "icloud.com",
];

// labels of letters, digits and inner hyphens, no empty one
const HOST_NAME = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

const within = (host: string, site: string): boolean => host === site || host.endsWith("." + site);

/** True when a site is, or covers, any refused sign-in domain. */
export function isRefusedStorageSite(site: string): boolean {
  return REFUSED_STORAGE_SITES.some((r) => within(site, r) || within(r, site));
}

// The registrable domain by the Public Suffix List (bundled with tldts), private
// suffixes such as github.io included. A public suffix itself maps to itself.
const PSL = { allowPrivateDomains: true };
export function registrableDomain(host: string): string {
  const h = host.toLowerCase();
  return getDomain(h, PSL) ?? h;
}

/** True when `site` is a public suffix (`net`, `co.uk`, `github.io`): it names no one site. */
export function isPublicSuffix(site: string): boolean {
  const s = site.toLowerCase();
  return getPublicSuffix(s, PSL) === s || getDomain(s, PSL) === null;
}

const stripWildcard = (h: string): string => (h.startsWith("*.") ? h.slice(2) : h).toLowerCase();

/** The grant site an origin's host belongs to, among the granted sites: the
 *  granted site that is the host or a parent of it. null when none covers it. */
export function storageSiteOf(host: string, grantedSites: string[]): string | null {
  const h = host.toLowerCase();
  return grantedSites.find((s) => within(h, s.toLowerCase())) ?? null;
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
    out.network = r.network as string[];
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
    // A site must be one the plugin's own network allowlist plays from: the
    // host, or the registrable domain of a host, of a `network` entry.
    const hosts = (out.network ?? []).map(stripWildcard);
    const playable = new Set<string>();
    for (const h of hosts) { playable.add(h); playable.add(registrableDomain(h)); }
    const sites: string[] = [];
    for (const raw of r.browserStorage as string[]) {
      const site = raw.toLowerCase().trim();
      // a plain ASCII host name: "google.com.." or "google.com\u3002" would pass the refusal below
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
  return { permissions: out, error: null };
}

export function permissionWarnings(p: {
  capabilities: string[]; permissions: PluginPermissions;
}): string[] {
  const w: string[] = [];
  // One sentence each, saying what the user agrees to (details: docs/plugins.md).
  // ui is the one uncontained grant, and its sentence says so. A plugin without
  // ui runs in its own child process under --permission with scoped fs grants
  // and the network allowlist. A ui plugin's QML runs in melo's process and
  // reaches native code: a directory import resolves against the document URL,
  // skips the import allowlist, and dlopens what its qmldir names. The allowlist
  // makes that harder to do by accident and does not prevent it.
  if (p.capabilities.includes("ui"))
    w.push("Runs with melo's full authority: its own code inside melo, "
           + "your files, and the network. Nothing sandboxes this grant.");
  if (p.permissions.rawNetwork)
    w.push("Network access is not limited to the sites it lists.");
  if (p.permissions.browserStorage?.length)
    w.push(`Reads your browser's cookies and storage for ${p.permissions.browserStorage.join(", ")}.`);
  for (const a of p.permissions.intercept ?? [])
    w.push(`Handles ${a} instead of melo.`);
  return w;
}

/** --allow-fs-* value for everything inside `dir`, in the platform's own separator.
 *  Node 22 takes the "*" form; Node 23 drops it for plain directories. */
export function fsAllowGlob(dir: string, platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? win32.join(dir, "*") : `${dir}/*`;
}
