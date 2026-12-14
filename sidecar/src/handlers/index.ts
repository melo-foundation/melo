// RPC method registry: thin adapters over the sidecar modules.
import { method, notify, RpcError, log } from "../rpc";
import { loadSettings, saveSettings, touchesCookieIdentity, autoTagEnabled, tagServicesOf } from "../settings";
import { installedBrowsers, pickBrowser } from "../browsers";
import { browserAllowed, fallbackAfterRevoke, revokedBy } from "../browser-access";
import * as it from "../innertube";
import * as st from "../streams";
import { memoryLevelChanged } from "../potoken";
import { refreshTokensAhead } from "../tokens-ahead";
import * as lib from "../library";
import type { SortKey } from "../library-db";
import * as meta from "../metadata";
import { enrichTrack, splitMusicExtras, settleReview } from "../tagging";
import * as batch from "../batch-tag";
import * as ly from "../lyrics";
import { getSegments, warmSegments } from "../sponsorblock";
import * as wt from "../watchtime";
import * as gc from "../guest-cookies";
import { detectSilence, getCachedSilence, forgetSilence } from "../silence";
import { updateNow } from "../ytdlp";
import { streamStats } from "../stream-stats";
import { stopBrowserRuns } from "../ytdlp-proc";
import { parseCodecs } from "../video-formats";
import { LOCALES, REGIONS } from "../locales";
import * as plug from "../plugins/manager";
import { pluginSettings, setPluginSetting } from "../plugins/settings-store";
import { EMPTY_GRANTS } from "../plugins/permissions";
import { createPresence } from "../discord";
import { startLibraryBackfill, fetchVideoChannel } from "../channel-backfill";
import * as cr from "../creators";
import { searchPasted, listCard, videoRow } from "../pasted-list";
import * as ct from "../creator-tabs";
import { registerSubscriptionHandlers, profileRenamed, profileDeleted, currentIdentity } from "./subscriptions";
import * as ap from "../account-playlists";
import { editAccountPlaylist } from "../account-edit";
import * as seed from "../profile-seed";


import type { CookieSource } from "../settings";



const ck = () => {
  const s = loadSettings();
  return [s.cookieSource, s.browser, s.cookieProfile] as const;
};

// Settings → Source: where search and suggestions come from, besides Home
const source = (): it.DataSource => loadSettings().homeSource === "ytmusic" ? "ytmusic" : "youtube";

let jobSeq = 0;
const jobId = (prefix: string) => `${prefix}-${++jobSeq}`;

// the channel backfill starts 20 s after launch, off the startup path
const BACKFILL_DELAY_MS = 20_000;
// Download All queues this many a tick, each with its own state notice
const DOWNLOAD_ALL_SLICE = 200;

// one queue for every profile being made from a list; progress goes to Qt as it lands
const seeds = new seed.SeedQueue({
  playback: (v, d, p) => wt.reportPlayback(v, d, "guest", "", p),
  tracked: wt.tracked,
  delayplay: (v, c, d, p) => wt.reportDelayplay(v, c, d, "guest", "", p),
  watchtime: (v, c, s, e, d, p) => wt.reportWatchtime(v, c, s, e, d, "guest", "", p),
  next: (v, p) => it.fetchNext(v, "guest", "", p),
  activeProfile: () => { const s = loadSettings(); return s.cookieSource === "guest" ? s.cookieProfile : ""; },
  progress: (p) => notify("profile/seedProgress", p as unknown as Record<string, unknown>),
});

// a long playlist stops here: 40 pages is ~4,000 tracks
const SEED_PAGES = 40;

/** The tracks a "from playlist" profile gets: the ones sent, an album's, or a playlist's every page. */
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

// Views moving now, by the scrollbar that reports them: the channel backfill waits while any moves and
// 1 s after. A view that never says it stopped counts 10 s.
const SCROLL_GRACE_MS = 1000, SCROLL_STALE_MS = 10_000;
const moving = new Map<string, number>();
let lastMove = 0;
export function uiScrolling(now = Date.now()): boolean {
  for (const [k, at] of moving) if (now - at > SCROLL_STALE_MS) moving.delete(k);
  return moving.size > 0 || now - lastMove < SCROLL_GRACE_MS;
}
export function noteScrolling(id: string, on: boolean, now = Date.now()): void {
  if (on) moving.set(id, now); else moving.delete(id);
  lastMove = now;
}

