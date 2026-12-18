import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "path";
import vm from "node:vm";
import type { Innertube } from "youtubei.js";
import { loadSettings, localePref, type CookieSource, type SettingsV2 } from "./settings";
import { dataDir } from "./env";
import { browserCookiesAllowed } from "./browser-access";
import { isChromium } from "./browsers";
import {
  writeBrowserCookieFile,
  guestJarArgs,
  guestJarHasEntries,
  withConsent,
} from "./guest-cookies";
import { FIREFOX_JAR, firefoxJarPossible } from "./firefox-jar";
import { getDownloadedUrl, getTrackMetadata } from "./library";
import { HISTORY_ID, fetchHistoryPage } from "./account-history";
import {
  browserUnread, cookiesForHost, fetchBrowserPremium, fetchMusicAlbum, fetchMusicRadio, forgetBrowser, guestSignedIn, hasAuthCookie,
  noteKeyringFailure, resolveCookies, decodeTitle,
} from "./innertube";
import { AUDIO_FORMAT, HEAD_AUDIO_FORMAT, UNPACK_FAILED, unpackFailedMessage } from "./ytdlp-proc";
import { relayUrl } from "./stream-relay";
import { looksStale, newerNightly, updateOnEvidence, ytdlp, ytdlpChannel } from "./ytdlp";
import { notify, RpcError } from "./rpc";
import { mintPoToken, poTokenSession, heldPoToken, dropHeldPoToken, dropHeldPoTokens, type PoToken } from "./potoken";
import { noteFast } from "./stream-stats";
import { isStillAtHeight, isStillFormat, pickVideoFormat, videoCacheKey, type VideoCodec } from "./video-formats";
import { noteClientVersion } from "./client-version";
import { youtubeQuality } from "./songs/quality";
import { normalizeQuality, type Quality } from "./songs/model";
import { youtubeWatchUrl, youtubeWatchUrlFor } from "./youtube-url";

export function needsStreamRelay(url: string): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    if (u.hostname === "127.0.0.1" || u.hostname === "localhost") return false;
    return u.hostname === "googlevideo.com" || u.hostname.endsWith(".googlevideo.com");
  } catch {
    return false;
  }
}

function ytdlpHttpHeaders(data: { http_headers?: unknown }): Record<string, string> | undefined {
  const h = data.http_headers;
  if (!h || typeof h !== "object" || Array.isArray(h)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h as Record<string, unknown>)) {
    if (typeof v === "string" && v) out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}


function installEvalShim(Platform: any): void {
  if (Platform.shim.eval?.__melo) return;
  Platform.shim.eval = async (data: any, _env: Record<string, unknown>) => {
    const ctx = vm.createContext(Object.create(null));
    return vm.runInContext(
      `"use strict";(function(){\n${data.output}\n})()`, ctx, { timeout: 5000 });
  };
  Platform.shim.eval.__melo = true;
}

const FAST_STREAMS = !process.env.MELO_NO_FAST_STREAMS;

export function warmStreamSession(): void {
  if (!FAST_STREAMS) return;
  getSession().catch(() => {});
}

const sessions = new Map<string, Promise<Innertube>>();

type Identity = readonly [CookieSource, string, string];

export function mainIdentity(s: SettingsV2): Identity {
  return [s.cookieSource, s.browser, s.cookieProfile];
}

export function streamIdentity(s: SettingsV2): Identity {
  return s.streamCookieSource === "browser"
    ? ["browser", s.browser, s.cookieProfile]
    : mainIdentity(s);
}

export function resolveIdentities(s: SettingsV2): Identity[] {
  const a = mainIdentity(s), b = streamIdentity(s);
  return a.join(":") === b.join(":") ? [a] : [a, b];
}

export function resetSession(): void {
  sessions.clear();
  dropHeldPoTokens("session reset");
}

function keyOf(id: Identity): string {
  const { hl, gl } = localePref();
  return `${id.join(":")}:${hl}-${gl ?? ""}`;
}

export function sessionCookie(cookies: { domain: string; name: string; value: string }[]): string | undefined {
  const yt = cookiesForHost(cookies, "www.youtube.com");
  return yt.length ? yt.map((c) => `${c.name}=${c.value}`).join("; ") : undefined;
}

function buildSession([source, browser, profile]: Identity): Promise<Innertube> {
  return (async () => {
    const { Innertube, UniversalCache, Platform } = await import("youtubei.js");
    installEvalShim(Platform);
    let cookie: string | undefined;
    try {
      cookie = sessionCookie(await resolveCookies(source, browser, profile));
    } catch { }
    const pot = await poTokenSession();
    const { hl, gl } = localePref();
    const yt = await Innertube.create({
      cache: new UniversalCache(true, join(dataDir(), "yjs-cache")),
      cookie,
      lang: hl,
      location: gl,
      ...(pot ? { po_token: await pot.mint(pot.visitorData), visitor_data: pot.visitorData } : {}),
    });
    const ads = await adContextFor(source, browser);
    if (ads) withAdPlaybackContext(yt.session.actions as never);
    console.error(`[streams] session ready (${source}; ad context ${ads ? "on" : "off"})`);
    return yt;
  })();
}

const AD_CONTEXT_CLIENTS = new Set(["MWEB", "YTMUSIC"]);

let premiumOf: (browser: string) => Promise<boolean | null> = fetchBrowserPremium;
export function setPremiumForTest(f: ((browser: string) => Promise<boolean | null>) | null): void {
  premiumOf = f ?? fetchBrowserPremium;
}
async function adContextFor(source: CookieSource, browser: string): Promise<boolean> {
  return source !== "browser" || (await premiumOf(browser)) === false;
}

type Execute = (endpoint: string, args?: any) => Promise<unknown>;
export function withAdPlaybackContext(actions: { execute: Execute }): void {
  const execute = actions.execute.bind(actions);
  actions.execute = (endpoint, args) => execute(endpoint,
    /(^|\/)player$/.test(endpoint) && AD_CONTEXT_CLIENTS.has(args?.client)
      ? { ...args, playbackContext: { ...args.playbackContext, adPlaybackContext: { pyv: true } } }
      : args);
}

function getSessionFor(id: Identity): Promise<Innertube> {
  const key = keyOf(id);
  let p = sessions.get(key);
  if (!p) {
    const s = loadSettings();
    const live = new Set([...resolveIdentities(s), mainIdentity(s)].map(keyOf));
    for (const k of [...sessions.keys()]) if (!live.has(k)) sessions.delete(k);
    const built = sessionBuilder(id);
    built.catch(() => { if (sessions.get(key) === built) sessions.delete(key); });
    sessions.set(key, built);
    p = built;
  }
  return p;
}

function getSession(): Promise<Innertube> {
  return getSessionFor(mainIdentity(loadSettings()));
}

export function mainSession(): Promise<Innertube> { return getSession(); }

export async function videoWords(videoId: string): Promise<{ title: string; artist: string } | null> {
  const info = await (await getSession()).getBasicInfo(videoId, { client: "YTMUSIC" as never });
  const b = info.basic_info;
  return b?.title ? { title: decodeTitle(b.title), artist: b.author ?? "" } : null;
}

let sessionBuilder: (id: Identity) => Promise<Innertube> = buildSession;
export function setSessionBuilderForTest(b: ((id: Identity) => Promise<Innertube>) | null): void {
  sessionBuilder = b ?? buildSession;
  sessions.clear();
}

const FAST_CLIENTS = ["YTMUSIC", "MWEB"] as const;

const GONE = /^(?:(?:this )?video (?:is )?unavailable|this video isn.t available anymore|this video is private|private video|this video has been removed\b.*|this video is no longer available\b.*)\.?$/i;
const GONE_COMPANION = /granted access/i;
function goneSaid(parts: string[]): boolean {
  return parts.some((p) => GONE.test(p.trim())) && parts.every((p) => GONE.test(p.trim()) || GONE_COMPANION.test(p));
}

type Playability = { status?: string; reason?: string; error_screen?: unknown };

export function ageStatus(status: string | undefined, reason: string): boolean {
  return status === "AGE_VERIFICATION_REQUIRED" || status === "AGE_CHECK_REQUIRED"
    || (status === "LOGIN_REQUIRED" && isAgeGated(reason));
}

function ageClient(signedIn: boolean): string {
  return signedIn ? "WEB_CREATOR" : "WEB_EMBEDDED";
}

export function speechLanguageOf(info: { captions?: { caption_tracks?: Array<{ kind?: string; language_code?: string }> } }):
  string | undefined {
  return info.captions?.caption_tracks?.find((c) => c.kind === "asr" && c.language_code)?.language_code;
}

let speechHook: ((videoId: string, lang: string) => void) | null = null;
export function onSpeechLanguage(fn: typeof speechHook): void { speechHook = fn; }

export async function playableInfo(
  yt: Innertube, videoId: string, tag: string, signedIn: () => Promise<boolean> = async () => false,
): Promise<{ info: Awaited<ReturnType<Innertube["getBasicInfo"]>>; client: string } | { why: string; region?: string; gone?: string; age?: string }> {
  const why: string[] = [];
  let region: string | undefined;
  let gone: string | undefined;
  let age: string | undefined;
  const clients: string[] = [...FAST_CLIENTS];
  for (let i = 0; i < clients.length; i++) {
    const client = clients[i];
    let st: Playability | undefined;
    let thrown: string | undefined;
    try {
      const info = await yt.getBasicInfo(videoId, { client: client as never });
      st = info.playability_status;
      if (st?.status === "OK") {
        if (why.length) console.error(`[${tag}] innertube ${why.join(", ")} for ${videoId}; ${client} answered`);
        return { info, client };
      }
    } catch (e) {
      st = (e as { info?: Playability }).info;
      thrown = `${client} failed: ${String(e).split("\n")[0]}`;
    }
    const sub = (st?.error_screen as { subreason?: { toString(): string } } | undefined)?.subreason?.toString();
    const parts = [st?.reason ?? "", sub && sub !== "N/A" ? sub : ""].filter(Boolean);
    const said = parts.join(": ");
    if (thrown || !isRegionLocked(said)) region = "";
    else if (region !== "") region ??= sub && isRegionLocked(sub) ? sub : st?.reason;
    if (ageStatus(st?.status, said) && age === undefined) {
      age = said || st!.status!;
      clients.splice(i + 1, clients.length, ageClient(await signedIn()));
    }
    if (!st?.status || !goneSaid(parts)) gone = "";
    else if (gone !== "") gone = parts.filter((p) => GONE.test(p.trim())).pop();
    why.push(thrown ?? `${client} ${st?.status ?? "unknown"}${said ? ` (${said})` : ""}`);
  }
  return { why: `playability ${why.join(", ")}`, ...(region ? { region } : {}), ...(gone ? { gone } : {}), ...(age ? { age } : {}) };
}

