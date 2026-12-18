import { openTimeshift, timeshiftState, closeTimeshift } from "../timeshift";
import { mayBeLive, probeLive } from "../live-stream";
import { existsSync, rmSync } from "fs";
import { method, notify, RpcError, log } from "../rpc";
import { canDecode, transcodeFor, type Transcode } from "../decodable";
import { loadSettings, namesReachOf, saveSettings, touchesCookieIdentity, autoTagEnabled, tagServicesOf,
         playSettingsOf as playsGoTo, proxySettingsOf, sourceModesOf, videoSettingsOf } from "../settings";
import { applyPlan, describePlan, planFor } from "../proxy";
import { PlayRecord, startPlays } from "../plays/record";
import { historyEntry, historyPage, songOfPlay, startHistory, type HistoryDeps } from "../plays/history";
import { homeOf } from "../home/sources";
import { meloShelves, type PlayEntry } from "../home/library";
import { followScrobblers, ScrobbleQueue, sourceOfTarget, startScrobbleSettings, targetOf } from "../plays/scrobble";
import { PastSender } from "../plays/past";
import { scrobbleSong } from "../plays/names";
import { LikeBroadcast, likeMap, rateSong, recordLike, type MapDeps } from "../plays/like";
import { secretLink } from "../songs/urls";
import { installedBrowsers, pickBrowser } from "../browsers";
import { browserCookiesAllowed, fallbackAfterLegacyOff, fallbackAfterRevoke, revokedBy } from "../browser-access";
import * as it from "../innertube";
import * as st from "../streams";
import { memoryLevelChanged } from "../potoken";
import { refreshTokensAhead } from "../tokens-ahead";
import * as lib from "../library";
import type { SortKey } from "../library-db";
import * as meta from "../metadata";
import { nextOrStandIn, type StandInDeps } from "../next-standin";
import { learnRecordingNames, lookupAll, named, splitMusicExtras, settleReview, setLookingUp, setTaggedIsrc, setTaggedKeys, type LookupAnswer } from "../tagging";
import { setArtistNames } from "../tag-match";
import { trustedHow } from "../songs/keys";
import * as ly from "../lyrics";
import { getSegments, warmSegments } from "../sponsorblock";
import * as wt from "../watchtime";
import * as gc from "../guest-cookies";
import * as signin from "../signin";
import { SignInError } from "../signin/errors";
import { detectSilence, getCachedSilence, forgetSilence } from "../silence";
import { isHlsType, isHlsUrl, noteStreamType } from "../hls";
import { updateNow } from "../ytdlp";
import { streamStats } from "../stream-stats";
import { onShutdown, stopAllBrowserRuns, stopBrowserRuns } from "../ytdlp-proc";
import { parseCodecs } from "../video-formats";
import { LOCALES, REGIONS } from "../locales";
import * as plug from "../plugins/manager";
import { failureLine, openArtistPage } from "../artists/page";
import { parseOwner } from "../artists/links";
import { importCalls, YOUTUBE } from "./imports";
import { onLocalSongsAdded, webSource } from "../sources/builtins";
import { pastedLine, type PastedPage } from "../sources/web";
import { inspectStaged, installStaged, discardStaged, rollBack, uninstallPlugin } from "../plugins/install";
import { definitionOf, editCode, newPluginIn, newPluginsFolder, saveDefinition } from "../plugins/scaffold";
import { TryHost, TRY_SOURCE } from "../plugins/try";
import { browserCookieValue, browserNames } from "../plugins/browser-signin";
import { readBrowserStorage, readBrowserStorageAll } from "../browser-storage";
import { accountProfiles, accountSet, copyProfileSettings, dropProfileSettings, moveProfileSettings, pluginSettings,
         replayProfileMoves, profileSettings, setPluginSetting, settingRefused, takeKeyring } from "../plugins/settings-store";
import { keyringAnswered, keyringState, askAgain, heldAccounts, holdSecret } from "../plugins/secrets";
import { accountSlot } from "../plugins/accounts";
import { hasSecret } from "../plugins/ui-manifest";
import { EMPTY_GRANTS } from "../plugins/permissions";
import { StreamGate } from "../plugins/stream-gate";
import { createPresence, prefsOf as discordPrefsOf, songSwitched, streamAnswered } from "../discord";
import { startLibraryBackfill, fetchVideoChannel, publishedOfDateText, askPublished } from "../channel-backfill";
import * as cr from "../creators";
import { onCreatorName } from "../subscriptions";
import { pageNames } from "../names/sources";
import { NamesQueue, ReadingQueue } from "../names/queue";
import { OpenPages, shownIn, type Page, type PagesDeps, type ShownChange } from "../names/pages";
import { dataDir, envSet, getEnv } from "../env";
import { bundledDictDir, Readings } from "../readings/readings";
import { paced, videoTitle } from "../names/youtube-title";
import { searchPasted, listCard, videoRow } from "../pasted-list";
import * as ct from "../creator-tabs";
import { registerSubscriptionHandlers, profileRenamed, profileDeleted, currentIdentity } from "./subscriptions";
import * as ap from "../account-playlists";
import { editAccountPlaylist } from "../account-edit";
import * as seed from "../profile-seed";
import { prefetchRelated, relatedFor, relatedTrackOf, suggestionSources, youtubeGivesWay, type RelatedRow } from "../songs/related";
import { SuggestMemory } from "../songs/suggest";
import { NoStationError, stationFor, stationMore, stationReply } from "../songs/station";
import { addMatchWait, unconvertedError, bestDownload, downloadCopies, copiesFor, downloadFrom, heardFolder, keepCopy, keepLoudness, makeHeardFolder, QualityMemo, songCandidates, songLinks, userQualities, songHeard, songLink, songSeparate, songTrackOf, storeCopies, streamFor,
         UpgradeHold, levelless, topCopy, type PlayTrack, type SongCallDeps } from "../songs/play";
import { copiesOf, ownTrack, playOrder, playSettingsOf, rankCopies, rankStreams, songCover, streamKey, type CopyTrack } from "../songs/copies";
import { lookupSound, type SoundLookupDeps } from "../songs/sound-lookup";
import { copyLead, printOf } from "../songs/fingerprint";
import { songPicture, songMeasured, songPictureDelay, songPictureKeep, songPicturesLearned, songVideoCheck, songVideoEdit, songVideoFile, songVideoFileHeight,
         songVideoLink, songVideoMap, songVideoRetry, songVideoUnlink, StillMemo,
         VideoTypes, type PictureDeps, type VideoType } from "../songs/pictures";
import { songAddCopy, songAddFile, songAddVideo, type ReadLinkDeps } from "../songs/add-link";
import { Identity, identitySettingsOf, splitKey, type Matcher } from "../songs/identity";
import { annotateRows } from "../songs/search-rows";
import { DEEZER, listTracksAdded, MatchQueue, pluginMatcher, pluginVideoMatcher, resolveDescriptions } from "../songs/matching";
import { copyLength, songLength, type LengthDeps } from "../songs/length";
import { findVideo, pairVideo, pictureMatchers, type FindDeps } from "../songs/video-find";
import { AlwaysPass, followIdentity, GoneRun, headFetch, headFetchFor, HeadLog, headResult, LISTEN_SECONDS, removeOwnHeads, SourceDown, sweepHeads, type HeadDeps,
         type Resolved } from "../songs/listen-ahead";
import { Skips } from "../songs/skips";
import { addHooks, LibraryScan, wantsLevel } from "../songs/scan";
import { Jobs } from "../jobs";
import { MachineStrain } from "../machine-strain";
import { SoundSweep } from "../songs/sound-sweep";
import { decodeHead } from "../songs/finecheck";
import { hasPair, levelsOf, type Quality, type SongDescription } from "../songs/model";
import { isAbsolute, join, resolve as resolvePath } from "path";
import { importFromMelo } from "../preview-import";
import { youtubeMatcher, youtubeVideoMatcher } from "../songs/youtube-match";
import { fileKeys, identifyWith, learnAnswer, lookupCopy, lookupFile, lookupStale, lookupStaleStreams, payRecordings, printFile, recheckRecordings, taggedIsrc,
         type PrintDeps } from "../songs/identifiers";
import { ACOUSTID_DOWN, ACOUSTID_REFUSED, acoustidAsks, acoustidRetry, askAcoustid } from "../acoustid";
import { MATCH_RULES } from "../songs/match";
import { LookupQueue } from "../songs/auto-lookup";
import { isUrgent, urgentActive, whenCalm } from "../lookup-priority";
import { background as cpuBudget } from "../cpu-budget";
import * as claimsRpc from "../claims/rpc";
import { measureLoudness, probeAudio, readFileTags, type ReadTags } from "../file-tags";
import { streamPairs } from "../songs/stream-pair";
import { copyHeldWhole, ffmpegInput, holdPolicyChanged, relayHolds, relayUrl } from "../stream-relay";
import { helpersLevel, LEVER_KEYS } from "../memory-levers";
import { sessionHosts } from "../songs/local-host";
import { onConnectTime } from "../plugins/net-proxy";
import { keepHeadLevels } from "../songs/head-levels";


import type { CookieSource } from "../settings";

export const LEGACY_OFF_TEXT = "Turn on Enable legacy YouTube login to use a browser account.";

const ck = () => {
  const s = loadSettings();
  return [s.cookieSource, s.browser, s.cookieProfile] as const;
};

const source = (): it.DataSource => loadSettings().homeSource === "ytmusic" ? "ytmusic" : "youtube";

let jobSeq = 0;
const jobId = (prefix: string) => `${prefix}-${++jobSeq}`;

const BACKFILL_DELAY_MS = 20_000;
const OEMBED_GAP_MS = 300;
const NAMES_YTM = "names:ytm";
const WALL_REST_MS = 3_600_000;
const DAY_MS = 86_400_000;
const DOWNLOAD_ALL_SLICE = 200;

const seeds = new seed.SeedQueue({
  playback: (v, d, p) => wt.reportPlayback(v, d, "guest", "", p),
  tracked: wt.tracked,
  delayplay: (v, c, d, p) => wt.reportDelayplay(v, c, d, "guest", "", p),
  watchtime: (v, c, s, e, d, p) => wt.reportWatchtime(v, c, s, e, d, "guest", "", p),
  next: (v, p) => it.fetchNext(v, "guest", "", p),
  activeProfile: () => { const s = loadSettings(); return s.cookieSource === "guest" ? s.cookieProfile : ""; },
  progress: (p) => notify("profile/seedProgress", p as unknown as Record<string, unknown>),
});

const SEED_PAGES = 40;

async function listForSeed(p: any): Promise<{ id?: unknown; youtubeId?: unknown; duration?: unknown }[]> {
  if (Array.isArray(p?.tracks)) return p.tracks;
  const playlistId = String(p?.playlistId ?? "");
  if (p?.browseId) {
    const a = await st.fetchAlbumTracks(String(p.browseId), playlistId);
    return a.ok ? a.tracks : [];
  }
  if (!playlistId) return [];
  const first = await st.fetchPlaylistTracks(playlistId);
  if (!first.ok) throw new RpcError(-32000, String(first.error).split("\n")[0]);
  const all: any[] = [...first.tracks];
  let cursor = "cursor" in first ? first.cursor : "";
  for (let n = 0; cursor && n < SEED_PAGES; n++) {
    const more = await st.moreList(cursor);
    if (!more.ok) break;
    all.push(...more.tracks);
    cursor = more.cursor;
  }
  return all;
}

const SCROLL_GRACE_MS = 1000, SCROLL_STALE_MS = 10_000;
const moving = new Map<string, number>();
let lastMove = 0;
export function uiScrolling(now = Date.now()): boolean {
  for (const [k, at] of moving) if (now - at > SCROLL_STALE_MS) moving.delete(k);
  return moving.size > 0 || now - lastMove < SCROLL_GRACE_MS;
}
let metered = false;
export function networkMetered(): boolean { return metered; }

export function noteScrolling(id: string, on: boolean, now = Date.now()): void {
  if (on) moving.set(id, now); else moving.delete(id);
  lastMove = now;
}

function youtubeVideo(videoId: string, maxHeight: unknown, codecs: unknown) {
  lib.holdBackground();
  return st.fetchVideoStreamUrl(videoId, Number(maxHeight) || 720, parseCodecs(codecs));
}

async function youtubeResolve(videoId: string, o: { fresh?: boolean; file?: boolean; low?: boolean }) {
  const r = await st.fetchStreamUrl(videoId, o);
  if (r.ok && r.channelId) lib.noteChannelId(videoId, r.channelId);
  return r;
}

export function slotFor(id: string, schema: { perProfile?: boolean }[]): string | undefined {
  return schema.some((f) => f.perProfile) ? accountSlot(id, currentIdentity().key) : undefined;
}

let settingsMoved: (pluginId: string) => void = () => {};
export function pluginSettingsMoved(pluginId: string): void { settingsMoved(pluginId); }
let profileMoved: (from: string, to: string | null) => void = () => {};
let sourcesGone: (sources: string[]) => void = () => {};

export function addInstanceCall(of: string): { id: string; plugins: plug.PluginInfo[] } | { error: string } {
  const r = plug.addInstance(of);
  if ("error" in r) return r;
  return { id: r.id, plugins: keepPluginState(r.id, plug.listPlugins(), false) };
}

export function removeInstanceCall(id: string): { plugins: plug.PluginInfo[] } | { error: string } {
  const r = plug.removeInstance(id);
  if ("error" in r) return r;
  const gone = new Set(r.sources);
  const s = loadSettings();
  const without = <T>(m: Record<string, T> | undefined, keys: Set<string>): Record<string, T> =>
    Object.fromEntries(Object.entries(m ?? {}).filter(([k]) => !keys.has(k)));
  const list = (xs: string[] | undefined) => xs === undefined ? undefined : xs.filter((x) => !gone.has(x));
  const mine = new Set([id]);
  saveSettings({
    plugins: { ...(s.plugins ?? { enabled: {} }), enabled: without(s.plugins?.enabled, mine),
               grants: without(s.plugins?.grants, mine), settings: without(s.plugins?.settings, mine) },
    playOrder: list(s.playOrder), videoOrder: list(s.videoOrder),
    sources: { ...(s.sources ?? {}), ...Object.fromEntries((["suggestions", "stations", "search"] as const)
      .filter((k) => s.sources?.[k] !== undefined).map((k) => [k, list(s.sources[k])])) },
    scrobblers: without(s.scrobblers, gone), scrobblerLikes: without(s.scrobblerLikes, gone),
  });
  for (const a of heldAccounts(`${id}/`)) holdSecret(`${id}/${a}`, "");
  sourcesGone(r.sources);
  return { plugins: plug.listPlugins() };
}

export function getSettingsCall({ id, ask }: { id?: unknown; ask?: unknown }): { values: Record<string, unknown>; keyring?: string } {
  const p = plug.listPlugins().find((x) => x.id === id);
  const secret = !!p && hasSecret(p.settings);
  if (secret && ask === true) askAgain({ now: true });
  return { values: p ? pluginSettings(String(id), p.settings, slotFor(String(id), p.settings)) : {},
           ...(secret ? { keyring: keyringState() } : {}) };
}

export function keyringAnswerCall({ values, keyring, saved }: { values?: unknown; keyring?: unknown; saved?: unknown }): string[] {
  const withSecrets = plug.listPlugins().filter((p) => hasSecret(p.settings));
  const bag = (p: plug.PluginInfo) => JSON.stringify([pluginSettings(p.id, p.settings, slotFor(p.id, p.settings)),
                                                      profileSettings(p.id, p.settings)]);
  const before = new Map(withSecrets.map((p) => [p.id, bag(p)]));
  const stateBefore = keyringState();
  takeKeyring(values && typeof values === "object" ? values as Record<string, unknown> : {},
              keyring === "ok" || keyring === "retry" || keyring === "off" ? keyring : "none",
              Array.isArray(saved) ? saved.filter((a: unknown): a is string => typeof a === "string") : []);
  replayProfileMoves(plug.listPlugins());
  const changed = withSecrets.filter((p) => keyringState() !== stateBefore || bag(p) !== before.get(p.id)).map((p) => p.id);
  for (const id of changed) {
    plug.pushPluginSettings(id);
    notify("plugins/settingsChanged", { id });
    settingsMoved(id);
  }
  return changed;
}

function profileAccounts(from: string, to: string | null): void {
  const plugins = plug.listPlugins();
  try { if (to === null) dropProfileSettings(plugins, from); else moveProfileSettings(plugins, from, to); }
  catch (e) { log(`[plugins] profile settings not moved: ${String((e as Error)?.message ?? e)}`); }
  for (const p of plugins) if (p.settings.some((f) => f.perProfile)) plug.pushPluginSettings(p.id);
  profileMoved(from, to);
}

const guestKey = (profile: string) => `guest:${profile}`;
const signInPlugins = () => plug.listPlugins().filter((p) => p.id !== "youtube" && p.settings.some((f) => f.perProfile));

export function signInSourcesCall(): { services: { service: string; name: string; accounts: { label: string; from: string }[] }[] } {
  const profiles = gc.listProfiles();
  const services = [];
  for (const p of signInPlugins()) {
    const keys = accountProfiles(p.id, p.settings, profiles.map(guestKey));
    const from = profiles.filter((n) => keys.includes(guestKey(n)));
    if (from.length) services.push({ service: p.id, name: p.name, accounts: from.map((n) => ({ label: n, from: n })) });
  }
  return { services };
}

type SignInPick = { service: string; from: string; plugin?: plug.PluginInfo };
function signInPicks(signIns: unknown): SignInPick[] {
  if (signIns === undefined) return [];
  if (!Array.isArray(signIns)) throw new Error("signIns is not a list");
  const picks: SignInPick[] = [];
  for (const s of signIns) {
    const service = String(s?.service ?? "");
    const from = gc.checkProfileName(s?.from);
    if (picks.some((x) => x.service === service)) throw new Error(`${service} is picked twice`);
    if (service === "youtube") { picks.push({ service, from }); continue; }
    const plugin = signInPlugins().find((p) => p.id === service);
    if (!plugin) throw new Error(`${service} has no sign-in`);
    refusePluginPick(plugin, from);
    picks.push({ service, from, plugin });
  }
  return picks;
}

function refusePluginPick(plugin: plug.PluginInfo, from: string): void {
  if (plugin.settings.some((f) => f.perProfile && f.type === "secret") && !keyringAnswered())
    throw new Error(`${plugin.name}'s sign-in is in the keyring, which has not answered yet`);
  if (!gc.listProfiles().includes(from) || accountSet(plugin.id, plugin.settings, accountSlot(plugin.id, guestKey(from))) !== true)
    throw new Error(`${from} is not signed in to ${plugin.name}`);
}

