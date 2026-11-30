// Stream/video/playlist/radio functions. Settings come from loadSettings(),
// yt-dlp runs through ytdlp() (ytdlp-proc.ts) with `--js-runtimes node`
// (YouTube's SABR/PO-token era requires a JS runtime; we ship Node anyway).

import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "path";
import vm from "node:vm";
import type { Innertube } from "youtubei.js";
import { loadSettings, localePref, type CookieSource, type SettingsV2 } from "./settings";
import { dataDir } from "./env";
import { browserAllowed } from "./browser-access";
import { isChromium } from "./browsers";
import {
  writeNetscapeCookieFile,
  writeBrowserCookieFile,
  parseNetscapeCookieFile,
  mergeGuestCookies,
  cookiesTxtPath,
  withConsent,
} from "./guest-cookies";
import { FIREFOX_JAR, firefoxJarPossible } from "./firefox-jar";
import { getDownloadedUrl, getTrackMetadata } from "./library";
import { HISTORY_ID, fetchHistoryPage } from "./account-history";
import {
  browserUnread, cookiesForHost, fetchBrowserPremium, fetchMusicAlbum, fetchMusicRadio, forgetBrowser, hasAuthCookie,
  noteKeyringFailure, resolveCookies, decodeTitle,
} from "./innertube";
import { AUDIO_FORMAT, UNPACK_FAILED, unpackFailedMessage } from "./ytdlp-proc";
import { relayUrl } from "./stream-relay";
import { looksStale, newerNightly, updateOnEvidence, ytdlp, ytdlpChannel } from "./ytdlp";
import { notify, RpcError } from "./rpc";
import { mintPoToken, poTokenSession, heldPoToken, dropHeldPoToken, dropHeldPoTokens, type PoToken } from "./potoken";
import { noteFast } from "./stream-stats";
import { isStillAtHeight, isStillFormat, pickVideoFormat, videoCacheKey, type VideoCodec } from "./video-formats";
import { noteClientVersion } from "./client-version";

/** True only for googlevideo CDN URLs that 403 a plain GET. */
export function needsStreamRelay(url: string): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    // the relay fetches it with the stream's headers: web schemes only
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


// ---- fast in-process stream resolution (youtubei.js) --------------------
// yt-dlp with `--js-runtimes node` costs ~6s per stream (and ~20s whenever
// YouTube ships a new player build). youtubei.js deciphers in-process in
// well under a second; yt-dlp remains the fallback for anything it can't do.

// youtubei.js is external to the bundle (~930KB) and loads lazily inside
// getSession(). v17 removed its bundled JS interpreter, so a node:vm evaluator
// is registered for sig/nsig deciphering; the extracted script is a function
// body (top-level return) and must be wrapped. It is YouTube's player code,
// which yt-dlp's EJS runs through node as well.
function installEvalShim(Platform: any): void {
  if (Platform.shim.eval?.__melo) return;
  // The extracted program is SELF-CONTAINED: it ends with `return process(...)`
  // with the sig/nsig inputs already baked in, and evaluates to {sig, n}.
  // Named exports (`nsigFunction`, `rawValues`) are never bound, so pulling
  // them out fails with "Failed to decipher nsig". Run it and return its value.
  Platform.shim.eval = async (data: any, _env: Record<string, unknown>) => {
    const ctx = vm.createContext(Object.create(null));
    return vm.runInContext(
      `"use strict";(function(){\n${data.output}\n})()`, ctx, { timeout: 5000 });
  };
  Platform.shim.eval.__melo = true;
}

// In-process resolution via youtubei.js: ~250ms vs ~4250ms for a yt-dlp spawn,
// same opus itag 251. yt-dlp is the fallback (e.g. non-music videos, which
// YTMUSIC reports as having no audio format). The URL's `pot=` is replaced:
// youtubei.js puts a session-bound token there, which googlevideo walls; it
// must be bound to the video id. MELO_NO_FAST_STREAMS=1 forces yt-dlp.
const FAST_STREAMS = !process.env.MELO_NO_FAST_STREAMS;

export function warmStreamSession(): void {
  if (!FAST_STREAMS) return;
  getSession().catch(() => {});   // the browser's is built on first need
}

// One session per identity + locale, recreated whenever the cookie settings change.
const sessions = new Map<string, Promise<Innertube>>();

type Identity = readonly [CookieSource, string, string];

export function mainIdentity(s: SettingsV2): Identity {
  return [s.cookieSource, s.browser, s.cookieProfile];
}

/** The identity Playback cookies names: the browser's when set to Browser,
 *  else the main one. */
export function streamIdentity(s: SettingsV2): Identity {
  return s.streamCookieSource === "browser"
    ? ["browser", s.browser, s.cookieProfile]
    : mainIdentity(s);
}

/** The identities a stream is resolved with, in order: the main one, then
 *  the stream identity when it differs. */
export function resolveIdentities(s: SettingsV2): Identity[] {
  const a = mainIdentity(s), b = streamIdentity(s);
  return a.join(":") === b.join(":") ? [a] : [a, b];
}

/** Drop the sessions so the next request builds them from the current cookies. */
export function resetSession(): void {
  sessions.clear();
  dropHeldPoTokens("session reset");
}

// locale is part of the session identity: a stale session would keep serving
// titles in the previous language after the setting changed
function keyOf(id: Identity): string {
  const { hl, gl } = localePref();
  return `${id.join(":")}:${hl}-${gl ?? ""}`;
}

/** The Cookie header for youtubei.js: what a browser sends www.youtube.com,
 *  domain-matched, so no Google or look-alike cookie rides along. */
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
    } catch { /* anonymous session */ }
    const pot = await poTokenSession();
    // Same locale the browse/search module sends. Without it youtubei.js
    // picks its own default, so a track's title could differ between the
    // list it was browsed in and the stream that played it.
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

// The ad playback context YouTube's MWEB and YT Music players send (yt-dlp's
// use_ad_playback_context). Without it a pre-roll ad placement walls the tail of
// some formats: iTHtXgnhqfM's opus 251 403s past 94.8%. A Premium account loses
// its formats with it, so the browser's cookies get it only once known not Premium.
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
    // only the identities the settings name now are kept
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

/** The main identity's session: the one account writes go out on. */
export function mainSession(): Promise<Innertube> { return getSession(); }

let sessionBuilder: (id: Identity) => Promise<Innertube> = buildSession;
/** @internal test seam; null restores the real builder. */
export function setSessionBuilderForTest(b: ((id: Identity) => Promise<Innertube>) | null): void {
  sessionBuilder = b ?? buildSession;
  sessions.clear();
}

// YTMUSIC reports non-music videos UNPLAYABLE; MWEB plays them.
const FAST_CLIENTS = ["YTMUSIC", "MWEB"] as const;