export interface PlayerTracking {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tracking: any;
  lengthSeconds: string;
  channelId: string;
  clientName: string;
  clientVersion: string;
}

export function visitorId(visitorData: string): string {
  try {
    const b = Buffer.from(decodeURIComponent(visitorData), "base64url");
    return b[0] === 0x0a && b[1] > 0 && b.length >= 2 + b[1] ? b.subarray(2, 2 + b[1]).toString("latin1") : "";
  } catch { return ""; }
}

let trackSessionKey = "";
let trackSessionP: Promise<Innertube> | null = null;

function trackSession([source, browser, profile]: Identity, visitorData: string): Promise<Innertube> {
  const key = `${source}:${browser}:${profile}:${visitorId(visitorData) || visitorData}`;
  if (trackSessionP && trackSessionKey === key) return trackSessionP;
  const p = (async () => {
    const { Innertube, UniversalCache, Platform } = await import("youtubei.js");
    installEvalShim(Platform);
    let cookie: string | undefined;
    try { cookie = sessionCookie(await resolveCookies(source, browser, profile)); } catch { }
    const pot = await poTokenSession();
    const { hl, gl } = localePref();
    return Innertube.create({
      cache: new UniversalCache(true, join(dataDir(), "yjs-cache")),
      cookie, lang: hl, location: gl, visitor_data: visitorData,
      ...(pot ? { po_token: await pot.mint(visitorData) } : {}),
    });
  })();
  p.catch(() => { if (trackSessionP === p) trackSessionP = null; });
  trackSessionKey = key;
  trackSessionP = p;
  return p;
}

export async function playerTracking(
  videoId: string, visitorData: string, source: CookieSource, browser: string, profile: string,
): Promise<PlayerTracking | null> {
  if (!FAST_STREAMS) return null;
  const yt = visitorData ? await trackSession([source, browser, profile], visitorData) : await getSessionFor([source, browser, profile]);
  const { Constants } = await import("youtubei.js");
  for (const client of FAST_CLIENTS) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const r: any = await yt.actions.execute("/player", {
        videoId, client, racyCheckOk: true, contentCheckOk: true, parse: false,
        playbackContext: { adPlaybackContext: { pyv: true }, contentPlaybackContext: {
          vis: 0, splay: false, lactMilliseconds: "-1", signatureTimestamp: yt.session.player?.signature_timestamp,
        } },
        ...(yt.session.po_token ? { serviceIntegrityDimensions: { poToken: yt.session.po_token } } : {}),
      });
      const d = r?.data;
      if (d?.playabilityStatus?.status !== "OK" || !d?.playbackTracking) {
        const st = d?.playabilityStatus;
        console.error(`[streams] ${client} player for tracking: ${st?.status ?? "no status"}${st?.reason ? ` (${st.reason})` : ""}${!d?.playbackTracking ? " (no playbackTracking)" : ""}`);
        continue;
      }
      const c = Constants.CLIENTS[client];
      return {
        tracking: d.playbackTracking,
        lengthSeconds: String(d.videoDetails?.lengthSeconds ?? ""),
        channelId: String(d.videoDetails?.channelId ?? ""),
        clientName: c.NAME,
        clientVersion: c.VERSION,
      };
    } catch (e) {
      console.error(`[streams] ${client} player for tracking failed: ${String(e).split("\n")[0]}`);
    }
  }
  return null;
}

export function withVideoPot(url: string, token: string): string {
  const stripped = url.replace(/([?&])pot=[^&]*/, "$1");
  return `${stripped}${stripped.includes("?") ? "&" : "?"}pot=${token}`;
}

const AUDIO_QUALITY: Record<string, number> = { AUDIO_QUALITY_LOW: 0, AUDIO_QUALITY_MEDIUM: 1, AUDIO_QUALITY_HIGH: 2 };
export function pickAudioFormat<F extends { itag?: number | string; mime_type?: string; audio_channels?: number; is_drc?: boolean;
                                            audio_quality?: string; bitrate?: number }>(fmts: F[], o: { low?: boolean } = {}): F | undefined {
  const rank = (f: F) => (AUDIO_QUALITY[f.audio_quality ?? ""] ?? 0) * 1e7 + (f.bitrate ?? 0) - (f.is_drc ? 5e6 : 0);
  const stereo = fmts.filter((f) => (f.audio_channels ?? 2) <= 2);
  if (o.low) {
    const plain = stereo.filter((f) => !f.is_drc);
    const itag = (n: number) => plain.find((f) => Number(f.itag) === n);
    return itag(249) ?? itag(139) ?? [...plain].sort((a, b) => (a.bitrate ?? Infinity) - (b.bitrate ?? Infinity))[0] ?? stereo[0] ?? fmts[0];
  }
  const best = (re: RegExp) => stereo.filter((f) => re.test(f.mime_type ?? "")).sort((a, b) => rank(b) - rank(a))[0];
  return best(/opus/) ?? best(/mp4a/) ?? stereo[0] ?? fmts[0];
}

type Declined = { why?: string; region?: string; gone?: string; age?: string };

async function innertubeStream(
  videoId: string, id: Identity, declined: Declined = {}, low = false,
): Promise<CachedStream | null> {
  const decline = (why: string) => {
    console.error(`[streams] innertube declined ${videoId}: ${why}`);
    declined.why = why;
    return null;
  };
  const held = low ? null : heldPoToken(videoId);
  const pot = held ? null : await poTokenSession();
  if (!held && !pot) return decline("no PO token session");
  const yt = await getSessionFor(id);
  const played = await playableInfo(yt, videoId, "streams", () => identitySignedIn(id));
  if ("why" in played) {
    if (played.region) declined.region = played.region;
    if (played.gone) declined.gone = played.gone;
    if (played.age) declined.age = played.age;
    return decline(played.why);
  }
  const info = played.info;
  const heard = speechLanguageOf(info as never);
  console.error(heard ? `[streams] heard ${heard} (${videoId}, ${played.client})` : `[streams] no asr (${videoId}, ${played.client})`);
  if (heard) speechHook?.(videoId, heard);
  const fmts = (info.streaming_data?.adaptive_formats ?? [])
    .filter((f: any) => f.has_audio && !f.has_video);
  const pick = pickAudioFormat(fmts, { low });
  if (!pick) return decline("no audio-only format");
  const deciphered = await pick.decipher(yt.session.player);
  if (typeof deciphered !== "string" || !deciphered.startsWith("http"))
    return decline("decipher produced no url");
  let url = withVideoPot(deciphered, held ?? await pot!.mint(videoId));

  const clen = Number(/[?&]clen=(\d+)/.exec(url)?.[1] ?? 0);
  if (!clen) return decline("url carries no clen");
  const tail = async (u: string) => {
    const r = await fetch(u, { headers: { Range: `bytes=${clen - 1}-${clen - 1}` } }).catch(() => null);
    r?.body?.cancel?.();
    return r;
  };
  let probe = await tail(url);
  if (held && probe?.status === 403) {
    dropHeldPoTokens(`refused for ${videoId}`);
    const fresh = await poTokenSession();
    if (!fresh) return decline("held token refused; no PO token session");
    url = withVideoPot(deciphered, await fresh.mint(videoId));
    probe = await tail(url);
  }
  if (!probe || probe.status !== 206) {
    return decline(`url walled (${probe?.status ?? "no response"})`);
  }

  const b = info.basic_info;
  return {
    videoId,
    raw: url,
    headers: undefined,
    title: decodeTitle(b.title ?? ""),
    channel: b.author ?? "",
    ...(typeof b.channel_id === "string" && b.channel_id ? { channelId: b.channel_id } : {}),
    duration: b.duration ?? 0,
    thumbnail: b.thumbnail?.[0]?.url ?? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    expiresAt: cacheExpiryMs(url),
    source: `${played.client} itag ${pick.itag}`,
    ...qualityOf(pick.itag, youtubeLoudness(pick)),
    ...(pick.itag ? { format: String(pick.itag) } : {}),
  };
}