export async function createProfileCall({ name, signIns }: { name?: unknown; signIns?: unknown }): Promise<void> {
  const n = gc.checkProfileName(name);
  const picks = signInPicks(signIns);
  await gc.createProfile(n, picks.find((x) => x.service === "youtube")?.from);
  try {
    for (const x of picks) if (x.plugin) refusePluginPick(x.plugin, x.from);
  } catch (e) {
    gc.deleteProfile(n);
    throw e;
  }
  for (const x of picks) {
    if (!x.plugin) continue;
    copyProfileSettings(x.plugin, guestKey(x.from), guestKey(n));
    plug.pushPluginSettings(x.plugin.id);
  }
}

export function setOwnSettingCall({ id, key, value }: { id?: unknown; key?: unknown; value?: unknown }): { values: Record<string, unknown> } {
  return { values: plug.setOwnSetting(String(id ?? ""), String(key ?? ""), value) };
}

export function pluginSetEnabled(id: string, on: boolean): plug.PluginInfo[] {
  return keepPluginState(id, plug.setPluginEnabled(id, on), on);
}

function keepPluginState(id: string, plugins: plug.PluginInfo[], on?: boolean): plug.PluginInfo[] {
  const s = loadSettings();
  const listed = plugins.find((p) => p.id === id);
  const enabled = { ...(s.plugins?.enabled ?? {}), [id]: on ?? s.plugins?.enabled?.[id] === true };
  saveSettings({ plugins: { ...(s.plugins ?? { enabled: {} }), enabled,
    grants: listed
      ? { ...(s.plugins?.grants ?? {}), [id]: listed.grants }
      : (s.plugins?.grants ?? {}) } });
  return plugins;
}

function askForUser(sourceId: string): void {
  const owner = plug.sourceStatus(sourceId).pluginId;
  if (plug.listPlugins().some((p) => p.id === owner && hasSecret(p.settings))) askAgain();
}

const streamGate = new StreamGate();
const tryHost = new TryHost(log, {
  cookie: (origin, name) => browserCookieValue(loadSettings().browser, origin, name),
  storage: async (origin, key) => { const b = loadSettings().browser; return b ? readBrowserStorage(b, origin, key) : null; },
  storageAll: async (origin, key) => { const b = loadSettings().browser; return b ? readBrowserStorageAll(b, origin, key) : []; },
});
function withDefinition(o: any): any {
  if (!o || typeof o !== "object" || typeof o.definitionText !== "string") return o ?? {};
  const { definitionText, ...rest } = o;
  try { return { ...rest, definition: JSON.parse(definitionText) }; } catch { return rest; }
}

async function recorded<T>(answer: T): Promise<T> {
  const r = answer as Record<string, unknown>;
  if (r?.live !== true || typeof r.url !== "string" || !/^https?:/i.test(r.url) || /\.m3u8(\?|$)/i.test(r.url)
      || /mpegurl/i.test(String(r.mime ?? ""))) return answer;
  try {
    const ts = await openTimeshift(r.url, "live");
    return { ...r, url: ts.url, timeshift: { source: r.url, from: ts.from, at: ts.at, rate: ts.rate, start: ts.start, edge: ts.edge } } as T;
  } catch (e: any) {
    log(`[timeshift] not recorded: ${String(e?.message ?? e).split("\n")[0]}`);
    return answer;
  }
}

const relayedPlays = new Map<string, Record<string, unknown>>();