async function playableInfo(
  yt: Innertube, videoId: string, tag: string,
): Promise<{ info: Awaited<ReturnType<Innertube["getBasicInfo"]>>; client: string } | { why: string; region?: string }> {
  const why: string[] = [];
  // set only while every client so far has said region
  let region: string | undefined;
  for (const client of FAST_CLIENTS) {
    try {
      const info = await yt.getBasicInfo(videoId, { client });
      const st = info.playability_status;
      if (st?.status === "OK") {
        if (why.length) console.error(`[${tag}] innertube ${why.join(", ")} for ${videoId}; ${client} answered`);
        return { info, client };
      }
      // YTMUSIC says "Video unavailable" and puts the cause in the subreason
      const sub = (st?.error_screen as { subreason?: { toString(): string } } | undefined)?.subreason?.toString();
      const said = [st?.reason, sub && sub !== "N/A" ? sub : ""].filter(Boolean).join(": ");
      if (!isRegionLocked(said)) region = "";
      else if (region !== "") region ??= sub && isRegionLocked(sub) ? sub : st?.reason;
      why.push(`${client} ${st?.status ?? "unknown"}${said ? ` (${said})` : ""}`);
    } catch (e) {
      region = "";
      why.push(`${client} failed: ${String(e).split("\n")[0]}`);
    }
  }
  return { why: `playability ${why.join(", ")}`, ...(region ? { region } : {}) };
}

export interface PlayerTracking {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tracking: any;
  lengthSeconds: string;
  channelId: string;
  clientName: string;
  clientVersion: string;
}

/** The visitor id inside a visitorData (field 1 of its protobuf), "" when it has none. */
export function visitorId(visitorData: string): string {
  try {
    const b = Buffer.from(decodeURIComponent(visitorData), "base64url");
    return b[0] === 0x0a && b[1] > 0 && b.length >= 2 + b[1] ? b.subarray(2, 2 + b[1]).toString("latin1") : "";
  } catch { return ""; }
}

// One session at a time, per identity and visitor: tracking URLs are issued to the visitor that asks.
let trackSessionKey = "";
let trackSessionP: Promise<Innertube> | null = null;