function hmsToSeconds(t: string): number {
  const parts = t.split(":").map((x) => parseInt(x, 10));
  if (parts.some(Number.isNaN)) return 0;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

function flatFromInnertube(v: any): FlatTrack | null {
  const id = v?.content_id ?? v?.id ?? v?.video_id;
  if (typeof id !== "string" || id.length !== 11) return null;

  const md = v?.metadata;
  const title = decodeTitle(md?.title?.text ?? v?.title?.text ?? v?.title?.runs?.[0]?.text ?? "");

  let channel = v?.author?.name ?? v?.author?.text ?? "";
  let views = "";
  let age = "";
  for (const row of md?.metadata?.metadata_rows ?? []) {
    for (const part of row?.metadata_parts ?? []) {
      const t = part?.text?.text;
      if (typeof t !== "string" || !t) continue;
      if (/^[\d.,]+[KMB]?\s+views?$/i.test(t)) views = t;
      else if (/ago$/.test(t)) age = t;
      else if (!channel) channel = t;
    }
  }

  let duration = v?.duration?.seconds ?? v?.duration_seconds ?? 0;
  if (!duration) {
    for (const ov of v?.content_image?.overlays ?? []) {
      for (const b of ov?.badges ?? []) {
        if (typeof b?.text === "string" && /^\d+(:\d\d)+$/.test(b.text)) {
          duration = hmsToSeconds(b.text);
          break;
        }
      }
      if (duration) break;
    }
  }

  const imgs = v?.content_image?.image ?? v?.thumbnails ?? v?.thumbnail ?? [];
  const channelId = typeof v?.author?.id === "string" && v.author.id.startsWith("UC") ? v.author.id : "";
  const setVideoId = typeof v?.set_video_id === "string" ? v.set_video_id : "";
  return {
    id, title, channel, duration, views, age, ...(channelId ? { channelId } : {}), ...(setVideoId ? { setVideoId } : {}),
    thumbnail: imgs[0]?.url ?? `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
  };
}

type ListKind = "playlist" | "watchnext" | "panel" | "history";

interface ListSession {
  kind: ListKind;
  playlistId: string;
  page: any;
  lastId: string;
  seen: Set<string>;
  exhausted: boolean;
  at: number;
}

const listSessions = new Map<string, ListSession>();
const LIST_SESSION_TTL_MS = 30 * 60 * 1000;
const LIST_SESSION_MAX = 16;

function reapListSessions(): void {
  const cutoff = Date.now() - LIST_SESSION_TTL_MS;
  for (const [k, v] of listSessions) if (v.at < cutoff) listSessions.delete(k);
  while (listSessions.size > LIST_SESSION_MAX) {
    let lru = "";
    let lruAt = Infinity;
    for (const [k, v] of listSessions) if (v.at < lruAt) { lruAt = v.at; lru = k; }
    if (!lru) break;
    listSessions.delete(lru);
  }
}

function pushUnique(s: ListSession, rows: (FlatTrack | null)[], out: FlatTrack[]): number {
  let added = 0;
  for (const f of rows) {
    if (f && !s.seen.has(f.id)) { s.seen.add(f.id); out.push(f); added++; }
  }
  return added;
}

function panelOf(data: any): any {
  const found: { p: any } = { p: null };
  const walk = (o: any): void => {
    if (!o || typeof o !== "object" || found.p) return;
    if (Array.isArray(o.contents) && o.contents.some((c: any) => c?.playlistPanelVideoRenderer)) {
      found.p = o;
      return;
    }
    for (const v of Object.values(o)) walk(v);
  };
  walk(data);
  return found.p;
}

function collectFrom(s: ListSession, out: FlatTrack[]): number {
  if (s.kind === "history") return pushUnique(s, s.page?.tracks ?? [], out);
  if (s.kind === "playlist") return pushUnique(s, (s.page?.items ?? []).map(flatFromInnertube), out);
  if (s.kind === "watchnext") return pushUnique(s, (s.page?.watch_next_feed ?? []).map(flatFromInnertube), out);
  const items = (s.page?.contents ?? []).map((c: any) => flatFromPanelItem(c?.playlistPanelVideoRenderer));
  const n = pushUnique(s, items, out);
  const ids = (s.page?.contents ?? [])
    .map((c: any) => c?.playlistPanelVideoRenderer?.videoId).filter(Boolean);
  if (ids.length) s.lastId = ids[ids.length - 1];
  return n;
}

const historyWho = () => [...mainIdentity(loadSettings())] as [CookieSource, string, string];

async function advanceSession(s: ListSession): Promise<void> {
  if (s.kind === "history") {
    if (!s.page?.continuation) { s.exhausted = true; return; }
    s.page = await fetchHistoryPage(historyWho(), s.page.continuation);
    if (!s.page.continuation) s.exhausted = true;
  } else if (s.kind === "playlist") {
    if (!s.page?.has_continuation) { s.exhausted = true; return; }
    s.page = await s.page.getContinuation();
  } else if (s.kind === "watchnext") {
    s.page = await s.page.getWatchNextContinuation();
  } else {
    const yt = await getSession();
    const res: any = await yt.actions.execute("/next",
      { playlistId: s.playlistId, videoId: s.lastId, client: "WEB" });
    s.page = panelOf(res?.data);
    if (!s.page) s.exhausted = true;
  }
}

export interface OpenedList { title: string; tracks: FlatTrack[]; cursor: string; api: string }

async function openList(playlistId: string, want: number): Promise<OpenedList | null> {
  const t0 = Date.now();
  const yt = playlistId === HISTORY_ID ? null as unknown as Innertube : await getSession();
  reapListSessions();

  const mk = (kind: ListKind, page: any, seed: string): ListSession =>
    ({ kind, playlistId, page, lastId: "", seen: new Set(seed ? [seed] : []),
       exhausted: false, at: Date.now() });

  let s: ListSession | null = null;
  let title = "";
  const seed = mixSeedVideoId(playlistId);
  if (playlistId === HISTORY_ID) {
    s = mk("history", await fetchHistoryPage(historyWho()), "");
    title = "History";
    if (!s.page.continuation) s.exhausted = true;
  } else if (seed) {
    try {
      const res: any = await yt.actions.execute("/next", { playlistId, client: "WEB" });
      const panel = panelOf(res?.data);
      if (panel) s = mk("panel", panel, "");
    } catch (e) {
      console.error(`[streams] mix panel failed for ${playlistId}: ${String(e).split("\n")[0]}`);
    }
    if (!s) s = mk("watchnext", await yt.getInfo(seed), seed);
  } else {
    try {
      const page: any = await yt.getPlaylist(playlistId);
      s = mk("playlist", page, "");
      title = page?.info?.title ?? "";
    } catch (e) {
      console.error(`[streams] getPlaylist rejected ${playlistId}: ${String(e).split("\n")[0]}`);
      if (playlistId.startsWith("RD")) {
        const res: any = await yt.actions.execute("/next", { playlistId, client: "WEB" });
        const panel = panelOf(res?.data);
        if (panel) s = mk("panel", panel, "");
      }
    }
  }
  if (!s) return null;

  const tracks: FlatTrack[] = [];
  collectFrom(s, tracks);
  if (s.kind === "playlist" && !s.page?.has_continuation) s.exhausted = true;
  let guard = 0;
  while (tracks.length < want && !s.exhausted && guard++ < RADIO_MAX_PAGES) {
    try { await advanceSession(s); } catch { s.exhausted = true; break; }
    if (collectFrom(s, tracks) === 0) s.exhausted = true;
  }
  if (!tracks.length) return null;

  let cursor = "";
  if (!s.exhausted) { cursor = randomUUID(); listSessions.set(cursor, s); }
  const api = s.kind === "history" ? "history" : s.kind === "playlist" ? "getPlaylist"
            : s.kind === "watchnext" ? "watch-next(getInfo)" : "next-panel";
  console.error(`[list] ${playlistId} api=${api} tracks=${tracks.length} want=${want} ` +
                `more=${cursor ? "yes" : "no"} in ${Date.now() - t0}ms`);
  return { title, tracks, cursor, api };
}

export async function moreList(cursor: string, _want?: number) {
  const s = listSessions.get(cursor);
  if (!s) {
    console.error(`[list] MORE cursor unknown (expired or evicted); ` +
                  `${listSessions.size} live session(s)`);
    return { ok: false as const, error: "expired" };
  }
  const t0 = Date.now();
  s.at = Date.now();
  const tracks: FlatTrack[] = [];
  let guard = 0;
  let dud = 0;
  while (tracks.length === 0 && !s.exhausted && guard++ < RADIO_MAX_PAGES) {
    try { await advanceSession(s); } catch { s.exhausted = true; break; }
    if (collectFrom(s, tracks) === 0) { if (++dud >= 2) s.exhausted = true; }
  }
  if (s.kind === "playlist" && !s.page?.has_continuation) s.exhausted = true;
  if (s.exhausted) listSessions.delete(cursor);
  console.error(`[list] ${s.playlistId} api=${s.kind} MORE tracks=${tracks.length} ` +
                `more=${s.exhausted ? "no" : "yes"} in ${Date.now() - t0}ms`);
  return { ok: true as const, tracks, cursor: s.exhausted ? "" : cursor };
}

const RADIO_TARGET = 50;
const RADIO_MAX_PAGES = 4;
const MIX_FIRST_PAGE = 20;
const LIST_FIRST_PAGE = 1;

function mixSeedVideoId(playlistId: string): string {
  const seeded = (s: string) => (s.length === 11 ? s : "");
  if (playlistId.startsWith("RDAMVM")) return seeded(playlistId.slice(6));
  if (playlistId.startsWith("RDMM")) return seeded(playlistId.slice(4));
  if (/^RD(AMPL|CLAK|GM|EM|TM)/.test(playlistId)) return "";
  if (playlistId.startsWith("RD")) return seeded(playlistId.slice(2));
  return "";
}

function flatFromPanelItem(v: any): FlatTrack | null {
  const id = v?.videoId;
  if (typeof id !== "string" || id.length !== 11) return null;
  const thumbs = v?.thumbnail?.thumbnails ?? [];
  return {
    id,
    title: decodeTitle(v?.title?.simpleText ?? v?.title?.runs?.[0]?.text ?? ""),
    channel: v?.shortBylineText?.runs?.[0]?.text ?? v?.longBylineText?.runs?.[0]?.text ?? "",
    ...panelChannelId(v),
    duration: hmsToSeconds(v?.lengthText?.simpleText ?? ""),
    thumbnail: thumbs[thumbs.length - 1]?.url ?? `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
  };
}

function panelChannelId(v: any): { channelId?: string } {
  for (const r of [...(v?.shortBylineText?.runs ?? []), ...(v?.longBylineText?.runs ?? [])]) {
    const id = r?.navigationEndpoint?.browseEndpoint?.browseId;
    if (typeof id === "string" && id.startsWith("UC")) return { channelId: id };
  }
  return {};
}

async function innertubeMixPanel(playlistId: string): Promise<FlatTrack[] | null> {
  const t0 = Date.now();
  const yt = await getSession();
  const res: any = await yt.actions.execute("/next", { playlistId, client: "WEB" });
  const found: { panel: any[] | null } = { panel: null };
  const walk = (o: any): void => {
    if (!o || typeof o !== "object" || found.panel) return;
    if (Array.isArray(o.contents) && o.contents.some((c: any) => c?.playlistPanelVideoRenderer)) {
      found.panel = o.contents;
      return;
    }
    for (const v of Object.values(o)) walk(v);
  };
  walk(res?.data);
  if (!found.panel) return null;
  const out: FlatTrack[] = [];
  for (const it of found.panel) {
    const f = flatFromPanelItem(it?.playlistPanelVideoRenderer);
    if (f) out.push(f);
  }
  if (!out.length) return null;
  console.error(`[list] ${playlistId} api=next-panel tracks=${out.length} in ${Date.now() - t0}ms`);
  return out;
}

interface RadioList {
  tracks: FlatTrack[];
  seen: Set<string>;
  info: any;
  at: number;
  exhausted: boolean;
}
const radioListCache = new Map<string, RadioList>();
const RADIO_LIST_TTL_MS = 5 * 60 * 1000;


async function innertubeRadio(
  playlistId: string, target: number = RADIO_TARGET,
): Promise<FlatTrack[] | null> {
  const t0 = Date.now();
  let pagesFetched = 0;
  let entry = radioListCache.get(playlistId);
  const wasCached = !!entry;
  if (entry && Date.now() - entry.at > RADIO_LIST_TTL_MS) {
    radioListCache.delete(playlistId);
    entry = undefined;
  }

  if (!entry) {
    const seed = mixSeedVideoId(playlistId);
    if (seed.length !== 11) return null;
    const yt = await getSession();
    entry = { tracks: [], seen: new Set([seed]), info: await yt.getInfo(seed),
              at: Date.now(), exhausted: false };
    collectRadioPage(entry);
    if (!entry.tracks.length) return null;
    radioListCache.set(playlistId, entry);
    while (radioListCache.size > 16) radioListCache.delete(radioListCache.keys().next().value as string);
  }

  for (let page = 1; page < RADIO_MAX_PAGES && entry.tracks.length < target && !entry.exhausted; page++) {
    try {
      entry.info = await entry.info.getWatchNextContinuation();
      pagesFetched++;
    } catch {
      entry.exhausted = true;
      break;
    }
    if (collectRadioPage(entry) === 0) entry.exhausted = true;
  }
  const out = entry.tracks.slice(0, target);
  console.error(
    `[list] ${playlistId} api=watch-next(getInfo) tracks=${out.length} want=${target} ` +
    `pool=${entry.tracks.length} pages=${wasCached ? 0 : 1}+${pagesFetched} ` +
    `${entry.exhausted ? "feedExhausted " : ""}${wasCached ? "cached " : ""}in ${Date.now() - t0}ms`);
  return out;
}

function collectRadioPage(entry: RadioList): number {
  let added = 0;
  for (const v of entry.info?.watch_next_feed ?? []) {
    const f = flatFromInnertube(v);
    if (f && !entry.seen.has(f.id)) { entry.seen.add(f.id); entry.tracks.push(f); added++; }
  }
  return added;
}

const YTDLP_COMMON = ["--js-runtimes", `node:${process.execPath}`, "--no-warnings"];

const STREAM_CLIENTS: readonly (string | null)[] = [null, "web_music", "web_embedded"];

function cookieFileHasEntries(path: string): boolean {
  try {
    return readFileSync(path, "utf8")
      .split("\n")
      .some((l) => l.trim() !== "" && !l.startsWith("#"));
  } catch {
    return false;
  }
}

function cookiesCarryIdentity(cookies: string[]): boolean {
  if (cookies[0] === "--cookies-from-browser") return true;
  if (cookies[0] === "--cookies") return cookies[1] === FIREFOX_JAR || guestJarHasEntries(cookies[1]) || cookieFileHasEntries(cookies[1]);
  return false;
}

let visitorData: string | null = null;

async function guestVisitorData(): Promise<string> {
  if (visitorData === null) {
    try {
      const res = await fetch("https://www.youtube.com", {
        headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) " +
          "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36", Cookie: withConsent("") },
      });
      const html = await res.text();
      noteClientVersion(html);
      const m = /"visitorData":"([^"]+)"/.exec(html);
      visitorData = m ? (JSON.parse(`"${m[1]}"`) as string) : "";
    } catch {
      visitorData = "";
    }
  }
  return visitorData;
}