function relayable(r: Record<string, unknown>): boolean {
  if (typeof r.url !== "string" || r.live === true || mayBeLive(r) || isHlsUrl(r.url) || isHlsType(String(r.mime ?? ""))) return false;
  try {
    const u = new URL(r.url);
    return (u.protocol === "https:" || u.protocol === "http:") && !["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  } catch { return false; }
}

export async function pluginStream(sourceId: string, trackId: string,
                                   o: { listen?: boolean; prefetch?: boolean; level?: boolean; picture?: boolean; convert?: boolean;
                                        transcode?: Transcode } = {}): Promise<Record<string, unknown>> {
  const user = !o.listen && !o.prefetch && !o.level;
  const copy = `${sourceId}\n${trackId}`;
  const playing = o.listen || o.level ? relayedPlays.get(copy) : undefined;
  if (playing && relayHolds(String(playing.url))) return playing;
  if (user) askForUser(sourceId);
  const name = plug.sourceCapabilities(sourceId).name || String(sourceId);
  const t0 = Date.now();
  const ask = (transcode?: Transcode) => streamGate.run(String(sourceId), user, () => plug.pluginResolveStream(sourceId, trackId,
    { ...(o.picture ? { for: "picture" as const } : { listen: o.listen }), ...(transcode ? { transcode } : {}) }));
  try {
    let r = await ask(o.transcode);
    if (o.convert !== false && !o.transcode && !o.picture && !canDecode(r)) {
      const original = r;
      try { r = await ask(transcodeFor(original)); }
      catch (e: any) { log(`[plugins] ${name} did not convert ${trackId}: ${String(e?.message ?? e).split("\n")[0]}`); }
      if (r === original || !canDecode(r)) throw unconvertedError(original, name, String(sourceId), "play");
    }
    if (!o.picture && mayBeLive(r)) {
      const v = await probeLive(r.url);
      if (v.live) {
        r = { ...r, live: true };
        log(`[plugins] ${name}: ${trackId} is a live stream`);
      } else if (v.later) {
        const url = r.url, t1 = Date.now();
        void v.later.then((live) => {
          log(`[plugins] ${name}: ${trackId} ${live ? "arrives at real time: a live stream" : "arrives faster than real time: not live"} (${Date.now() - t1} ms)`);
          if (live) notify("stream/live", { url });
        });
      }
    }
    noteStreamType(r.url, r.mime);
    log(`[plugins] ${name} resolved ${trackId} in ${Date.now() - t0}ms`);
    if (o.picture || o.listen || o.level || !relayable(r)) return { ok: true, ...r, from: name, via: "plugin stream" };
    const url = await relayUrl(r.url, r.headers && typeof r.headers === "object" ? r.headers : undefined,
                               () => relayedPlays.delete(copy), undefined,
                               { hold: true, seconds: typeof r.duration === "number" ? r.duration : undefined });
    noteStreamType(url, r.mime);
    const { headers: _h, ...rest } = r;
    const answer = { ok: true, ...rest, url, from: name, via: "plugin stream" };
    relayedPlays.delete(copy);
    relayedPlays.set(copy, answer);
    if (relayedPlays.size > 8) relayedPlays.delete(relayedPlays.keys().next().value as string);
    return answer;
  } catch (e: any) {
    const named = (err: RpcError) => Object.assign(err, { plugin: name });
    if (e instanceof plug.PluginUnavailableError)
      throw named(new RpcError(e.code, e.message));
    if (e instanceof RpcError) throw named(e);
    const setup = setupError(e);
    if (setup) throw named(setup);
    const msg = String(e?.message ?? e);
    if (/timed? ?out|fetch failed|ECONN|ENOTFOUND|ETIMEDOUT|EAI_AGAIN/i.test(msg))
      throw named(new RpcError(-32030, msg));
    if (e instanceof plug.PluginCallError || msg.startsWith("melo: "))
      throw named(new RpcError(e instanceof plug.PluginCallError ? e.code : -32000, msg.replace(/^Error: /, "")));
    throw e;
  }
}

export function setupError(e: unknown): RpcError | null {
  const setting = plug.settingOf(e);
  return setting ? new RpcError(SETUP, String((e as Error)?.message ?? e).replace(/^Error: /, ""), { setting }) : null;
}
const SETUP = -32052;

const NO_ANSWER = /timed? ?out|did not answer|sent no answer|fetch failed|ECONN|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|EHOSTUNREACH/i;
export function searchFailure(e: unknown, host = ""): RpcError {
  const setup = setupError(e);
  if (setup) return Object.assign(setup, { data: { ...(setup.data as object), kind: "setup" } });
  const msg = String((e as Error)?.message ?? e).replace(/^Error: /, "");
  const err = (kind: string) => new RpcError(-32000, msg, { kind });
  if (e instanceof plug.PluginUnavailableError)
    return err(/stopped and is starting again/.test(msg) ? "crashed" : e.reason === "crashed" || e.reason === "error" ? "stopped" : "own");
  if (/^plugin not running$|^no source /.test(msg)) return err("stopped");
  if (NO_ANSWER.test(msg)) return new RpcError(-32000, msg, host ? { kind: "noAnswer", host } : { kind: "noAnswer" });
  return err("own");
}

export const headStreamAsk = (whole: boolean): { listen: true } | { level: true } => whole ? { level: true } : { listen: true };

export interface DownloadCallDeps {
  track(id: string): lib.LibraryTrack | undefined;
  from(t: lib.LibraryTrack, copy: unknown): lib.DownloadFrom | undefined;
  running(id: string): boolean;
  start(videoId: string, from?: lib.DownloadFrom): Promise<boolean>;
  error(videoId: string): string;
  jobId(): string;
  done(jobId: string, ok: boolean, result: Record<string, unknown>): void;
}

export function downloadTrackCall({ videoId, copy }: { videoId?: unknown; copy?: unknown }, d: DownloadCallDeps): { jobId: string } {
  const vid = String(videoId ?? "");
  let from: lib.DownloadFrom | undefined;
  if (copy) {
    const t = d.track(vid);
    from = t ? d.from(t, copy) : undefined;
    if (!from) throw new RpcError(-32602, "Not a copy of this song to download");
    if (d.running(vid)) throw new RpcError(-32000, "This song is already downloading");
  }
  const id = d.jobId();
  d.start(vid, from).then((ok) => {
    d.done(id, ok, { videoId: vid, error: ok ? "" : d.error(vid), ...(copy ? { copy: String(copy) } : {}) });
  });
  return { jobId: id };
}

const readings = new Readings({
  level: () => helpersLevel(),
  mecab: () => {
    if (!envSet()) return undefined;
    const e = getEnv();
    return { bin: e.readingsPath ?? "", dictDir: e.readingsDicPath || bundledDictDir() };
  },
  log,
});

let lookups: LookupQueue<Awaited<ReturnType<typeof claimsRpc.lookupSong>>>;
let lookupBySound: (t: lib.LibraryTrack, stored?: boolean, signal?: AbortSignal) => Promise<claimsRpc.SoundLookup> = async () => ({ hit: null });
const skips = new Skips();
let heldRecording: (t: lib.LibraryTrack) => string | undefined = () => undefined;
let addVideoFile: (track: CopyTrack, path: unknown) => { ok: true; key: string } | { ok: false; error: string } = () => ({ ok: false, error: "not ready" });

export function registerHandlers(): void {
  let jobs!: Jobs;
  setTimeout(() => startLibraryBackfill(lib, () => st.streamsResolving() || uiScrolling(), () => lib.flushDelta(), log),
             BACKFILL_DELAY_MS).unref?.();
  const backgroundBusy = () => st.streamsResolving() || uiScrolling() || lib.backgroundHeld() || lib.downloadsRunning();
  const backgroundWaits = () => backgroundBusy() || cpuBudget.over();
  lib.setLevelsBusy(backgroundWaits);
  setTimeout(() => lib.startLevelsPass(), BACKFILL_DELAY_MS).unref?.();
  const identity = new Identity({ store: lib.songStore(), settings: lib.identitySettings, now: () => Date.now(), log,
                                  privatePage: plug.privatePage, hear: (songId) => { void ahead.hear(songId).catch((e: unknown) => log(`[listen] ${songId}: ${String(e).split("\n")[0]}`)); },
                                  matchers: () => matchers().map((m) => m.source),
                                  renamed: (songId) => { void matches.matchSong(songId, { priority: "play" }).then(() => betterCopy(songId), () => {}); },
                                  joined: (songId) => betterCopy(songId),
                                  wordsOf: (songId, row) => {
                                    const up = uploadWords(row);
                                    const tags = lib.outsideTags(songId, { id: row.id, source: row.source, title: row.data.title, channel: row.data.channel });
                                    return tags ? { title: tags.title, artist: up?.artist || tags.artist } : up;
                                  },
                                  judged: (songId) => { lib.songsChanged([songId]); notify("song/copiesChanged", { songId }); } });
  const songs = lib.songStore();
  const recheckSong = (song: string) => {
    if (lib.songStoreOpen()) void recheckRecordings(song, printDeps).catch((e) => log(`[identity] ${String(e)}`));
  };
  const songOfCopy = (copy: string) => {
    const t = lib.trackById(copy.slice(copy.indexOf(":") + 1));
    return t ? t.songId || `song:${t.id}` : undefined;
  };
  st.onSpeechLanguage((videoId, lang) => lib.storeSpeechLanguage(videoId, lang));
  const asking = new Map<string, Promise<void>>();
  const learnPublished = (id: string): Promise<void> | undefined => {
    const t = lib.trackById(id);
    if (!t || !lib.wantsPublished(t)) return undefined;
    let p = asking.get(id);
    if (!p) {
      p = askPublished(() => fetchVideoChannel(id), async () => (await it.fetchNext(id, ...ck())).info?.published ?? "").then((day) => {
        if (day !== null) lib.storePublished(id, day);
        else log(`[channels] ${id}: no upload date, asked again next time`);
      })
        .catch(() => {}).finally(() => asking.delete(id));
      asking.set(id, p);
    }
    return p;
  };
  setLookingUp((t) => { void learnPublished(t.id); });
  let likesMoved: () => void = () => {};
  let nowPlaying: (track: Record<string, unknown>) => void = () => {};
  let nowNamed: (trackId: string) => void = () => {};
  let betterCopy: (songId: string) => void = () => {};
  let playingRow: lib.OutsideRow | undefined;
  const uploadWords = (row: { source: string; data: { title: string; channel?: string } }) => {
    if (row.source !== "youtube" || !row.data.title) return undefined;
    const m = meta.suggestMetadata(row.data.title, row.data.channel ?? "");
    return m.cleanTitle ? { title: m.cleanTitle, artist: m.artist ?? "" } : undefined;
  };
  const printDeps: PrintDeps = {
    identity, settings: lib.identitySettings, fileOf: lib.localFileOf,
    userKey: () => tagServicesOf(loadSettings()).acoustidUserKey ?? "", appKey: () => tagServicesOf(loadSettings()).acoustidKey ?? "",
    slot: meta.acoustidSlot, log, storedPrint: (copy) => songs.storedPrint(copy), mb: meta.mbRecording,
    owe: lib.oweRecording, owed: lib.owedRecordings, paid: lib.paidRecording,
    named: (copy, rec) => {
      void learnRecordingNames(copy, rec).catch((e) => log(`[identity] names of ${copy}: ${String(e).split("\n")[0]}`)).then(() => {
        const song = songOfCopy(copy);
        if (song) recheckSong(song);
      });
    },
    paired: (videoId) => meta.musicCounterpart(videoId).then(meta.pairedTrack),
    silenceOf: async (file, duration) => (await detectSilence(file, duration, -40, 15, 15, undefined, { quiet: true })).skipEnd,
    noteLookup: (copy, found, rules) => songs.noteCheck(copy, "acoustid", found, Date.now(), rules),
    store: songs, now: () => Date.now(),
  };
  setTimeout(() => {
    if (!lib.songStoreOpen()) return;
    void payRecordings(printDeps).catch((e) => log(`[identity] ${String(e)}`));
    void lookupStaleStreams(printDeps).catch((e) => log(`[identity] ${String(e)}`));
  }, BACKFILL_DELAY_MS).unref?.();
  setTimeout(() => lib.startPrints({
    print: (t) => printFile(t, printDeps), lookup: (t) => lookupFile(t, printDeps),
    lookups: () => acoustidAsks(printDeps.userKey(), printDeps.appKey()), stale: (copy) => lookupStale(copy, printDeps),
    busy: backgroundWaits,
  }), BACKFILL_DELAY_MS).unref?.();
  lib.onLibraryLoaded(() => {
    identity.reindex();
    void identity.prepare();
    const { songs: moved } = identity.rejudgeSoundLinks();
    if (moved.length) lib.songsChanged(moved);
    const released = identity.rejudgeHeld();
    if (released.length) lib.songsChanged(released);
    try { identity.rejudgeEvidence(); }
    catch (e) { process.stderr.write(`[identity] evidence: ${String(e)}\n`); }
  });
  lib.onTrackTags((track, change) => identity.tagged(track, change));
  const youtube = youtubeMatcher({ search: (q, signal) => it.searchSongsSignedOut(q, signal) });
  const matchers = (): Matcher[] => {
    const sources = plug.sourceList();
    const order = playOrder(playSettingsOf(loadSettings()).playOrder, sources.filter((x) => x.roles.includes("stream")).map((x) => x.id));
    const at = (id: string) => { const i = order.indexOf(id); return i < 0 ? order.length : i; };
    return [youtube, ...sources.filter((x) => x.roles.includes("matcher")).map((x) => pluginMatcher(x.id, plug.pluginMatch, plug.callTimeoutMs(x.id, "match")))]
      .sort((a, b) => at(a.source) - at(b.source));
  };
  const sourcePaused = (source: string) => source === DEEZER ? !tagServicesOf(loadSettings()).deezer
    : source === "youtube" && Date.now() - st.botWallAt() < WALL_REST_MS;
  const matches = new MatchQueue({
    matchers, identity, settings: lib.identitySettings, busy: () => backgroundWaits() || !!lookups?.working(),
    checks: songs, now: () => Date.now(), sleep: (ms) => new Promise((ok) => setTimeout(ok, ms).unref?.()), log,
    paused: sourcePaused,
    isrc: (side, call) => meta.deezerIsrc(side, call.request),
    isrcRecord: (code, call) => meta.deezerIsrcRecord(code, call.request),
  });
  meta.setDeezerRequests(() => matches.countRequest(DEEZER));
  setTaggedIsrc((t, isrc) => {
    try { taggedIsrc(t, isrc, { identity, checks: songs, now: Date.now }); }
    catch (e) { log(`[identity] ${t.id}: ${String((e as Error)?.message ?? e)}`); }
  });
  setArtistNames(lib.storedArtistNames);
  setTaggedKeys((t, keys) => {
    const copy = `${t.source || "youtube"}:${t.id}`;
    try { identity.learned(copy, keys.map((k) => ({ ...k, how: "inferred" as const, copy }))); }
    catch (e) { log(`[identity] ${t.id}: ${String((e as Error)?.message ?? e)}`); }
  });
  setTimeout(() => matches.startBackground(), BACKFILL_DELAY_MS).unref?.();
  meta.setNamesYtmRequests(() => matches.countRequest(NAMES_YTM));
  const oembedSlot = paced(OEMBED_GAP_MS);
  const queue = new NamesQueue({
    library: lib.namesLibrary, names: { land: (song, names) => { lib.landNames(song, names); recheckSong(song); } },
    videoTitle: (id) => videoTitle(id, { fetch, slot: oembedSlot }),
    busy: () => backgroundWaits() || matches.working(), checks: songs, now: () => Date.now(),
    sleep: (ms) => new Promise((ok) => setTimeout(ok, ms).unref?.()), log,
  });
  lib.setIdentifierSources(() => plug.sourceList().filter((x) => x.roles.includes("identifier")).map((x) => x.id));
  meta.setIdentifiers({
    list: () => plug.sourceList().filter((x) => x.roles.includes("identifier") && !x.unset).map((x) => x.id),
    identify: (id, song) => plug.pluginIdentify(id, song),
  });
  const identifyDeps = { identify: plug.pluginIdentify, identity, store: songs, settings: () => lib.identitySettings(), claim: lib.claimFields,
                         page: (copy: string, origin: string, url: string) => lib.claimsStore()?.putSourcePage(copy, origin, url, Date.now()) };
  const identifyAdded = async (id: string) => {
    const t = lib.trackById(id);
    if (!t) return;
    const copy = `${t.source || "youtube"}:${t.id}`;
    for (const src of plug.sourceList().filter((x) => x.roles.includes("identifier")).map((x) => x.id)) {
      if (songs.checkOf(copy, src)) continue;
      try { await identifyWith(src, t.songId || `song:${t.id}`, identifyDeps); songs.noteCheck(copy, src, true, Date.now(), MATCH_RULES); }
      catch (e) { log(`[identity] ${src} about ${copy}: ${String((e as Error)?.message ?? e).split("\n")[0]}`); }
    }
  };
  lib.onTrackAdded((id, alone) => {
    if (alone) queue.added(id); else queue.startBackground();
    void identifyAdded(id);
  });
  setTimeout(() => queue.startBackground(), BACKFILL_DELAY_MS).unref?.();
  const reading = new ReadingQueue({
    library: lib.readingsLibrary, reader: readings, busy: () => backgroundWaits() || matches.working(), now: () => Date.now(),
    sleep: (ms) => new Promise((ok) => setTimeout(ok, ms).unref?.()), log,
  });
  const songOfId = (id: string | undefined) => {
    const t = id ? lib.trackById(id) : undefined;
    return t ? lib.readingsLibrary.songOf(t) : undefined;
  };
  const byUser = new Map<string, number>();
  const readNow = (song: string | null) => !!song && (byUser.has(song) || song === songOfId(playingRow?.id));
  const asUser = <T>(trackId: string, fn: () => T): T => {
    const song = songOfId(trackId);
    if (!song) return fn();
    byUser.set(song, (byUser.get(song) ?? 0) + 1);
    const done = () => {
      const n = (byUser.get(song) ?? 1) - 1;
      if (n > 0) byUser.set(song, n); else byUser.delete(song);
      reading.want(song, true);
    };
    let r: T;
    try { r = fn(); } catch (e) { done(); throw e; }
    if (r instanceof Promise) return r.finally(done) as T;
    done();
    return r;
  };
  lib.onSongNamesChanged((song) => reading.want(song, readNow(song)));
  setTimeout(() => reading.startBackground(), BACKFILL_DELAY_MS).unref?.();
  const sweep = new SoundSweep({ identity, store: songs, settings: lib.identitySettings, ask: () => loadSettings().ui?.scanMerges === "ask",
                                 busy: backgroundWaits, open: lib.songStoreOpen,
                                 now: () => Date.now(), sleep: (ms) => new Promise((ok) => setTimeout(ok, ms).unref?.()), log, changed: lib.songsChanged });
  setTimeout(() => sweep.start(), BACKFILL_DELAY_MS).unref?.();
  const keysFromFile = (t: lib.LibraryTrack, tags: ReadTags) => {
    try { identity.added(t.id, fileKeys(t, tags)); }
    catch (e) { log(`[identity] keys of ${t.id}: ${String((e as Error)?.message ?? e)}`); }
  };
  registerSubscriptionHandlers();
  const discord = createPresence({
    log: (m) => log(m), allowed: (t, url) => !plug.onSourceServer(t.source, url) && !plug.privatePage(url),
    sourceName: (id) => { const s = plug.sourceStatus(id); return s.state === "missing" ? "" : s.name; },
    onState: (s) => notify("discord/state", s),
  });
  method("discord/state", () => discord.state());
  try { plug.notePrivatePages(lib.privatePages()); }
  catch (e) { log(`[plugins] private pages: ${String((e as Error)?.message ?? e)}`); }
  discord.setPrefs(discordPrefsOf(loadSettings().ui));
  discord.setEnabled(loadSettings().discordStatus === true);
  const rowDeps = {
    identity, log, changed: lib.songsChanged,
    settings: lib.identitySettings,
  };
  const pagesDeps: PagesDeps = {
    settings: () => ({ ...lib.namesSettings(), reach: namesReachOf(loadSettings()) }),
    library: (row, id) => {
      const source = typeof row.source === "string" && row.source ? row.source : "youtube";
      let song: string | undefined;
      try { song = lib.songStoreOpen() ? identity.holding(source, id) : undefined; } catch { }
      const own = lib.trackById(id);
      const t = (song ? lib.tracksOfSong(song)[0] : undefined) ?? (own && (own.source || "youtube") === source ? own : undefined);
      if (t) return lib.libraryNames()?.shown(t);
      return song ? lib.outsideNames(song, { id, source, title: row.title, channel: row.channel, album: row.album }) : undefined;
    },
    readings, asked: new Map(), now: () => Date.now(), slot: meta.namesPageSlot,
    count: (what) => matches.countRequest(what), log, open: new OpenPages(),
  };
  const shownPage = <A>(answer: A, page: Page): A => {
    try {
      const { answer: out, later } = shownIn(answer, page, pagesDeps);
      void later?.then((rows) => { if (rows.length) notify("names/shown", { page: page.kind, rows }); });
      return out;
    } catch (e) { log(`[names] ${page.kind} page: ${String((e as Error)?.message ?? e)}`); return answer; }
  };
  const SETTLE_MS = 3000;
  const settled = (later: Promise<ShownChange[]> | undefined): Promise<ShownChange[]> => {
    if (!later) return Promise.resolve([]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<ShownChange[]>((done) => { timer = setTimeout(() => done([]), SETTLE_MS); timer.unref?.(); });
    return Promise.race([later, late]).finally(() => clearTimeout(timer));
  };
  const shownSettled = async <A>(answer: A): Promise<A> => {
    try {
      const { answer: out, later } = shownIn(answer, { kind: "radio" }, pagesDeps);
      const rows = await settled(later);
      if (!rows.length) return out;
      const by = new Map(rows.map((r) => [r.id, r]));
      return shownIn(out, { kind: "radio" }, {
        ...pagesDeps, settings: () => ({ ...pagesDeps.settings(), reach: "library" }),
        library: (row, id) => {
          const c = by.get(id);
          return c ? { title: c.shownTitle, artist: c.shownArtist, album: row.shownAlbum ?? "" } : pagesDeps.library(row, id);
        },
      }).answer;
    } catch (e) { log(`[names] radio rows: ${String((e as Error)?.message ?? e)}`); return answer; }
  };
  const tokenQuery = new Map<string, string>();
  const youtubeAnswer = (query: string, r: it.InnerTubeSearchResult, first: boolean): it.InnerTubeSearchResult => {
    if (r.continuation) {
      tokenQuery.set(r.continuation, query);
      while (tokenQuery.size > 50) tokenQuery.delete(tokenQuery.keys().next().value!);
    }
    return { ...r, results: annotateRows(query, "youtube", r.results, rowDeps, { first }) };
  };
  const searchPage = (query: string, filters: unknown): Page => source() !== "ytmusic" ? { kind: "search" } : {
    kind: "search", key: `search\n${query}\n${JSON.stringify(filters ?? null)}`,
    again: (hl) => it.musicSearchIn(query, ...ck(), filters as it.SearchFilters | undefined, hl),
  };
  const WEB_PAGE_ROWS = 50;
  const webOn = () => { if (plug.listPlugins().find((p) => p.id === "web")?.enabled !== true) pluginSetEnabled("web", true); };
  async function webPasted(url: string) {
    const w = webSource();
    if (!w) throw new Error("No music found on this page.");
    const t0 = Date.now();
    try {
      const r = await w.pasted(url);
      log(`[web] link read in ${Date.now() - t0} ms: ${"song" in r ? `audio, ${Math.round(r.song.duration)} s` : `a page of ${r.page.rows.length}`}`);
      webOn();
      return r;
    } catch (e) {
      const m = String((e as Error)?.message ?? e);
      log(`[web] link read in ${Date.now() - t0} ms: ${m}`);
      throw new Error(pastedLine(m));
    }
  }
  const webPageId = (address: string) => `webpage:${address}`;
  const webPageAddress = (id: unknown) => typeof id === "string" && id.startsWith("webpage:") ? id.slice("webpage:".length) : "";
  const webPageAnswer = (page: PastedPage, at: number) => {
    const next = at + WEB_PAGE_ROWS;
    return { results: page.rows.slice(at, next) as never[], playlists: [] as never[],
             ...(next < page.rows.length ? { continuation: `webpage\n${next}\n${page.address}` } : {}) };
  };
  async function searchWebLink(q: string): Promise<it.InnerTubeSearchResult | null> {
    const s = q.trim();
    if (!/^https?:\/\/\S+$/i.test(s)) return null;
    const r = await webPasted(s);
    if ("song" in r) return { results: [r.song as never], playlists: [] } as unknown as it.InnerTubeSearchResult;
    const card = { playlistId: webPageId(r.page.address), title: r.page.title || r.page.site, channel: r.page.site,
                   videoCount: r.page.rows.length, thumbnail: r.page.picture, kind: "Page" };
    const first = webPageAnswer(r.page, 0);
    return { ...first, playlists: [card] } as unknown as it.InnerTubeSearchResult;
  }
  method("yt/search", async ({ query, filters }) => {
    const q = String(query ?? "");
    const pasted = await searchPasted(q, {
      video: videoRow, card: (link) => listCard(link, [...ck()]),
      signedIn: async () => it.hasAuthCookie(await it.resolveCookies(...ck()).catch(() => [])),
    }) ?? await searchWebLink(q);
    return shownPage(youtubeAnswer(q, pasted ?? await it.searchFrom(source(), query, ...ck(), filters), true),
                     pasted ? { kind: "search" } : searchPage(q, filters));
  });
  method("yt/searchContinuation", async ({ token }) => {
    const web = /^webpage\n(\d+)\n(.+)$/s.exec(String(token ?? ""));
    if (web) {
      const r = await webPasted(web[2]);
      const page = "page" in r ? webPageAnswer(r.page, Number(web[1])) : { results: [], playlists: [] };
      return shownPage(youtubeAnswer(tokenQuery.get(String(token)) ?? "", page as unknown as it.InnerTubeSearchResult, false),
                       { kind: "search" });
    }
    return shownPage(youtubeAnswer(tokenQuery.get(String(token ?? "")) ?? "", await it.searchContinuationFrom(token, ...ck()), false),
              { kind: "search" });
  });
  method("yt/singles", ({ browseIds }) =>
    it.singlesInfo(browseIds ?? [], (id) => it.fetchMusicAlbum(id, ...ck())).then((singles) => ({ singles })));
  method("yt/getHome", async (p: any) => {
    const params = p?.params || undefined;
    return shownPage(await it.fetchMusicHome(...ck(), params), {
      kind: "home", key: `home\n${params ?? ""}`,
      again: async (hl) => (await it.fetchMusicHome(...ck(), params, hl)).sections.flatMap((s) => s.items),
    });
  });
  method("yt/homeContinuation", async ({ token }) => shownPage(await it.fetchMusicHomeContinuation(token, ...ck()), { kind: "home" }));
  method("yt/getRecommended", async ({ count }) => {
    const [tracks, chips] = await Promise.all([
      st.fetchRecommendedTracks(count ?? 30),
      it.fetchRecommendedChips(...ck()).catch(() => []),
    ]);
    return shownPage({ tracks, chips }, { kind: "home" });
  });
  method("yt/getRecommendedByChip", async ({ token, count }) =>
    shownPage(await it.fetchRecommendedByChip(token, ...ck(), count ?? 30), { kind: "home" }));
  method("yt/recommendedContinuation", async ({ token }) =>
    shownPage(await it.fetchRecommendedContinuation(token, ...ck()), { kind: "home" }));
  method("yt/feedback", ({ token, service }) =>
    it.sendFeedback(String(token ?? ""), service === "ytmusic" ? "ytmusic" : "youtube", ...ck()).then(() => ({ ok: true })));
  const standInDeps: StandInDeps = {
    next: (videoId, account) => account ? it.nextFrom(source(), videoId, ...st.streamIdentity(loadSettings()))
      : it.nextFrom(source(), videoId, ...ck()),
    account: () => {
      const s = loadSettings();
      return st.streamIdentity(s).join(":") !== st.mainIdentity(s).join(":");
    },
    words: async (videoId) => {
      const t = lib.trackById(videoId);
      const m = t?.metadata;
      if (m?.cleanTitle && m.artist) return { title: m.cleanTitle, artist: m.artist };
      if (t?.title && t.artists?.length) return { title: t.title, artist: t.artists[0] };
      return (await st.videoWords(videoId).catch(() => null)) ?? (t?.title ? { title: t.title, channel: t.channel ?? "" } : null);
    },
    songSearch: (q) => meta.musicSongSearch(q),
    log,
  };
  const nextWithStandIn = (videoId: string) => nextOrStandIn(videoId, standInDeps);
  const dated = <T extends { info: { published: string } | null }>(id: string, r: T): T => {
    if (r.info?.published) lib.notePublished(id, publishedOfDateText(r.info.published));
    return r;
  };
  method("yt/getNext", async ({ videoId, suggest }) => {
    const id = String(videoId ?? "");
    if (suggest === true && mixedSuggestions()) {
      const r = dated(id, await nextOf(id));
      return shownSettled({ ...r, autoplay: null, suggestions: [], continuation: "", mixed: true });
    }
    const r = dated(id, suggest === true ? await nextWithStandIn(id) : await it.nextFrom(source(), videoId, ...ck()));
    if (suggest === true && youtubeGivesWay(r, relatedDeps.sources()))
      return shownSettled({ ...r, autoplay: null, suggestions: [], continuation: "", mixed: true });
    return shownSettled(r);
  });
  method("yt/getChipNext", async ({ videoId, playlistId, params }) =>
    shownSettled(await it.fetchMusicChip(videoId, playlistId, params ?? "", ...ck())));
  method("yt/nextContinuation", async ({ token }) => shownSettled(await it.nextContinuationFrom(token, ...ck())));
  method("account/playlists", (p: any) => ap.accountPlaylists(currentIdentity().key, p?.fresh === true, {
    signedIn: async () => it.hasAuthCookie(await it.resolveCookies(...ck()).catch(() => [])),
    read: () => ap.fetchAccountPlaylists([...ck()]),
  }));
  const seenKey = (sourceId: string) => sourceId === YOUTUBE ? `${YOUTUBE}:${currentIdentity().key}` : sourceId;
  const likedMusic = async (c?: string): Promise<plug.ListPage> => {
    if (!it.hasAuthCookie(await it.resolveCookies(...ck()).catch(() => []))) throw new Error("YouTube: sign in first.");
    const r: any = c ? await st.moreList(c) : await st.fetchPlaylistTracks("LM");
    if (!r.ok) throw new Error(`YouTube: ${String(r.error ?? "no answer")}`);
    const tracks = (Array.isArray(r.tracks) ? r.tracks : []).filter((t: any) => t && typeof t.id === "string" && t.id)
      .map((t: any) => ({ id: t.id, title: String(t.title ?? ""), channel: String(t.channel ?? ""), duration: Number(t.duration) || 0,
                          thumbnail: String(t.thumbnail ?? ""), ...(t.channelId ? { channelId: t.channelId } : {}) }));
    return { tracks, ...(r.cursor ? { continuation: String(r.cursor) } : {}) };
  };
  const modeOf = (id: string) => {
    const ui = loadSettings().ui as Record<string, unknown> | undefined;
    const v = ui?.[`sourceLibrary.${plug.pluginOfSource(id) ?? id}`];
    return v === "all" || v === "chosen" || v === "none" ? v : undefined;
  };
  const chosenOf = (id: string) => {
    if (modeOf(id) === "all" || modeOf(id) === "none") return null;
    const ui = loadSettings().ui as Record<string, unknown> | undefined;
    const v = ui?.[`sourceChosen.${plug.pluginOfSource(id) ?? id}`] as { artists?: unknown; albums?: unknown; songs?: unknown } | undefined;
    const ids = (l: unknown) => (Array.isArray(l) ? l : []).flatMap((x: any) => typeof x?.id === "string" && x.id ? [x.id] : []);
    const songs = (Array.isArray(v?.songs) ? v!.songs as any[] : [])
      .flatMap((x: any) => typeof x?.id === "string" && x.id && typeof x?.album === "string" && x.album ? [{ id: x.id, album: x.album }] : []);
    const c = { artists: ids(v?.artists), albums: ids(v?.albums), songs };
    return c.artists.length || c.albums.length || c.songs.length ? c : null;
  };
  const librariesOf = (id: string): string[] | undefined => {
    const ui = loadSettings().ui as Record<string, unknown> | undefined;
    const v = ui?.[`sourceLibraries.${plug.pluginOfSource(id) ?? id}`];
    return Array.isArray(v) && v.length ? v.flatMap((x: any) => typeof x?.id === "string" ? [x.id] : []) : undefined;
  };
  const libraryRole = (id: string) => plug.sourceList().some((s) => s.id === id && s.roles.includes("library"));
  const imports = importCalls({
    list: (id, c) => id === YOUTUBE ? likedMusic(c) : plug.pluginList(id, c, librariesOf(id)),
    playlists: (id, c) => plug.pluginPlaylists(id, c),
    playlist: (id, pl, c) => plug.pluginPlaylist(id, pl, c),
    hasPlaylists: (id) => id !== YOUTUBE && libraryRole(id) && plug.sourceHasCall(id, "playlists"),
    playlistHeld: (id) => lib.playlistHeld(id),
    edited: (id) => lib.importEdited(id),
    add: (tracks) => lib.addTracks(tracks as any),
    touch: (id, tracks) => { if (plug.pluginOfSource(id) === "web" || id === "web") lib.refreshPictures(tracks); },
    savePlaylist: (id, title, thumbnail, tracks) => lib.addPlaylist(id, title, thumbnail, tracks as any),
    seen: { get: (id) => lib.importSeen(seenKey(id)), put: (id, v) => lib.noteImportSeen(seenKey(id), v) },
    pause: async () => {
      for (let i = 0; i < 120 && (lib.backgroundHeld() || uiScrolling()); i++) await new Promise((ok) => setTimeout(ok, 500));
      await new Promise((ok) => setImmediate(ok));
    },
    log,
    notify,
    sources: () => [
      ...plug.sourceList().filter((s) => s.roles.includes("library"))
        .map((s) => ({ id: s.id, kind: s.pluginId === "folder" ? "folder" as const : s.pluginId === "share" ? "share" as const
                                    : s.pluginId === "web" ? "page" as const : "remote" as const })),
      { id: YOUTUBE, kind: "remote" as const },
    ],
    browse: (id, o) => plug.pluginBrowse(id, { ...o, libraries: librariesOf(id) }),
    scope: (id) => id === YOUTUBE ? null : chosenOf(id),
    addNew: (id) => {
      const ui = loadSettings().ui as Record<string, unknown> | undefined;
      const mode = id === YOUTUBE ? undefined : modeOf(id);
      if (mode === "all") return true;
      if (mode === "chosen" || mode === "none") return mode === "chosen" && !!chosenOf(id);
      return ui?.[`sourceAddNew.${id === YOUTUBE ? seenKey(id) : plug.pluginOfSource(id) ?? id}`] === "on";
    },
    runKey: seenKey,
    held: (id) => id === YOUTUBE ? 0 : lib.heldFrom(id),
    now: () => Date.now(),
  });
  method("sources/import", (p: any) => {
    if (p?.sourceId === "web") webSource()?.refresh();
    return imports.start(p ?? {});
  });
  method("sources/importStop", (p: any) => imports.stop(p ?? {}));
  method("sources/imports", () => imports.states());
  method("sources/browse", async (p: any) => {
    const id = String(p?.sourceId ?? "");
    const libraries = p && "libraries" in p ? (Array.isArray(p.libraries) ? p.libraries : undefined) : librariesOf(id);
    try { return { ok: true, ...(await plug.pluginBrowse(id, { ...(p ?? {}), libraries })) }; }
    catch (e) { return { ok: false, error: String((e as Error)?.message ?? e) }; }
  });
  method("sources/libraries", async (p: any) => {
    try { return { ok: true, libraries: await plug.pluginLibraries(String(p?.sourceId ?? "")) }; }
    catch (e) { return { ok: false, error: String((e as Error)?.message ?? e) }; }
  });
  onLocalSongsAdded((id) => { if (imports.changed(id)) log(`[import] ${id}: new files`); });
  setTimeout(() => { imports.tick(); setInterval(() => imports.tick(), 5 * 60_000).unref?.(); }, BACKFILL_DELAY_MS).unref?.();
  let likeHook: (videoId: string, rating: it.Rating) => void = () => {};
  method("account/edit", (p: any) => editAccountPlaylist({
    action: p?.action, playlistId: p?.playlistId, videoId: p?.videoId, setVideoId: p?.setVideoId,
    title: p?.title, videoIds: Array.isArray(p?.videoIds) ? p.videoIds : undefined,
  }, {
    key: currentIdentity().key,
    signedIn: async () => it.hasAuthCookie(await it.resolveCookies(...ck()).catch(() => [])),
    session: () => st.mainSession(),
    rate: (videoId, rating) => it.setRating(videoId, rating, ...ck()),
    liked: (videoId, rating) => likeHook(videoId, rating),
  }));
  method("yt/getStream", ({ videoId, fresh }) => { lib.holdBackground(); return youtubeResolve(videoId, { fresh: fresh === true }); });
  method("yt/getVideoStream", ({ videoId, maxHeight, codecs }) => youtubeVideo(videoId, maxHeight, codecs));
  method("lyrics/get", ({ videoId, artist, title, album, duration }) => {
    const t = typeof videoId === "string" ? lib.trackById(videoId) : undefined;
    const song = t ? t.songId || `song:${t.id}` : undefined;
    let names: { title?: string; artist?: string; album?: string } = {};
    try { names = !t ? {} : t.metadata?.source === "manual" ? { title: t.metadata.cleanTitle, artist: t.metadata.artist, album: t.metadata.album }
      : lib.originalNames(song!); } catch { }
    return ly.getLyrics({ videoId, ...(song ? { song } : {}), artist: names.artist || artist, title: names.title || title,
                          album: names.album || album, duration, allowAuto: loadSettings().lyricsAutoCaptions === true });
  });
  method("sponsorblock/segments", ({ videoId }) => getSegments(String(videoId ?? "")).then((segments) => ({ segments })));
  method("sponsorblock/warm", ({ videoIds }) => ({ asked: warmSegments(videoIds) }));
  method("yt/getPlaylistTracks", async ({ playlistId }) => {
    const address = webPageAddress(playlistId);
    if (!address) return shownPage(await st.fetchPlaylistTracks(playlistId), { kind: "account" });
    try {
      const r = await webPasted(address);
      if (!("page" in r)) return { ok: true, tracks: [r.song], title: r.song.title };
      return { ok: true, tracks: r.page.rows, title: r.page.title || r.page.site, added: webPageAdded(address) };
    } catch (e) { return { ok: false, error: String((e as Error)?.message ?? e) }; }
  });
  const webValues = () => {
    const p = plug.listPlugins().find((x) => x.id === "web");
    return p ? { p, values: pluginSettings("web", p.settings, slotFor("web", p.settings)) } : null;
  };
  const webPageAdded = (address: string) => {
    const w = webValues();
    return !!w && w.p.enabled === true && !!webSource()?.hasPage(w.values, address);
  };
  method("web/addPage", ({ address }) => {
    const a = String(address ?? "").trim();
    if (!/^https?:\/\/\S+$/i.test(a)) return { ok: false };
    webOn();
    const w = webValues();
    if (!w) return { ok: false };
    if (!webSource()?.hasPage(w.values, a)) {
      const pages = Array.isArray(w.values.pages) ? w.values.pages as Record<string, unknown>[] : [];
      setPluginSetting("web", w.p.settings, "pages", [...pages, { address: a }]);
      plug.pushPluginSettings("web");
      settingsMoved("web");
    }
    webSource()?.refresh();
    notify("plugins/sourcesChanged", {});
    void Promise.resolve().then(() => imports.start({ sourceId: "web", mode: "new" })).catch(() => {});
    return { ok: true };
  });
  method("yt/getAlbum", async ({ browseId, playlistId }) =>
    shownPage(await st.fetchAlbumTracks(browseId, playlistId ?? ""), { kind: "account" }));
  method("yt/getPlaylistMore", async ({ cursor, count }) => shownPage(await st.moreList(cursor, count ?? 60), { kind: "account" }));

  const who = () => [...ck()] as [CookieSource, string, string];
  const finders = {
    byVideo: async (v: string) => { const a = await fetchVideoChannel(v); return a.kind === "found" ? a.channelId : ""; },
    byName: lib.channelIdForName,
    search: (n: string) => cr.searchArtistId(n, who()),
  };
  const pageTrack = (t: lib.LibraryTrack) => ({
    id: t.id, title: t.metadata?.cleanTitle || t.title, channel: t.metadata?.artist || t.channel, duration: t.duration,
    thumbnail: lib.trackArt(t), ...(t.source ? { source: t.source } : {}), ...(t.pageUrl ? { pageUrl: t.pageUrl } : {}),
    ...(t.channelId ? { channelId: t.channelId } : {}), ...(t.metadata?.album ? { album: t.metadata.album } : {}),
    ...(t.artists && t.artistIds && t.artists.length === t.artistIds.length ? { artists: t.artists, artistIds: t.artistIds } : {}),
  });
  method("artist/page", (p: any) => {
    const first = openArtistPage({ id: p?.id, owner: p?.owner, name: p?.name, token: p?.token }, {
      group: (owner) => lib.artistLinks()?.group(owner) ?? [owner],
      tracks: () => lib.getLibrary().tracks,
      sources: () => {
        const running = plug.sourceList().filter((x) => !x.unset);
        const order = playOrder(playSettingsOf(loadSettings()).playOrder, running.map((x) => x.id));
        return order.flatMap((id) => running.filter((x) => x.id === id)
          .map((x) => ({ id: x.id, name: x.name, artist: plug.sourceHasArtist(x.id) })));
      },
      artist: (source, id) => plug.pluginArtist(source, id),
      notify,
      apart: (a, b) => lib.artistLinks()?.isApart(a, b) ?? false,
    });
    log(`[artist] ${first.owner || "-"} group=${first.group} owners=${first.owners.length} library=${first.library.length}`
        + ` youtube=${first.youtube ? "yes" : "no"} sources=${first.slots.map((x) => x.source).join(",") || "-"}`);
    return { ...first, library: first.library.map((t) => pageTrack(t as lib.LibraryTrack)) };
  });
  method("artist/source", async (p: any) => {
    const owner = String(p?.owner ?? ""), { source, id } = parseOwner(owner) ?? { source: "", id: "" };
    const name = plug.sourceList().find((x) => x.id === source)?.name ?? source;
    try { return { token: p?.token ?? null, owner, source, ok: true, ...await plug.pluginArtist(source, id) }; }
    catch (e) { return { token: p?.token ?? null, owner, source, ok: false, error: failureLine(e, name) }; }
  });
  const pairOf = (p: any): [string, string] | null => {
    const a = String(p?.owner ?? ""), b = String(p?.with ?? "");
    return parseOwner(a) && parseOwner(b) && a !== b ? [a, b] : null;
  };
  method("artist/link", (p: any) => {
    const two = pairOf(p), links = lib.artistLinks();
    if (!two || !links) return { ok: false };
    links.link(two[0], two[1], "user", {}, Date.now());
    log(`[artist] linked ${two[0]} ${two[1]}`);
    return { ok: true };
  });
  method("artist/apart", (p: any) => {
    const two = pairOf(p), links = lib.artistLinks();
    if (!two || !links) return { ok: false };
    links.apart(two[0], two[1], Date.now());
    log(`[artist] apart ${two[0]} ${two[1]}`);
    return { ok: true };
  });
  method("artist/album", (p: any) => plug.pluginAlbum(String(p?.source ?? ""), String(p?.id ?? ""),
                                                      typeof p?.continuation === "string" ? p.continuation : undefined));
  method("creator/resolve", (p: any) => cr.resolveCreator({ id: p?.id, name: p?.name, videoId: p?.videoId }, who(), finders));
  method("creator/sections", async ({ id }) => shownPage(await cr.artistSections(String(id ?? ""), who()), { kind: "channel" }));
  method("creator/about", ({ id }) => cr.creatorAbout(String(id ?? ""), who()).then((about) => ({ about })));
  method("creator/topSongs", async ({ id, limit }) =>
    shownPage({ items: await cr.topSongs(String(id ?? ""), who(), Number(limit ?? 20)) }, { kind: "channel" }));
  method("creator/discography", ({ browseId, params, lang }) =>
    ct.discography(String(browseId ?? ""), String(params ?? ""), who(), String(lang ?? "")).then((releases) => ({ releases })));
  method("creator/tab", async ({ id, tab }) => shownPage(await ct.channelTab(String(id ?? ""), tab, who()), { kind: "channel" }));
  method("creator/tabMore", async ({ id, token }) =>
    shownPage(await ct.channelTabMore(String(id ?? ""), String(token ?? ""), who()), { kind: "channel" }));

  method("radio/start", async ({ playlistId, startIndex }) => shownSettled(await st.startSongRadio(playlistId, startIndex)));
  method("radio/next", async () => shownSettled(await st.nextRadioTrack()));
  method("radio/nextBatch", async ({ count }) => shownSettled(await st.nextRadioBatch(count ?? 20)));

  const reports = wt.playerReports(() => loadSettings().sendPlayback !== false, ck);
  method("report/playback", ({ videoId, duration }) => reports.playback(videoId, duration));
  method("report/delayplay", ({ videoId, cpn, duration }) => reports.delayplay(videoId, cpn, duration));
  method("report/watchtime", ({ videoId, cpn, st: s, et, duration }) => reports.watchtime(videoId, cpn, s, et, duration));

  method("library/get", (p: any) => {
    lib.flushDelta();
    const out: Record<string, unknown> = { ...lib.libraryForUi(), rev: lib.libraryRev() };
    if (p && typeof p.sort === "string")
      out.order = lib.queryLibrary(p.sort as SortKey, !!p.asc, String(p.filter ?? ""));
    lib.libraryAnswered();
    return out;
  });
  lib.onLibraryDelta((d) => notify("library/delta", d as unknown as Record<string, unknown>));
  lib.onLibraryShown((rows) => notify("library/shown", { rows }));
  cr.onPagePairs((pairs) => lib.storeArtistPairs(pairs));
  onCreatorName((id, name, original) =>
    lib.storeArtistNames([[`artist:yt:${id}`, pageNames(name, original, lib.namesSettings().appLang, Date.now())]]));
  method("library/status", () => lib.libraryStatus());
  method("library/migrate", () => {
    const r = lib.migrateLibrary();
    if (r.ok) notify("library/changed", {});
    return r;
  });
  method("preview/importFrom", async ({ dir }) => {
    const from = String(dir ?? "");
    if (!isAbsolute(from) || resolvePath(from) === resolvePath(dataDir())) throw new Error("Pick another melo folder");
    const r = await importFromMelo(from, (done, of) => notify("preview/importStep", { done, of }));
    notify("library/changed", {});
    return r;
  });
  method("library/query", ({ sort, asc, filter }) => {
    const ids = lib.queryLibrary(String(sort ?? "addedAt") as SortKey, !!asc, String(filter ?? ""));
    lib.libraryAnswered();
    return { ids };
  });
  lib.onDownloadState((s) => { notify("download/state", s as unknown as Record<string, unknown>); jobs?.changed(); });
  method("library/downloads", () => lib.downloadsNow());
  method("ui/scrolling", ({ id, on }) => { noteScrolling(String(id ?? ""), !!on); return {}; });
  method("net/metered", ({ metered: m }) => {
    if (metered !== (m === true)) log(`[net] ${m === true ? "metered" : "not metered"}`);
    metered = m === true;
    return {};
  });
  lib.setPictureSigner((url, sourceId) => plug.pictureToFetch(sourceId, url),
                       (url, sourceId) => plug.downloadUrlAllowed(sourceId, url));
  const pluginDownload: lib.PluginDownloadHooks = {
    resolve: async (sourceId, trackId, o) => {
      askForUser(sourceId);
      const r = await plug.pluginResolveStream(sourceId, trackId, o);
      if (!mayBeLive(r)) return r;
      const v = await probeLive(r.url);
      return v.live || (v.later && await v.later) ? { ...r, live: true } : r;
    },
    caps: (sourceId) => plug.sourceCapabilities(sourceId),
    isPublic: (url, sourceId) => plug.downloadUrlAllowed(sourceId, url),
  };

  let printAdded: (ids: string[]) => void = () => {};
  method("library/addTrack", ({ track: sent, download }) => {
    const { track } = splitMusicExtras(sent);
    const added = lib.addTrack(track, false);
    let matching: Promise<unknown> = Promise.resolve();
    try { matching = matches.matchSong(identity.added(added.id), { priority: "add" }); }
    catch (e) { log(`[identity] ${added.id}: ${String((e as Error)?.message ?? e)}`); }
    matching.catch(() => {});
    if (!download) printAdded([added.id]);
    void lookups.added(added.id);
    if (download) {
      const id = jobId("dl");
      lib.downloadTrack(track.id, st.downloadAttempts, pluginDownload, undefined, addMatchWait(matching)).then((ok) => {
        notify("job/done", { jobId: id, ok, result: { videoId: track.id, error: ok ? "" : lib.downloadError(track.id) } });
      });
      return { track: added, jobId: id };
    }
    return { track: added };
  });
  method("library/removeTrack", async ({ videoId, deleteFile, song }) => {
    const ok = await (song === true ? lib.removeSong(videoId, !!deleteFile) : lib.removeTrack(videoId, !!deleteFile));
    return { ok };
  });
  method("library/downloadTrack", (p) => downloadTrackCall(p ?? {}, {
    track: lib.trackById,
    from: (t, copy) => downloadFrom(t, copy, playDeps),
    running: lib.audioQueued,
    start: (videoId, from) => lib.downloadTrack(videoId, st.downloadAttempts, pluginDownload, from),
    error: lib.downloadError,
    jobId: () => jobId("dl"),
    done: (id, ok, result) => notify("job/done", { jobId: id, ok, result }),
  }));
  const downloadAll = (trackIds: unknown) => {
    const all = ((Array.isArray(trackIds) && trackIds.length ? trackIds : lib.getLibrary().tracks.map((t) => t.id)) as string[]).map(String);
    const needs = (vid: string) => lib.needsDownload(vid, (src) => {
      const c = plug.sourceCapabilities(src);
      return c.running && c.download;
    });
    const wanted = all.filter(needs);
    const id = jobId("dlall");
    if (!wanted.length) return { jobId: id, count: 0 };
    const queued = jobs.downloadAllStarted(wanted);
    let i = 0;
    const slice = () => {
      for (const end = Math.min(wanted.length, i + DOWNLOAD_ALL_SLICE); i < end; i++) {
        const vid = wanted[i];
        if (!needs(vid)) continue;
        lib.downloadTrack(vid, st.downloadAttempts, pluginDownload).then((ok) => {
          notify("job/done", { jobId: id + ":" + vid, ok, result: { videoId: vid, error: ok ? "" : lib.downloadError(vid) } });
          jobs.changed();
        });
      }
      if (i < wanted.length) setImmediate(slice);
      else queued();
    };
    slice();
    return { jobId: id, count: wanted.length };
  };
  method("library/downloadAll", ({ trackIds }) => downloadAll(trackIds));
  method("library/downloadVideo", ({ videoId, maxHeight, codecs }) => {
    const id = jobId("dlv");
    lib.downloadVideo(videoId, st.downloadAttempts, Number(maxHeight) || 720, parseCodecs(codecs), pluginDownload).then((ok) => {
      notify("job/done", { jobId: id, ok, result: { videoId, error: ok ? "" : lib.downloadError(videoId) } });
    });
    return { jobId: id };
  });
  method("library/removeAudioDownload", async ({ videoId }) => {
    const ok = await lib.removeAudioDownload(String(videoId ?? ""));
    if (ok) notify("library/changed", {});
    return { ok };
  });
  method("library/removeVideoDownload", ({ videoId }) => {
    const ok = lib.removeVideoDownload(String(videoId ?? ""));
    return { ok };
  });
  method("library/setLocalVideo", ({ videoId, path }) => {
    const t = lib.trackById(String(videoId ?? ""));
    if (!t) return { ok: false, error: "not in the library" };
    if (lib.libraryStatus().store === "json") return lib.setLocalVideo(t.id, String(path ?? ""));
    return addVideoFile(t, path);
  });
  method("library/clearLocalVideo", ({ videoId }) => {
    const ok = lib.clearLocalVideo(String(videoId ?? ""));
    return { ok };
  });
  method("library/setVideoOffset", ({ videoId, ms }) => ({ ok: lib.setVideoOffset(String(videoId ?? ""), Number(ms)) }));
  method("library/addPlaylist", ({ playlistId, title, thumbnail, tracks }) => {
    lib.addPlaylist(playlistId, title, thumbnail, tracks);
  });
  method("library/copyPlaylist", ({ title, thumbnail, tracks }) => {
    const pl = lib.copyPlaylist(title, thumbnail ?? "", tracks ?? []);
    return { ok: true, playlistId: pl.playlistId };
  });
  method("library/rehomePlaylist", ({ playlistId }) => {
    const id = lib.rehomePlaylist(playlistId);
    return { ok: id.length > 0, playlistId: id };
  });
  method("library/removePlaylist", ({ playlistId }) => {
    const ok = lib.removePlaylist(playlistId);
    return { ok };
  });
  method("library/renamePlaylist", ({ playlistId, title }) => {
    const ok = lib.renamePlaylist(playlistId, title);
    return { ok };
  });
  method("library/addTrackToPlaylist", ({ playlistId, track }) => {
    lib.addTrackToPlaylist(playlistId, track);
  });
  method("library/removeTrackFromPlaylist", ({ playlistId, trackId }) => {
    lib.removeTrackFromPlaylist(playlistId, trackId);
  });
  method("library/createPlaylist", ({ title, trackId }) => lib.createPlaylist(title, trackId));
  method("library/setYoutubeLink", ({ videoId, link }) => {
    const r = lib.setYoutubeLink(videoId, link);
    return r;
  });
  method("library/replaceFile", async ({ videoId, path }) => {
    const r = await lib.replaceFile(videoId, path);
    if (r.ok) {
      forgetSilence(videoId);
      const t = lib.trackById(videoId), file = t && lib.localFileOf(t);
      if (t && file) void readFileTags(file).then((tags) => keysFromFile(t, tags), () => {});
    }
    return r;
  });
  const importFiles = (paths: string[]) => {
    const tracks = lib.importLocalFiles(paths);
    void (async () => { for (const t of tracks) await lib.readImportedTags(t.id, keysFromFile).catch(() => false); })();
    return tracks;
  };
  method("library/importFiles", ({ paths }) => ({ tracks: importFiles(paths) }));

  const unanswered = (error?: string) => !!error && error !== "skipped" && error !== "not stored";
  const lookUpOnce = async (trackId: string, signal?: AbortSignal) => {
    const early = isUrgent() ? (hit: meta.TrackMetadata) => {
      lib.applyLookup(trackId, hit);
      lib.showLookedUp();
      lib.flushDelta();
      nowNamed(trackId);
    } : undefined;
    const r = await claimsRpc.lookupSong(trackId, (t) => lookupAll(t, loadSettings(), {
      sound: (x) => lookupBySound(x, false, signal),
      recording: (x) => heldRecording(x),
      names: (x) => lib.lookupNamesOf(x), log, signal, ...(early ? { early } : {}),
    }));
    const t = lib.trackById(trackId);
    if (t && r.ok) lib.noteLookup(t, r.found);
    else if (t && unanswered(r.error)) lib.noteLookupFailed(t);
    await asking.get(trackId);
    lib.flushDelta();
    return r;
  };
  const lookUpOutside = async (t: lib.LibraryTrack, signal?: AbortSignal) => {
    let sent = "";
    const show = () => {
      const shown = lib.outsideNames(t.songId!, t);
      if (!shown || sent === `${shown.artist}\n${shown.title}`) return;
      sent = `${shown.artist}\n${shown.title}`;
      log(`[lookup] ${t.id}: names "${shown.artist}" - "${shown.title}" sent to the rows playing it`);
      notify("names/shown", { page: "playing", rows: [{ id: t.id, shownTitle: shown.title, shownArtist: shown.artist, again: true }] });
    };
    const early = isUrgent() ? (hit: meta.TrackMetadata) => { if (lib.applyOutsideLookup(t, hit)) show(); } : undefined;
    const r = await lookupAll(t, loadSettings(), {
      sound: (x) => lookupBySound(x, true, signal),
      recording: (x) => heldRecording(x),
      names: (x) => lib.lookupNamesOf(x), log, signal, ...(early ? { early } : {}),
    }).catch((e): LookupAnswer => ({ hits: [], error: String((e as Error)?.message ?? e) }));
    let kept = 0;
    for (const hit of r.hits) if (lib.applyOutsideLookup(t, hit)) kept++;
    if (r.hits.length && !kept) return { ok: false, found: false, error: "not stored" };
    const found = kept > 0;
    if (!found && r.error && !r.soundError) {
      if (unanswered(r.error)) lib.noteLookupFailed(t);
      return { ok: false, found: false, error: r.error };
    }
    lib.noteLookup(t, found);
    if (found) show();
    return { ok: true, found, ...(r.soundError ? { error: r.soundError } : {}) };
  };
  lookups = new LookupQueue({
    enabled: () => autoTagEnabled(loadSettings().metadataAutoEnrich),
    track: lib.trackById, outside: (row) => lib.outsideTrack(row),
    songOf: (t) => t.songId || `song:${t.id}`, last: (t) => lib.lastLookup(t),
    run: async (t, signal) => {
      const r = await (lib.trackById(t.id) ? lookUpOnce(t.id, signal) : lookUpOutside(t, signal));
      if (r && (r as { found?: unknown }).found === true) {
        nowNamed(t.id);
        if (lib.songStoreOpen()) identity.lookedUp(t.songId || `song:${t.id}`);
      }
      return r;
    },
    stop: (id) => skips.signal(id),
    busy: () => backgroundBusy() || matches.working(),
    now: () => Date.now(), sleep: (ms) => new Promise((ok) => setTimeout(ok, ms).unref?.()), log,
  });
  const lookUpSong = (trackId: string) => {
    const t = lib.trackById(trackId);
    return t ? lookups.lookUp(t) : lookUpOnce(trackId);
  };
  method("metadata/get", ({ videoId }) => lib.getTrackMetadata(videoId) ?? null);
  method("song/facts", ({ trackId }) => claimsRpc.songFacts(String(trackId ?? "")));
  method("song/searchNames", ({ trackId }) => {
    const t = lib.trackById(String(trackId ?? ""));
    return t ? { lookup: lib.lookupNamesOf(t), match: identity.matchNamesOf(t) } : null;
  });
  method("song/choose", ({ trackId, field, claim }) => asUser(String(trackId ?? ""), () => ({ ok: claimsRpc.chooseClaim(String(trackId ?? ""), field, typeof claim === "number" ? claim : null) })));
  method("song/claim", ({ trackId, field, value }) => asUser(String(trackId ?? ""), () => ({ ok: claimsRpc.claimCustom(String(trackId ?? ""), field, String(value ?? "")) })));
  method("song/unclaim", ({ trackId, field }) => asUser(String(trackId ?? ""), () => ({ ok: claimsRpc.unclaimCustom(String(trackId ?? ""), field) })));
  method("song/lookup", ({ trackId }) => asUser(String(trackId ?? ""), () => lookUpSong(String(trackId ?? ""))));
  method("song/dropKey", ({ trackId, kind, value }) => ({ ok: claimsRpc.dropSongKey(String(trackId ?? ""), String(kind ?? ""), String(value ?? "")) }));
  method("metadata/save", ({ videoId, metadata }) => {
    const ok = lib.updateTrackMetadata(videoId, metadata);
    if (ok) lib.setTrackReview(videoId, null);
    return { ok };
  });
  method("metadata/lookup", async ({ artist, title, rawArtist }) => {
    const s = loadSettings();
    const result = await meta.lookupMetadata(artist, title, rawArtist, tagServicesOf(s));
    if (!result) return { ok: false, error: "No results found" };
    const { learned: _names, ...tags } = result;
    return { ok: true, result: tags };
  });
  method("metadata/importArtFile", ({ videoId, path }) => {
    const artFile = lib.importAlbumArtFile(videoId, path);
    return artFile ? { ok: true, artFile } : { ok: false };
  });
  method("metadata/suggest", ({ title, channel }) => meta.suggestMetadata(title, channel));
  method("metadata/cacheAlbumArt", ({ videoId, artUrl }) => lib.cacheAlbumArt(videoId, artUrl).then((path) => ({ path })));
  method("metadata/reviewList", () => lib.reviewList().map((t) => ({
    id: t.id, title: t.metadata?.cleanTitle || t.title, artist: t.metadata?.artist || t.channel,
    album: t.metadata?.album || "", year: t.metadata?.year || 0, suggested: t.review!.result,
  })));
  method("metadata/review", async ({ videoId, accept }) => {
    const track = lib.getTrackMetadata(videoId);
    const ok = !!track && await settleReview(track, accept === true, loadSettings());
    return { ok };
  });

  method("cookies/status", async (p: any) => {
    const [cs, cb, cp] = ck();
    const source = p?.source ?? cs, browser = p?.browser ?? cb, profile = p?.profile ?? cp;
    if (p?.fresh && source === "browser") it.forgetBrowser(browser);
    if (source === "guest") gc.checkProfileName(profile);
    let cookies: Awaited<ReturnType<typeof it.resolveCookies>> = [];
    try { cookies = await it.resolveCookies(source, browser, profile); } catch { }
    const unread = source === "browser" && it.browserUnread(browser);
    const allowed = source !== "browser" || browserCookiesAllowed(browser);
    const hasCookie = it.hasAuthCookie(cookies);
    let account: Awaited<ReturnType<typeof it.fetchAccountInfo>> = null;
    let answered = false;
    if (hasCookie) {
      try { account = await it.fetchAccountInfo(source, browser, profile); answered = true; }
      catch { }
    }
    const signedIn = it.signedInFrom(hasCookie, { answered, account });
    return {
      signedIn, account: signedIn ? account : null, unread, allowed,
      cookieCount: it.cookiesForHost(cookies, "www.youtube.com").length,
      source, browser, profile,
    };
  });
  method("cookies/browsers", () => ({ browsers: installedBrowsers() }));
  method("cookies/pickBrowser", async () => {
    const installed = installedBrowsers();
    const logins = await Promise.all(installed.filter(browserCookiesAllowed).map(async (browser) => {
      it.forgetBrowser(browser);
      it.retryBrowser(browser);
      try { return { browser, signedIn: it.hasAuthCookie(await it.resolveCookies("browser", browser, "")) }; }
      catch { return { browser, signedIn: null }; }
    }));
    const picked = pickBrowser(logins, loadSettings().browser);
    log(`[cookies] pickBrowser ${logins.map((l) => `${l.browser}=${l.signedIn}`).join(" ") || "none installed"} -> ${picked.pick ?? picked.choose?.join("|")}`);
    return { browsers: logins, installed, ...picked };
  });
  method("cookies/profiles", () => ({ profiles: gc.listProfiles() }));
  method("cookies/import", ({ browser, profile }) => gc.importBrowserCookies(browser, gc.checkProfileName(profile)).then((count) => ({ count })));
  method("cookies/resetGuest", async ({ profile }) => {
    try { await signin.resetProfile(gc.checkProfileName(profile), "reset"); }
    catch (e) {
      if (!(e instanceof SignInError)) throw e;
      throw new RpcError(-32000, e.message, { code: e.code, browser: "", detail: e.detail });
    }
  });
  method("cookies/create", createProfileCall);
  method("cookies/signInSources", signInSourcesCall);
  method("cookies/delete", ({ name }) => {
    const n = gc.checkProfileName(name);
    if (signin.signingInto(n)) throw new Error(signin.BUSY_TEXT);
    seeds.drop(n); gc.deleteProfile(n); profileDeleted(n);
    profileAccounts(`guest:${n}`, null);
  });
  method("cookies/rename", ({ oldName, newName }) => {
    const o = gc.checkProfileName(oldName), n = gc.checkProfileName(newName);
    if (signin.signingInto(o, n)) throw new Error(signin.BUSY_TEXT);
    gc.renameProfile(o, n); profileRenamed(o, n); seeds.renamed(o, n);
    profileAccounts(`guest:${o}`, `guest:${n}`);
  });

  method("signin/start", async (p: any) => {
    try { return await signin.startSignIn(p?.profile, { browser: p?.browser, registry: p?.registry, activationToken: p?.activationToken }); }
    catch (e) {
      if (!(e instanceof SignInError)) throw e;
      const s = signin.signInState();
      throw new RpcError(-32000, e.message, { code: e.code, browser: e.code !== "busy" && s.state === "failed" ? s.browser : "", detail: e.detail });
    }
  });
  method("signin/cancel", () => { signin.cancelSignIn(); return {}; });
  method("signin/state", () => signin.signInState());
  method("signin/signOut", async ({ profile }) => {
    try { await signin.signOut(profile); return {}; }
    catch (e) {
      if (!(e instanceof SignInError)) throw e;
      throw new RpcError(-32000, e.code === "busy" ? signin.BUSY_TEXT : e.message, { code: e.code, browser: "", detail: e.detail });
    }
  });
  method("signin/browserStart", ({ pid, start }) => {
    if (Number.isInteger(pid) && typeof start === "string") signin.recordSignInBrowserStart(pid, start);
    return {};
  });

  method("profile/fromPlaylist", async (p: any) => {
    const tracks = seed.seedTracks(await listForSeed(p));
    if (!tracks.length) throw new RpcError(-32602, "No tracks to add");
    const profile = await seed.createSeedProfile(String(p?.title ?? ""), {
      profiles: gc.listProfiles, create: gc.createProfile, sanitize: gc.sanitizeProfileName,
    });
    seeds.run(profile, tracks).catch((e) => log(`[seed] ${profile}: ${String(e)}`));
    return { profile, total: tracks.length };
  });
  method("profile/seeds", () => ({ seeds: seeds.list() }));

  method("audio/detectSilence", ({ source, duration, thresholdDb, scanStart, scanEnd, videoId }) => {
    if (videoId) {
      const cached = getCachedSilence(videoId);
      if (cached) return cached;
    }
    return detectSilence(source, duration, thresholdDb ?? -40, scanStart ?? 15, scanEnd ?? 15, videoId);
  });

  method("settings/get", () => loadSettings());
  method("proxy/system", ({ http, https, socks, bypass, from }) => {
    const put = (k: string, v: unknown) => { if (typeof v === "string" && v) process.env[k] = v; else delete process.env[k]; };
    put("MELO_PROXY_HTTP", http); put("MELO_PROXY_HTTPS", https); put("MELO_PROXY_SOCKS", socks);
    put("MELO_PROXY_BYPASS", bypass); put("MELO_PROXY_FROM", from);
    const p = proxySettingsOf(loadSettings()), plan = planFor(p.proxy, p.proxyUrl);
    applyPlan(plan);
    log(`[proxy] ${describePlan(plan)}`);
    return { ok: true };
  });
  method("settings/locales", () => ({ locales: LOCALES, regions: REGIONS() }));
  method("ytdlp/setChannel", async ({ channel }) => {
    saveSettings({ ytdlpChannel: channel === "nightly" ? "nightly" : "stable", ytdlpNightlyAsked: true });
    const ok = await updateNow(channel === "nightly" ? "nightly" : "stable");
    if (ok) st.forgetWalls();
    return { ok };
  });
  method("streams/stats", () => streamStats());
  method("ytdlp/declineNightly", () => { saveSettings({ ytdlpNightlyAsked: true }); return { ok: true }; });
  method("settings/set", ({ patch, removeUi }) => {
    if (patch && patch.cookieProfile !== undefined) patch.cookieProfile = gc.checkProfileName(patch.cookieProfile);
    if (patch && patch.browserAccess !== undefined) {
      const m = patch.browserAccess && typeof patch.browserAccess === "object" ? patch.browserAccess : {};
      patch.browserAccess = Object.fromEntries(Object.entries(m).map(([k, v]) => [k.toLowerCase(), v === true]));
    }
    if (patch && patch.legacyLogin !== undefined && patch.legacyLogin !== "on" && patch.legacyLogin !== "off") delete patch.legacyLogin;
    if ((patch?.legacyLogin ?? loadSettings().legacyLogin) === "off"
        && (patch?.cookieSource === "browser" || patch?.streamCookieSource === "browser"))
      throw new RpcError(-32602, LEGACY_OFF_TEXT);
    const before = loadSettings().browserAccess;
    const namesBefore = lib.namesSettings(), pagesBefore = JSON.stringify(pagesDeps.settings());
    const legacyBefore = loadSettings().legacyLogin;
    const identityBefore = identitySettingsOf(loadSettings());
    let saved = saveSettings(patch, Array.isArray(removeUi) ? removeUi : []);
    const revoked = patch?.browserAccess ? revokedBy(before, saved.browserAccess) : [];
    if (revoked.length) {
      for (const b of revoked) { it.forgetBrowser(b); it.retryBrowser(b); stopBrowserRuns(b); }
      const fallback = fallbackAfterRevoke(saved, revoked);
      if (Object.keys(fallback).length) saved = saveSettings(fallback);
      it.clearCookieCache();
      st.resetSession();
      notify("subs/changed", {});
      log(`[cookies] browser access off: ${revoked.join(" ")}${fallback.cookieSource ? " -> guest" : ""}`);
    }
    const legacyOff = patch?.legacyLogin === "off" && legacyBefore !== "off";
    if (legacyOff) {
      const fallback = fallbackAfterLegacyOff(saved);
      if (Object.keys(fallback).length) saved = saveSettings(fallback);
      stopAllBrowserRuns();
      it.clearCookieCache();
      st.resetSession();
      notify("subs/changed", {});
      log(`[cookies] legacy login off${fallback.cookieSource ? " -> guest" : ""}`);
    }
    if (touchesCookieIdentity(patch ?? {}) && !revoked.length && !legacyOff) {
      it.clearCookieCache();
      notify("subs/changed", {});
    }
    if (revoked.length || legacyOff || touchesCookieIdentity(patch ?? {})) {
      likesMoved();
      notify("scrobble/changed", {});
      for (const p of plug.listPlugins()) if (p.settings.some((f) => f.perProfile)) notify("plugins/settingsChanged", { id: p.id });
    }
    if (patch && ("proxy" in patch || "proxyUrl" in patch)) {
      const p = proxySettingsOf(saved), plan = planFor(p.proxy, p.proxyUrl);
      applyPlan(plan);
      log(`[proxy] ${describePlan(plan)}`);
    }
    discord.setPrefs(discordPrefsOf(saved.ui));
    if (patch && "discordStatus" in patch) discord.setEnabled(saved.discordStatus === true);
    const moved = [...Object.keys(patch?.ui ?? {}), ...(Array.isArray(removeUi) ? removeUi : [])];
    if (LEVER_KEYS.some((k) => moved.includes(k))) {
      memoryLevelChanged(); readings.levelChanged(); refreshTokensAhead(); holdPolicyChanged();
    }
    lib.followNames(namesBefore);
    if (JSON.stringify(pagesDeps.settings()) !== pagesBefore)
      void pagesDeps.open?.redo(pagesDeps, (page, rows) => notify("names/shown", { page, rows: rows.map((c) => ({ ...c, again: true })) }))
        .catch((e) => log(`[names] pages again: ${String((e as Error)?.message ?? e)}`));
    const mergeOn = identityBefore.merge === "off" && identitySettingsOf(saved).merge !== "off";
    if (mergeOn || (patch?.ui && ("acoustidUserKey" in patch.ui || "acoustidApiKey" in patch.ui))) {
      acoustidRetry();
      lib.resweepPrints();
      if (lib.songStoreOpen()) void lookupStaleStreams(printDeps).catch((e) => log(`[identity] ${String(e)}`));
    }
    followIdentity(identityBefore, identitySettingsOf(saved), { background: () => { matches.startBackground(); sweep.start(); }, ahead });
    return saved;
  });

  method("plugins/list", () => ({ plugins: plug.listPlugins() }));
  method("plugins/setEnabled", ({ id, on }) => ({ plugins: pluginSetEnabled(id, on) }));
  method("plugins/setGrants", ({ id, grants }) => {
    const plugins = plug.setPluginGrants(id, grants);
    const s = loadSettings();
    const listed = plugins.find((p) => p.id === id);
    saveSettings({ plugins: { ...(s.plugins ?? { enabled: {} }),
      grants: { ...(s.plugins?.grants ?? {}), [id]: listed?.grants ?? EMPTY_GRANTS } } });
    return { plugins };
  });
  method("plugins/rescan", () => ({ plugins: plug.rescanPlugins() }));
  method("plugins/inspect", ({ staged }) => inspectStaged(String(staged ?? "")));
  method("plugins/install", ({ staged, agreed }) => {
    const r = inspectStaged(String(staged ?? ""));
    if ("error" in r) return { error: r.error };
    try {
      const plugins = installStaged(r.staged, { agreed: agreed === true });
      return { plugins: keepPluginState(r.id, plugins, plugins.find((p) => p.id === r.id)?.enabled) };
    } catch (e) { return { error: (e as Error).message }; }
  });
  method("plugins/discard", ({ staged }) => { discardStaged(String(staged ?? "")); return {}; });
  method("plugins/rollBack", ({ id }) => {
    const plugins = rollBack(String(id ?? ""));
    return { plugins: keepPluginState(String(id), plugins, plugins.find((p) => p.id === id)?.enabled) };
  });
  method("plugins/check", ({ id }) => {
    const p = plug.listPlugins().find((x) => x.id === id);
    return plug.pluginCheck(String(id ?? ""), p ? slotFor(p.id, p.settings) : undefined);
  });
  method("plugins/loadFolder", ({ path }) => {
    try { return { plugins: plug.loadFolder(String(path ?? "")) }; }
    catch (e) { return { error: (e as Error).message }; }
  });
  method("plugins/unloadFolder", ({ id }) => ({ plugins: plug.unloadFolder(String(id ?? "")) }));
  method("plugins/newPluginsFolder", () => ({ dir: newPluginsFolder() }));
  method("plugins/newPlugin", ({ options, parent }) => {
    const r = newPluginIn(withDefinition(options), String(parent ?? ""));
    return "error" in r ? r : { ...r, plugins: plug.listPlugins() };
  });
  method("plugins/try", ({ options, settings, ask }) => tryHost.run(withDefinition(options), settings ?? {}, ask ?? {}));
  method("plugins/tryEnd", () => { tryHost.end(); return {}; });
  method("plugins/probe", ({ options, settings, address }) => tryHost.probe(withDefinition(options), settings ?? {}, String(address ?? "")));
  method("plugins/browserNames", async ({ site }) => {
    const r = await browserNames(String(site ?? ""), loadSettings().browser);
    if (r.names) tryHost.allowSite(String(site).trim().toLowerCase());
    return r;
  });
  const dirOf = (d: unknown) => (typeof d === "string" && d ? d : undefined);
  method("plugins/definitionOf", ({ id, dir }) => {
    const r = definitionOf(String(id ?? ""), dirOf(dir));
    return "error" in r ? r : { manifest: JSON.stringify(r.manifest), definition: JSON.stringify(r.definition), dir: r.dir };
  });
  method("plugins/saveDefinition", ({ id, text, dir, timeouts }) => {
    let def: Record<string, unknown>;
    try { def = JSON.parse(String(text ?? "")); } catch { return { error: "Not a definition." }; }
    const t = timeouts && typeof timeouts === "object" && !Array.isArray(timeouts) ? timeouts as Record<string, number> : undefined;
    return saveDefinition(String(id ?? ""), def ?? {}, dirOf(dir), t);
  });
  method("plugins/editCode", ({ id, dir }) => editCode(String(id ?? ""), dirOf(dir)));
  method("plugins/reload", ({ id }) => {
    const plugins = plug.reloadPlugin(String(id ?? ""));
    return { plugins: keepPluginState(String(id), plugins, plugins.find((p) => p.id === id)?.enabled) };
  });
  method("plugins/uninstall", ({ id }) => ({ plugins: uninstallPlugin(String(id ?? "")) }));
  method("plugins/addInstance", ({ id }) => addInstanceCall(String(id ?? "")));
  method("plugins/removeInstance", ({ id }) => removeInstanceCall(String(id ?? "")));
  method("plugins/renameInstance", ({ id, name }) => ({ plugins: plug.renameInstance(String(id ?? ""), String(name ?? "")) }));
  method("plugins/sources", () => ({ sources: plug.sourceList(), starting: plug.startingSources() }));
  method("plugins/getSettings", getSettingsCall);
  method("plugins/secrets", keyringAnswerCall);
  method("plugins/settingFiles", ({ id, key }) => ({ files: plug.pluginSettingFiles(id, key) }));
  method("plugins/setOwnSetting", setOwnSettingCall);
  method("plugins/setSetting", ({ id, key, value }) => {
    const p = plug.listPlugins().find((x) => x.id === id);
    if (!p) return { values: {} };
    const refused = settingRefused(p.settings, key, value);
    const values = setPluginSetting(id, p.settings, key, value, slotFor(id, p.settings));
    plug.pushPluginSettings(id);
    settingsMoved(id);
    return refused ? { values, refused: true } : { values };
  });
  const streamSources = () => plug.sourceList().filter((s) => s.roles.includes("stream")).map((s) => s.id);
  const streams = () => new Set([...streamSources(), ...plug.startingSources()]);
  const pages = new Map<string, number>();
  const resolveFor = (name: string) => (ds: SongDescription[], budgetMs?: number, part?: string) => {
    if (!lib.songStoreOpen()) return Promise.resolve(ds);
    const list = part ? `${name}:${part}` : name;
    const page = (pages.get(list) ?? 0) + 1;
    pages.set(list, page);
    return resolveDescriptions(ds, {
      identity, queue: matches, mb: meta.mbRecording, log,
      plays: (source) => source === "youtube" || streams().has(source), stale: () => pages.get(list) !== page,
    }, budgetMs);
  };
  method("plugin/search", async ({ sourceId, query, continuation, filters }) => {
    askForUser(String(sourceId ?? ""));
    const r = await plug.pluginSearch(sourceId, query, continuation,
                                      { hide: playSettingsOf(loadSettings()).hideUnplayable, resolve: resolveFor(`search:${sourceId}`), filters })
      .catch((e) => { throw searchFailure(e, plug.sourceServerHost(String(sourceId ?? ""))); });
    return Array.isArray(r?.tracks)
      ? shownPage({ ...r, tracks: annotateRows(String(query ?? ""), String(sourceId), r.tracks, rowDeps, { first: !continuation }) },
                  { kind: "search" }) : r;
  });
  const unavailableAsRpc = <T>(p: Promise<T>): Promise<T> => p.catch((e) => {
    throw e instanceof plug.PluginUnavailableError || e instanceof NoStationError ? new RpcError(e.code, e.message) : e;
  });
  method("plugin/signPicture", async ({ sourceId, url }) =>
    ({ url: await unavailableAsRpc(plug.pluginSignPicture(String(sourceId ?? ""), String(url ?? ""))) }));
  method("plugin/related", ({ sourceId, song, continuation }) =>
    unavailableAsRpc(plug.pluginRelated(sourceId, song, continuation)));
  method("plugin/station", ({ sourceId, seed, continuation }) =>
    unavailableAsRpc(plug.pluginStation(sourceId, seed, continuation)));
  const recommenders = (stored: unknown) =>
    suggestionSources(stored, plug.sourceList().map((s) => ({ id: s.id, roles: s.roles })));
  const hideUnplayable = () => playSettingsOf(loadSettings()).hideUnplayable;
  const nexts = new Map<string, { at: number; p: ReturnType<typeof it.nextFrom> }>();
  const nextOf = (videoId: string) => {
    const hit = nexts.get(videoId);
    if (hit && Date.now() - hit.at < 600_000) return hit.p;
    const p = nextWithStandIn(videoId);
    nexts.delete(videoId);
    nexts.set(videoId, { at: Date.now(), p });
    p.catch(() => { if (nexts.get(videoId)?.p === p) nexts.delete(videoId); });
    while (nexts.size > 16) nexts.delete(nexts.keys().next().value!);
    return p;
  };
  const matchOn = (target: string, source: string, id: string, budgetMs: number) => {
    if (!mergeOn() || !matchers().some((m) => m.source === target)) return undefined;
    return matches.matchSong(identity.songOf(source, id), { priority: "list", sources: [target], budgetMs });
  };
  const copyOn = (target: string, source: string, id: string) => {
    if (!lib.songStoreOpen()) return undefined;
    if (source !== "downloaded") return identity.copyOn(target, source, id);
    const t = lib.trackById(id);
    const tracks = t ? [t, ...(t.songId ? lib.tracksOfSong(t.songId).filter((x) => x.id !== t.id) : [])] : [];
    for (const x of tracks) {
      const key = streamKey(x);
      if (!key) continue;
      const [s, i] = splitKey(key);
      const c = s === target ? { source: s, id: i } : identity.copyOn(target, s, i);
      if (c) return c;
    }
    return undefined;
  };
  const relatedDeps = {
    sources: () => recommenders(loadSettings().sources?.suggestions),
    playRow: (rows: RelatedRow[]) => rankStreams(rows, playSettingsOf(loadSettings()), streamSources(), copyLib)[0] ?? rows[0],
    mode: () => sourceModesOf(loadSettings()).suggestionsMode,
    youtube: nextOf,
    youtubeMore: (token: string) => it.nextContinuationFrom(token, ...ck()),
    plugin: plug.pluginRelated,
    hideUnplayable, streams,
    log, resolve: resolveFor("related"),
    copyOn, matchOn, memory: new SuggestMemory(),
    copyIdsOf: (source: string, id: string) => lib.songStoreOpen() ? identity.copyIds(source, id) : [id],
  };
  const mixedSuggestions = () => relatedDeps.mode() !== "follow" && relatedDeps.sources().some((id) => id !== YOUTUBE);
  method("source/related", async ({ track, continuation, exclude, prefetch }) => {
    const t = relatedTrackOf(track);
    if (!t) return { autoplay: null, suggestions: [], continuation: "" };
    if (prefetch === true) {
      if ((t.source || YOUTUBE) !== YOUTUBE || mixedSuggestions()) void prefetchRelated(t, relatedDeps).catch(() => {});
      return {};
    }
    const ids = Array.isArray(exclude) ? exclude.filter((x: unknown): x is string => typeof x === "string") : [];
    return shownSettled(await relatedFor(t, typeof continuation === "string" ? continuation : undefined, ids, relatedDeps));
  });
  const stationDeps = {
    sources: () => recommenders(loadSettings().sources?.stations),
    mode: () => sourceModesOf(loadSettings()).stationsMode,
    youtube: st.songRadioOf,
    copyOn, matchOn, memory: new SuggestMemory(),
    station: plug.pluginStation,
    related: plug.pluginRelated,
    excluded: (id: string) => {
      const stored = loadSettings().sources?.stations;
      return Array.isArray(stored) && !stored.includes(id);
    },
    refusal: plug.recommenderRefusal,
    hideUnplayable, streams,
    log, resolve: resolveFor("station"),
    copyIdsOf: relatedDeps.copyIdsOf,
    playRow: relatedDeps.playRow,
  };
  method("source/station", async ({ track }) => {
    const t = relatedTrackOf(track);
    if (!t) return { ok: false, error: "No track", tracks: [], continuation: "" };
    return shownSettled(stationReply(await unavailableAsRpc(stationFor(t, stationDeps))));
  });
  method("source/stationMore", async ({ continuation, count }) =>
    shownSettled(stationReply(await unavailableAsRpc(stationMore(typeof continuation === "string" ? continuation : "",
                                                                  typeof count === "number" ? count : 20, stationDeps)))));
  method("plugin/resolveStream", async ({ sourceId, trackId, transcode }) => {
    lib.holdBackground();
    const localUrl = lib.getDownloadedUrl(trackId);
    if (localUrl) {
      const meta = lib.getTrackMetadata(trackId);
      return {
        ok: true, url: localUrl, duration: meta?.duration ?? 0,
        title: meta?.title ?? "", channel: meta?.channel ?? "", offline: true,
      };
    }
    return pluginStream(sourceId, trackId, transcode && typeof transcode === "object" ? { transcode } : {});
  });

  let users: ReturnType<typeof userQualities> | undefined;
  const qualities = new QualityMemo({ load: lib.sourceQualities, save: lib.noteSourceQuality }, (s) => users!.user(s),
                                    { get: lib.copyLevels, put: lib.noteCopyLevels });
  users = userQualities({ ui: () => loadSettings().ui, pluginOf: (s) => plug.sourceStatus(s).pluginId,
                          declared: plug.sourceQualities, learned: (s) => qualities.last(s) });
  const mergeOn = () => identitySettingsOf(loadSettings()).merge !== "off" && lib.songStoreOpen();
  const copyLib = storeCopies({
    store: songs, identity, mergeOn, log,
    fileExists: (t) => lib.localFileOf(t) !== undefined,
    streamQuality: (key, source) => qualities.streamQuality(key, source),
    copyQuality: (key) => qualities.copyQuality(key),
    streamLevels: (key) => qualities.streamLevels(key),
    sourceQualities: (s) => users!.sourceQualities(s),
  });
  lib.setSongCover((t) => songCover(t, copyLib, playSettingsOf(loadSettings()), streamSources(), lib.keptCopy(t.id)));
  const songShape = (songId: string) => {
    try {
      return JSON.stringify([
        lib.tracksOfSong(songId).map((t) => [t.id, t.songLink?.kind]),
        songs.copiesOfSong(songId).map((c) => [c.source, c.id, c.state, c.link.kind]),
      ]);
    } catch { return undefined; }
  };
  const changedSince = (songId: string, before: string | undefined) => {
    const now = songShape(songId);
    if (before !== undefined && now !== undefined && now !== before) lib.songsChanged([songId]);
  };
  const heard = heardFolder();
  if (!makeHeardFolder(heard)) log(`[identity] ${heard} is not a private folder: copies are not heard`);
  onShutdown(() => removeOwnHeads(heard));
  onConnectTime(sessionHosts.noteConnect);
  const tagLevels = async (url: string) => levelsOf(await probeAudio(url));
  const lengthDeps: LengthDeps = {
    store: songs, identity, trackLength: lib.keepTrackLength, log,
    match: (songId) => {
      const before = songShape(songId);
      void matches.matchSong(songId, { priority: "play", ttl: 0 }).then(() => changedSince(songId, before), () => {});
    },
  };
  lib.setCopyLength((key, seconds) => copyLength(key, seconds, lengthDeps));
  const playDeps: SongCallDeps = {
    lib: copyLib,
    settings: () => playSettingsOf(loadSettings()),
    streamSources,
    kept: lib.keptCopy,
    fileUrl: (t) => lib.getDownloadedUrl(t.id),
    fileQuality: lib.fileQualityOf,
    youtube: (id, fresh) => youtubeResolve(id, { fresh, file: false }),
    plugin: (sourceId, id, o) => pluginStream(sourceId, id, { prefetch: o.prefetch, convert: false, transcode: o.transcode }),
    remember: (c, q) => {
      qualities.remember(c, q);
      if (c.kind === "stream" && ownTrack(c, copyLib)) lib.noteStreamQuality(c.trackId, q);
    },
    streamLevels: (c, m) => {
      qualities.rememberLevels(c.key, m);
      if (!lib.songStoreOpen() && !m.estimate && ownTrack(c, copyLib)) lib.noteStreamLevels(c.trackId, m);
    },
    streamPair: streamPairs({
      input: ffmpegInput,
      tags: tagLevels,
      measure: (url) => measureLoudness(url, undefined, undefined, { low: false }),
      keep: (c, m) => playDeps.streamLevels(c, m),
      metered: networkMetered,
      log,
    }),
    held: new UpgradeHold(),
    confirm: (songId, key) => ahead.confirm(songId, key),
    noteRev: (key, rev) => qualities.noteRev(key, rev),
    revOf: (key) => qualities.revOf(key),
    fileRev: lib.fileRev,
    fileLevels: lib.noteFileLevels,
    sourceName: (id) => plug.sourceCapabilities(id).name || id,
    downloads: (id) => {
      if (id === "youtube") return true;
      const c = plug.sourceCapabilities(id);
      return c.running && c.download;
    },
    now: Date.now,
    log,
    match: (songId, o) => {
      const before = songShape(songId);
      const work = matches.matchSong(songId, { priority: o.priority, sources: o.sources });
      void work.then(() => changedSince(songId, before));
      return Promise.race([work, new Promise<void>((ok) => setTimeout(ok, o.budgetMs).unref?.())]);
    },
    ask: (songId) => {
      const before = songShape(songId), work = matches.askOnOpen(songId);
      void work?.then(() => changedSince(songId, before));
      void sweep.ask(songId)?.then(() => changedSince(songId, before));
      return work;
    },
    asking: (songId) => matches.openAsk(songId),
    checking: (songId) => matches.openSources(songId),
    hasPrint: (key) => songs.storedPrint(key) !== undefined,
    videoLinks: (songId) => songs.videoLinks(songId),
    alignment: (from, to) => {
      const a = songs.storedPrint(from), b = songs.storedPrint(to);
      if (!a?.raw.length || !b?.raw.length) return undefined;
      return copyLead(a, b, songs.soundCandidates(a.raw, from).find((c) => c.copy === to)?.offsets ?? []);
    },
    identity,
    changed: lib.songsChanged,
    printOf,
    searchSongs: (q) => it.searchSongsSignedOut(q),
    searchVideos: (q) => it.searchVideosSignedOut(q),
    catalogues: () => plug.sourceList().filter((x) => x.roles.includes("catalogue") && x.roles.includes("stream")).map((x) => x.id),
    searchCatalogue: async (sourceId, q) => {
      const r = await plug.pluginSearch(sourceId, q);
      return Array.isArray(r?.tracks) ? r.tracks : [];
    },
    counted: (source) => matches.countRequest(source),
    heardDir: () => heard,
    length: (key, seconds) => { copyLength(key, seconds, lengthDeps); },
  };
  betterCopy = (songId) => {
    const row = playingRow;
    if (!row?.id || row.live === true) return;
    const track = (lib.trackById(row.id) ?? row) as PlayTrack;
    let song: string | undefined;
    try {
      const own = lib.trackById(row.id);
      song = own ? own.songId || `song:${own.id}` : identity.holding(row.source || "youtube", row.id);
    } catch { return; }
    if (song !== songId) return;
    const pick = topCopy(track, playDeps);
    if (!pick || pick === `${row.source || "youtube"}:${row.id}`) return;
    log(`[copy] ${row.id}: ${pick} ranks first after ${songId} was matched again`);
    notify("song/betterCopy", { trackId: row.id, pick });
  };
  lib.setPlainDownload((t) => { try { return bestDownload(t, playDeps); } catch { return undefined; } });
  lib.setDownloadCopies((t) => { try { return downloadCopies(t, playDeps); } catch { return []; } });

  void sweepHeads(heard);
  let headSeq = 0;
  const goneRun = new GoneRun();
  const heads: Pick<HeadDeps, "resolve" | "fetch" | "fetchFor" | "tmp"> = {
    resolve: async (c, o) => {
      const r = (await (c.source === "youtube" ? youtubeResolve(c.id, { file: false, low: !o?.whole })
        : pluginStream(c.source, c.id, headStreamAsk(!!o?.whole))).catch((e: unknown) => {
        const code = (e as { code?: unknown })?.code;
        throw code === st.BOT_WALL || code === st.BOT_WALL_BROWSER || code === -32050 || code === -32030
          ? new SourceDown(String((e as Error)?.message ?? e).split("\n")[0]) : e;
      })) as
        { ok?: boolean; error?: unknown; gone?: boolean; url?: unknown; mime?: unknown; quality?: Quality; duration?: unknown; headers?: unknown };
      if (c.source === "youtube" && goneRun.note(r?.gone === true)) throw new SourceDown(`most videos gone: ${String(r?.error)}`);
      if (!r || r.ok === false || typeof r.url !== "string") {
        const why = String(r?.error ?? "no stream").split("\n")[0];
        throw why === "Network error" ? new SourceDown(why) : new Error(why);
      }
      return { url: r.url, ...(typeof r.mime === "string" ? { mime: r.mime } : {}), ...(r.quality ? { quality: r.quality } : {}),
               ...(typeof r.duration === "number" ? { duration: r.duration } : {}),
               ...(r.headers && typeof r.headers === "object" ? { headers: r.headers as Record<string, string> } : {}) };
    },
    fetch: headFetch,
    fetchFor: (source) => headFetchFor((url) => plug.downloadUrlAllowed(source, url)),
    tmp: () => {
      if (!makeHeardFolder(heard)) throw new Error("the heard folder is not private");
      return join(heard, `ahead-${process.pid}-${++headSeq}.head`);
    },
  };
  const plays = (source: string) => source === "youtube" || streamSources().includes(source);
  const HELD_WAIT_MS = 15_000;
  const soundDeps: SoundLookupDeps = {
    storedPrint: (copy) => songs.storedPrint(copy), fileOf: lib.localFileOf, printOf,
    streams: (t) => (t as { live?: boolean }).live === true ? [] : rankCopies(copiesOf(t, copyLib), playDeps.settings(), playDeps.streamSources(), { kept: playDeps.kept(t.id) })
      .filter((c) => c.kind === "stream" && !c.guess && plays(c.source)),
    fetchHead: async (c, seconds, signal) => {
      let answer: Resolved | undefined;
      const h = await headResult(c, seconds, { ...heads, signal, resolve: async (x) => answer = await heads.resolve(x) });
      return "file" in h ? { file: h.file, duration: answer?.duration && answer.duration > 0 ? answer.duration : 0, ...(h.ended ? { ended: true } : {}) }
        : { why: h.why };
    },
    drop: (file) => { try { rmSync(file, { force: true }); } catch { } },
    held: async (t) => {
      if ((t.source || "youtube") !== "youtube" || (t as { live?: boolean }).live === true || !makeHeardFolder(heard)) return undefined;
      const file = join(heard, `ahead-${process.pid}-${++headSeq}.head`);
      return await copyHeldWhole(t.id, file, HELD_WAIT_MS) ? file : undefined;
    },
    keep: (copy, p) => {
      const t = lib.trackById(copy.slice(copy.indexOf(":") + 1)), was = t && copyLib.songOf(t);
      if (identity.heard(copy, p) !== "none" && t) lib.songsChanged([...new Set([was!, copyLib.songOf(t)])]);
    },
    ask: (fp) => { const sv = tagServicesOf(loadSettings()); return askAcoustid(fp, sv.acoustidKey ?? "", sv.acoustidUserKey ?? "", meta.acoustidSlot); },
    log,
  };
  heldRecording = (t) => {
    const song = identity.holding(t.source || "youtube", t.id);
    const ids = new Set(song ? identity.keysOf(song).filter((k) => k.kind === "mbid" && trustedHow(k.how)).map((k) => k.value) : []);
    return ids.size === 1 ? [...ids][0] : undefined;
  };
  lookupBySound = async (t, stored = false, signal) => {
    const s = loadSettings();
    if (!tagServicesOf(s).acoustid) return { hit: null };
    const r = await lookupSound(t, { ...soundDeps, signal, ...(stored ? { streams: () => [], fileOf: () => undefined } : {}) });
    if ("none" in r) return { hit: null };
    if ("unanswered" in r.answer) return { hit: null, error: ACOUSTID_DOWN };
    if ("refused" in r.answer) return { hit: null, error: ACOUSTID_REFUSED };
    const { hit, ids } = r.answer;
    let learned = "skipped";
    if (ids.acoustid || ids.mbid) {
      try { learned = await learnAnswer(r.copy, r.print, ids, printDeps); }
      catch (e) { log(`[identity] ${r.copy}: ${String((e as Error)?.message ?? e).split("\n")[0]}`); }
    }
    return { hit: hit && (hit.confidence ?? 0) >= meta.MIN_CONFIDENCE ? named(hit, s) : null,
             ...(learned === "owed" || learned === "unanswered" ? { error: ACOUSTID_DOWN } : {}) };
  };
  const headLog = new HeadLog({ checks: songs, now: () => Date.now(), log });
  const headLevels = async (key: string, file: string, duration: number) => {
    try {
      await keepHeadLevels(key, file, duration, { measure: measureLoudness, log,
        levels: { get: (k) => qualities.streamLevels(k), put: (k, m) => qualities.rememberLevels(k, m) } });
    } catch (e: any) { log(`[levels] ${key}: ${String(e?.message ?? e).split("\n")[0]}`); }
  };
  const ahead = new AlwaysPass({
    identity, settings: lib.identitySettings, queue: matches, checks: songs, plays, head: heads, heads: headLog, headLevels,
    printOf, busy: () => backgroundWaits() || urgentActive(), downloading: lib.downloadsRunning, metered: networkMetered,
    changed: lib.songsChanged, stop: (songId) => skips.signal(songId), now: () => Date.now(), sleep: (ms) => new Promise((ok) => setTimeout(ok, ms).unref?.()), log,
  });
  setTimeout(() => ahead.start(), BACKFILL_DELAY_MS).unref?.();
  const strain = new MachineStrain();
  const scan = new LibraryScan({
    identity, store: songs, settings: lib.identitySettings, ask: () => loadSettings().ui?.scanMerges === "ask",
    open: lib.songStoreOpen, heads: headLog, settle: () => payRecordings(printDeps),
    fileOf: lib.localFileOf, printFile: (t) => printFile(t, printDeps), queue: matches, plays,
    fetchHead: async (c, request, signal) => {
      let answer: Resolved | undefined;
      const h = await headResult(c, LISTEN_SECONDS, { ...heads, signal, request,
        resolve: async (x) => { request(); return answer = await heads.resolve(x); } });
      return "file" in h ? { file: h.file, duration: answer?.duration && answer.duration > 0 ? answer.duration : 0 } : h;
    },
    levels: {
      wanting: (t) => copiesOf(t, copyLib).filter((c) => c.kind === "stream" && plays(c.source) && wantsLevel(c)),
      fetchWhole: async (c, request, signal) => {
        let answer: Resolved | undefined;
        const h = await headResult(c, Infinity, { ...heads, signal, request,
          resolve: async (x, o) => { request(); return answer = await heads.resolve(x, o); } });
        return "file" in h ? { file: h.file, duration: answer?.duration && answer.duration > 0 ? answer.duration : 0 } : h;
      },
      measure: async (file, signal) => { const m = await measureLoudness(file, signal); return m && { loudness: m.loudness, peak: m.peak }; },
      keep: (c, levels) => playDeps.streamLevels(c, levels),
      tags: async (c, request) => {
        request();
        const r = await heads.resolve(c, { whole: true });
        const where = plug.sourceLocality(c.source);
        const local = where === "here" || (where === "maybe" && await sessionHosts.url(r.url));
        const l = r.headers ? undefined : await tagLevels(r.url);
        return { local, ...(hasPair(l) ? { levels: { loudness: l!.loudness!, peak: l!.peak! } } : {}) };
      },
      levelless: (t) => levelless(copiesOf(t, copyLib), copyLib).filter((c) => plays(c.source)),
    },
    lookup: async (key, p) => { await lookupCopy(key, p, printDeps); },
    songLookup: {
      last: (t) => lib.lastLookup(t),
      run: async (t) => {
        await whenCalm();
        const r = await lookUpSong(t.id);
        return r.found ? "found" : r.ok ? "none" : "unanswered";
      },
      pace: (on) => meta.setLibraryPace(on),
    },
    printOf, headLevels, decode: (file) => decodeHead(file), drop: (file) => { try { rmSync(file, { force: true }); } catch { } },
    busy: () => st.streamsResolving() || uiScrolling() || lib.backgroundHeld() || urgentActive() || strain.strained(),
    busyWhy: () => (st.streamsResolving() ? "song starting" : uiScrolling() ? "scrolling" : lib.backgroundHeld() ? "song starting"
      : urgentActive() ? "playing song's lookup" : strain.strained() ? "machine starved" : ""),
    downloading: lib.downloadsRunning, metered: networkMetered,
    changed: lib.songsChanged,
    progress: (s) => { notify("library/scanProgress", s as unknown as Record<string, unknown>); jobs.changed(); },
    finished: (s) => { notify("library/scanDone", s as unknown as Record<string, unknown>); jobs.changed(); },
    checking: (ids, on) => notify("library/checking", { ids, on }),
    remember: lib.noteScanRunning,
    now: () => Date.now(), sleep: (ms) => new Promise((ok) => setTimeout(ok, ms).unref?.()), log,
  });
  identity.watchSound({
    soundPrinted: (copyKey) => { scan.soundPrinted(copyKey); sweep.printed(copyKey); },
    soundShared: (copyKey, holder, holderCopy) => scan.soundShared(copyKey, holder, holderCopy),
    soundLinked: (copyKey) => scan.soundLinked(copyKey),
  });
  printAdded = addHooks({ onTracksAdded: lib.onTracksAdded, scan,
                          listed: (ids) => listTracksAdded(ids, { identity, queue: matches, log }) });
  setTimeout(() => scan.resumePairings(), BACKFILL_DELAY_MS).unref?.();
  setTimeout(() => scan.backfillLevels(), BACKFILL_DELAY_MS).unref?.();
  jobs = new Jobs({
    open: lib.songStoreOpen,
    scan: { running: () => scan.state().running, done: () => scan.state().done, total: () => scan.state().total,
            start: () => scan.start(), stop: () => scan.stop() },
    scanWasRunning: lib.scanWasRunning, noteScanRunning: lib.noteScanRunning,
    downloadsRunning: lib.downloadsRunning, downloadsLeft: () => lib.downloadsNow().active.length,
    pending: lib.downloadAllPending, notePending: lib.noteDownloadAll,
    downloadAll: (ids) => { downloadAll(ids); },
    notify: (s) => notify("jobs/state", s as unknown as Record<string, unknown>),
  });
  method("jobs/unfinished", () => jobs.unfinished());
  method("jobs/resume", ({ job }) => ({ ok: (job === "scan" || job === "downloadAll") && jobs.resume(job) }));
  method("jobs/forget", ({ job }) => { if (job === "scan" || job === "downloadAll") jobs.forget(job); return {}; });
  method("jobs/state", () => jobs.state());
  method("jobs/stop", () => { jobs.stop(); return jobs.state(); });
  method("library/scanStart", () => {
    webSource()?.refresh();
    if (imports.changed("web")) log("[import] web: pages read again");
    return { ok: lib.songStoreOpen() && scan.start(), ...scan.state() };
  });
  method("library/scanStop", () => { scan.stop(); return scan.state(); });
  method("library/retagFiles", ({ mode, ids }) => {
    const ok = lib.retagFiles(mode === "shown" ? "shown" : "original", Array.isArray(ids) ? ids.map(String) : undefined,
                              (s) => notify("library/retagProgress", s as unknown as Record<string, unknown>));
    return { ok, ...lib.retagState() };
  });
  method("library/retagStop", () => { lib.stopRetag(); return lib.retagState(); });
  method("library/retagState", () => lib.retagState());
  method("library/scanState", () => scan.state());
  const prune = () => {
    try {
      const n = lib.pruneCopies();
      if (n) log(`[identity] ${n} stored copies unused for 90 days pruned`);
      const k = lib.pruneOutsideLookups();
      if (k) log(`[lookup] ${k} songs outside the Library past the newest 3000 dropped their lookup`);
    } catch (e) { log(`[identity] prune: ${String((e as Error)?.message ?? e)}`); }
  };
  setTimeout(() => { prune(); setInterval(prune, DAY_MS).unref?.(); }, BACKFILL_DELAY_MS).unref?.();
  const trackOf = (raw: unknown) => {
    const t = songTrackOf(raw);
    if (!t) throw new RpcError(-32602, "No track");
    return t;
  };
  const strings = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  method("song/stream", (p: any) => {
    lib.holdBackground();
    const track = trackOf(p?.track);
    if (track.source === TRY_SOURCE) {
      const r = tryHost.playable(track.id);
      if (!r) throw new RpcError(-32000, "Try the stream again.");
      return p?.prefetch === true ? r : recorded(r);
    }
    return streamFor(track, {
      fresh: p?.fresh === true, exclude: strings(p?.exclude), prefetch: p?.prefetch === true, fast: p?.fast === true,
      upgrade: p?.upgrade === true,
      ...(typeof p?.pick === "string" && p.pick ? { pick: p.pick } : {}),
      ...(typeof p?.reporting === "string" && p.reporting ? { reporting: p.reporting } : {}),
      ...(Array.isArray(p?.reported) ? { reported: strings(p.reported) } : {}),
      ...(typeof p?.from === "string" && p.from ? { from: p.from } : {}),
    }, playDeps).then(async (r) => {
      streamAnswered(discord, track, r, p?.from, log);
      return p?.prefetch === true ? r : recorded(r);
    });
  });
  method("timeshift/open", async (p: any) => {
    const source = String(p?.source ?? "");
    if (!/^https?:/i.test(source)) throw new RpcError(-32602, "No station");
    const from = typeof p?.from === "number" && Number.isFinite(p.from) ? p.from : "live";
    try { return await openTimeshift(source, from); }
    catch (e: any) { throw new RpcError(-32020, String(e?.message ?? e)); }
  });
  method("timeshift/state", (p: any) => {
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
    return timeshiftState(String(p?.source ?? ""), { at: num(p?.at), second: num(p?.second), from: num(p?.from) }) ?? {};
  });
  method("timeshift/close", (p: any) => { closeTimeshift(String(p?.source ?? "")); return {}; });
  method("song/switched", (p: any) => { songSwitched(discord, trackOf(p?.track), p, log); return {}; });
  method("song/copies", (p: any) => copiesFor(trackOf(p?.track), playDeps, { ask: p?.ask === true, wait: p?.wait === true }));
  method("song/links", (p: any) => ({ links: songLinks(trackOf(p?.track), playDeps) }));
  method("song/keep", (p: any) => {
    const track = trackOf(p?.track), r = keepCopy(track, p?.copy, { lib: copyLib, setKept: lib.setKeptCopy });
    if (r.ok) lib.songsChanged([copyLib.songOf(track)]);
    return r;
  });
  method("song/loudness", (p: any) => keepLoudness(trackOf(p?.track), p ?? {}, playDeps));
  method("song/length", (p: any) => songLength(songTrackOf(p?.track), p?.copy, p?.duration, lengthDeps));
  method("song/heard", (p: any) => songHeard(songTrackOf(p?.track), p?.copy, p?.file, playDeps, p?.duration, p?.from));
  method("song/link", (p: any) => songLink(trackOf(p?.track), p?.copy, playDeps));
  method("song/separate", (p: any) => songSeparate(trackOf(p?.track), p?.copy, playDeps));
  const readLinkDeps: ReadLinkDeps = { youtubeRow: videoRow, catalogues: playDeps.catalogues, searchCatalogue: playDeps.searchCatalogue,
                                       audioLink: async (url) => {
                                         const p = await webPasted(url).catch(() => null);
                                         const r = p && "song" in p ? p.song : null;
                                         return r && { source: r.source, id: r.id, title: r.title, artists: r.artists,
                                                       duration: r.duration, pageUrl: r.pageUrl };
                                       }, log };
  method("song/addCopy", (p: any) => songAddCopy(trackOf(p?.track), p?.url, { ...playDeps, ...readLinkDeps }));
  method("song/addFile", (p: any) => {
    const [t] = importFiles([String(p?.path ?? "")]);
    return songAddFile(trackOf(p?.track), t, playDeps);
  });
  method("song/candidates", (p: any) => songCandidates(trackOf(p?.track), p?.query, playDeps));
  const stills = new StillMemo(), videoTypes = new VideoTypes();
  const VIDEO_TYPES: Record<string, VideoType> = { ATV: "atv", OMV: "omv", UGC: "ugc" };
  meta.setMusicPairStore({ get: (id) => lib.musicPair(`youtube:${id}`), put: (id, p) => lib.noteMusicPair(`youtube:${id}`, p),
                           searched: (id) => lib.pairSearched(`youtube:${id}`), markSearched: (id, at) => lib.notePairSearched(`youtube:${id}`, at),
                           putWords: (id, type, words) => lib.noteMusicWords(`youtube:${id}`, type, words),
                           worded: (id) => {
                             if (!lib.landMusicWords(id)) return;
                             const t = lib.trackById(id);
                             if (t) recheckSong(t.songId || `song:${t.id}`);
                           } });
  const youtubeVideos = youtubeVideoMatcher({ searchVideos: (q, signal) => it.searchVideosSignedOut(q, signal) });
  const findDeps = (songId: string): FindDeps => ({
    song: (t) => {
      const yt = copiesOf(t, copyLib).find((c) => c.kind === "stream" && c.source === "youtube")?.id;
      return { songId, side: identity.matchTarget(songId).side, linked: songs.videoLinks(songId).map((l) => `${l.source}:${l.id}`),
               ...(yt ? { youtube: yt } : {}) };
    },
    matchers: () => pictureMatchers({
      sources: plug.sourceList(),
      youtube: youtubeVideos, plugin: (id) => pluginVideoMatcher(id, plug.pluginMatch),
      gate: (source, ask) => matches.pictureSearch(source, ask),
    }),
    counterpart: meta.musicPair,
    stored: meta.storedPair,
    searchPair: meta.searchedPair,
    paused: sourcePaused,
    consider: async (f) => {
      const before = songShape(songId), r = identity.consider(songId, f);
      changedSince(songId, before);
      return r;
    },
    link: (l) => songs.putVideoLink(l),
    settings: () => ({ ...lib.identitySettings(), ...videoSettingsOf(loadSettings()) }),
    searched: (id) => { const at = songs.songData(id).videoSearched; return typeof at === "number" ? at : undefined; },
    markSearched: (id, at) => songs.setSongData(id, { ...songs.songData(id), videoSearched: at }),
    now: Date.now,
    log,
  });
  const pictureDeps: PictureDeps = {
    lib: { ...copyLib, videoLinks: songs.videoLinks, videoFileOf: lib.videoFileOf, isStill: (key) => stills.has(key),
           videoTypeOf: (key) => videoTypes.get(key)
             ?? (key.startsWith("youtube:") ? VIDEO_TYPES[meta.storedPair(key.slice(8))?.type ?? ""] : undefined),
           videoSources: () => plug.sourceList().filter((x) => x.roles.includes("stream") && x.video).map((x) => x.id) },
    store: songs, still: stills, types: videoTypes,
    videoType: async (id) => VIDEO_TYPES[(await meta.musicPair(id))?.type ?? ""],
    settings: () => videoSettingsOf(loadSettings()),
    alignment: playDeps.alignment,
    youtubeVideo,
    plugin: (sourceId, id, o) => pluginStream(sourceId, id, { picture: true, prefetch: o.incoming === true }),
    sound: async (key) => {
      const i = key.indexOf(":"), source = key.slice(0, i), id = key.slice(i + 1);
      if (source === "downloaded") return lib.getDownloadedUrl(id) ?? undefined;
      const r = (source === "youtube" ? await youtubeResolve(id, { file: false, low: true })
        : await pluginStream(source, id, { listen: true })) as { ok?: boolean; url?: unknown };
      return r?.ok !== false && typeof r?.url === "string" ? r.url : undefined;
    },
    listen: async (key) => {
      const i = key.indexOf(":"), source = key.slice(0, i), id = key.slice(i + 1);
      const r = (source === "youtube" ? await youtubeResolve(id, { file: false })
        : await pluginStream(source, id, { prefetch: false })) as { ok?: boolean; url?: unknown };
      return r?.ok !== false && typeof r?.url === "string" ? r.url : undefined;
    },
    fileExists: (path) => existsSync(path),
    markStill: lib.markVideoStill,
    setVideoOffset: (id, ms) => { lib.setVideoOffset(id, ms); },
    unlinkFile: (id) => { lib.clearLocalVideo(id); },
    changed: (songId) => notify("song/pictureChanged", { songId }),
    find: (t) => findVideo(t, findDeps(copyLib.songOf(t))),
    pair: (t, ask) => pairVideo(t, findDeps(copyLib.songOf(t)), ask, loadSettings().cookieSource === "browser" ? "next" : "search"),
    now: Date.now,
    log,
  };
  addVideoFile = (track, path) => {
    const r = songVideoFile(track, path, { ...pictureDeps, videoFileError: lib.videoFileError });
    if (r.ok) {
      const songId = copyLib.songOf(track), file = String(path);
      void lib.videoFileHeight(file).then((h) => { if (h) songVideoFileHeight(songId, file, h, pictureDeps); });
    }
    return r;
  };

  method("song/picture", (p: any) => {
    lib.holdBackground();
    return songPicture(trackOf(p?.track), {
      sound: String(p?.sound ?? ""), maxHeight: Number(p?.maxHeight) || 720, codecs: strings(p?.codecs),
      ...(typeof p?.pick === "string" && p.pick ? { pick: p.pick } : {}), ...(p?.incoming === true ? { incoming: true } : {}),
    }, { ...pictureDeps, offline: () => p?.offline === true });
  });
  method("song/measured", (p: any) => songMeasured(trackOf(p?.track), {
    a: String(p?.a ?? ""), b: String(p?.b ?? ""), offset: Number(p?.offset), how: p?.how === "switch" ? "switch" : "window",
    ...(p?.at !== undefined ? { at: Number(p.at) } : {}) }, pictureDeps));
  method("song/videoMap", (p: any) => songVideoMap(trackOf(p?.track), {
    link: String(p?.link ?? ""), sound: String(p?.sound ?? ""), map: p?.map, duration: Number(p?.duration) || 0,
    ...(Number.isFinite(p?.unmatchedFrom) ? { unmatchedFrom: Number(p.unmatchedFrom) } : {}),
    ...(p?.tooLong === true ? { tooLong: true } : {}) }, pictureDeps));
  method("song/pictures", (p: any) => songPicturesLearned(trackOf(p?.track), pictureDeps));
  method("song/pictureDelay", (p: any) => songPictureDelay(trackOf(p?.track), { key: p?.key, ms: p?.ms }, pictureDeps));
  method("song/pictureKeep", (p: any) => songPictureKeep(trackOf(p?.track), p?.key, pictureDeps));
  method("song/videoLink", (p: any) => songVideoLink(trackOf(p?.track), p ?? {}, pictureDeps));
  method("song/videoUnlink", (p: any) => songVideoUnlink(trackOf(p?.track), p?.key, pictureDeps));
  method("song/addVideo", (p: any) => songAddVideo(trackOf(p?.track), p?.url, { ...pictureDeps, ...readLinkDeps }));
  method("song/addVideoFile", (p: any) => addVideoFile(trackOf(p?.track), p?.path));
  method("song/videoCheck", (p: any) => songVideoCheck(trackOf(p?.track), p?.key, pictureDeps));
  method("song/videoRetry", (p: any) => songVideoRetry(trackOf(p?.track), p?.key, pictureDeps));
  method("song/videoEdit", (p: any) => songVideoEdit(trackOf(p?.track), {
    key: String(p?.key ?? ""), sound: String(p?.sound ?? ""), map: p?.map }, pictureDeps));
  const withLibraryArt = (payload: unknown): unknown => {
    const track = (payload as { track?: { id?: unknown } } | undefined)?.track;
    const t = typeof track?.id === "string" ? lib.trackById(track.id) : undefined;
    const web = t ? lib.trackArtWeb(t) : "";
    const was = (track as { albumArt?: unknown } | undefined)?.albumArt;
    return web ? { ...(payload as object), track: { ...track, thumbnail: web, albumArt: typeof was === "string" && was ? was : web } } : payload;
  };
  method("player/event", ({ type, payload }) => {
    if (type === "trackChanged") {
      lib.holdBackground();
      const id = (payload as { track?: { id?: unknown } } | undefined)?.track?.id;
      if (typeof id === "string") {
        const row = (payload as { track: lib.OutsideRow }).track;
        playingRow = row;
        const playing = songOfId(id);
        if (playing) reading.want(playing, true);
        let song: string | undefined;
        try { song = lib.trackById(id)?.songId ?? (lib.songStoreOpen() ? identity.holding(row.source || "youtube", id) : undefined); } catch { }
        lookups.skip(skips.played(id, song ? [song] : []));
        void learnPublished(id);
        lookups.play(id, row);
      }
      const track = (payload as { track?: unknown } | undefined)?.track;
      if (track && typeof track === "object") nowPlaying(track as Record<string, unknown>);
    }
    if (type !== "trackShown") plug.dispatchPlayerEvent(type, payload);
    discord.event(type, withLibraryArt(payload));
    return {};
  });

  const history: HistoryDeps = {
    store: lib.playStore(), songOfCopy: (source, id) => songs.songOfCopy(source, id), apartOf: (key) => songs.apartOf(key),
    trackById: lib.trackById, mergeOn: () => lib.identitySettings().merge !== "off",
  };
  const homeDeps = {
    flavour: () => source(),
    musicHome: () => it.fetchMusicHome(...ck()),
    musicHomeMore: (token: string) => it.fetchMusicHomeContinuation(token, ...ck()),
    feed: async () => {
      const chips = await it.fetchRecommendedChips(...ck()).catch(() => []);
      const music = chips.find((c) => c.text.toLowerCase() === "music" && c.token);
      return music ? (await it.fetchRecommendedByChip(music.token, ...ck(), 30)).tracks : await st.fetchRecommendedTracks(30);
    },
    plugin: (id: string, c?: string) => unavailableAsRpc(plug.pluginHome(id, c)),
    hideUnplayable, streams, log, resolve: resolveFor("home"),
  };
  method("home/source", async ({ source: from, continuation }) =>
    shownPage(await homeOf(String(from ?? ""), typeof continuation === "string" ? continuation : undefined, homeDeps), { kind: "home" }));
  method("home/melo", () => {
    const plays = (limit: number): PlayEntry[] => {
      const out: PlayEntry[] = [];
      let before: { at: number; id: number } | undefined;
      while (out.length < limit) {
        const page = historyPage({ before, limit: 500 }, history);
        out.push(...page.rows);
        if (!page.more || !page.rows.length) break;
        const last = page.rows[page.rows.length - 1];
        before = { at: last.at, id: last.id };
      }
      return out;
    };
    return shownPage({ shelves: meloShelves({ plays, tracks: () => lib.getLibrary().tracks }) }, { kind: "home" });
  });
  const describe = (f: { track: Record<string, unknown>; copy: string; songId: string }) => scrobbleSong(f, {
    libraryTrack: lib.trackById,
    keysOf: (songId) => { try { return identity.keysOf(songId); } catch { return []; } },
    originalOf: (songId) => { try { return lib.originalNames(songId); } catch { return {}; } },
  });
  let past: PastSender | undefined;
  const pluginOf = (source: string) => plug.pluginOfSource(source) ?? source;
  const profileOf = (target: string) => target.slice(target.indexOf("@") + 1);
  const hasAccount = (target: string) => {
    const id = pluginOf(sourceOfTarget(target));
    const schema = plug.listPlugins().find((p) => p.id === id)?.settings ?? [];
    return schema.some((f) => f.perProfile) ? accountSet(id, schema, accountSlot(id, profileOf(target))) : true;
  };
  const scrobbles = new ScrobbleQueue({
    account: (target) => accountSlot(pluginOf(sourceOfTarget(target)), profileOf(target)),
    hasAccount: (target) => hasAccount(target),
    signedOutChanged: () => notify("scrobble/changed", {}),
    store: lib.playStore(), targets: plug.scrobblerSources, known: plug.scrobblerState, call: plug.pluginScrobble,
    callMany: plug.pluginScrobbleMany, nowPlaying: plug.pluginNowPlaying, describe, takesLikes: plug.takesLikes,
    songOf: (copy, trackId) => songOfPlay(copy, lib.trackById(trackId)?.songId ?? "", { ...history, mergeOn: () => true }),
    settings: () => playsGoTo(loadSettings()), limits: plug.scrobblerLimits, now: () => Date.now(), log,
    setTimer: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return () => clearTimeout(t); },
    pastMoved: (target) => past?.moved(target), dropped: (target) => past?.stop(target),
  });
  past = new PastSender({
    store: lib.playStore(), queue: scrobbles, limits: plug.scrobblerLimits, now: () => Date.now(), log,
    progress: (target) => {
      const source = sourceOfTarget(target);
      notify("scrobble/progress", { source, sending: past?.sending(source) ?? null });
    },
  });
  nowPlaying = (track) => scrobbles.playing(track, currentIdentity().key);
  nowNamed = (trackId) => scrobbles.corrected(trackId);
  const follow = followScrobblers(scrobbles, notify);
  let resumed = false;
  plug.onArtistCredits((pairs) => {
    const links = lib.artistLinks();
    if (links) for (const [a, b] of pairs) links.link(a, b, "plugin-mbid", {}, Date.now());
  });
  plug.onScrobblersChanged(() => {
    if (!resumed) {
      resumed = true;
      try { past?.resume(); } catch (e) { log(`[scrobble] past plays not resumed: ${String((e as Error)?.message ?? e)}`); }
    }
    follow.changed();
  });
  const likes: MapDeps = {
    store: lib.playStore(), profile: () => currentIdentity().key,
    songOf: (copy, trackId) => songOfPlay(copy, lib.trackById(trackId)?.songId ?? "", { ...history, mergeOn: () => true })
      || lib.trackById(trackId)?.songId || `song:${trackId}`,
    songOfRow: (copy, stored) => songOfPlay(copy, stored, { ...history, mergeOn: () => true }),
    describe, liked: (song, on, profile) => scrobbles.liked(song, on, profile), now: () => Date.now(), log,
    moved: () => likesMoved(),
    keysOfSong: (songId) => [
      ...songs.tracksOfSong(songId).flatMap((t) => [streamKey(t), `downloaded:${t.id}`].filter((k): k is string => !!k)),
      ...songs.copiesOfSong(songId).map((c) => `${c.source}:${c.id}`),
    ],
  };
  method("likes/rate", (p: unknown) => rateSong(p, {
    ...likes,
    youtube: (videoId, rating) => it.setRating(videoId, rating, ...ck()),
    settings: () => playsGoTo(loadSettings()),
    signedIn: async () => it.hasAuthCookie(await it.resolveCookies(...ck()).catch(() => [])),
  }));
  const likesSent = new LikeBroadcast({
    map: () => likeMap(likes), notify: (ratings) => notify("likes/changed", { ratings }),
    setTimer: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return () => clearTimeout(t); },
  });
  method("likes/map", () => ({ ratings: likesSent.read() }));
  likesMoved = () => likesSent.moved();
  lib.onSongsMoved(likesMoved);
  likeHook = (videoId, rating) => recordLike({ videoId, rating, ...(rating === "INDIFFERENT" ? { was: "LIKE" } : {}) }, likes);
  const record = new PlayRecord({
    store: lib.playStore(), settings: () => playsGoTo(loadSettings()), profile: () => currentIdentity().key,
    songOfCopy: (copy, trackId) => songOfPlay(copy, lib.trackById(trackId)?.songId ?? "", { ...history, mergeOn: () => true }),
    finished: follow.finished,
    added: (row) => notify("history/added", { entry: historyEntry(row, history) }),
    now: () => Date.now(), log, privatePage: secretLink,
    onServer: (source, url) => !source || source === "youtube" ? false
      : plug.sourceStatus(source).state === "running" ? plug.onSourceServer(source, url) : undefined,
  });
  if (lib.libraryStatus().store === "json") log("[plays] the History is kept in memory until the library moves into library.db");
  startPlays(record, { method, onExit: (f) => process.on("exit", f) });
  startHistory({ ...history, removing: <T>(f: () => T): T => past ? past.removing(f) : f() }, { method, notify });
  let unsetBefore = "";
  settingsMoved = (id) => {
    for (const s of plug.sourceList()) if (s.pluginId === id) scrobbles.wake(s.id);
    const unset = plug.sourceList().filter((s) => s.unset).map((s) => s.id).join("\n");
    if (unset !== unsetBefore) notify("plugins/sourcesChanged", {});
    unsetBefore = unset;
  };
  sourcesGone = (sources) => {
    for (const t of lib.playStore().scrobbleTargets()) if (sources.includes(sourceOfTarget(t))) scrobbles.drop(t);
  };
  profileMoved = (from, to) => {
    scrobbles.profileMoved(from, to);
    if (to === null) return;
    try { past?.resume(); } catch (e) { log(`[scrobble] past plays not resumed: ${String((e as Error)?.message ?? e)}`); }
    likesMoved();
    notify("history/renamed", { from, to });
  };
  startScrobbleSettings({
    sources: plug.sourceList, store: lib.playStore(), past, log,
    signedOut: (source) => scrobbles.signedOut(targetOf(source, currentIdentity().key)),
    hasAccount,
    granted: (pluginId) => plug.listPlugins().find((p) => p.id === pluginId)?.grants.scrobbling === true,
    scrobblers: () => playsGoTo(loadSettings()).scrobblers, save: (scrobblers) => { saveSettings({ scrobblers }); },
    likes: () => playsGoTo(loadSettings()).scrobblerLikes, saveLikes: (scrobblerLikes) => { saveSettings({ scrobblerLikes }); },
    takesLikes: plug.takesLikes,
  }, { method, notify });
}
