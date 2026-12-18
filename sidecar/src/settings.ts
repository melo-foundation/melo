import { join } from "path";
import { ART_SOURCES_DEFAULT, artSourcesOrder } from "./claims/rank";
import { readFileSync, existsSync, mkdirSync, chmodSync } from "fs";
import { writeFileAtomic, backupOnce, backupPath } from "./atomic";
import { dataDir, musicDir } from "./env";
import type { PluginGrants } from "./plugins/permissions";
import type { InstanceRecord } from "./plugins/manager";
import { nearestSupported, isSupportedRegion } from "./locales";
import type { TagServices } from "./metadata";

export type CookieSource = "browser" | "guest" | "none";
export type YtdlpChannel = "stable" | "nightly";
export type LegacyLogin = "used" | "on" | "off";

export function localePref(): { hl: string; gl: string | undefined } {
  const st = loadSettings();
  const sys = systemLocale().replace(/_/g, "-");
  const sysRegion = systemRegion(sys);

  const wantLang = (st.language || "").trim();
  const hl = (wantLang && nearestSupported(wantLang)) || systemHl(sys) || "en";
  if (wantLang && !nearestSupported(wantLang)) {
    console.error(`[locale] language "${st.language}" is not a YouTube locale — using ${hl}`);
  }

  const wantRegion = ((st.region || "").trim() || sysRegion || "US").toUpperCase();
  return { hl, gl: isSupportedRegion(wantRegion) ? wantRegion : undefined };
}

export function systemHl(sys: string): string {
  const loc = sys.replace(/_/g, "-");
  const lang = loc.split("-")[0];
  const region = systemRegion(loc);
  return nearestSupported(loc) || (region ? nearestSupported(`${lang}-${region}`) : "") || nearestSupported(lang);
}

export function systemRegion(locale: string): string {
  return locale.split("-").slice(1).find((p) => /^[A-Za-z]{2}$/.test(p))?.toUpperCase() ?? "";
}

export function systemLocale(intl: string = intlLocale(), env: NodeJS.ProcessEnv = process.env): string {
  if (intl && intl !== "und") return intl;
  const v = env.LC_ALL || env.LC_MESSAGES || env.LANG || "";
  const m = /^([A-Za-z]{2,3}(?:[-_][A-Za-z]{2})?)/.exec(v);
  return m ? m[1] : "en-US";
}

function intlLocale(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().locale; } catch { return ""; }
}

export interface SettingsV2 {
  version: 2;
  cookieSource: CookieSource;
  browser: string;
  browserAccess: Record<string, boolean>;
  cookieProfile: string;
  streamCookieSource: "same" | "browser";
  legacyLogin?: LegacyLogin;
  homeSource: "youtube" | "ytmusic";
  sendPlayback: boolean;
  downloadPath: string;
  prefetchPercent: number;
  crossfadeSeconds: number;
  silenceSkip: boolean;
  metadataAutoEnrich: "off" | "new";
  tagYoutubeMusic: boolean;
  tagMusicBrainz: boolean;
  tagDeezer: boolean;
  ytdlpChannel: YtdlpChannel;
  ytdlpNightlyAsked: boolean;
  language: string;
  region: string;
  lyricsAutoCaptions: boolean;
  discordStatus: boolean;
  subscribeMode: "ask" | "youtube" | "melo";
  playFrom: "order" | "auto";
  playOrder?: string[];
  hideUnplayable: boolean;
  videoRanking: "order" | "auto";
  videoOrder?: string[];
  videoExtras: "skip" | "play";
  videoLong: "skip" | "map";
  videoArtwork: "keep" | "replace";
  merge: "exact" | "likely" | "off";
  matchBySound: "played" | "always";
  groupInSearch: boolean;
  names?: NameEntry[];
  namesReach: NamesReach;
  namesReachPicked?: true;
  history: boolean;
  scrobblers: Record<string, boolean>;
  sendLikes: boolean;
  scrobblerLikes: Record<string, boolean>;
  accountSalt?: string;
  accountEpochs?: Record<string, number>;
  accountMoves?: Array<{ plugin: string; from: string; to: string | null }>;
  ui: Record<string, unknown>;
  sources: { suggestions?: string[]; stations?: string[]; search?: string[]; home?: string[] };
  home: string;
  homeLayout: "turns" | "grouped";
  proxy: "system" | "none" | "custom";
  proxyUrl: string;
  suggestionsMode: SourceMode;
  stationsMode: SourceMode;
  plugins: {
    enabled: Record<string, boolean>;
    grants?: Record<string, PluginGrants>;
    settings?: Record<string, Record<string, unknown>>;
    sources?: Record<string, string>;
    devFolders?: string[];
    instances?: Record<string, InstanceRecord>;
    retired?: Record<string, string>;
  };
}