export function registerHandlers(): void {
  setTimeout(() => startLibraryBackfill(lib, () => st.streamsResolving() || uiScrolling(), () => lib.flushDelta(), log),
             BACKFILL_DELAY_MS).unref?.();
  registerSubscriptionHandlers();
  const discord = createPresence({ log: (m) => log(m) });
  discord.setEnabled(loadSettings().discordStatus === true);
  // --- YouTube data ---
  // a pasted link shows only what it names; anything else is searched as typed
  method("yt/search", async ({ query, filters }) => {
    const pasted = await searchPasted(String(query ?? ""), {
      video: videoRow, card: (link) => listCard(link, [...ck()]),
      signedIn: async () => it.hasAuthCookie(await it.resolveCookies(...ck()).catch(() => [])),
    });
    return pasted ?? it.searchFrom(source(), query, ...ck(), filters);
  });
  method("yt/searchContinuation", ({ token }) => it.searchContinuationFrom(token, ...ck()));
  method("yt/singles", ({ browseIds }) =>
    it.singlesInfo(browseIds ?? [], (id) => it.fetchMusicAlbum(id, ...ck())).then((singles) => ({ singles })));
  // a mood chip's params open that mood's home; none is the plain home
  method("yt/getHome", (p: any) => it.fetchMusicHome(...ck(), p?.params || undefined));
  method("yt/homeContinuation", ({ token }) => it.fetchMusicHomeContinuation(token, ...ck()));
  method("yt/getRecommended", async ({ count }) => {
    const [tracks, chips] = await Promise.all([
      st.fetchRecommendedTracks(count ?? 30),
      it.fetchRecommendedChips(...ck()).catch(() => []),
    ]);
    return { tracks, chips };
  });
  method("yt/getRecommendedByChip", ({ token, count }) => it.fetchRecommendedByChip(token, ...ck(), count ?? 30));
  method("yt/recommendedContinuation", ({ token }) => it.fetchRecommendedContinuation(token, ...ck()));
  // a feed item's Not interested or Don't recommend channel, or its undo; service: the feed that issued the token
  method("yt/feedback", ({ token, service }) =>
    it.sendFeedback(String(token ?? ""), service === "ytmusic" ? "ytmusic" : "youtube", ...ck()).then(() => ({ ok: true })));
  method("yt/getNext", ({ videoId }) => it.nextFrom(source(), videoId, ...ck()));
  // a YouTube Music Up next chip's list, in yt/getNext's shape
  method("yt/getChipNext", ({ videoId, playlistId, params }) =>
    it.fetchMusicChip(videoId, playlistId, params ?? "", ...ck()));
  method("yt/nextContinuation", ({ token }) => it.nextContinuationFrom(token, ...ck()));
  // the signed-in account's rating; removeLike clears a like or a dislike; a failure is the call's error
  const rate = (videoId: any, rating: it.Rating) => it.setRating(String(videoId ?? ""), rating, ...ck()).then(() => ({ ok: true }));
  method("yt/like", ({ videoId }) => rate(videoId, "LIKE"));
  method("yt/dislike", ({ videoId }) => rate(videoId, "DISLIKE"));
  method("yt/removeLike", ({ videoId }) => rate(videoId, "INDIFFERENT"));
  // the signed-in account's YouTube and YouTube Music playlists; none signed out. fresh: read again unless just read
  method("account/playlists", (p: any) => ap.accountPlaylists(currentIdentity().key, p?.fresh === true, {
    signedIn: async () => it.hasAuthCookie(await it.resolveCookies(...ck()).catch(() => [])),
    read: () => ap.fetchAccountPlaylists([...ck()]),
  }));
  // an edit to one of them, on the main identity's session; a refusal or failure is the call's error
  method("account/edit", (p: any) => editAccountPlaylist({
    action: p?.action, playlistId: p?.playlistId, videoId: p?.videoId, setVideoId: p?.setVideoId,
    title: p?.title, videoIds: Array.isArray(p?.videoIds) ? p.videoIds : undefined,
  }, {
    key: currentIdentity().key,
    signedIn: async () => it.hasAuthCookie(await it.resolveCookies(...ck()).catch(() => [])),
    session: () => st.mainSession(),
    rate: (videoId, rating) => it.setRating(videoId, rating, ...ck()),
  }));
  method("yt/getStream", async ({ videoId, fresh }) => {
    const r = await st.fetchStreamUrl(videoId, { fresh: fresh === true });
    // a library entry saved without its channel learns it from the resolve
    if (r.ok && r.channelId) lib.noteChannelId(videoId, r.channelId);
    return r;
  });
  method("yt/getVideoStream", ({ videoId, maxHeight, codecs }) =>
    st.fetchVideoStreamUrl(videoId, Number(maxHeight) || 720, parseCodecs(codecs)));
  method("lyrics/get", ({ videoId, artist, title, album, duration }) =>
    ly.getLyrics({ videoId, artist, title, album, duration,
                   allowAuto: loadSettings().lyricsAutoCaptions === true }));
  // SponsorBlock's ranges for a video, every category; [] when it has none or the lookup failed
  method("sponsorblock/segments", ({ videoId }) => getSegments(String(videoId ?? "")).then((segments) => ({ segments })));
  // looked up ahead of a play, answered at once; the lookups land in the cache
  method("sponsorblock/warm", ({ videoIds }) => ({ asked: warmSegments(videoIds) }));
  method("yt/getPlaylistTracks", ({ playlistId }) => st.fetchPlaylistTracks(playlistId));
  // a YouTube Music album page (MPRE…), whole; playlistId is the fallback
  method("yt/getAlbum", ({ browseId, playlistId }) => st.fetchAlbumTracks(browseId, playlistId ?? ""));
  // scroll pagination: cursor comes from getPlaylistTracks, "" when exhausted
  method("yt/getPlaylistMore", ({ cursor, count }) => st.moreList(cursor, count ?? 60));

  // --- Creators: any channel id, normalized; the artist page's sections; the channel's tabs ---
  const who = () => [...ck()] as [CookieSource, string, string];
  const finders = {
    byVideo: async (v: string) => { const a = await fetchVideoChannel(v); return a.kind === "found" ? a.channelId : ""; },
    byName: lib.channelIdForName,
    search: (n: string) => cr.searchArtistId(n, who()),
  };
  method("creator/resolve", (p: any) => cr.resolveCreator({ id: p?.id, name: p?.name, videoId: p?.videoId }, who(), finders));
  method("creator/sections", ({ id }) => cr.artistSections(String(id ?? ""), who()));
  method("creator/about", ({ id }) => cr.creatorAbout(String(id ?? ""), who()).then((about) => ({ about })));
  method("creator/topSongs", ({ id, limit }) => cr.topSongs(String(id ?? ""), who(), Number(limit ?? 20)).then((items) => ({ items })));
  method("creator/discography", ({ browseId, params, lang }) =>
    ct.discography(String(browseId ?? ""), String(params ?? ""), who(), String(lang ?? "")).then((releases) => ({ releases })));
  method("creator/tab", ({ id, tab }) => ct.channelTab(String(id ?? ""), tab, who()));
  method("creator/tabMore", ({ id, token }) => ct.channelTabMore(String(id ?? ""), String(token ?? ""), who()));

  // --- Radio ---
  method("radio/start", ({ playlistId, startIndex }) => st.startSongRadio(playlistId, startIndex));
  method("radio/next", () => st.nextRadioTrack());
  method("radio/nextBatch", ({ count }) => st.nextRadioBatch(count ?? 20));

  // --- Playback reporting ---
  const reports = wt.playerReports(() => loadSettings().sendPlayback !== false, ck);
  method("report/playback", ({ videoId, duration }) => reports.playback(videoId, duration));
  method("report/delayplay", ({ videoId, cpn, duration }) => reports.delayplay(videoId, cpn, duration));
  method("report/watchtime", ({ videoId, cpn, st: s, et, duration }) => reports.watchtime(videoId, cpn, s, et, duration));

  // --- Library ---
  // the whole library and its revision; deltas waiting are sent first, so none is folded in twice.
  // Given the page's sort and filter, the page's order comes with it (ids, one a line).
  method("library/get", (p: any) => {
    lib.flushDelta();
    const out: Record<string, unknown> = { ...lib.getLibrary(), rev: lib.libraryRev() };
    if (p && typeof p.sort === "string")
      out.order = lib.queryLibrary(p.sort as SortKey, !!p.asc, String(p.filter ?? ""));
    return out;
  });
  lib.onLibraryDelta((d) => notify("library/delta", d as unknown as Record<string, unknown>));
  // "migrate" while the library is still library.v2.json alone
  method("library/status", () => lib.libraryStatus());
  method("library/startOlder", () => lib.startOlderLibrary());
  method("library/migrate", () => {
    const r = lib.migrateLibrary();
    if (r.ok) notify("library/changed", {});   // everything at once: Qt reads it whole
    return r;
  });
  // the Library page's order: ids, one a line, sorted by addedAt|title|channel|duration, filtered by a substring
  method("library/query", ({ sort, asc, filter }) =>
    ({ ids: lib.queryLibrary(String(sort ?? "addedAt") as SortKey, !!asc, String(filter ?? "")) }));
  // every download's state as it changes, and all of them at once for a late reader
  lib.onDownloadState((s) => notify("download/state", s as unknown as Record<string, unknown>));
  method("library/downloads", () => lib.downloadsNow());
  method("ui/scrolling", ({ id, on }) => { noteScrolling(String(id ?? ""), !!on); return {}; });
  method("library/addTrack", ({ track: sent, download }) => {
    // a YouTube Music track's album, artists and year become its tags, not track keys
    const { track, extras } = splitMusicExtras(sent);
    const added = lib.addTrack(track, false);
    // Auto-tag new tracks in the background, so adding stays instant; only a
    // track with no tags yet, so adding one again never overwrites tags (a
    // hand edit included).
    const s = loadSettings();
    if (autoTagEnabled(s.metadataAutoEnrich) && !added.metadata) {
      enrichTrack(added, "api", s, extras)
        .then(() => {})
        .catch((e) => log("[autotag]", String(e)));
    }
    if (download) {
      const id = jobId("dl");
      // NB: library tracks key on `id` (SearchResult shape), not videoId
      lib.downloadTrack(track.id, st.downloadAttempts).then((ok) => {
        notify("job/done", { jobId: id, ok, result: { videoId: track.id, error: ok ? "" : lib.downloadError(track.id) } });
      });
      return { track: added, jobId: id };
    }
    return { track: added };
  });
  method("library/removeTrack", ({ videoId, deleteFile }) => {
    const ok = lib.removeTrack(videoId, !!deleteFile);
    return { ok };
  });
  method("library/downloadTrack", ({ videoId }) => {
    const id = jobId("dl");
    lib.downloadTrack(videoId, st.downloadAttempts).then((ok) => {
      notify("job/done", { jobId: id, ok, result: { videoId, error: ok ? "" : lib.downloadError(videoId) } });
    });
    return { jobId: id };
  });
  method("library/downloadAll", ({ trackIds }) => {
    const all = ((trackIds && trackIds.length ? trackIds : lib.getLibrary().tracks.map((t) => t.id)) as string[]);
    const needs = (vid: string) => { const t = lib.trackById(String(vid)); return !!t && !t.downloaded; };
    const count = all.filter(needs).length;
    const id = jobId("dlall");
    // queued in order, a slice a tick: the first downloads start while the rest is queued
    let i = 0;
    const slice = () => {
      for (const end = Math.min(all.length, i + DOWNLOAD_ALL_SLICE); i < end; i++) {
        const vid = String(all[i]);
        if (!needs(vid)) continue;
        lib.downloadTrack(vid, st.downloadAttempts).then((ok) => {
          notify("job/done", { jobId: id + ":" + vid, ok, result: { videoId: vid, error: ok ? "" : lib.downloadError(vid) } });
        });
      }
      if (i < all.length) setImmediate(slice);
    };
    slice();
    return { jobId: id, count };
  });
  // the picture as well as the audio; maxHeight and codecs as yt/getVideoStream takes them
  method("library/downloadVideo", ({ videoId, maxHeight, codecs }) => {
    const id = jobId("dlv");
    lib.downloadVideo(videoId, st.downloadAttempts, Number(maxHeight) || 720, parseCodecs(codecs)).then((ok) => {
      notify("job/done", { jobId: id, ok, result: { videoId, error: ok ? "" : lib.downloadError(videoId) } });
    });
    return { jobId: id };
  });
  method("library/removeAudioDownload", ({ videoId }) => {
    const ok = lib.removeAudioDownload(String(videoId ?? ""));
    if (ok) notify("library/changed", {});
    return { ok };
  });
  method("library/removeVideoDownload", ({ videoId }) => {
    const ok = lib.removeVideoDownload(String(videoId ?? ""));
    return { ok };
  });
  method("library/setLocalVideo", ({ videoId, path }) => {
    const r = lib.setLocalVideo(String(videoId ?? ""), String(path ?? ""));
    return r;
  });
  method("library/clearLocalVideo", ({ videoId }) => {
    const ok = lib.clearLocalVideo(String(videoId ?? ""));
    return { ok };
  });
  // no library/changed: a nudge must not rebuild the library's lists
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
  method("library/replaceFile", ({ videoId, path }) => {
    const r = lib.replaceFile(videoId, path);
    if (r.ok) forgetSilence(videoId);
    return r;
  });
  method("library/importFiles", ({ paths }) => {
    const tracks = lib.importLocalFiles(paths);
    // their own tags, read after the import answers; each read saves its row
    void (async () => { for (const t of tracks) await lib.readImportedTags(t.id).catch(() => false); })();
    return { tracks };
  });

  // --- Metadata ---
  method("metadata/get", ({ videoId }) => lib.getTrackMetadata(videoId) ?? null);
  method("metadata/save", ({ videoId, metadata }) => {
    const ok = lib.updateTrackMetadata(videoId, metadata);
    if (ok) lib.setTrackReview(videoId, null);   // a hand edit settles it
    return { ok };
  });
  method("metadata/lookup", async ({ artist, title, rawArtist }) => {
    // Full chain (Last.fm -> MusicBrainz -> Deezer,
    // instrumental handling, raw-artist retry, title-only fallback). No video
    // id: the editor looks up the words typed, which YouTube Music cannot.
    const s = loadSettings();
    const result = await meta.lookupMetadata(artist, title, s.lastfmApiKey || undefined, rawArtist, tagServicesOf(s));
    if (!result) return { ok: false, error: "No results found" };
    return { ok: true, result };
  });
  method("metadata/importArtFile", ({ videoId, path }) => {
    const artFile = lib.importAlbumArtFile(videoId, path);
    return artFile ? { ok: true, artFile } : { ok: false };
  });
  method("metadata/suggest", ({ title, channel }) => meta.suggestMetadata(title, channel));
  method("metadata/cacheAlbumArt", ({ videoId, artUrl }) => lib.cacheAlbumArt(videoId, artUrl).then((path) => ({ path })));
  // Tags every track not edited by hand and not already tagged by a lookup
  // from the same inputs, in the background. "heuristic" = local cleanup only,
  // "api+heuristic" = the YouTube Music/Last.fm/MusicBrainz/Deezer chain with
  // the heuristic as fallback.
  method("metadata/batchEnrich", ({ mode }) => {
    const started = batch.startBatch(String(mode || "api+heuristic"), loadSettings(), notify);
    return { started, ...batch.batchState() };
  });
  method("metadata/batchState", () => batch.batchState());
  // answers held under the confidence bar: each track's tags now and the one held
  method("metadata/reviewList", () => lib.reviewList().map((t) => ({
    id: t.id, title: t.metadata?.cleanTitle || t.title, artist: t.metadata?.artist || t.channel,
    album: t.metadata?.album || "", year: t.metadata?.year || 0, suggested: t.review!.result,
  })));
  method("metadata/review", async ({ videoId, accept }) => {
    const track = lib.getTrackMetadata(videoId);
    // the row's save sends its delta
    const ok = !!track && await settleReview(track, accept === true, loadSettings());
    return { ok };
  });
  method("metadata/batchStop", () => { batch.stopBatch(); return batch.batchState(); });

  // --- Cookies ---
  // Whether the session is signed in, asked of whatever identity is current,
  // so an empty home can say which of its several causes this one is.
  method("cookies/status", async (p: any) => {
    // the current identity unless the caller names another: the account menu
    // asks about every installed browser, not only the one in use
    const [cs, cb, cp] = ck();
    const source = p?.source ?? cs, browser = p?.browser ?? cb, profile = p?.profile ?? cp;
    // asked fresh when a menu opens: the browser's login may have changed
    // since it was read
    if (p?.fresh && source === "browser") it.forgetBrowser(browser);
    if (source === "guest") gc.checkProfileName(profile);
    let cookies: Awaited<ReturnType<typeof it.resolveCookies>> = [];
    try { cookies = await it.resolveCookies(source, browser, profile); } catch { /* none is an answer */ }
    // the keyring gave no key: one state, not "signed out", until picked again
    const unread = source === "browser" && it.browserUnread(browser);
    const allowed = source !== "browser" || browserAllowed(browser);
    const hasCookie = it.hasAuthCookie(cookies);
    let account: Awaited<ReturnType<typeof it.fetchAccountInfo>> = null;
    let answered = false;
    if (hasCookie) {
      try { account = await it.fetchAccountInfo(source, browser, profile); answered = true; }
      catch { /* YouTube not reached: the cookie decides */ }
    }
    const signedIn = it.signedInFrom(hasCookie, { answered, account });
    return {
      signedIn, account: signedIn ? account : null, unread, allowed,
      // what a request to youtube.com actually carries
      cookieCount: it.cookiesForHost(cookies, "www.youtube.com").length,
      source, browser, profile,
    };
  });
  method("cookies/browsers", () => ({ browsers: installedBrowsers() }));
  // which installed browser melo may read is signed in to YouTube, read fresh:
  // asked when "Use browser account" is pressed
  method("cookies/pickBrowser", async () => {
    const installed = installedBrowsers();
    const logins = await Promise.all(installed.filter(browserAllowed).map(async (browser) => {
      it.forgetBrowser(browser);
      it.retryBrowser(browser);   // pressed by the user: a denied keyring is asked again
      try { return { browser, signedIn: it.hasAuthCookie(await it.resolveCookies("browser", browser, "")) }; }
      catch { return { browser, signedIn: null }; }
    }));
    const picked = pickBrowser(logins, loadSettings().browser);
    log(`[cookies] pickBrowser ${logins.map((l) => `${l.browser}=${l.signedIn}`).join(" ") || "none installed"} -> ${picked.pick ?? picked.choose?.join("|")}`);
    return { browsers: logins, installed, ...picked };
  });
  method("cookies/profiles", () => ({ profiles: gc.listProfiles() }));
  method("cookies/import", ({ browser, profile }) => gc.importBrowserCookies(browser, gc.checkProfileName(profile)).then((count) => ({ count })));
  // the feed and stream sessions carry the old visitor id; drop them with the cookies
  method("cookies/resetGuest", async ({ profile }) => {
    await gc.resetGuestSession(gc.checkProfileName(profile));
    it.clearCookieCache();
    st.resetSession();
  });
  method("cookies/create", ({ name }) => gc.createProfile(gc.checkProfileName(name)));
  method("cookies/delete", ({ name }) => { const n = gc.checkProfileName(name); seeds.drop(n); gc.deleteProfile(n); profileDeleted(n); });
  method("cookies/rename", ({ oldName, newName }) => {
    const o = gc.checkProfileName(oldName), n = gc.checkProfileName(newName);
    gc.renameProfile(o, n); profileRenamed(o, n); seeds.renamed(o, n);
  });

  // --- Create profile from playlist: a new guest profile with the list as its history ---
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

  // --- Audio analysis ---
  method("audio/detectSilence", ({ source, duration, thresholdDb, scanStart, scanEnd, videoId }) => {
    if (videoId) {
      const cached = getCachedSilence(videoId);
      if (cached) return cached;
    }
    return detectSilence(source, duration, thresholdDb ?? -40, scanStart ?? 15, scanEnd ?? 15, videoId);
  });

  // --- Settings ---
  method("settings/get", () => loadSettings());
  // the picker reads the list from here so it can never offer a code that
  // localePref() would reject
  method("settings/locales", () => ({ locales: LOCALES, regions: REGIONS() }));
  // a channel picked, at the nightly prompt or in Settings: pull it now; either answers the prompt
  method("ytdlp/setChannel", async ({ channel }) => {
    saveSettings({ ytdlpChannel: channel === "nightly" ? "nightly" : "stable", ytdlpNightlyAsked: true });
    const ok = await updateNow(channel === "nightly" ? "nightly" : "stable");
    if (ok) st.forgetWalls();   // the new yt-dlp may get past them
    return { ok };
  });
  // the user said no to nightly: never offered again
  method("streams/stats", () => streamStats());
  method("ytdlp/declineNightly", () => { saveSettings({ ytdlpNightlyAsked: true }); return { ok: true }; });
  method("settings/set", ({ patch, removeUi }) => {
    if (patch && patch.cookieProfile !== undefined) patch.cookieProfile = gc.checkProfileName(patch.cookieProfile);
    if (patch && patch.browserAccess !== undefined) {
      const m = patch.browserAccess && typeof patch.browserAccess === "object" ? patch.browserAccess : {};
      patch.browserAccess = Object.fromEntries(Object.entries(m).map(([k, v]) => [k.toLowerCase(), v === true]));
    }
    const before = loadSettings().browserAccess;
    const scriptBefore = loadSettings().ui?.nameScript;
    let saved = saveSettings(patch, Array.isArray(removeUi) ? removeUi : []);
    // a browser turned off: nothing read from it stays, and an identity on it goes to Guest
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
    // Every identity switch passes through here — the title bar's account menu
    // and the settings window's profile picker alike — so the caches are
    // dropped once, here, rather than at each call site that could forget.
    if (touchesCookieIdentity(patch ?? {}) && !revoked.length) {
      it.clearCookieCache();
      notify("subs/changed", {});   // another identity, another list
    }
    if (patch && "discordStatus" in patch) discord.setEnabled(saved.discordStatus === true);
    if (patch?.ui && "memory" in patch.ui) { memoryLevelChanged(); refreshTokensAhead(); }
    // names in the original script or the app's language: every tagged track follows, as one delta
    if (saved.ui?.nameScript !== scriptBefore) lib.applyNameScript(saved.ui?.nameScript === "app" ? "app" : "original");
    return saved;
  });

  // ---- plugins ----
  method("plugins/list", () => ({ plugins: plug.listPlugins() }));
  method("plugins/setEnabled", ({ id, on }) => {
    const s = loadSettings();
    const plugins = plug.setPluginEnabled(id, on);
    const listed = plugins.find((p) => p.id === id);
    const enabled = { ...(s.plugins?.enabled ?? {}), [id]: on };
    saveSettings({ plugins: { ...(s.plugins ?? { enabled: {} }), enabled,
      grants: listed
        ? { ...(s.plugins?.grants ?? {}), [id]: listed.grants }
        : (s.plugins?.grants ?? {}) } });
    return { plugins };
  });
  method("plugins/setGrants", ({ id, grants }) => {
    const s = loadSettings();
    // persist the sanitized grants from the manager, not the raw patch
    const plugins = plug.setPluginGrants(id, grants);
    const listed = plugins.find((p) => p.id === id);
    saveSettings({ plugins: { ...(s.plugins ?? { enabled: {} }),
      grants: { ...(s.plugins?.grants ?? {}), [id]: listed?.grants ?? EMPTY_GRANTS } } });
    return { plugins };
  });
  method("plugins/rescan", () => ({ plugins: plug.rescanPlugins() }));
  method("plugins/sources", () => ({ sources: plug.sourceList() }));
  // The schema comes from the loaded manifest, never from the caller — an
  // unknown plugin id gets an empty value bag rather than free-form storage.
  method("plugins/getSettings", ({ id }) => {
    const p = plug.listPlugins().find((x) => x.id === id);
    return { values: p ? pluginSettings(id, p.settings) : {} };
  });
  // Options for a `file` field. The folder and the extension filter come from
  // the manifest; the caller only names which field it is asking about.
  method("plugins/settingFiles", ({ id, key }) => ({ files: plug.pluginSettingFiles(id, key) }));
  method("plugins/setSetting", ({ id, key, value }) => {
    const p = plug.listPlugins().find((x) => x.id === id);
    if (!p) return { values: {} };
    const values = setPluginSetting(id, p.settings, key, value);
    plug.pushPluginSettings(id);
    return { values };
  });
  method("plugin/search", ({ sourceId, query, continuation }) => plug.pluginSearch(sourceId, query, continuation));
  // wrap in the { ok, ... } envelope onStreamResolved expects (parity with
  // yt/getStream); a plugin failure rejects and surfaces via RpcCall::failed
  method("plugin/resolveStream", async ({ sourceId, trackId }) =>
    ({ ok: true, ...(await plug.pluginResolveStream(sourceId, trackId)) }));
  method("player/event", ({ type, payload }) => {
    plug.dispatchPlayerEvent(type, payload);
    discord.event(type, payload);
    return {};
  });
}