async function streamClientArgs(
  client: string | null, haveIdentity: boolean, pot: PoToken | null, id: Identity,
): Promise<string[]> {
  if (client === null) {
    if (haveIdentity) return [];
    const vd = await guestVisitorData();
    return vd ? ["--extractor-args", `youtube:visitor_data=${vd}`] : [];
  }
  const parts = [`player_client=${client}`];
  if (client === "web_music" && await adContextFor(id[0], id[1])) parts.push("use_ad_playback_context=true");
  if (pot) {
    parts.push(`po_token=${client}.gvs+${pot.token}`, `visitor_data=${pot.visitorData}`);
  } else if (!haveIdentity) {
    const vd = await guestVisitorData();
    if (vd) parts.push(`visitor_data=${vd}`);
  }
  return ["--extractor-args", `youtube:${parts.join(";")}`];
}

async function clientsFor(id: Identity, age: boolean): Promise<readonly (string | null)[]> {
  return age && await identitySignedIn(id) ? ["web_creator", null] : STREAM_CLIENTS;
}

export function downloadAttempts(videoId: string): Array<() => Promise<string[]>> {
  let base: Promise<{ id: Identity; cookies: string[]; haveIdentity: boolean }> | null = null;
  let pot: Promise<PoToken | null> | null = null;
  const ready = () => base ??= (async () => {
    const id = streamIdentity(loadSettings());
    const cookies = await cookieArgsFor(id);
    return { id, cookies, haveIdentity: cookiesCarryIdentity(cookies) };
  })();
  const clients = knownAgeGate(videoId) ? ["web_creator", null] : STREAM_CLIENTS;
  return clients.map((client) => async () => {
    const b = await ready();
    const token = client === null ? null : await (pot ??= mintPoToken(videoId).catch(() => null));
    return [...b.cookies, ...(await streamClientArgs(client, b.haveIdentity, token, b.id)), ...YTDLP_COMMON];
  });
}

function noteKeyringFrom(cookies: string[], stderr: string | undefined): void {
  if (cookies[0] === "--cookies-from-browser") noteKeyringFailure(cookies[1], stderr);
}

async function cookieArgsFor([source, browser, profile]: Identity): Promise<string[]> {
  switch (source) {
    case "browser":
      if (browserUnread(browser) || !browserCookiesAllowed(browser)) return [];
      if (process.platform === "win32" && isChromium(browser)) {
        try {
          return ["--cookies", await writeBrowserCookieFile(browser)];
        } catch (e) {
          console.error(`[streams] ${browser} cookies: ${String(e).split("\n")[0]}`);
          return [];
        }
      }
      if (browser === "firefox" && firefoxJarPossible()) return ["--cookies", FIREFOX_JAR];
      return ["--cookies-from-browser", browser];
    case "guest":
      return guestJarArgs(profile);
    case "none":
      return [];
  }
}


export async function cookieArgs(): Promise<string[]> {
  const s = loadSettings();
  return cookieArgsFor([s.cookieSource, s.browser, s.cookieProfile]);
}

export async function streamCookieArgs(): Promise<string[]> {
  return cookieArgsFor(streamIdentity(loadSettings()));
}

export function isBotWall(reason: string): boolean {
  return /confirm you.re not a bot/i.test(reason);
}

export const BOT_WALL = -32040;
export const BOT_WALL_BROWSER = -32041;
export const REGION_LOCKED = -32042;

export const AGE_RESTRICTED = -32043;
export const AGE_REFUSED = -32044;

export function isAgeGated(reason: string): boolean {
  return /confirm your age|age[- ]restricted|inappropriate for some users|old enough|age[_ -]verification/i.test(reason);
}

export const AGE_MESSAGES = {
  signedOut: "This video is age-restricted.",
  signedIn: "YouTube won't play this age-restricted video for your account. Confirm your age on YouTube, then try again.",
} as const;

async function ageError(ids: Identity[], reason: string): Promise<RpcError> {
  let signedIn = false;
  for (const [who, browser, profile] of ids)
    if (who === "guest" ? guestSignedIn(profile) : who === "browser" && (await browserSignedIn(browser)) === true) signedIn = true;
  if (signedIn) return new RpcError(AGE_REFUSED, AGE_MESSAGES.signedIn, { ytdlp: reason });
  const legacy = loadSettings().legacyLogin !== "off";
  return new RpcError(AGE_RESTRICTED, `${AGE_MESSAGES.signedOut} ${legacy ? WALL_FIX.browser : WALL_FIX.signin}`, { ytdlp: reason });
}

export function isRegionLocked(reason: string): boolean {
  return /available in your (country|region)|from your location|geo[- ]?restrict/i.test(reason);
}

export const WALL_MESSAGES = {
  guest: "YouTube is blocking guest playback from your network.",
  none: "YouTube is blocking playback without an account from your network.",
  guestSignedIn: "YouTube is blocking playback from your network.",
  browser: "YouTube is blocking playback from your network, even with your browser's account. Use yt-dlp nightly.",
  browserNightly: "YouTube is blocking playback from your network, even with your browser's account.",
  browserSignedOut: "YouTube is blocking playback from your network, and your browser isn't signed in to YouTube. Sign in there, then try again.",
  browserUnread: "YouTube is blocking playback from your network, and melo can't read your browser's cookies. Close the browser, then try again.",
} as const;

export const WALL_FIX = {
  browser: "Use your browser's YouTube account.",
  signin: "Sign in to YouTube.",
} as const;

export function wallMessage(who: CookieSource, profile: string): string {
  const legacy = loadSettings().legacyLogin !== "off";
  const signedIn = who === "guest" && guestSignedIn(profile);
  if (signedIn && !legacy) return WALL_MESSAGES.guestSignedIn;
  const base = who === "none" ? WALL_MESSAGES.none : signedIn ? WALL_MESSAGES.guestSignedIn : WALL_MESSAGES.guest;
  return `${base} ${legacy ? WALL_FIX.browser : WALL_FIX.signin}`;
}

let wallAt = 0;
export function botWallAt(): number { return wallAt; }

function botWallError(reason: string, who: CookieSource = "guest", mark = true, profile = ""): RpcError {
  if (mark) wallAt = Date.now();
  return new RpcError(BOT_WALL, wallMessage(who, profile),
                      { ytdlp: botWallSentence(reason), identity: who });
}

type BrowserOutcome = "walled" | "unread" | "other";

async function browserWallError(reason: string, browser: string, outcome: BrowserOutcome, mark = true): Promise<RpcError> {
  if (mark) wallAt = Date.now();
  let message: string = nightlyOffered() ? WALL_MESSAGES.browser : WALL_MESSAGES.browserNightly;
  let signedIn: boolean | null = null;
  if (outcome === "unread" || browserUnread(browser)) message = WALL_MESSAGES.browserUnread;
  else {
    forgetBrowser(browser);
    signedIn = await browserSignedIn(browser);
    if (signedIn === false) message = WALL_MESSAGES.browserSignedOut;
  }
  return new RpcError(BOT_WALL_BROWSER, message,
                      { ytdlp: botWallSentence(reason), identity: "browser", signedIn });
}