const FILE = "settings.v2.json";

export function defaultSettings(): SettingsV2 {
  return {
    version: 2,
    cookieSource: "guest",
    browser: "firefox",
    browserAccess: {},
    cookieProfile: "Default",
    streamCookieSource: "same",
    homeSource: "youtube",
    sendPlayback: true,
    downloadPath: join(musicDir(), "melo"),
    prefetchPercent: 50,
    crossfadeSeconds: 0,
    silenceSkip: true,
    metadataAutoEnrich: "new",
    tagYoutubeMusic: true,
    tagMusicBrainz: true,
    tagDeezer: true,
    ytdlpChannel: "stable",
    ytdlpNightlyAsked: false,
    language: "",
    region: "",
    lyricsAutoCaptions: false,
    discordStatus: false,
    subscribeMode: "ask",
    playFrom: "order",
    hideUnplayable: true,
    videoRanking: "order",
    videoExtras: "skip",
    videoLong: "skip",
    videoArtwork: "replace",
    merge: "likely",
    matchBySound: "played",
    groupInSearch: true,
    namesReach: "generated",
    history: true,
    scrobblers: {},
    sendLikes: true,
    scrobblerLikes: {},
    ui: {},
    sources: {},
    home: "youtube",
    homeLayout: "turns",
    proxy: "system",
    proxyUrl: "",
    suggestionsMode: "follow",
    stationsMode: "follow",
    plugins: { enabled: {}, grants: {}, settings: {} },
  };
}

export function proxySettingsOf(s: Partial<SettingsV2>): { proxy: "system" | "none" | "custom"; proxyUrl: string } {
  return { proxy: s.proxy === "none" || s.proxy === "custom" ? s.proxy : "system",
           proxyUrl: typeof s.proxyUrl === "string" ? s.proxyUrl : "" };
}

export interface IdentitySettings { merge: "exact" | "likely" | "off"; matchBySound: "played" | "always"; groupInSearch: boolean }

export function identitySettingsOf(s: Partial<SettingsV2>): IdentitySettings {
  return {
    merge: s.merge === "exact" || s.merge === "off" ? s.merge : "likely",
    matchBySound: s.matchBySound === "always" ? "always" : "played",
    groupInSearch: typeof s.groupInSearch === "boolean" ? s.groupInSearch : true,
  };
}

export interface VideoSettings {
  videoRanking: "order" | "auto"; videoOrder: string[] | null;
  videoExtras: "skip" | "play"; videoLong: "skip" | "map"; videoArtwork: "keep" | "replace";
}

export function videoSettingsOf(s: Partial<SettingsV2>): VideoSettings {
  const order = s.videoOrder;
  return {
    videoRanking: s.videoRanking === "auto" ? "auto" : "order",
    videoOrder: Array.isArray(order) && order.every((id) => typeof id === "string" && id) ? [...order] : null,
    videoExtras: s.videoExtras === "play" ? "play" : "skip",
    videoLong: s.videoLong === "map" ? "map" : "skip",
    videoArtwork: s.videoArtwork === "keep" ? "keep" : "replace",
  };
}

export interface PlaySettings {
  history: boolean; scrobblers: Record<string, boolean>; sendLikes: boolean; scrobblerLikes: Record<string, boolean>;
}

const switches = (raw: unknown): Record<string, boolean> => raw && typeof raw === "object" && !Array.isArray(raw)
  ? Object.fromEntries(Object.entries(raw).filter(([, on]) => typeof on === "boolean")) : {};

export function playSettingsOf(s: Partial<SettingsV2>): PlaySettings {
  return { history: typeof s.history === "boolean" ? s.history : true, scrobblers: switches(s.scrobblers),
           sendLikes: typeof s.sendLikes === "boolean" ? s.sendLikes : true, scrobblerLikes: switches(s.scrobblerLikes) };
}

export type SourceMode = "follow" | "order" | "unified";
export interface SourceModes { home: string; homeLayout: "turns" | "grouped"; suggestionsMode: SourceMode; stationsMode: SourceMode }