function trackSession([source, browser, profile]: Identity, visitorData: string): Promise<Innertube> {
  const key = `${source}:${browser}:${profile}:${visitorId(visitorData) || visitorData}`;
  if (trackSessionP && trackSessionKey === key) return trackSessionP;
  const p = (async () => {
    const { Innertube, UniversalCache, Platform } = await import("youtubei.js");
    installEvalShim(Platform);
    let cookie: string | undefined;
    try { cookie = sessionCookie(await resolveCookies(source, browser, profile)); } catch { /* anonymous */ }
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

/** playbackTracking from the player endpoint, asked as the visitor the play is reported for.
 *  A guest watch page walls most music ("not a bot"); this player answers. */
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
        // without the ad context the player walls a guest ("not a bot")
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

/** Swap the URL's session-bound `pot=` for one bound to this video. */
export function withVideoPot(url: string, token: string): string {
  const stripped = url.replace(/([?&])pot=[^&]*/, "$1");
  return `${stripped}${stripped.includes("?") ? "&" : "?"}pot=${token}`;
}

// AUDIO_FORMAT's order for the in-process path: the best stereo opus, then AAC,
// a DRC copy after its plain twin; Premium's high quality ranks above medium
const AUDIO_QUALITY: Record<string, number> = { AUDIO_QUALITY_LOW: 0, AUDIO_QUALITY_MEDIUM: 1, AUDIO_QUALITY_HIGH: 2 };
export function pickAudioFormat<F extends { mime_type?: string; audio_channels?: number; is_drc?: boolean;
                                            audio_quality?: string; bitrate?: number }>(fmts: F[]): F | undefined {
  const rank = (f: F) => (AUDIO_QUALITY[f.audio_quality ?? ""] ?? 0) * 1e7 + (f.bitrate ?? 0) - (f.is_drc ? 5e6 : 0);
  const stereo = fmts.filter((f) => (f.audio_channels ?? 2) <= 2);
  const best = (re: RegExp) => stereo.filter((f) => re.test(f.mime_type ?? "")).sort((a, b) => rank(b) - rank(a))[0];
  return best(/opus/) ?? best(/mp4a/) ?? stereo[0] ?? fmts[0];
}

async function innertubeStream(
  videoId: string, id: Identity, declined: { why?: string; region?: string } = {},
): Promise<CachedStream | null> {
  // Every `return null` says why. A silent decline here reads downstream as
  // "yt-dlp is broken", with no trace that the fast path gave up.
  const decline = (why: string) => {
    console.error(`[streams] innertube declined ${videoId}: ${why}`);
    declined.why = why;
    return null;
  };
  // a token minted ahead needs no session: a released worker stays released
  const held = heldPoToken(videoId);
  const pot = held ? null : await poTokenSession();
  if (!held && !pot) return decline("no PO token session");   // every URL would be walled
  const yt = await getSessionFor(id);
  const played = await playableInfo(yt, videoId, "streams");
  if ("why" in played) {
    if (played.region) declined.region = played.region;
    return decline(played.why);
  }
  const info = played.info;
  const fmts = (info.streaming_data?.adaptive_formats ?? [])
    .filter((f: any) => f.has_audio && !f.has_video);
  const pick = pickAudioFormat(fmts);
  if (!pick) return decline("no audio-only format");
  const deciphered = await pick.decipher(yt.session.player);
  if (typeof deciphered !== "string" || !deciphered.startsWith("http"))
    return decline("decipher produced no url");
  let url = withVideoPot(deciphered, held ?? await pot!.mint(videoId));

  // Verify at the FAR END, not the start. A walled URL still serves its first
  // bytes happily, so a `bytes=0-1` probe passes on a
  // stream that dies a minute in.
  const clen = Number(/[?&]clen=(\d+)/.exec(url)?.[1] ?? 0);
  if (!clen) return decline("url carries no clen");
  const tail = async (u: string) => {
    const r = await fetch(u, { headers: { Range: `bytes=${clen - 1}-${clen - 1}` } }).catch(() => null);
    r?.body?.cancel?.();
    return r;
  };
  let probe = await tail(url);
  if (held && probe?.status === 403) {
    // refused: minted now on the same URL, never straight to yt-dlp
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
  };
}

// Playlist/radio listing via youtubei.js. yt-dlp needs a full subprocess for
// what is one API call: measured 2543ms -> 484ms for a playlist and 4328ms ->
// 795ms for a radio seed. This runs BEFORE the user can even click a track.
function hmsToSeconds(t: string): number {
  const parts = t.split(":").map((x) => parseInt(x, 10));
  if (parts.some(Number.isNaN)) return 0;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

function flatFromInnertube(v: any): FlatTrack | null {
  // YouTube now returns LockupView for playlist and watch-next items: the id
  // lives in content_id, the duration only in a thumbnail badge ("3:55").
  // Classic shapes (id / video_id) are still handled for older renderers.
  const id = v?.content_id ?? v?.id ?? v?.video_id;
  if (typeof id !== "string" || id.length !== 11) return null;

  const md = v?.metadata;
  const title = decodeTitle(md?.title?.text ?? v?.title?.text ?? v?.title?.runs?.[0]?.text ?? "");

  let channel = v?.author?.name ?? v?.author?.text ?? "";
  let views = "";
  let age = "";
  // LockupMetadataView.metadata is a ContentMetadataView: one row carries the
  // channel, another "752M views" and "2 years ago". All three are worth
  // keeping — a row showing only a title and a channel is the one that looks
  // empty on a wide window.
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
  // a playlist row's own id there, which a removal names
  const setVideoId = typeof v?.set_video_id === "string" ? v.set_video_id : "";
  return {
    id, title, channel, duration, views, age, ...(channelId ? { channelId } : {}), ...(setVideoId ? { setVideoId } : {}),
    thumbnail: imgs[0]?.url ?? `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
  };
}

// ---- paged listing -------------------------------------------------------
// Continuation state lives in youtubei.js objects and cannot be serialised, so
// a session holds it server-side behind an opaque cursor. Sources continue by:
//   playlist  -> page.getContinuation()
//   watchnext -> info.getWatchNextContinuation()        (seeded mixes)
//   panel     -> re-query /next from the last video id  (seedless RD mixes;
//                no continuation token, but isInfinite)
//   history   -> FEhistory's continuation token        (page: { tracks, continuation })
type ListKind = "playlist" | "watchnext" | "panel" | "history";

interface ListSession {
  kind: ListKind;
  playlistId: string;
  page: any;          // playlist page | VideoInfo | last panel object
  lastId: string;     // panel only: the id to advance from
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
  // Evict least recently used, not oldest-inserted: `at` is refreshed on every
  // moreList() call, so the list being actively scrolled survives. Map order is
  // insertion order, which would have evicted exactly the wrong session.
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

/** First page of a list plus a cursor for more, or null if innertube can't. */
async function openList(playlistId: string, want: number): Promise<OpenedList | null> {
  const t0 = Date.now();
  // History reads with the account's cookies directly; everything else needs the session
  const yt = playlistId === HISTORY_ID ? null as unknown as Innertube : await getSession();
  reapListSessions();

  const mk = (kind: ListKind, page: any, seed: string): ListSession =>
    ({ kind, playlistId, page, lastId: "", seen: new Set(seed ? [seed] : []),
       exhausted: false, at: Date.now() });

  let s: ListSession | null = null;
  let title = "";
  const seed = mixSeedVideoId(playlistId);
  if (playlistId === HISTORY_ID) {
    // the account's watch history, signed like the account's playlist list
    s = mk("history", await fetchHistoryPage(historyWho()), "");
    title = "History";
    if (!s.page.continuation) s.exhausted = true;
  } else if (seed) {
    // The mix's own queue first: watch_next_feed is personalised
    // recommendations beside the video, which put non-music a few rows in.
    // /next with the playlist id returns playlistPanelVideoRenderer rows (the
    // queue), paged by the "panel" session. The sidebar is the fallback for a
    // seeded mix that serves no panel.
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
  // a playlist that fits one page has no cursor: the view would ask for an empty page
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

/** One upstream page, not a target count: accumulating costs ~2.3s per top-up
 *  and the caller tops up again. Repeats only while a page yields nothing new
 *  (watch-next re-serves held ids), which is not the end of the feed.
 *  Returns an empty cursor when the source runs dry. */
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

/** Radio seed -> up-next feed. Returns null when this cannot serve it. */
const RADIO_TARGET = 50;      // what the yt-dlp path returned (--playlist-items 1:50)
const RADIO_MAX_PAGES = 4;   // guard against a feed that never stops paging
const MIX_FIRST_PAGE = 20;   // clicking a mix: return one page, refill does the rest
// First page for the paged list view: ONE upstream page, nothing more. Asking
// for 60 costs 2-3 watch-next/panel round trips before anything appears (an
// open of ~3.4s instead of ~1s). Scroll pagination fills the rest, so the
// only thing that matters here is time-to-first-rows.
const LIST_FIRST_PAGE = 1;

/** Video id a mix is seeded from, or "" for mix types that carry none. */
function mixSeedVideoId(playlistId: string): string {
  const seeded = (s: string) => (s.length === 11 ? s : "");
  if (playlistId.startsWith("RDAMVM")) return seeded(playlistId.slice(6));
  if (playlistId.startsWith("RDMM")) return seeded(playlistId.slice(4));   // "My Mix"
  // RDAMPL*/RDCLAK*/RDGM* are playlist- or cluster-seeded: no video id.
  if (/^RD(AMPL|CLAK|GM|EM|TM)/.test(playlistId)) return "";
  if (playlistId.startsWith("RD")) return seeded(playlistId.slice(2));
  return "";
}

/** Rows from the watch /next playlist panel — the only innertube route that
 *  serves seedless mixes (RDGM*). getPlaylist calls those "unviewable" and the
 *  yt-dlp fallback costs ~4.6-5s; this returns a full panel in ~1.5s. */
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
  // box the result: assigning inside the closure defeats TS narrowing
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

// Clicking a mix calls yt/getPlaylistTracks (show the queue) then radio/start
// (play it). Watch-next is not deterministic, so without this cache playback
// would start from an order the UI never showed. It also saves ~2.5s.
interface RadioList {
  tracks: FlatTrack[];
  seen: Set<string>;
  info: any;           // live VideoInfo, kept so later calls can page further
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

  // Extend the SAME list rather than refetching. A second fetch of the
  // watch-next feed returns a different order, which would make the queue the
  // UI shows disagree with the track that actually plays.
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

/** Append this page's items to the list, skipping ones already present. */
function collectRadioPage(entry: RadioList): number {
  let added = 0;
  for (const v of entry.info?.watch_next_feed ?? []) {
    const f = flatFromInnertube(v);
    if (f && !entry.seen.has(f.id)) { entry.seen.add(f.id); entry.tracks.push(f); added++; }
  }
  return added;
}

// the Node running this sidecar: `node` alone is a PATH lookup, which finds a
// system Node below yt-dlp's minimum (20) or none at all
const YTDLP_COMMON = ["--js-runtimes", `node:${process.execPath}`, "--no-warnings"];

// ---- stream client gating (PO-token era) --------------------------------
// On ANDROID_VR YouTube serves only the first ~27% of a file (~60s) and 403s
// past it; the wall is per client, not a chunk-size limit. web_music serves
// whole files; web_embedded covers what web_music refuses (non-music videos).
// Both give opus itag 251 with ranged seeks and need a real gvs PO token
// (src/potoken.ts). null = yt-dlp's default client, tried first: what it
// resolves to changes (walled ANDROID_VR or fully readable VISIONOS), so the
// URL's tail is verified and the explicit clients are the fallback.
const STREAM_CLIENTS: readonly (string | null)[] = [null, "web_music", "web_embedded"];

// These clients need an identity, or googlevideo 403s every ranged fetch (and
// returns an empty body for a plain GET): cookies, else a visitor id fetched
// once per process. "Has cookies" means the file has entries: an empty guest
// profile writes a header-only file yt-dlp accepts with no identity. The
// token must be gvs only; a `player` PO token makes format extraction fail.
function cookieFileHasEntries(path: string): boolean {
  try {
    return readFileSync(path, "utf8")
      .split("\n")
      .some((l) => l.trim() !== "" && !l.startsWith("#"));
  } catch {
    return false;
  }
}

/** True when the cookie args will actually carry an identity to googlevideo. */
function cookiesCarryIdentity(cookies: string[]): boolean {
  if (cookies[0] === "--cookies-from-browser") return true;
  if (cookies[0] === "--cookies") return cookies[1] === FIREFOX_JAR || cookieFileHasEntries(cookies[1]);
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
  // Default client: let yt-dlp choose, and do not name a po_token client
  // (the token is keyed by client name, which we do not know here). It works
  // without one; if that stops being true the tail probe rejects it.
  if (client === null) {
    if (haveIdentity) return [];
    const vd = await guestVisitorData();
    return vd ? ["--extractor-args", `youtube:visitor_data=${vd}`] : [];
  }
  const parts = [`player_client=${client}`];
  // the ad-free player response skips the ad gate
  if (client === "web_music" && await adContextFor(id[0], id[1])) parts.push("use_ad_playback_context=true");
  if (pot) {
    // The token is bound to the identity it was minted against, so that same
    // visitor_data has to ride along or googlevideo rejects the pairing.
    parts.push(`po_token=${client}.gvs+${pot.token}`, `visitor_data=${pot.visitorData}`);
  } else if (!haveIdentity) {
    const vd = await guestVisitorData();
    if (vd) parts.push(`visitor_data=${vd}`);
  }
  return ["--extractor-args", `youtube:${parts.join(";")}`];
}

/** A download's yt-dlp arguments, one set per stream client in STREAM_CLIENTS' order, on the
 *  stream identity, with the JS runtime: the default client alone can come back with only
 *  storyboards ("Requested format is not available") where web_music still has the file. */
export function downloadAttempts(videoId: string): Array<() => Promise<string[]>> {
  let base: Promise<{ id: Identity; cookies: string[]; haveIdentity: boolean }> | null = null;
  let pot: Promise<PoToken | null> | null = null;
  const ready = () => base ??= (async () => {
    const id = streamIdentity(loadSettings());
    const cookies = await cookieArgsFor(id);
    return { id, cookies, haveIdentity: cookiesCarryIdentity(cookies) };
  })();
  return STREAM_CLIENTS.map((client) => async () => {
    const b = await ready();
    // the token costs a jsdom run: minted for the first named client only, then kept
    const token = client === null ? null : await (pot ??= mintPoToken(videoId).catch(() => null));
    return [...b.cookies, ...(await streamClientArgs(client, b.haveIdentity, token, b.id)), ...YTDLP_COMMON];
  });
}

// A run that went on without the keyring's key still says so on stderr.
function noteKeyringFrom(cookies: string[], stderr: string | undefined): void {
  if (cookies[0] === "--cookies-from-browser") noteKeyringFailure(cookies[1], stderr);
}

async function cookieArgsFor([source, browser, profile]: Identity): Promise<string[]> {
  switch (source) {
    case "browser":
      // its keyring said no this session: asking again is another prompt
      if (browserUnread(browser) || !browserAllowed(browser)) return [];
      // Windows: yt-dlp cannot decrypt a Chromium browser's cookies; the browser hands them over
      if (process.platform === "win32" && isChromium(browser)) {
        try {
          return ["--cookies", await writeBrowserCookieFile(browser)];
        } catch (e) {
          console.error(`[streams] ${browser} cookies: ${String(e).split("\n")[0]}`);
          return [];
        }
      }
      // written for each run and gone when it ends (ytdlp.ts)
      if (browser === "firefox" && firefoxJarPossible()) return ["--cookies", FIREFOX_JAR];
      return ["--cookies-from-browser", browser];
    case "guest":
      return ["--cookies", await writeNetscapeCookieFile(profile)];
    case "none":
      return [];
  }
}

export async function cookieArgs(): Promise<string[]> {
  const s = loadSettings();
  return cookieArgsFor([s.cookieSource, s.browser, s.cookieProfile]);
}

/** cookieArgs() on the stream identity, for downloads. */
export async function streamCookieArgs(): Promise<string[]> {
  return cookieArgsFor(streamIdentity(loadSettings()));
}

// Only a guest run has cookies to write back.
function syncCookiesFor([source, , profile]: Identity): void {
  if (source !== "guest") return;
  try {
    const cookies = parseNetscapeCookieFile(cookiesTxtPath(profile));
    if (cookies.length > 0) mergeGuestCookies(profile, cookies);
  } catch { /* ignore */ }
}

// YouTube walls a flagged address with this; other cookies get past it.
export function isBotWall(reason: string): boolean {
  return /confirm you.re not a bot/i.test(reason);
}

// -32040: walled, the browser's cookies not tried. -32041: walled, and the
// browser's cookies were tried and did not get past it.
export const BOT_WALL = -32040;
export const BOT_WALL_BROWSER = -32041;
// -32042: YouTube plays this video only in other countries.
export const REGION_LOCKED = -32042;

// innertube's subreason and yt-dlp's message: "The uploader has not made this
// video available in your country"; yt-dlp's generic one says "geo restriction"
export function isRegionLocked(reason: string): boolean {
  return /available in your (country|region)|from your location|geo[- ]?restrict/i.test(reason);
}

export const WALL_MESSAGES = {
  guest: "YouTube is blocking guest playback from your network. Use your browser's YouTube account.",
  none: "YouTube is blocking playback without an account from your network. Use your browser's YouTube account.",
  browser: "YouTube is blocking playback from your network, even with your browser's account. Use yt-dlp nightly.",
  // already on nightly: nothing left to switch to
  browserNightly: "YouTube is blocking playback from your network, even with your browser's account.",
  browserSignedOut: "YouTube is blocking playback from your network, and your browser isn't signed in to YouTube. Sign in there, then try again.",
  browserUnread: "YouTube is blocking playback from your network, and melo can't read your browser's cookies. Close the browser, then try again.",
} as const;

/** The wall as the identity that met it; yt-dlp's own sentence rides in `data`
 *  for the log line. */
function botWallError(reason: string, who: CookieSource = "guest"): RpcError {
  return new RpcError(BOT_WALL, who === "none" ? WALL_MESSAGES.none : WALL_MESSAGES.guest,
                      { ytdlp: botWallSentence(reason), identity: who });
}

type BrowserOutcome = "walled" | "unread" | "other";

/** The wall after the browser's cookies failed too: the message says what the browser had. */
async function browserWallError(reason: string, browser: string, outcome: BrowserOutcome): Promise<RpcError> {
  let message: string = nightlyOffered() ? WALL_MESSAGES.browser : WALL_MESSAGES.browserNightly;
  let signedIn: boolean | null = null;
  if (outcome === "unread" || browserUnread(browser)) message = WALL_MESSAGES.browserUnread;
  else {
    // a sign-in YouTube refused: the store is read again, not the copy from before
    forgetBrowser(browser);
    signedIn = await browserSignedIn(browser);
    if (signedIn === false) message = WALL_MESSAGES.browserSignedOut;
  }
  return new RpcError(BOT_WALL_BROWSER, message,
                      { ytdlp: botWallSentence(reason), identity: "browser", signedIn });
}

// The browser's cookie store has YouTube's auth cookie; null when it cannot be read.
async function storeSignedIn(browser: string): Promise<boolean | null> {
  try { return hasAuthCookie(await resolveCookies("browser", browser, "")); }
  catch { return null; }
}
let browserSignedIn = storeSignedIn;
/** @internal test seam; null restores the real check. */
export function setBrowserSignedInForTest(f: ((browser: string) => Promise<boolean | null>) | null): void {
  browserSignedIn = f ?? storeSignedIn;
}

const cookiesUnreadable = (reason: string) =>
  /cookies? database|could not (find|copy|read).*cookie|failed to decrypt|keyring|cookies-from-browser/i.test(reason)
  && !isBotWall(reason);

// yt-dlp got past the wall and found no format to match: not a wall.
const isFormatMiss = (reason: string) => /requested format is not available|no video formats found/i.test(reason);

// A track that met the wall answers with it again for a while, so playing a
// track whose prefetch was walled shows the failure at once. Keyed with the
// identities, so changing cookies asks again; `fresh` (Retry) asks again too.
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
/** Forget every remembered wall: a new yt-dlp may get past them. */
export function forgetWalls(): void { walls.clear(); }

/** The fast path's decline as the error says it: "" when it has nothing to add. */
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

/** The wall with the fast path's decline after its first sentence: "Direct playback: no PO token." */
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

/** After yt-dlp runs in guest mode, merge any new cookies back into the store. */
export function syncYtDlpCookies(): void {
  syncCookiesFor(mainIdentity(loadSettings()));
}

export interface StreamResult {
  ok: true; url: string; title: string; channel: string; duration: number; thumbnail: string;
  channelId?: string;
}
export interface StreamError { ok: false; error: string }

// Resolved URLs are reusable until the CDN's own `expire=`, so a replay or a
// prefetch-then-click costs nothing instead of another ~4s yt-dlp spawn. The
// RAW url is cached, not the relay URL: relay ids are UUIDs evicted after 64
// entries, so a stale one 404s. Re-wrapping on each hit is free.
interface CachedStream {
  videoId: string;
  raw: string;
  headers?: Record<string, string>;
  title: string; channel: string; duration: number; thumbnail: string;
  channelId?: string;
  expiresAt: number;
  /** ms; googlevideo 403s every byte before it */
  availableAt?: number;
  /** who supplied the URL, for the log */
  source?: string;
}
const streamCache = new Map<string, CachedStream>();
const EXPIRY_MARGIN_MS = 5 * 60 * 1000;

function cacheExpiryMs(rawUrl: string): number {
  const m = /[?&]expire=(\d+)/.exec(rawUrl);
  // No expire= means unknown lifetime — keep it briefly so a prefetch still
  // pays off, rather than trusting it for hours.
  if (!m) return Date.now() + 5 * 60 * 1000;
  return parseInt(m[1]) * 1000 - EXPIRY_MARGIN_MS;
}

async function toStreamResult(c: CachedStream): Promise<StreamResult> {
  return {
    ok: true,
    url: needsStreamRelay(c.raw)
      ? await relayUrl(c.raw, c.headers, () => invalidateStreamCache(c.videoId), c.videoId)
      : c.raw,
    title: c.title, channel: c.channel, duration: c.duration, thumbnail: c.thumbnail,
    ...(c.channelId ? { channelId: c.channelId } : {}),
  };
}

/** Drop a cached URL — call when a stream 403s so the retry re-resolves. */
export function invalidateStreamCache(videoId: string): void {
  dropHeldPoToken(videoId);   // the retry mints afresh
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
// Keyed per video and cap: a 720p entry must not answer a 1080p request.
const videoCache = new Map<string, CachedVideo>();

export function invalidateVideoCache(videoId: string): void {
  for (const k of [...videoCache.keys()])
    if (k.startsWith(`${videoId}:`)) videoCache.delete(k);
}

/** @internal test seams */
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

// yt-dlp's available_at: a pre-roll ad gates the URL until then. Wait a second
// past it, as yt-dlp's own downloader does, at most 10 s.
const GATE_MAX_WAIT_MS = 10_000;

function availableAtMs(data: { available_at?: unknown }): number {
  const t = Number(data.available_at);
  return Number.isFinite(t) && t > 0 ? t * 1000 + 1000 : 0;
}

let sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** @internal test seam; null restores the real timer. */
export function setSleepForTest(f: ((ms: number) => Promise<void>) | null): void {
  sleep = f ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
}

/** Waits out the gate; returns the ms waited. */
async function waitUntilAvailable(at: number | undefined): Promise<number> {
  const ms = Math.min((at ?? 0) - Date.now(), GATE_MAX_WAIT_MS);
  if (ms <= 0) return 0;
  await sleep(ms);
  return ms;
}

/** The URL's client (`c=`) and itag, never the URL. */
function urlSource(client: string | null, raw: string, formatId: unknown): string {
  const c = /[?&]c=([^&]+)/.exec(raw)?.[1] ?? "?";
  return `${client ?? "default"} c=${c} itag ${typeof formatId === "string" && formatId ? formatId : "?"}`;
}

async function resolveWithClient(
  videoId: string, client: string | null, cookies: string[], haveIdentity: boolean,
  pot: PoToken | null, id: Identity,
): Promise<CachedStream> {
  // Only the fields read below: the whole `-j` record of a long video with many
  // caption tracks passes the 10 MB maxBuffer, and the run is killed.
  const { stdout, stderr } = await ytdlp([...cookies, ...(await streamClientArgs(client, haveIdentity, pot, id)),
     ...YTDLP_COMMON, "-f", AUDIO_FORMAT,
     "-O", "%(.{url,http_headers,title,channel,channel_id,uploader,duration,thumbnail,available_at,format_id})j",
     `https://www.youtube.com/watch?v=${videoId}`],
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
  };
}

/** A walled URL serves its first bytes and 403s later, so probe the LAST byte.
 *  Without this, web_embedded's dead URLs would be returned AND cached, and
 *  the player would burn three decks on them before giving up. */
async function tailIsReadable(raw: string, headers?: Record<string, string>): Promise<boolean> {
  const clen = Number(/[?&]clen=(\d+)/.exec(raw)?.[1] ?? 0);
  if (!clen) return true;   // unknown length: nothing to check against
  try {
    const r = await fetch(raw, {
      headers: { Range: `bytes=${clen - 1}-${clen - 1}`, ...(headers || {}) },
    });
    r.body?.cancel?.();
    return r.status === 206;
  } catch {
    return true;   // network hiccup — don't reject a possibly-fine URL
  }
}

// A wall, a walled URL or a 403 can pass under other cookies; "unavailable",
// "private" or a missing format cannot.
function identitySensitive(reason: string): boolean {
  return isBotWall(reason) || /walled|not fully readable|\b403\b/i.test(reason);
}

// Failures no identity changes.
function isTerminal(reason: string): boolean {
  return !isBotWall(reason) && /unavailable|not available|private video|confirm your age|age[- ]restricted|inappropriate for some users|in your country|region|members[- ]only|no (audio|video)[- ]only format|no video-only format|removed|copyright|terminated/i.test(reason);
}

/** Under the browser's cookies anything but a terminal reason can pass under
 *  the next identity: an unreadable cookie store fails every client. */
function failsWithIdentity(id: Identity, reason: string): boolean {
  return identitySensitive(reason) || (id[0] === "browser" && !isTerminal(reason));
}

/** A URL came back and googlevideo refused it after its gate: not a bot wall,
 *  and never remembered as one. */
export const REFUSED_STREAM = "YouTube refused the stream";

/** Every client failed. `identity`: another identity could pass. */
export class ResolveFailed extends Error {
  constructor(message: string, readonly stderr: string, readonly identity: boolean) {
    super(message);
  }
}

export async function runYtdlpStream(videoId: string, id: Identity): Promise<StreamResult> {
  const hit = streamCache.get(videoId);
  if (hit && Date.now() < hit.expiresAt) {
    console.error(`[streams] cache hit for ${videoId}`);
    return toStreamResult(hit);
  }
  if (hit) streamCache.delete(videoId);

  const cookies = await cookieArgsFor(id);
  const haveIdentity = cookiesCarryIdentity(cookies);
  const pot = await mintPoToken(videoId);

  // Tried in order, not raced: racing cost ~770ms on every cold music resolve
  // to save ~3.3s on rare non-music videos, and web_embedded resolves music
  // to a URL delivering 0 bytes, so it must never beat web_music.
  let lastRaw = "";
  let wallReason = "";
  let regionReason = "";
  let refused = false;
  let identity = false;
  for (const client of STREAM_CLIENTS) {
    try {
      const resolved = await resolveWithClient(videoId, client, cookies, haveIdentity, pot, id);
      const waited = await waitUntilAvailable(resolved.availableAt);
      resolved.source += `, waited ${(waited / 1000).toFixed(1)}s`;
      if (needsStreamRelay(resolved.raw) && !(await tailIsReadable(resolved.raw, resolved.headers))) {
        console.error(`[streams] ${resolved.source}: URL refused for ${videoId} — trying next`);
        lastRaw = `${client ?? "default"} URL is not fully readable`;
        refused = true;
        identity = true;
        continue;
      }
      streamCache.set(videoId, resolved);
      // cookie writeback is not something the player is waiting on
      setImmediate(() => syncCookiesFor(id));
      return toStreamResult(resolved);
    } catch (err) {
      lastRaw = String((err as { stderr?: string })?.stderr || err);
      const msg = ytdlpReason(lastRaw);
      if (isBotWall(msg) && !wallReason) wallReason = msg;
      if (isRegionLocked(msg) && !regionReason) regionReason = msg;
      if (failsWithIdentity(id, msg)) identity = true;
      console.error(`[streams] ${client ?? "default"} failed for ${videoId}: ${msg}`);
    }
  }
  if (wallReason) {
    const e = botWallError(wallReason, id[0]);
    if (regionReason && !refused) (e.data as { region?: string }).region = regionReason;
    throw e;
  }
  // a URL at all: the video exists, so a later client's "unavailable" is only that client's
  if (refused) throw new ResolveFailed(REFUSED_STREAM, lastRaw, true);
  // one client naming the country outranks the others' bare "Video unavailable"
  throw new ResolveFailed(regionReason || ytdlpReason(lastRaw), lastRaw, identity);
}

// yt-dlp's reason, without its "ERROR: [youtube] id: " prefix. stderr can open
// with a blank line or WARNINGs, so the first line is often not it.
export function ytdlpReason(text: string): string {
  // PyInstaller's own line names a module, not the cause
  if (UNPACK_FAILED.test(text)) return unpackFailedMessage();
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const err = lines.find((l) => l.startsWith("ERROR:")) ?? lines[0] ?? "";
  return err.replace(/^ERROR:\s*(\[[^\]]+\]\s*[\w-]+:\s*)?/, "");
}

// Report a stale-looking failure to the UI at most once per session: the fix
// is a yt-dlp channel change, which is the user's call, not something to do
// behind their back.
// Asked once: the answer is kept in ytdlpNightlyAsked.
let staleNotified = false;
/** Whether the switch to nightly may still be offered. */
export function nightlyOffered(): boolean {
  return ytdlpChannel() !== "nightly" && !loadSettings().ytdlpNightlyAsked;
}

/** A stale-looking failure checks for a new yt-dlp now. When the installed stable
 *  is already the newest and a newer nightly exists, the user is asked about nightly. */
export async function onStaleFailure(message: string): Promise<void> {
  const r = await updateOnEvidence(message);
  if (r === "updated") { forgetWalls(); return; }   // the new build may get past them
  if (r === "failed" || staleNotified || !looksStale(message) || !nightlyOffered()) return;
  const nightly = await newerNightly();
  if (!nightly || staleNotified) return;
  staleNotified = true;
  console.error(`[ytdlp] extraction looks stale on the newest stable; nightly ${nightly} is out: ${message.slice(0, 90)}`);
  notify("ytdlp/stale", { message: message.slice(0, 200), channel: "stable", nightly });
}
/** @internal */
export function resetStaleForTest(): void { staleNotified = false; }

function maybeReportStale(message: string): void { void onStaleFailure(message); }

// One resolve per video at a time: playing a track whose prefetch is still
// running waits for that run instead of starting a second one.
const resolving = new Map<string, Promise<StreamResult | StreamError>>();
/** A track is starting to play: background lookups wait for it. */
export function streamsResolving(): boolean { return resolving.size > 0; }

/** `fresh`: ask YouTube again even if this track met the wall a moment ago. */
export async function fetchStreamUrl(
  videoId: string, opts: { fresh?: boolean } = {},
): Promise<StreamResult | StreamError> {
  // Local-first: downloaded library tracks play from disk.
  const localUrl = getDownloadedUrl(videoId);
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
  // The cache sits ahead of both resolvers, so a prefetch or replay runs neither.
  const hit = streamCache.get(videoId);
  if (hit && Date.now() < hit.expiresAt) {
    console.error(`[streams] cache hit for ${videoId}`);
    return toStreamResult(hit);
  }
  if (opts.fresh) walls.delete(wallKey(videoId));
  else {
    const w = recentWall(videoId);
    if (w) {
      console.error(`[streams] ${videoId} met the bot wall under these cookies in the last ${WALL_TTL_MS / 60000} min`);
      throw w;
    }
    const running = resolving.get(videoId);
    if (running) return running;
  }
  const run = resolveStream(videoId);
  resolving.set(videoId, run);
  try { return await run; }
  finally { if (resolving.get(videoId) === run) resolving.delete(videoId); }
}

async function resolveStream(videoId: string): Promise<StreamResult | StreamError> {
  // On a walled address the identities pass different videos, so the next one
  // is tried only when this one's failure is one cookies can change.
  const isNetwork = (raw: string) => /name resolution|timed? ?out|temporarily unavailable|network/i.test(raw);
  const rawOf = (e: any) => String(e?.stderr || e);
  let wall: RpcError | null = null;
  let lastMsg = "";
  let refused = false;
  let region = "";
  // what the browser's cookies did, when they were tried
  let browser: { name: string; outcome: BrowserOutcome; reason: string } | null = null;
  let fastWhy: string | undefined;   // the fast path's decline beside the last wall
  for (const id of resolveIdentities(loadSettings())) {
    const declined: { why?: string; region?: string } = {};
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
          const fast = await innertubeStream(videoId, id, declined);
          noteFast(fast ? undefined : declined.why ?? "error");
          if (fast) {
            streamCache.set(videoId, fast);
            console.error(`[streams] innertube resolved ${videoId} in ${Date.now() - tf}ms (${id[0]}; ${fast.source})`);
            return toStreamResult(fast);
          }
        } catch (e) {
          declined.why = String(e).split("\n")[0];
          noteFast(declined.why);
          console.error(`[streams] innertube failed: ${declined.why}`);
        }
        // every innertube client said region: yt-dlp asks from the same address
        // with no geo bypass for YouTube, and cookies never change the country
        if (declined.region) { region = declined.region; break; }
      }
      const t0 = Date.now();
      const res = await runYtdlpStream(videoId, id);
      const source = streamCache.get(videoId)?.source;
      console.error(`[streams] yt-dlp resolved ${videoId} in ${Date.now() - t0}ms (${id[0]}${source ? `; ${source}` : ""})`);
      return res;
    } catch (err: any) {
      let e = err;
      if (!(e instanceof RpcError) && isNetwork(rawOf(e))) {
        try {
          return await runYtdlpStream(videoId, id);   // one retry on transient network errors
        } catch (retryErr: any) {
          e = retryErr;
          // a dead network fails every identity the same way
          if (!(e instanceof RpcError) && isNetwork(rawOf(e)))
            return { ok: false, error: ytdlpReason(rawOf(e)) || "Network error" };
        }
      }
      if (e instanceof RpcError) { noteWall(e); continue; }
      if (e instanceof ResolveFailed && e.message === REFUSED_STREAM) refused = true;
      if (e instanceof ResolveFailed && isRegionLocked(e.message)) region ||= e.message;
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
  // a thrown RpcError reaches the player with its code; a URL outranks region
  if (region && !refused) throw new RpcError(REGION_LOCKED, region);
  if (wall) return wallOutcome(videoId, wall, browser, true, fastWhy);
  if (refused) return { ok: false, error: REFUSED_STREAM };
  maybeReportStale(lastMsg);
  return { ok: false, error: ytdlpReason(lastMsg) || "Failed to get stream" };
}

/** Every identity failed and one met the wall. The browser's cookies, when
 *  tried, decide the answer: past the wall with no format to match is its own
 *  reason, anything else is the wall as the browser met it. */
async function wallOutcome(
  videoId: string, wall: RpcError,
  browser: { name: string; outcome: BrowserOutcome; reason: string } | null,
  remember = true, fastWhy?: string,
): Promise<StreamError> {
  const keep = (e: RpcError) => { const w = withFastPath(e, fastWhy); return remember ? rememberWall(videoId, w) : w; };
  if (!browser) throw keep(wall);
  if (isFormatMiss(browser.reason)) return { ok: false, error: browser.reason };
  throw keep(await browserWallError(
    (wall.data as { ytdlp?: string } | undefined)?.ytdlp ?? wall.message, browser.name, browser.outcome));
}

async function innertubeVideo(
  videoId: string, maxHeight: number, codecs: VideoCodec[], id: Identity,
  declined: { why?: string } = {},
): Promise<CachedVideo | null> {
  const decline = (why: string) => {
    console.error(`[video] innertube declined ${videoId}: ${why}`);
    declined.why = why;
    return null;
  };
  const pot = await poTokenSession();
  if (!pot) return decline("no PO token session");
  const yt = await getSessionFor(id);
  const played = await playableInfo(yt, videoId, "video");
  if ("why" in played) return decline(played.why);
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

/** yt-dlp's -f for the picture: a video-only stream under the cap, else one
 *  with the audio muxed in (plain https before HLS). Signed-in sessions get
 *  yt-dlp's tv_downgraded and web_safari clients, and web_safari offers only
 *  muxed HLS; a video-only selector alone finds nothing there. */
export function videoFormatSelector(maxHeight: number, codecs: VideoCodec[]): string {
  const only = codecs.map((c) => `bv[height<=${maxHeight}][vcodec~='^${VCODEC_TAG[c]}']`);
  const muxedHttp = codecs.map((c) => `b[height<=${maxHeight}][vcodec~='^${VCODEC_TAG[c]}'][protocol^=http]`);
  const muxed = codecs.map((c) => `b[height<=${maxHeight}][vcodec~='^${VCODEC_TAG[c]}']`);
  return [...only, ...muxedHttp, ...muxed].join("/");
}

async function ytdlpVideo(
  videoId: string, maxHeight: number, codecs: VideoCodec[], id: Identity,
  last: { reason?: string; identity?: boolean; wall?: string; formatMiss?: string } = {},
): Promise<CachedVideo | null> {
  const cookies = await cookieArgsFor(id);
  const haveIdentity = cookiesCarryIdentity(cookies);
  const pot = await mintPoToken(videoId);
  const format = videoFormatSelector(maxHeight, codecs);
  for (const client of STREAM_CLIENTS) {
    try {
      const { stdout, stderr } = await ytdlp([...cookies, ...(await streamClientArgs(client, haveIdentity, pot, id)),
        ...YTDLP_COMMON,
        "-f", format,
        "-O", "%(.{url,http_headers,width,height,vbr,tbr,available_at,format_id})j",
        `https://www.youtube.com/watch?v=${videoId}`],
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
    for (const id of resolveIdentities(loadSettings())) {
      const declined: { why?: string } = {};
      const last: { reason?: string; identity?: boolean; wall?: string; formatMiss?: string } = {};
      if (FAST_STREAMS) {
        try { found = await innertubeVideo(videoId, maxHeight, codecs, id, declined); }
        catch (e) {
          declined.why = String(e).split("\n")[0];
          console.error(`[video] innertube failed: ${declined.why}`);
        }
      }
      if (!found) found = await ytdlpVideo(videoId, maxHeight, codecs, id, last);
      if (found) break;
      // a client that found no format got past the wall: this identity was not walled
      if (last.wall && !last.formatMiss) {
        console.error(`[video] innertube declined: ${declined.why ?? "not tried"}; yt-dlp: ${botWallSentence(last.wall)} (${id[0]})`);
        wall = botWallError(last.wall, id[0]);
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

/** Homepage recommended feed via yt-dlp flat-playlist. */
export async function fetchRecommendedTracks(count: number = 30): Promise<FlatTrack[]> {
  const { stdout } = await ytdlp([...(await cookieArgs()), "--flat-playlist", "-j", "--no-warnings", "--no-cache-dir",
     "--playlist-items", `1:${count}`, "https://www.youtube.com/feed/recommended"],
    { timeout: 30000, maxBuffer: 10 * 1024 * 1024 },
  );
  syncYtDlpCookies();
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

  // "752M views" / "2 years ago": present in every lockup
  views?: string; age?: string;
}

/** 752341 -> "752K", the way the renderers already write it. */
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

// A yt-dlp page of a flat playlist: about 2 KB a line, so 1,000 lines stay
// well inside the 10 MB buffer
const YTDLP_LIST_PAGE = 1000;
const YTDLP_LIST_PAGES = 50;

async function flatPlaylistPage(url: string, from: number, to: number) {
  const { stdout } = await ytdlp([...(await cookieArgs()), ...YTDLP_COMMON, "--flat-playlist", "-j",
     "--playlist-items", `${from}:${to}`, url],
    { timeout: 30000, maxBuffer: 10 * 1024 * 1024 },
  );
  syncYtDlpCookies();
  return parseFlatPlaylist(stdout);
}

/** A whole playlist through yt-dlp, a page at a time until a page comes back short. */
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
    // yt-dlp has no route to it
    try {
      const opened = await openList(playlistId, LIST_FIRST_PAGE);
      return { ok: true as const, title: opened?.title ?? "History", tracks: opened?.tracks ?? [], cursor: opened?.cursor ?? "" };
    } catch (e) {
      return { ok: false as const, error: String(e).split("\n")[0] };
    }
  }
  if (FAST_STREAMS) {
    try {
      // One paged source for all three shapes (seeded mix -> watch-next,
      // real playlist -> getPlaylist, seedless mix -> /next panel). Returns a
      // cursor so the view can page on scroll instead of being truncated.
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
      url = seedId
        ? `https://www.youtube.com/watch?v=${seedId}&list=${playlistId}`
        : `https://www.youtube.com/playlist?list=${playlistId}`;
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

/** A YouTube Music album or single from its own page, whole, with no cursor.
 *  A failed or empty page falls back to the playlist its play button plays. */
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

// --- Song radio (buffered, dedup by seen-set) ---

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
      // The panel is the radio: /next with the playlist id returns the mix's
      // queue. watch_next_feed is the related-videos sidebar, which would put
      // non-music two rows into a song radio.
      const panel = await innertubeMixPanel(playlistId);
      if (panel) {
        console.error(`[streams] mix panel ${playlistId} (${panel.length}) in ${Date.now() - t0}ms`);
        return panel;
      }
      // No panel (some seedless mixes): the sidebar is all there is.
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
    url = `https://www.youtube.com/watch?v=${videoId}&list=${playlistId}&start_radio=1`;
  } else {
    const seedId = playlistId.startsWith("RDAMPL") ? "" : playlistId.slice(2);
    url = seedId
      ? `https://www.youtube.com/watch?v=${seedId}&list=${playlistId}`
      : `https://www.youtube.com/playlist?list=${playlistId}`;
  }
  const { stdout } = await ytdlp([...(await cookieArgs()), ...YTDLP_COMMON, "--flat-playlist", "-j",
     "--no-cache-dir", "--playlist-items", "1:50", url],
    { timeout: 30000, maxBuffer: 10 * 1024 * 1024 },
  );
  syncYtDlpCookies();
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

export async function startSongRadio(playlistId: string, startIndex?: number) {
  try {
    // Only the first page is needed to start playing, and yt/getPlaylistTracks
    // has usually cached it (paging to 50 costs ~2.2s). The rest is appended to
    // the same cached list in the background, so the queue never disagrees
    // with what was shown.
    const allTracks = await fetchRadioTracks(playlistId, MIX_FIRST_PAGE);
    if (allTracks.length === 0) return { ok: false as const, error: "No tracks found" };
    // Return the FULL list and say where to start, rather than slicing: a
    // slice would drop the rows above the clicked one out of the queue, so
    // they could not be seen or gone back to.
    const idx = Math.min(Math.max(startIndex ?? 0, 0), allTracks.length - 1);
    const tracks = allTracks;
    radioSeen = new Set(allTracks.map((t) => t.id));
    radioBuffer = [];
    // Deferred: refilling spawns a second yt-dlp that would compete with the
    // resolve for the track the user is about to click. nextRadioTrack()
    // pulls it forward if the buffer is actually needed sooner.
    radioSeedId = tracks[tracks.length - 1].id;
    radioRefillTimer = setTimeout(() => { radioRefillTimer = null; refillRadio(radioSeedId); }, 4000);
    // background: extend the cached mix list to full length, off the critical path;
    // YouTube Music's queue comes whole and is not cached
    if (loadSettings().homeSource !== "ytmusic")
      void fetchRadioTracks(playlistId, RADIO_TARGET).catch(() => {});
    return { ok: true as const, tracks, startIndex: idx };
  } catch (err) {
    return { ok: false as const, error: String(err) };
  }
}

/** Several radio tracks at once. Extended ONE track per advance, an endless
 *  mix would always look one song from running out. */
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
  // needed before the deferred timer fired — start now instead of waiting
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