async function storeSignedIn(browser: string): Promise<boolean | null> {
  try { return hasAuthCookie(await resolveCookies("browser", browser, "")); }
  catch { return null; }
}
let browserSignedIn = storeSignedIn;
export function setBrowserSignedInForTest(f: ((browser: string) => Promise<boolean | null>) | null): void {
  browserSignedIn = f ?? storeSignedIn;
}

const cookiesUnreadable = (reason: string) =>
  /cookies? database|could not (find|copy|read).*cookie|failed to decrypt|keyring|cookies-from-browser/i.test(reason)
  && !isBotWall(reason);

const isFormatMiss = (reason: string) => /requested format is not available|no video formats found/i.test(reason);

const WALL_TTL_MS = 5 * 60 * 1000;
const walls = new Map<string, { error: RpcError; until: number }>();

function wallKey(videoId: string): string {
  return `${videoId}|${resolveIdentities(loadSettings()).map((i) => i.join(":")).join(",")}`;
}
function recentWall(videoId: string): RpcError | null {
  const k = wallKey(videoId), w = walls.get(k);
  if (!w) return null;
  if (Date.now() < w.until) return w.error;
  walls.delete(k);
  return null;
}
function rememberWall(videoId: string, e: RpcError): RpcError {
  walls.set(wallKey(videoId), { error: e, until: Date.now() + WALL_TTL_MS });
  return e;
}
export function forgetWalls(): void { walls.clear(); }

const AGE_TTL_MS = 24 * 3600 * 1000;
const AGE_CAP = 500;
const agedVideos = new Map<string, { said: string; until: number }>();
function rememberAge(videoId: string, said: string): void {
  agedVideos.delete(videoId);
  agedVideos.set(videoId, { said, until: Date.now() + AGE_TTL_MS });
  while (agedVideos.size > AGE_CAP) agedVideos.delete(agedVideos.keys().next().value!);
}
export function knownAgeGate(videoId: string): string | null {
  const a = agedVideos.get(videoId);
  if (!a) return null;
  if (Date.now() < a.until) return a.said;
  agedVideos.delete(videoId);
  return null;
}
export function forgetAgeGatesForTest(): void { agedVideos.clear(); }

async function identitySignedIn([who, browser, profile]: Identity): Promise<boolean> {
  if (who === "guest") return guestSignedIn(profile);
  return who === "browser" && (await browserSignedIn(browser)) !== false;
}

async function identitiesFor(videoId: string): Promise<{ ids: Identity[]; age: string | null; all: Identity[] }> {
  const all = resolveIdentities(loadSettings());
  const age = knownAgeGate(videoId);
  if (!age) return { ids: all, age, all };
  const ids: Identity[] = [];
  for (const id of all) if (await identitySignedIn(id)) ids.push(id);
  return { ids, age, all };
}

export function fastPathPhrase(why: string | undefined): string {
  if (!why) return "";
  if (/PO token/i.test(why)) return "no PO token";
  const walled = /^url walled \((\d+|no response)\)/.exec(why);
  if (walled) return walled[1] === "no response" ? "no response" : `refused (${walled[1]})`;
  if (/^playability /.test(why)) {
    if (/not a bot/i.test(why)) return "blocked too";
    const said = /\(([^)]+)\)/.exec(why)?.[1];
    return said ? said.replace(/\.$/, "") : why.slice("playability ".length).split(",")[0];
  }
  return "";
}

export function withFastPath(e: RpcError, why: string | undefined): RpcError {
  const phrase = fastPathPhrase(why);
  if (!phrase) return e;
  const at = e.message.indexOf(". ");
  const message = at < 0 ? `${e.message} Direct playback: ${phrase}.`
    : `${e.message.slice(0, at + 1)} Direct playback: ${phrase}.${e.message.slice(at + 1)}`;
  return new RpcError(e.code, message, { ...(e.data as object | undefined), fastPath: why });
}

function botWallSentence(reason: string): string {
  return /[^.]*confirm you.re not a bot[^.]*\.?/i.exec(reason)?.[0].trim() ?? reason;
}


export interface StreamResult {
  ok: true; url: string; title: string; channel: string; duration: number; thumbnail: string;
  channelId?: string;
  via?: string;
  quality?: Quality;
  format?: string;
  headers?: Record<string, string>;
}
export interface StreamError { ok: false; error: string; gone?: true }

interface CachedStream {
  videoId: string;
  raw: string;
  headers?: Record<string, string>;
  title: string; channel: string; duration: number; thumbnail: string;
  channelId?: string;
  expiresAt: number;
  availableAt?: number;
  source?: string;
  via?: string;
  quality?: Quality;
  format?: string;
}
const streamCache = new Map<string, CachedStream>();
const EXPIRY_MARGIN_MS = 5 * 60 * 1000;

function cacheExpiryMs(rawUrl: string): number {
  const m = /[?&]expire=(\d+)/.exec(rawUrl);
  if (!m) return Date.now() + 5 * 60 * 1000;
  return parseInt(m[1]) * 1000 - EXPIRY_MARGIN_MS;
}

async function toStreamResult(c: CachedStream, direct = false): Promise<StreamResult> {
  return {
    ok: true,
    url: !direct && needsStreamRelay(c.raw)
      ? await relayUrl(c.raw, c.headers, () => invalidateStreamCache(c.videoId), c.videoId)
      : c.raw,
    ...(direct && c.headers ? { headers: c.headers } : {}),
    title: c.title, channel: c.channel, duration: c.duration, thumbnail: c.thumbnail,
    ...(c.channelId ? { channelId: c.channelId } : {}),
    ...(c.via ? { via: c.via } : {}),
    ...(c.quality ? { quality: c.quality } : {}),
    ...(c.format ? { format: c.format } : {}),
  };
}

function qualityOf(itag: unknown, loudness?: number): { quality?: Quality } {
  const q = youtubeQuality(parseInt(String(itag), 10));
  if (loudness !== undefined) return { quality: { ...(q ?? youtubeQuality(251)!), loudness } };
  return q ? { quality: q } : {};
}

export function ytdlpQuality(d: { acodec?: unknown; abr?: unknown; asr?: unknown }): { quality?: Quality } {
  const codec = typeof d.acodec === "string" ? /^opus/i.test(d.acodec) ? "opus" : /^mp4a|^aac/i.test(d.acodec) ? "aac"
    : /^vorbis/i.test(d.acodec) ? "vorbis" : "" : "";
  if (!codec) return {};
  const kbps = Number(d.abr), rate = Number(d.asr);
  return { quality: { codec, ...(kbps > 0 ? { bitrate: Math.round(kbps) } : {}), ...(rate > 0 ? { sampleRate: rate } : {}), estimated: true } };
}

export function youtubeLoudness(fmt: { loudness_db?: number; track_absolute_loudness_lkfs?: number }): number | undefined {
  return normalizeQuality({ loudness: fmt.track_absolute_loudness_lkfs })?.loudness;
}

export function invalidateStreamCache(videoId: string): void {
  dropHeldPoToken(videoId);
  if (streamCache.delete(videoId)) console.error(`[streams] dropped dead URL for ${videoId}`);
}

export interface VideoStreamResult {
  ok: true; videoId: string; url: string; still: boolean;
}

interface CachedVideo {
  videoId: string;
  raw: string;
  headers?: Record<string, string>;
  still: boolean;
  expiresAt: number;
}
const videoCache = new Map<string, CachedVideo>();

export function invalidateVideoCache(videoId: string): void {
  for (const k of [...videoCache.keys()])
    if (k.startsWith(`${videoId}:`)) videoCache.delete(k);
}

export function videoCacheHas(videoId: string, maxHeight: number): boolean {
  return videoCache.has(videoCacheKey(videoId, maxHeight));
}
export function primeVideoCacheForTest(videoId: string, maxHeight: number, raw: string): void {
  videoCache.set(videoCacheKey(videoId, maxHeight), {
    videoId, raw, still: false, expiresAt: cacheExpiryMs(raw),
  });
}
export function streamCacheHas(videoId: string): boolean { return streamCache.has(videoId); }
export function primeStreamCacheForTest(videoId: string, raw: string): void {
  streamCache.set(videoId, { videoId, raw, title: "", channel: "", duration: 0, thumbnail: "",
                             expiresAt: cacheExpiryMs(raw) });
}

async function toVideoResult(c: CachedVideo): Promise<VideoStreamResult> {
  return {
    ok: true,
    videoId: c.videoId,
    url: needsStreamRelay(c.raw)
      ? await relayUrl(c.raw, c.headers, () => invalidateVideoCache(c.videoId), c.videoId)
      : c.raw,
    still: c.still,
  };
}

const GATE_MAX_WAIT_MS = 10_000;

function availableAtMs(data: { available_at?: unknown }): number {
  const t = Number(data.available_at);
  return Number.isFinite(t) && t > 0 ? t * 1000 + 1000 : 0;
}

let sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export function setSleepForTest(f: ((ms: number) => Promise<void>) | null): void {
  sleep = f ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
}

async function waitUntilAvailable(at: number | undefined): Promise<number> {
  const ms = Math.min((at ?? 0) - Date.now(), GATE_MAX_WAIT_MS);
  if (ms <= 0) return 0;
  await sleep(ms);
  return ms;
}

function urlSource(client: string | null, raw: string, formatId: unknown): string {
  const c = /[?&]c=([^&]+)/.exec(raw)?.[1] ?? "?";
  return `${client ?? "default"} c=${c} itag ${typeof formatId === "string" && formatId ? formatId : "?"}`;
}

async function resolveWithClient(
  videoId: string, client: string | null, cookies: string[], haveIdentity: boolean,
  pot: PoToken | null, id: Identity, format = AUDIO_FORMAT,
): Promise<CachedStream> {
  const { stdout, stderr } = await ytdlp([...cookies, ...(await streamClientArgs(client, haveIdentity, pot, id)),
     ...YTDLP_COMMON, "-f", format,
     "-O", "%(.{url,http_headers,title,channel,channel_id,uploader,duration,thumbnail,available_at,format_id,acodec,abr,asr})j",
     youtubeWatchUrlFor(videoId, "resolve audio")],
    { timeout: 30000, maxBuffer: 10 * 1024 * 1024 },
  );
  noteKeyringFrom(cookies, stderr);
  const data = JSON.parse(stdout);
  const raw = typeof data.url === "string" ? data.url : "";
  return {
    videoId,
    raw,
    headers: ytdlpHttpHeaders(data),
    title: decodeTitle(data.title || ""),
    channel: data.channel || data.uploader || "",
    ...(typeof data.channel_id === "string" && data.channel_id ? { channelId: data.channel_id } : {}),
    duration: data.duration,
    thumbnail: data.thumbnail,
    expiresAt: cacheExpiryMs(raw),
    availableAt: availableAtMs(data),
    source: urlSource(client, raw, data.format_id),
    ...(qualityOf(data.format_id).quality ? qualityOf(data.format_id) : ytdlpQuality(data)),
    ...(typeof data.format_id === "string" && data.format_id ? { format: data.format_id } : {}),
  };
}