const modeOf = (v: unknown): SourceMode => v === "order" || v === "unified" ? v : "follow";
export function sourceModesOf(s: Partial<SettingsV2>): SourceModes {
  return {
    home: typeof s.home === "string" && s.home ? s.home : "youtube",
    homeLayout: s.homeLayout === "grouped" ? "grouped" : "turns",
    suggestionsMode: modeOf(s.suggestionsMode),
    stationsMode: modeOf(s.stationsMode),
  };
}

export function fromSaved(raw: Partial<SettingsV2>): SettingsV2 {
  const s: SettingsV2 = { ...defaultSettings(), ...raw, version: 2 };
  Object.assign(s, identitySettingsOf(raw), playSettingsOf(raw), sourceModesOf(raw));
  if (!raw.browserAccess || typeof raw.browserAccess !== "object") s.browserAccess = accessFromUse(s);
  if (!isLegacyLogin(s.legacyLogin)) delete s.legacyLogin;
  if (!isObject(s.ui)) s.ui = {};
  s.namesReach = namesReachOf(raw);
  s.ui = retiredArtKeys(s.ui);
  const carried = discordFromPlugin(s);
  if (carried) s.ui = { ...s.ui, ...carried };
  return s;
}

export const isLegacyLogin = (v: unknown): v is LegacyLogin => v === "used" || v === "on" || v === "off";
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const DISCORD_KEYS = ["discordAppId", "discordLinkButton", "discordWhilePaused"];
function pluginStoredClientId(): string {
  try {
    const v = JSON.parse(readFileSync(join(dataDir(), "plugin-data", "discord-presence", "storage.json"), "utf-8"))?.clientId;
    return typeof v === "string" ? v.trim() : "";
  } catch { return ""; }
}
export function discordFromPlugin(s: SettingsV2, storedId: () => string = pluginStoredClientId): Record<string, unknown> | null {
  const ui = isObject(s.ui) ? s.ui : {};
  if (DISCORD_KEYS.some((k) => k in ui)) return null;
  const saved = s.plugins?.settings?.["discord-presence"];
  const v: Record<string, unknown> = isObject(saved) ? saved : {};
  const out: Record<string, unknown> = {};
  const id = typeof v.clientId === "string" && v.clientId.trim() ? v.clientId.trim() : storedId();
  if (id) out.discordAppId = id;
  if (v.showButton === false) out.discordLinkButton = false;
  if (v.hideWhenPaused === false) out.discordWhilePaused = "show";
  return Object.keys(out).length ? out : null;
}

export function accessFromUse(s: SettingsV2): Record<string, boolean> {
  const b = String(s.browser ?? "").toLowerCase();
  if (!b) return {};
  const grants = Object.entries(s.plugins?.grants ?? {});
  const pluginReads = grants.some(([id, g]) => s.plugins?.enabled?.[id] === true && (g?.browserStorage?.length ?? 0) > 0);
  return s.cookieSource === "browser" || s.streamCookieSource === "browser" || pluginReads ? { [b]: true } : {};
}

let cached: SettingsV2 | null = null;
let settingsReadFailed = false;

export function loadSettings(): SettingsV2 {
  if (cached) return cached;
  const p = join(dataDir(), FILE);
  let loaded: SettingsV2;
  if (!existsSync(p)) {
    loaded = defaultSettings();
  } else {
    try {
      const raw = JSON.parse(readFileSync(p, "utf-8"));
      loaded = fromSaved(raw);
    } catch (e) {
      const bak = backupPath(p);
      let recovered: SettingsV2 | null = null;
      if (bak) {
        try {
          recovered = fromSaved(JSON.parse(readFileSync(bak, "utf-8")));
          process.stderr.write(`[settings] ${p} is unreadable; recovered from the backup\n`);
        } catch { }
      }
      if (recovered) {
        loaded = recovered;
      } else {
        settingsReadFailed = true;
        process.stderr.write(`[settings] ${p} exists but will not parse (${String(e)}). NOT overwriting it; this session uses defaults and will not save.\n`);
        loaded = defaultSettings();
      }
    }
  }
  cached = loaded;
  return loaded;
}

export function tagServicesOf(s: Pick<SettingsV2, "tagYoutubeMusic" | "tagMusicBrainz" | "tagDeezer"> & { ui?: Record<string, unknown> }): TagServices {
  return { ytmusic: s.tagYoutubeMusic !== false, musicbrainz: s.tagMusicBrainz !== false, deezer: s.tagDeezer !== false,
           acoustid: s.ui?.tagAcoustid !== false,
           acoustidKey: typeof s.ui?.acoustidApiKey === "string" ? s.ui.acoustidApiKey : "",
           acoustidUserKey: typeof s.ui?.acoustidUserKey === "string" ? s.ui.acoustidUserKey.trim() : "" };
}