async function tailIsReadable(raw: string, headers?: Record<string, string>): Promise<boolean> {
  const clen = Number(/[?&]clen=(\d+)/.exec(raw)?.[1] ?? 0);
  if (!clen) return true;
  try {
    const r = await fetch(raw, {
      headers: { Range: `bytes=${clen - 1}-${clen - 1}`, ...(headers || {}) },
    });
    r.body?.cancel?.();
    return r.status === 206;
  } catch {
    return true;
  }
}

function identitySensitive(reason: string): boolean {
  return isBotWall(reason) || isAgeGated(reason) || /walled|not fully readable|\b403\b/i.test(reason);
}

function isTerminal(reason: string): boolean {
  return !isBotWall(reason) && /unavailable|not available|private video|confirm your age|age[- ]restricted|inappropriate for some users|in your country|region|members[- ]only|no (audio|video)[- ]only format|no video-only format|removed|copyright|terminated/i.test(reason);
}

function failsWithIdentity(id: Identity, reason: string): boolean {
  return identitySensitive(reason) || (id[0] === "browser" && !isTerminal(reason));
}

export const REFUSED_STREAM = "YouTube refused the stream";

export class ResolveFailed extends Error {
  constructor(message: string, readonly stderr: string, readonly identity: boolean) {
    super(message);
  }
}

export async function runYtdlpStream(videoId: string, id: Identity, low = false, age = false): Promise<StreamResult> {
  const hit = low ? undefined : streamCache.get(videoId);
  if (hit && Date.now() < hit.expiresAt) {
    console.error(`[streams] cache hit for ${videoId}`);
    return toStreamResult(hit);
  }
  if (hit) streamCache.delete(videoId);
  try { youtubeWatchUrlFor(videoId, "resolve audio"); } catch (e) { throw new ResolveFailed(String((e as Error).message), "", false); }

  const cookies = await cookieArgsFor(id);
  const haveIdentity = cookiesCarryIdentity(cookies);
  const pot = await mintPoToken(videoId);

  let lastRaw = "";
  let wallReason = "";
  let regionReason = "";
  let ageReason = "";
  let refused = false;
  let identity = false;
  for (const client of await clientsFor(id, age)) {
    try {
      const resolved = await resolveWithClient(videoId, client, cookies, haveIdentity, pot, id, low ? HEAD_AUDIO_FORMAT : AUDIO_FORMAT);
      const waited = await waitUntilAvailable(resolved.availableAt);
      resolved.source += `, waited ${(waited / 1000).toFixed(1)}s`;
      resolved.via = `yt-dlp (${id[0]}; ${resolved.source})`;
      if (needsStreamRelay(resolved.raw) && !(await tailIsReadable(resolved.raw, resolved.headers))) {
        console.error(`[streams] ${resolved.source}: URL refused for ${videoId} — trying next`);
        lastRaw = `${client ?? "default"} URL is not fully readable`;
        refused = true;
        identity = true;
        continue;
      }
      if (!low) streamCache.set(videoId, resolved);
      return toStreamResult(resolved, low);
    } catch (err) {
      lastRaw = String((err as { stderr?: string })?.stderr || err);
      const msg = ytdlpReason(lastRaw);
      if (isBotWall(msg) && !wallReason) wallReason = msg;
      if (isRegionLocked(msg) && !regionReason) regionReason = msg;
      if (isAgeGated(msg) && !ageReason) ageReason = msg;
      if (failsWithIdentity(id, msg)) identity = true;
      console.error(`[streams] ${client ?? "default"} failed for ${videoId}: ${msg}`);
      if (isAgeGated(msg)) break;
    }
  }
  if (wallReason) {
    const e = botWallError(wallReason, id[0], !low, id[2]);
    if (regionReason && !refused) (e.data as { region?: string }).region = regionReason;
    throw e;
  }
  if (refused) throw new ResolveFailed(REFUSED_STREAM, lastRaw, true);
  throw new ResolveFailed(regionReason || ageReason || ytdlpReason(lastRaw), lastRaw, identity);
}

export function ytdlpReason(text: string): string {
  if (UNPACK_FAILED.test(text)) return unpackFailedMessage();
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const err = lines.find((l) => l.startsWith("ERROR:")) ?? lines[0] ?? "";
  return err.replace(/^ERROR:\s*(\[[^\]]+\]\s*[\w-]+:\s*)?/, "");
}

let staleNotified = false;
export function nightlyOffered(): boolean {
  return ytdlpChannel() !== "nightly" && !loadSettings().ytdlpNightlyAsked;
}

export async function onStaleFailure(message: string): Promise<void> {
  const r = await updateOnEvidence(message);
  if (r === "updated") { forgetWalls(); return; }
  if (r === "failed" || staleNotified || !looksStale(message) || !nightlyOffered()) return;
  const nightly = await newerNightly();
  if (!nightly || staleNotified) return;
  staleNotified = true;
  console.error(`[ytdlp] extraction looks stale on the newest stable; nightly ${nightly} is out: ${message.slice(0, 90)}`);
  notify("ytdlp/stale", { message: message.slice(0, 200), channel: "stable", nightly });
}
export function resetStaleForTest(): void { staleNotified = false; }

function maybeReportStale(message: string): void { void onStaleFailure(message); }

const resolving = new Map<string, Promise<StreamResult | StreamError>>();
export function streamsResolving(): boolean { return resolving.size > 0; }

export async function fetchStreamUrl(
  videoId: string, opts: { fresh?: boolean; file?: boolean; low?: boolean } = {},
): Promise<StreamResult | StreamError> {
  const low = opts.low === true;
  const localUrl = opts.file === false || low ? null : getDownloadedUrl(videoId);
  if (localUrl) {
    const meta = getTrackMetadata(videoId);
    return {
      ok: true,
      url: localUrl,
      title: meta?.title || "",
      channel: meta?.channel || "",
      ...(meta?.channelId ? { channelId: meta.channelId } : {}),
      duration: meta?.duration || 0,
      thumbnail: meta?.thumbnail || "",
    };
  }
  if (opts.fresh && !low) invalidateStreamCache(videoId);
  const hit = low ? undefined : streamCache.get(videoId);
  if (hit && Date.now() < hit.expiresAt) {
    console.error(`[streams] cache hit for ${videoId}`);
    const r = await toStreamResult(hit);
    return hit.via ? { ...r, via: `cached, ${hit.via}` } : r;
  }
  const key = low ? `${videoId}#head` : videoId;
  if (opts.fresh) walls.delete(wallKey(videoId));
  else {
    const w = low ? null : recentWall(videoId);
    if (w) {
      console.error(`[streams] ${videoId} met the bot wall under these cookies in the last ${WALL_TTL_MS / 60000} min`);
      throw w;
    }
    const running = resolving.get(key);
    if (running) return running;
  }
  const run = resolveStream(videoId, low);
  resolving.set(key, run);
  try { return await run; }
  finally { if (resolving.get(key) === run) resolving.delete(key); }
}

async function resolveStream(videoId: string, low = false): Promise<StreamResult | StreamError> {
  const isNetwork = (raw: string) => /name resolution|timed? ?out|temporarily unavailable|network/i.test(raw);
  const rawOf = (e: any) => String(e?.stderr || e);
  let wall: RpcError | null = null;
  let lastMsg = "";
  let refused = false;
  let region = "";
  let browser: { name: string; outcome: BrowserOutcome; reason: string } | null = null;
  let fastWhy: string | undefined;
  let gone = false;
  const aged: Identity[] = [];
  let ageSaid = "";
  const known = await identitiesFor(videoId);
  if (known.age) {
    ageSaid = known.age;
    if (!known.ids.length) {
      console.error(`[streams] ${videoId} needs an age check and no identity is signed in`);
      throw await ageError(known.all, known.age);
    }
    console.error(`[streams] ${videoId} needs an age check: ${known.ids.map((i) => i[0]).join(", ")} only`);
  }
  for (const id of known.ids) {
    const declined: Declined = {};
    const noteWall = (e: RpcError) => {
      const ytdlpSaid = (e.data as { ytdlp?: string } | undefined)?.ytdlp ?? e.message;
      console.error(`[streams] innertube declined: ${declined.why ?? "not tried"}; yt-dlp: ${ytdlpSaid} (${id[0]})`);
      wall = e;
      fastWhy = declined.why;
      region ||= (e.data as { region?: string } | undefined)?.region ?? "";
      if (id[0] === "browser") browser = { name: id[1], outcome: "walled", reason: ytdlpSaid };
    };
    try {
      if (FAST_STREAMS) {
        const tf = Date.now();
        try {
          const fast = await innertubeStream(videoId, id, declined, low);
          if (!low) noteFast(fast ? undefined : declined.why ?? "error");
          if (fast) {
            fast.via = `innertube (${id[0]}; ${fast.source})`;
            if (!low) streamCache.set(videoId, fast);
            console.error(`[streams] innertube resolved ${videoId} in ${Date.now() - tf}ms (${id[0]}; ${fast.source})`);
            return toStreamResult(fast, low);
          }
        } catch (e) {
          declined.why = String(e).split("\n")[0];
          if (!low) noteFast(declined.why);
          console.error(`[streams] innertube failed: ${declined.why}`);
        }
        if (declined.region) { region = declined.region; break; }
        if (low && declined.gone) { lastMsg = declined.gone; gone = true; break; }
        if (declined.age) {
          aged.push(id);
          ageSaid ||= declined.age;
          rememberAge(videoId, declined.age);
          if (!(await identitySignedIn(id))) { lastMsg = declined.age; continue; }
        }
      }
      const t0 = Date.now();
      const res = await runYtdlpStream(videoId, id, low, !!knownAgeGate(videoId));
      const source = low ? undefined : streamCache.get(videoId)?.source;
      console.error(`[streams] yt-dlp resolved ${videoId} in ${Date.now() - t0}ms (${id[0]}${source ? `; ${source}` : ""})`);
      return res;
    } catch (err: any) {
      let e = err;
      if (!(e instanceof RpcError) && isNetwork(rawOf(e))) {
        try {
          return await runYtdlpStream(videoId, id, low, !!knownAgeGate(videoId));
        } catch (retryErr: any) {
          e = retryErr;
          if (!(e instanceof RpcError) && isNetwork(rawOf(e)))
            return { ok: false, error: ytdlpReason(rawOf(e)) || "Network error" };
        }
      }
      if (e instanceof RpcError) { noteWall(e); continue; }
      if (e instanceof ResolveFailed && e.message === REFUSED_STREAM) refused = true;
      if (e instanceof ResolveFailed && isRegionLocked(e.message)) region ||= e.message;
      if (e instanceof ResolveFailed && isAgeGated(e.message)) {
        if (!aged.includes(id)) aged.push(id);
        ageSaid = e.message;
        rememberAge(videoId, e.message);
      }
      lastMsg = rawOf(e);
      if (id[0] === "browser") {
        const reason = ytdlpReason(lastMsg);
        noteKeyringFailure(id[1], lastMsg);
        browser = { name: id[1], outcome: cookiesUnreadable(reason) ? "unread" : "other", reason };
      }
      const cookiesMatter = (e instanceof ResolveFailed ? e.identity : failsWithIdentity(id, ytdlpReason(lastMsg)))
        || identitySensitive(declined.why ?? "");
      if (!cookiesMatter) break;
    }
  }
  if (region && !refused) throw new RpcError(REGION_LOCKED, region);
  if (aged.length && !refused) throw await ageError(aged, ageSaid);
  if (wall) return wallOutcome(videoId, wall, browser, !low, fastWhy);
  if (refused) return { ok: false, error: REFUSED_STREAM };
  if (!low) maybeReportStale(lastMsg);
  return { ok: false, error: ytdlpReason(lastMsg) || "Failed to get stream", ...(gone ? { gone: true as const } : {}) };
}

async function wallOutcome(
  videoId: string, wall: RpcError,
  browser: { name: string; outcome: BrowserOutcome; reason: string } | null,
  remember = true, fastWhy?: string,
): Promise<StreamError> {
  const keep = (e: RpcError) => { const w = withFastPath(e, fastWhy); return remember ? rememberWall(videoId, w) : w; };
  if (!browser) throw keep(wall);
  if (isFormatMiss(browser.reason)) return { ok: false, error: browser.reason };
  throw keep(await browserWallError(
    (wall.data as { ytdlp?: string } | undefined)?.ytdlp ?? wall.message, browser.name, browser.outcome, remember));
}

async function innertubeVideo(
  videoId: string, maxHeight: number, codecs: VideoCodec[], id: Identity,
  declined: { why?: string; age?: string } = {},
): Promise<CachedVideo | null> {
  const decline = (why: string) => {
    console.error(`[video] innertube declined ${videoId}: ${why}`);
    declined.why = why;
    return null;
  };
  const pot = await poTokenSession();
  if (!pot) return decline("no PO token session");
  const yt = await getSessionFor(id);
  const played = await playableInfo(yt, videoId, "video", () => identitySignedIn(id));
  if ("why" in played) {
    if (played.age) declined.age = played.age;
    return decline(played.why);
  }
  const info = played.info;
  const formats = (info.streaming_data?.adaptive_formats ?? []) as any[];
  const pick = pickVideoFormat(formats, maxHeight, codecs);
  if (!pick) return decline("no video-only format under the cap");
  const deciphered = await (pick as any).decipher(yt.session.player);
  if (typeof deciphered !== "string" || !deciphered.startsWith("http"))
    return decline("decipher produced no url");
  const url = withVideoPot(deciphered, await pot.mint(videoId));
  if (!(await tailIsReadable(url))) return decline("url walled");
  return {
    videoId, raw: url, headers: undefined,
    still: isStillAtHeight(formats, pick.height ?? 0),
    expiresAt: cacheExpiryMs(url),
  };
}

const VCODEC_TAG: Record<VideoCodec, string> = { av1: "av01", vp9: "vp0?9", h264: "avc1" };

export function videoFormatSelector(maxHeight: number, codecs: VideoCodec[]): string {
  const only = codecs.map((c) => `bv[height<=${maxHeight}][vcodec~='^${VCODEC_TAG[c]}']`);
  const muxedHttp = codecs.map((c) => `b[height<=${maxHeight}][vcodec~='^${VCODEC_TAG[c]}'][protocol^=http]`);
  const muxed = codecs.map((c) => `b[height<=${maxHeight}][vcodec~='^${VCODEC_TAG[c]}']`);
  return [...only, ...muxedHttp, ...muxed].join("/");
}

async function ytdlpVideo(
  videoId: string, maxHeight: number, codecs: VideoCodec[], id: Identity,
  last: { reason?: string; identity?: boolean; wall?: string; formatMiss?: string } = {}, age = false,
): Promise<CachedVideo | null> {
  const cookies = await cookieArgsFor(id);
  const haveIdentity = cookiesCarryIdentity(cookies);
  const pot = await mintPoToken(videoId);
  const format = videoFormatSelector(maxHeight, codecs);
  let watch: string;
  try { watch = youtubeWatchUrlFor(videoId, "resolve video"); } catch { last.reason = "not a YouTube video"; return null; }
  for (const client of await clientsFor(id, age)) {
    try {
      const { stdout, stderr } = await ytdlp([...cookies, ...(await streamClientArgs(client, haveIdentity, pot, id)),
        ...YTDLP_COMMON,
        "-f", format,
        "-O", "%(.{url,http_headers,width,height,vbr,tbr,available_at,format_id})j",
        watch],
        { timeout: 30000, maxBuffer: 10 * 1024 * 1024 });
      noteKeyringFrom(cookies, stderr);
      const data = JSON.parse(stdout);
      const raw = typeof data.url === "string" ? data.url : "";
      if (!raw) continue;
      const headers = ytdlpHttpHeaders(data);
      const waited = await waitUntilAvailable(availableAtMs(data));
      const source = `${urlSource(client, raw, data.format_id)}, waited ${(waited / 1000).toFixed(1)}s`;
      if (!(await tailIsReadable(raw, headers))) {
        console.error(`[video] ${source}: URL refused for ${videoId} — trying next`);
        last.identity = true;
        continue;
      }
      const kbps = Number(data.vbr ?? data.tbr ?? 0);
      console.error(`[video] yt-dlp resolved ${videoId} at ${data.height ?? "?"}p (${id[0]}; ${source})`);
      return {
        videoId, raw, headers,
        still: isStillFormat({ width: data.width, height: data.height, bitrate: kbps * 1000 }),
        expiresAt: cacheExpiryMs(raw),
      };
    } catch (e: any) {
      last.reason = ytdlpReason(e?.stderr || String(e));
      if (failsWithIdentity(id, last.reason)) last.identity = true;
      if (isBotWall(last.reason)) last.wall ??= last.reason;
      if (isFormatMiss(last.reason)) last.formatMiss ??= last.reason;
      console.error(`[video] yt-dlp ${client ?? "default"} failed: ${last.reason} (${id[0]})`);
      if (isAgeGated(last.reason)) break;
    }
  }
  return null;
}

export async function fetchVideoStreamUrl(
  videoId: string, maxHeight: number, codecs: VideoCodec[],
): Promise<VideoStreamResult | StreamError> {
  const key = videoCacheKey(videoId, maxHeight);
  const hit = videoCache.get(key);
  if (hit && Date.now() < hit.expiresAt) return toVideoResult(hit);
  try {
    let found: CachedVideo | null = null;
    let wall: RpcError | null = null;
    let browser: { name: string; outcome: BrowserOutcome; reason: string } | null = null;
    let fastWhy: string | undefined;
    const known = await identitiesFor(videoId);
    if (known.age && !known.ids.length) return { ok: false, error: known.age };
    for (const id of known.ids) {
      const declined: { why?: string; age?: string } = {};
      const last: { reason?: string; identity?: boolean; wall?: string; formatMiss?: string } = {};
      if (FAST_STREAMS) {
        try { found = await innertubeVideo(videoId, maxHeight, codecs, id, declined); }
        catch (e) {
          declined.why = String(e).split("\n")[0];
          console.error(`[video] innertube failed: ${declined.why}`);
        }
      }
      if (!found && declined.age) {
        rememberAge(videoId, declined.age);
        if (!(await identitySignedIn(id))) continue;
      }
      if (!found) found = await ytdlpVideo(videoId, maxHeight, codecs, id, last, !!knownAgeGate(videoId));
      if (!found && last.reason && isAgeGated(last.reason)) rememberAge(videoId, last.reason);
      if (found) break;
      if (last.wall && !last.formatMiss) {
        console.error(`[video] innertube declined: ${declined.why ?? "not tried"}; yt-dlp: ${botWallSentence(last.wall)} (${id[0]})`);
        wall = botWallError(last.wall, id[0], true, id[2]);
        fastWhy = declined.why;
      }
      if (id[0] === "browser") {
        const reason = last.formatMiss ?? last.reason ?? "";
        noteKeyringFailure(id[1], reason);
        browser = { name: id[1], reason,
                    outcome: last.wall && !last.formatMiss ? "walled" : cookiesUnreadable(reason) ? "unread" : "other" };
      }
      if (!last.identity && !identitySensitive(declined.why ?? "")) break;
    }
    if (!found && wall) return await wallOutcome(videoId, wall, browser, false, fastWhy);
    if (!found) return { ok: false, error: browser?.reason || "No video for this track" };
    videoCache.set(key, found);
    return toVideoResult(found);
  } catch (err: any) {
    if (err instanceof RpcError) throw err;
    maybeReportStale(String(err?.stderr || err));
    return { ok: false, error: ytdlpReason(err?.stderr || String(err)) || "Failed to get video" };
  }
}

export async function fetchRecommendedTracks(count: number = 30): Promise<FlatTrack[]> {
  const cookies = await cookieArgs();
  const { stdout } = await ytdlp([...cookies, "--flat-playlist", "-j", "--no-warnings", "--no-cache-dir",
     "--playlist-items", `1:${count}`, "https://www.youtube.com/feed/recommended"],
    { timeout: 30000, maxBuffer: 10 * 1024 * 1024 },
  );
  return stdout.trim().split("\n").filter(Boolean).map((line) => {
    const d = JSON.parse(line);
    return {
      id: d.id,
      title: decodeTitle(d.title || ""),
      channel: d.channel || d.uploader || "",
      ...(typeof d.channel_id === "string" && d.channel_id ? { channelId: d.channel_id } : {}),
      duration: d.duration ?? 0,
      views: d.view_count ? compactCount(d.view_count) + " views" : "",
      thumbnail: d.thumbnails?.[d.thumbnails.length - 1]?.url || "",
    };
  });
}