export function autoTagEnabled(v: string | undefined): boolean {
  return v === "new";
}

const COOKIE_IDENTITY_KEYS = ["cookieSource", "cookieProfile", "browser", "streamCookieSource"] as const;

export function touchesCookieIdentity(patch: Partial<SettingsV2>): boolean {
  return COOKIE_IDENTITY_KEYS.some((k) => patch[k] !== undefined);
}

export function refreshSettingsBackup(): void {
  if (!settingsReadFailed) backupOnce(join(dataDir(), FILE));
}

export function saveSettings(patch: Partial<SettingsV2>, removeUi: string[] = []): SettingsV2 {
  const current = loadSettings();
  if (patch.names !== undefined) {
    const names = namesPatch(namesListOf({ names: patch.names }));
    patch = { ...patch, ...names, ui: { ...patch.ui, ...names.ui } };
  }
  if (patch.namesReach !== undefined) patch = { ...patch, namesReachPicked: true };
  const merged: SettingsV2 = { ...current, ...patch, version: 2 };
  if (patch.ui) merged.ui = { ...current.ui, ...patch.ui };
  if (removeUi.length) {
    const ui = { ...(merged.ui ?? {}) } as Record<string, unknown>;
    for (const k of removeUi) delete ui[k];
    merged.ui = ui as SettingsV2["ui"];
  }
  if (settingsReadFailed) {
    process.stderr.write("[settings] refusing to save over settings that failed to load\n");
    cached = merged;
    return merged;
  }
  const path = join(dataDir(), FILE);
  backupOnce(path);
  writeFileAtomic(path, JSON.stringify(merged, null, 2), 0o600);
  try { chmodSync(path, 0o600); } catch { }
  cached = merged;
  return merged;
}

export type NameEntry = "app" | "latin" | "original";
export type NamesReach = "library" | "generated" | "fetched";
const NAME_ENTRIES: NameEntry[] = ["original", "app", "latin"];

export function namesListOf(s: Partial<SettingsV2>): NameEntry[] {
  const ui = isObject(s.ui) ? s.ui : {};
  if (!Array.isArray(s.names) || ui.nameScript !== ui.nameScriptSeen)
    return ui.nameScript === "app" ? ["app", "original", "latin"] : ["original", "app", "latin"];
  const list = [...new Set(s.names.filter((e): e is NameEntry => NAME_ENTRIES.includes(e)))];
  return [...list, ...NAME_ENTRIES.filter((e) => !list.includes(e))];
}

export function namesPatch(list: NameEntry[]): Partial<SettingsV2> {
  const script = list[0] === "app" ? "app" : "original";
  return { names: list, ui: { nameScript: script, nameScriptSeen: script } };
}

const ART_SOURCES_KNOWN = [...ART_SOURCES_DEFAULT, "jellyfin", "plex", "opensubsonic", "soundcloud", "web"];

export function retiredArtKeys(ui: Record<string, unknown>): Record<string, unknown> {
  if (!("artPriority" in ui) && !("namesBy" in ui) && !("artOrder" in ui)) return ui;
  const { artPriority, namesBy: _namesBy, artOrder: stored, ...rest } = ui;
  const kinds = Array.isArray(stored) ? stored : artPriority === "album" ? ["cover"] : artPriority === "thumbnail" ? ["video"] : [];
  const first = kinds.find((k) => k === "video" || k === "cover");
  if (first === "cover" || (first === "video" && rest.artSources !== undefined)) {
    const others = artSourcesOrder(rest.artSources, ART_SOURCES_KNOWN).filter((id) => id !== "youtube");
    rest.artSources = first === "cover" ? [...others, "youtube"] : ["youtube", ...others];
  }
  return rest;
}

export function artSourcesStoredOf(s: Partial<SettingsV2>): unknown {
  return isObject(s.ui) ? s.ui.artSources : undefined;
}

export function detailsStoredOf(s: Partial<SettingsV2>): unknown {
  return isObject(s.ui) ? s.ui.detailsOrder : undefined;
}

export function namesReachOf(s: Partial<SettingsV2>): NamesReach {
  if (s.namesReach === "library") return s.namesReachPicked === true ? "library" : "generated";
  return s.namesReach === "fetched" ? "fetched" : "generated";
}