interface FlatTrack {
  id: string; title: string; channel: string; duration: number; thumbnail: string;
  channelId?: string; setVideoId?: string;

  views?: string; age?: string;
}

function compactCount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n >= 1e9) return (n / 1e9).toFixed(n >= 1e10 ? 0 : 1).replace(/\.0$/, "") + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, "") + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, "") + "K";
  return String(n);
}

function parseFlatPlaylist(stdout: string): { title: string; tracks: FlatTrack[] } {
  let playlistTitle = "";
  const tracks = stdout.trim().split("\n").filter(Boolean).map((line) => {
    const d = JSON.parse(line);
    if (!playlistTitle && d.playlist_title) playlistTitle = d.playlist_title;
    return {
      id: d.id,
      title: decodeTitle(d.title || ""),
      channel: d.channel || d.uploader || "",
      ...(typeof d.channel_id === "string" && d.channel_id ? { channelId: d.channel_id } : {}),
      duration: d.duration ?? 0,
      thumbnail: d.thumbnails?.[d.thumbnails.length - 1]?.url || "",
    };
  });
  return { title: playlistTitle, tracks };
}

const YTDLP_LIST_PAGE = 1000;
const YTDLP_LIST_PAGES = 50;

async function flatPlaylistPage(url: string, from: number, to: number) {
  const cookies = await cookieArgs();
  const { stdout } = await ytdlp([...cookies, ...YTDLP_COMMON, "--flat-playlist", "-j",
     "--playlist-items", `${from}:${to}`, url],
    { timeout: 30000, maxBuffer: 10 * 1024 * 1024 },
  );
  return parseFlatPlaylist(stdout);
}

async function flatPlaylistAll(url: string) {
  let title = "";
  const tracks: FlatTrack[] = [];
  for (let p = 0; p < YTDLP_LIST_PAGES; p++) {
    const from = p * YTDLP_LIST_PAGE + 1;
    const page = await flatPlaylistPage(url, from, from + YTDLP_LIST_PAGE - 1);
    title ||= page.title;
    tracks.push(...page.tracks);
    if (page.tracks.length < YTDLP_LIST_PAGE) break;
  }
  return { title, tracks };
}

export async function fetchPlaylistTracks(playlistId: string) {
  if (playlistId === HISTORY_ID) {
    try {
      const opened = await openList(playlistId, LIST_FIRST_PAGE);
      return { ok: true as const, title: opened?.title ?? "History", tracks: opened?.tracks ?? [], cursor: opened?.cursor ?? "" };
    } catch (e) {
      return { ok: false as const, error: String(e).split("\n")[0] };
    }
  }
  if (FAST_STREAMS) {
    try {
      const opened = await openList(playlistId, LIST_FIRST_PAGE);
      if (opened) {
        return { ok: true as const, title: opened.title, tracks: opened.tracks,
                 cursor: opened.cursor };
      }
    } catch (e) {
      console.error(`[streams] innertube list failed: ${String(e).split("\n")[0]}`);
    }
  }
  const ytT0 = Date.now();
  try {
    const isMix = playlistId.startsWith("RD");
    let url: string;
    if (isMix) {
      const seedId = playlistId.startsWith("RDAMPL") ? "" : playlistId.slice(2);
      url = youtubeWatchUrl(seedId, { list: playlistId }) || `https://www.youtube.com/playlist?list=${playlistId}`;
    } else {
      url = `https://music.youtube.com/playlist?list=${playlistId}`;
    }
    const { title, tracks } = isMix ? await flatPlaylistPage(url, 1, 50) : await flatPlaylistAll(url);
    console.error(`[list] ${playlistId} api=yt-dlp tracks=${tracks.length} in ${Date.now() - ytT0}ms`);
    return { ok: true as const, title, tracks };
  } catch (err) {
    return { ok: false as const, error: String(err) };
  }
}

export async function fetchAlbumTracks(browseId: string, playlistId: string) {
  const t0 = Date.now();
  const s = loadSettings();
  try {
    const a = await fetchMusicAlbum(browseId, s.cookieSource, s.browser, s.cookieProfile);
    if (a && a.tracks.length) {
      console.error(`[list] ${browseId} api=ytm-album tracks=${a.tracks.length} in ${Date.now() - t0}ms`);
      return { ok: true as const, title: a.title, artist: a.artist, kind: a.kind, year: a.year ?? 0,
               thumbnail: a.thumbnail, playlistId: a.playlistId || playlistId, tracks: a.tracks, cursor: "" };
    }
    console.error(`[ytm] album ${browseId}: no tracks; using the playlist`);
  } catch (e) {
    console.error(`[ytm] album ${browseId}: ${String(e).split("\n")[0]}; using the playlist`);
  }
  if (!playlistId) return { ok: false as const, error: "Album unavailable" };
  return fetchPlaylistTracks(playlistId);
}

let radioBuffer: FlatTrack[] = [];
let radioSeen = new Set<string>();
let radioFetching = false;
let radioFetchPromise: Promise<void> | null = null;
let radioRefillTimer: ReturnType<typeof setTimeout> | null = null;
let radioSeedId = "";

async function fetchRadioTracks(
  playlistId: string, target: number = RADIO_TARGET,
): Promise<FlatTrack[]> {
  if (FAST_STREAMS) {
    const t0 = Date.now();
    const s = loadSettings();
    if (s.homeSource === "ytmusic") {
      try {
        const ytm = await fetchMusicRadio(playlistId, s.cookieSource, s.browser, s.cookieProfile);
        if (ytm) {
          console.error(`[streams] ytm radio ${playlistId} (${ytm.length}) in ${Date.now() - t0}ms`);
          return ytm;
        }
        console.error(`[ytm] radio ${playlistId}: no tracks; using YouTube`);
      } catch (e) {
        console.error(`[ytm] radio ${playlistId}: ${String(e).split("\n")[0]}; using YouTube`);
      }
    }
    try {
      const panel = await innertubeMixPanel(playlistId);
      if (panel) {
        console.error(`[streams] mix panel ${playlistId} (${panel.length}) in ${Date.now() - t0}ms`);
        return panel;
      }
      const fast = await innertubeRadio(playlistId, target);
      if (fast) {
        console.error(`[streams] innertube radio ${playlistId} (${fast.length}) in ${Date.now() - t0}ms`);
        return fast;
      }
    } catch (e) {
      console.error(`[streams] innertube radio failed: ${String(e).split("\n")[0]}`);
    }
  }
  let url: string;
  if (playlistId.startsWith("RDAMVM")) {
    const videoId = playlistId.slice(6);
    url = youtubeWatchUrl(videoId, { list: playlistId, start_radio: "1" }) || `https://www.youtube.com/playlist?list=${playlistId}`;
  } else {
    const seedId = playlistId.startsWith("RDAMPL") ? "" : playlistId.slice(2);
    url = youtubeWatchUrl(seedId, { list: playlistId }) || `https://www.youtube.com/playlist?list=${playlistId}`;
  }
  const cookies = await cookieArgs();
  const { stdout } = await ytdlp([...cookies, ...YTDLP_COMMON, "--flat-playlist", "-j",
     "--no-cache-dir", "--playlist-items", "1:50", url],
    { timeout: 30000, maxBuffer: 10 * 1024 * 1024 },
  );
  return parseFlatPlaylist(stdout).tracks;
}

function refillRadio(seedId: string): void {
  radioFetching = true;
  radioFetchPromise = fetchRadioTracks("RDAMVM" + seedId)
    .then((newTracks) => {
      const fresh = newTracks.filter((t) => !radioSeen.has(t.id));
      for (const t of fresh) radioSeen.add(t.id);
      radioBuffer.push(...fresh);
    })
    .catch(() => {})
    .finally(() => { radioFetching = false; radioFetchPromise = null; });
}

export async function songRadioOf(videoId: string): Promise<FlatTrack[]> {
  return fetchRadioTracks("RDAMVM" + videoId, MIX_FIRST_PAGE);
}

export async function startSongRadio(playlistId: string, startIndex?: number) {
  try {
    const allTracks = await fetchRadioTracks(playlistId, MIX_FIRST_PAGE);
    if (allTracks.length === 0) return { ok: false as const, error: "No tracks found" };
    const idx = Math.min(Math.max(startIndex ?? 0, 0), allTracks.length - 1);
    const tracks = allTracks;
    radioSeen = new Set(allTracks.map((t) => t.id));
    radioBuffer = [];
    radioSeedId = tracks[tracks.length - 1].id;
    radioRefillTimer = setTimeout(() => { radioRefillTimer = null; refillRadio(radioSeedId); }, 4000);
    if (loadSettings().homeSource !== "ytmusic")
      void fetchRadioTracks(playlistId, RADIO_TARGET).catch(() => {});
    return { ok: true as const, tracks, startIndex: idx };
  } catch (err) {
    return { ok: false as const, error: String(err) };
  }
}

export async function nextRadioBatch(count: number) {
  const tracks: FlatTrack[] = [];
  for (let i = 0; i < Math.max(1, count); i++) {
    const r = await nextRadioTrack();
    if (!r.ok || !r.track) break;
    tracks.push(r.track);
  }
  return { ok: tracks.length > 0, tracks, remaining: radioBuffer.length };
}

export async function nextRadioTrack() {
  if (radioBuffer.length === 0 && !radioFetchPromise && radioRefillTimer) {
    clearTimeout(radioRefillTimer);
    radioRefillTimer = null;
    refillRadio(radioSeedId);
  }
  if (radioBuffer.length === 0 && radioFetchPromise) await radioFetchPromise;
  if (radioBuffer.length === 0) return { ok: false as const };
  const track = radioBuffer.shift()!;
  if (radioBuffer.length < 5 && !radioFetching) {
    const seedId = radioBuffer.length > 0 ? radioBuffer[radioBuffer.length - 1].id : track.id;
    refillRadio(seedId);
  }
  return { ok: true as const, track, remaining: radioBuffer.length };
}
