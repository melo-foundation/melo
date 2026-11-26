

// Re-export pure heuristic functions
export { suggestMetadata, stripTags, cleanChannelAsArtist, splitTitle, parseTopicChannel, cleanForQuery, chooseNames } from "./metadata-heuristic";
export type { TrackMetadata, NameSet, NameScript } from "./metadata-heuristic";

import type { TrackMetadata, NameSet } from "./metadata-heuristic";
import { cleanForQuery, stripTags, cleanChannelAsArtist } from "./metadata-heuristic";
import { fetchMusicWatchInfo, fetchMusicSearch, knownMusicInfo, isMusicArt, musicArtAt,
         type MusicWatchInfo, type SearchResult } from "./innertube";
import { loadSettings, localePref } from "./settings";
import { AsyncLocalStorage } from "node:async_hooks";
import { lookupAcoustid, acoustidKey, ACOUSTID_GAP_MS } from "./acoustid";
import { getEnv } from "./env";
import { matchScore, baseTitle, credits, normText, isRendition, isLive, isLiveTake, renditionAgrees, lengthAgrees,
         lengthScore, pickRelease, releaseClass, leadsRelease, MIN_CONFIDENCE } from "./tag-match";

export { MIN_CONFIDENCE } from "./tag-match";

/** What the video itself says: its YouTube title, channel and length in seconds. */
// file: the audio on disk, read when AcoustID asks for it; a download's file is renamed when its tags are written
export interface TrackFacts { title: string; channel: string; duration?: number; file?: string | (() => string | undefined) }

// --- API lookups ---

// The rate gate is a promise chain shared by the APIs. Each caller
// queues behind the previous one's slot, so the wait is cumulative and two
// overlapping lookups cannot read the same "now" and fire together.
// MusicBrainz's rule is 1 req/s and it blocks clients that break it.
let apiGate: Promise<void> = Promise.resolve();

// MusicBrainz rejects anonymous clients with 403 ("the application you are
// using has not identified itself"), and the others
// are happier with a real one too.
function userAgent(): string {
  let version = "0";
  try { version = getEnv().appVersion || version; } catch { /* not initialised: tests */ }
  return `melo/${version} ( https://github.com/melo-foundation/melo )`;
}

function rateSlot(minInterval: number): Promise<void> {
  // Claim the next slot before awaiting anything, so a second caller entering
  // while we are still waiting chains onto us rather than onto the same past.
  const mine = apiGate.then(() => new Promise<void>((r) => setTimeout(r, minInterval)));
  apiGate = mine.catch(() => {});   // a rejected slot must not wedge the chain
  return mine;
}

// Lookups that failed for a reason that may pass (a refusal, a 5xx, no network):
// a tagging run that saw one is not recorded as asked, so the next run asks again
let failures = 0;
export function lookupFailures(): number { return failures; }
function failed(): void { failures++; }

async function rateLimitedFetch(url: string, minInterval: number): Promise<Response> {
  await rateSlot(minInterval);
  try {
    const res = await fetch(url, { headers: { "User-Agent": userAgent() } });
    if (res.status >= 500 || res.status === 429) failed();
    return res;
  } catch (e) { failed(); throw e; }
}

/** @internal test seam for the serialisation above. */
export const __rateLimitedFetchForTest = rateLimitedFetch;

// A title made only of block art, invisible format characters or punctuation
// normalises to nothing. Every containment check below would then pass
// vacuously ("" is a substring of every string) and accept the first result of
// a nonsense query. Nothing identifiable, no lookup.
export function searchableTitle(title: string): string {
  return (title || "")
    .toLowerCase()
    .replace(/[^\w\s\u3000-\u9FFF\uFF00-\uFFEF]/g, "")
    .trim();
}

/**
 * Is this result the same recording, or a different rendition of it? A search
 * API answers "いますぐ輪廻" with "いますぐ輪廻 / Retry Now (8-Bit Cover)" and the
 * query is a substring of it, so containment alone lets covers through.
 */
export function sameRecording(title: string, resultTitle: string): boolean {
  const q = searchableTitle(title);
  const r = searchableTitle(resultTitle);
  if (!q || !r) return false;
  if (!q.includes(r) && !r.includes(q)) return false;
  const shorter = Math.min(q.length, r.length);
  const longer = Math.max(q.length, r.length);
  if (shorter / longer < 0.6) return false;
  const RENDITION = /\b(8[- ]?bit|chiptune|cover|remix|karaoke|instrumental|acoustic|live|nightcore|sped ?up|slowed)\b/i;
  return !(RENDITION.test(resultTitle) && !RENDITION.test(title));
}

/** What a lookup was asked: the cleaned artist and title, the video's length, and the title that says whether it is a live take, remix or edit. */
export interface Ask { artist: string; title: string; duration?: number; renditionOf: string }

function askOf(artist: string, title: string, duration?: number, renditionOf?: string): Ask {
  const q = cleanForQuery(artist, title);
  return { artist: q.artist, title: q.title, duration, renditionOf: renditionOf || title };
}

function scoreLine(m: TrackMetadata): string {
  return `"${m.artist}" - "${m.cleanTitle}"${m.album ? ` [${m.album}]` : ""}${m.year ? ` (${m.year})` : ""}, score ${m.confidence}`;
}

/** Last.fm: track.getCorrection + track.getInfo */
export async function lookupLastfm(artist: string, title: string, apiKey: string, duration?: number, renditionOf?: string): Promise<TrackMetadata | null> {
  if (!apiKey) return null;
  const ask = askOf(artist, title, duration, renditionOf);
  console.log(`[metadata] Last.fm lookup: "${ask.artist}" - "${ask.title}"`);
  try {
    // Try correction first
    const corrUrl = `https://ws.audioscrobbler.com/2.0/?method=track.getcorrection&artist=${encodeURIComponent(ask.artist)}&track=${encodeURIComponent(ask.title)}&api_key=${encodeURIComponent(apiKey)}&format=json`;
    const corrRes = await rateLimitedFetch(corrUrl, 200);
    let correctedArtist = ask.artist;
    let correctedTitle = ask.title;
    const corrData = await corrRes.json();
    if (corrRes.ok) {
      const corr = corrData?.corrections?.correction?.track;
      if (corr) {
        correctedArtist = corr.artist?.name || ask.artist;
        correctedTitle = corr.name || ask.title;
        if (correctedArtist !== ask.artist || correctedTitle !== ask.title) {
          console.log(`[metadata] Last.fm corrected: "${correctedArtist}" - "${correctedTitle}"`);
        }
      }
    }

    // Get full track info
    const infoUrl = `https://ws.audioscrobbler.com/2.0/?method=track.getinfo&artist=${encodeURIComponent(correctedArtist)}&track=${encodeURIComponent(correctedTitle)}&api_key=${encodeURIComponent(apiKey)}&autocorrect=1&format=json`;
    const infoRes = await rateLimitedFetch(infoUrl, 200);
    const infoData = await infoRes.json();
    if (!infoRes.ok) {
      console.log(`[metadata] Last.fm info request failed: HTTP ${infoRes.status}`);
      return null;
    }
    const trackInfo = infoData?.track;
    if (!trackInfo) {
      console.log("[metadata] Last.fm: no track info returned");
      return null;
    }

    const result: TrackMetadata = {
      artist: trackInfo.artist?.name || correctedArtist,
      cleanTitle: trackInfo.name || correctedTitle,
      source: "lastfm",
    };

    // Album info
    if (trackInfo.album) {
      result.album = trackInfo.album.title;
      // Get album art
      const images = trackInfo.album.image;
      if (Array.isArray(images)) {
        const large = images.find((img: any) => img.size === "extralarge") || images[images.length - 1];
        if (large?.["#text"]) result.albumArt = large["#text"];
      }
    }

    // Genre/tags
    const tags = trackInfo.toptags?.tag;
    if (Array.isArray(tags) && tags.length > 0) {
      result.genre = tags[0].name;
    }

    const found = { title: result.cleanTitle!, artist: result.artist!,
                    duration: Number(trackInfo.duration) > 0 ? Number(trackInfo.duration) / 1000 : undefined };
    result.confidence = matchScore(ask, found, ask.renditionOf);
    console.log(`[metadata] Last.fm hit: ${scoreLine(result)}${result.genre ? ` (${result.genre})` : ""}`);
    return result;
  } catch (err) {
    failed();
    console.error("[metadata] Last.fm lookup error:", err);
    return null;
  }
}

// --- MusicBrainz ---

const mbEscape = (s: string) => s.replace(/(["\\])/g, "\\$1");
// a live, demo or DJ-mix recording says so in its disambiguation, not its title
const MB_NOT_STUDIO = /\b(live|remix|demo|karaoke|instrumental|mix|acoustic|rehearsal)\b/i;
const mbCredit = (rec: any): string =>
  (rec?.["artist-credit"] || []).map((a: any) => (a.name || "") + (a.joinphrase || "")).join("").trim();

/** A recording search: up to 25 recordings, each with every release it is on. */
async function mbRecordings(title: string, artist: string): Promise<any[] | null> {
  const query = `recording:"${mbEscape(title)}" AND artist:"${mbEscape(artist)}"`;
  const url = `https://musicbrainz.org/ws/2/recording?query=${encodeURIComponent(query)}&limit=25&fmt=json`;
  const res = await rateLimitedFetch(url, 1100);
  if (!res.ok) {
    console.log(`[metadata] MusicBrainz request failed: HTTP ${res.status}`);
    return null;
  }
  const data = await res.json();
  const recordings = Array.isArray(data?.recordings) ? data.recordings : [];
  console.log(`[metadata] MusicBrainz: ${recordings.length} recordings`);
  return recordings;
}

/**
 * The recording and release to tag with, among every recording returned: same
 * title, artist and length, not a live/remix/demo take, on an official studio
 * album or single (never a compilation, live album, DJ mix or bootleg); then
 * the album before the single, the better match, the earliest date.
 */
export function pickMbRecording(recordings: any[], ask: Ask): TrackMetadata | null {
  let best: { key: string; score: number; rec: any; rel: any } | null = null;
  for (const rec of recordings || []) {
    if (!(rec?.score >= 80)) continue;
    if (MB_NOT_STUDIO.test(rec.disambiguation || "") && !isRendition(ask.renditionOf)) continue;
    const lengthS = rec.length > 0 ? rec.length / 1000 : undefined;
    const score = matchScore(ask, { title: rec.title || "", artist: mbCredit(rec), duration: lengthS }, ask.renditionOf);
    if (!score) continue;
    // the lead artist's own release before a guest's
    const lead = rec["artist-credit"]?.[0]?.name || ask.artist;
    const rel = pickRelease(rec.releases || [], lead);
    if (!rel) continue;
    const key = `${leadsRelease(rel, lead) ? 0 : 1}${releaseClass(rel)}${(1 - score).toFixed(3)}${rel.date || "9999"}`;
    if (!best || key < best.key) best = { key, score, rec, rel };
  }
  if (!best) return null;
  const { rec, rel, score } = best;
  const result: TrackMetadata = {
    artist: mbCredit(rec) || ask.artist,
    cleanTitle: rec.title || ask.title,
    album: rel.title,
    source: "musicbrainz",
    confidence: score,
  };
  const year = parseInt(String(rec["first-release-date"] || rel.date || "").slice(0, 4));
  if (!isNaN(year)) result.year = year;
  const rg = rel["release-group"]?.id;
  if (rg) result.albumArt = `https://coverartarchive.org/release-group/${rg}/front-500`;
  else if (rel.id) result.albumArt = `https://coverartarchive.org/release/${rel.id}/front-500`;
  if (Array.isArray(rec.tags) && rec.tags.length > 0) {
    const tags = [...rec.tags].sort((a: any, b: any) => (b.count || 0) - (a.count || 0));
    result.genre = tags[0].name;
  }
  return result;
}

/** Resolve an artist name via MusicBrainz alias search */
async function mbResolveArtist(artist: string): Promise<string | null> {
  console.log(`[metadata] MusicBrainz artist alias lookup: "${artist}"`);
  const url = `https://musicbrainz.org/ws/2/artist?query=${encodeURIComponent(`alias:"${mbEscape(artist)}"`)}&limit=1&fmt=json`;
  const res = await rateLimitedFetch(url, 1100);
  if (!res.ok) return null;
  const data = await res.json();
  if (!data?.artists?.length) return null;
  const match = data.artists[0];
  if (match.score < 80 || match.name === artist) return null;
  console.log(`[metadata] MusicBrainz resolved artist alias: "${artist}" → "${match.name}"`);
  return match.name;
}

/** MusicBrainz: recording search with artist alias fallback */
export async function lookupMusicBrainz(artist: string, title: string, duration?: number, renditionOf?: string): Promise<TrackMetadata | null> {
  const ask = askOf(artist, title, duration, renditionOf);
  console.log(`[metadata] MusicBrainz lookup: "${ask.artist}" - "${ask.title}"`);
  try {
    const recs = await mbRecordings(ask.title, ask.artist);
    let hit = recs ? pickMbRecording(recs, ask) : null;
    if (!hit) {
      const resolved = await mbResolveArtist(ask.artist);
      if (resolved) {
        const again = await mbRecordings(ask.title, resolved);
        if (again) hit = pickMbRecording(again, { ...ask, artist: resolved });
      }
    }
    if (hit) console.log(`[metadata] MusicBrainz hit: ${scoreLine(hit)}`);
    else console.log("[metadata] MusicBrainz: no matching recording on an official release");
    return hit;
  } catch (err) {
    failed();
    console.error("[metadata] MusicBrainz lookup error:", err);
    return null;
  }
}

// --- Deezer ---

async function deezerSearch(q: string): Promise<any[] | null> {
  const url = `https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=5`;
  const res = await rateLimitedFetch(url, 150);
  if (!res.ok) {
    console.log(`[metadata] Deezer request failed: HTTP ${res.status}`);
    return null;
  }
  const data = await res.json();
  return Array.isArray(data?.data) ? data.data : [];
}

/** The best-scoring Deezer track for any of the artists asked about. */
function pickDeezer(tracks: any[], ask: Ask, artists: string[]): TrackMetadata | null {
  let best: TrackMetadata | null = null;
  for (const t of tracks) {
    const found = { title: t.title || "", artist: t.artist?.name || "", duration: Number(t.duration) || undefined };
    const score = Math.max(0, ...artists.map((a) => matchScore({ ...ask, artist: a }, found, ask.renditionOf)));
    if (!score || (best && best.confidence! >= score)) continue;
    best = { artist: found.artist, cleanTitle: found.title, source: "deezer", confidence: score };
    if (t.album) {
      best.album = t.album.title;
      const art = t.album.cover_xl || t.album.cover_big;
      if (art) best.albumArt = art;
    }
  }
  return best;
}

/**
 * Deezer: free-text search for artist and title, the result checked here.
 * Its artist:"…" filter answers nothing (0 of 123, 2026-11-17).
 */
export async function lookupDeezer(artist: string, title: string, duration?: number, renditionOf?: string): Promise<TrackMetadata | null> {
  const ask = askOf(artist, title, duration, renditionOf);
  console.log(`[metadata] Deezer lookup: "${ask.artist}" - "${ask.title}"`);
  try {
    const tracks = await deezerSearch(`${ask.artist} ${ask.title}`);
    const hit = tracks ? pickDeezer(tracks, ask, [ask.artist]) : null;
    if (hit) console.log(`[metadata] Deezer hit: ${scoreLine(hit)}`);
    else console.log("[metadata] Deezer: no matching track");
    return hit;
  } catch (err) {
    failed();
    console.error("[metadata] Deezer lookup error:", err);
    return null;
  }
}

/** Deezer: track:"…" search, kept only when the result's artist is one of those asked about */
export async function lookupDeezerTitleOnly(title: string, artists: string[], duration?: number, renditionOf?: string): Promise<TrackMetadata | null> {
  const ask = askOf(artists[0] || "", title, duration, renditionOf);
  console.log(`[metadata] Deezer title-only lookup: "${ask.title}"`);
  try {
    const names = artists.map((a) => cleanForQuery(a, title).artist).filter(Boolean);
    if (!names.length) return null;
    const tracks = await deezerSearch(`track:"${ask.title}"`);
    const hit = tracks ? pickDeezer(tracks, ask, names) : null;
    if (hit) console.log(`[metadata] Deezer title-only hit: ${scoreLine(hit)}`);
    else console.log("[metadata] Deezer title-only: no matching track");
    return hit;
  } catch (err) {
    failed();
    console.error("[metadata] Deezer title-only error:", err);
    return null;
  }
}

// --- YouTube Music, by video id ---

// A library-wide run asks YouTube Music about 200 times an hour; one added track asks at once
const LIBRARY_YTM_GAP_MS = 18000;
let libraryGap = 0;
let ytmGate: Promise<void> = Promise.resolve();
let ytmLast = 0;

/** On for a library-wide run: YouTube Music requests go LIBRARY_YTM_GAP_MS apart. */
export function setLibraryPace(on: boolean): void { libraryGap = on ? LIBRARY_YTM_GAP_MS : 0; }
/** @internal test seam for the library pace. */
export function __setLibraryPaceForTest(ms: number): void { libraryGap = ms; }

/** A YouTube Music request's turn: the shared gate, then the library pace when a library run is on. */
async function ytmSlot(minInterval: number): Promise<void> {
  await rateSlot(minInterval);
  const mine = ytmGate.then(async () => {
    const wait = ytmLast + libraryGap - Date.now();
    if (libraryGap && wait > 0) await new Promise<void>((r) => setTimeout(r, wait));
    ytmLast = Date.now();
  });
  ytmGate = mine.catch(() => {});
  await mine;
}

const MUSIC_ART_PX = 1000;   // Deezer's cover_xl size
// The song search and the matched song's /next, at the guest pace the research held for 397 requests with no refusal
const YTM_SEARCH_GAP_MS = 1200;

/** YouTube Music's word on a track, as tags; null without an album. */
export function musicMetadata(info: { title: string; artist: string; album?: string; year?: number; cover?: string } | null | undefined): TrackMetadata | null {
  if (!info?.album) return null;
  const r: TrackMetadata = { album: info.album, source: "ytmusic" };
  if (info.artist) r.artist = info.artist;
  if (info.title) r.cleanTitle = info.title;
  if (info.year) r.year = info.year;
  if (info.cover && isMusicArt(info.cover)) r.albumArt = musicArtAt(info.cover, MUSIC_ART_PX);
  return r;
}

/** An official video takes the album and cover of the audio track YouTube Music pairs it with; an upload has none. */
export function watchMetadata(info: MusicWatchInfo | null): TrackMetadata | null {
  if (!info || info.type === "UGC") return null;
  return musicMetadata(info.type === "OMV" && info.counterpart?.album ? info.counterpart : info);
}

let watchInfoFor = (videoId: string, hl?: string): Promise<MusicWatchInfo | null> => {
  const s = loadSettings();
  return fetchMusicWatchInfo(videoId, s.cookieSource, s.browser, s.cookieProfile, hl);
};
/** @internal test seam for the YouTube Music request. */
export function __setWatchInfoForTest(fn: (videoId: string, hl?: string) => Promise<MusicWatchInfo | null>): void {
  watchInfoFor = fn;
}

let appLanguage = (): string => localePref().hl;
/** @internal test seam for the app's language. */
export function __setAppLanguageForTest(fn: () => string): void { appLanguage = fn; }

// A script names its language well enough for YouTube Music's hl; kana before Han
const SCRIPTS: [RegExp, string][] = [
  [/[\u3040-\u30ff\u31f0-\u31ff]/, "ja"], [/[\uac00-\ud7af\u1100-\u11ff]/, "ko"], [/[\u4e00-\u9fff]/, "zh-TW"],
  [/[\u0400-\u04ff]/, "ru"], [/[\u0600-\u06ff]/, "ar"], [/[\u0590-\u05ff]/, "iw"], [/[\u0370-\u03ff]/, "el"],
  [/[\u0e00-\u0e7f]/, "th"], [/[\u0900-\u097f]/, "hi"],
];

/** The language a song's own script points at, from the video and the names YouTube Music gave; undefined for Latin. */
export function scriptLanguage(text: string): string | undefined {
  for (const [re, hl] of SCRIPTS) if (re.test(text || "")) return hl;
  return undefined;
}

const sameLanguage = (a: string, b: string) => a.split("-")[0] === b.split("-")[0];
const nameSet = (m: TrackMetadata): NameSet => ({ artist: m.artist, cleanTitle: m.cleanTitle, album: m.album });

/**
 * Both names for a YouTube Music answer: the app language's, as asked, and the
 * original script's, from one more /next in the language the song's script
 * points at. Latin songs, or songs already in the app's language, ask nothing.
 */
export async function withOriginalNames(hit: TrackMetadata, songId: string, facts?: TrackFacts): Promise<TrackMetadata> {
  const app = appLanguage();
  const lang = scriptLanguage(`${facts?.title ?? ""} ${facts?.channel ?? ""} ${hit.artist ?? ""} ${hit.cleanTitle ?? ""}`);
  if (!lang || sameLanguage(lang, app) || !songId) return hit;
  try {
    await ytmSlot(300);
    const orig = watchMetadata(await watchInfoFor(songId, lang));
    if (!orig) return hit;
    console.log(`[metadata] YouTube Music names (${lang}): "${orig.artist}" - "${orig.cleanTitle}" [${orig.album}]`);
    return { ...hit, names: { original: nameSet(orig), app: nameSet(hit) } };
  } catch (err) {
    failed();
    console.error("[metadata] YouTube Music names error:", err);
    return hit;
  }
}

let songSearchFor = async (query: string): Promise<SearchResult[]> => {
  const s = loadSettings();
  return (await fetchMusicSearch(query, s.cookieSource, s.browser, s.cookieProfile, { type: "song" })).results;
};
/** @internal test seam for the YouTube Music song search. */
export function __setSongSearchForTest(fn: (query: string) => Promise<SearchResult[]>): void {
  songSearchFor = fn;
}

// An official video's own YouTube Music title, less what marks it as the video
const VIDEO_MARKS = /\s*[([][^)\]]*(official|video|audio|remaster|4k|hd|m\/v|mv)[^)\]]*[)\]]/gi;

/** The song search for an official video: its YouTube Music artist and title. */
export function officialVideoQuery(info: { artist: string; title: string }): { artist: string; title: string } {
  return { artist: info.artist, title: info.title.replace(VIDEO_MARKS, "").trim() };
}

/** The song search for an upload: its title less brackets, separators and video words, led by the channel when short. */
export function uploadQuery(title: string, channel: string): string {
  let t = stripTags(title).replace(/[([（【][^)\]）】]*[)\]）】]/g, " ").replace(/[「『《》』」|｜/／:：‒–—-]+/g, " ")
    .replace(/\b(official|music|video|audio|lyrics?|lyric|hd|hq|4k|mv|m\/v|full song|with)\b/gi, " ").replace(/\s+/g, " ").trim();
  const ch = cleanChannelAsArtist(channel.replace(/\s*-\s*Topic$/, ""));
  if (!t.toLowerCase().includes(ch.toLowerCase()) && t.split(" ").length < 4) t = `${ch} ${t}`;
  return t;
}

// A word or phrase inside a longer text: whole words for Latin, anywhere for CJK
function occursIn(needle: string, hay: string): boolean {
  if (!needle) return false;
  return /^[\x00-\x7f]*$/.test(needle) ? ` ${hay} `.includes(` ${needle} `) : hay.includes(needle);
}

/** The first song, when it has an album and is this official video's song: title, artist and rendition. */
export function pickOfficialVideoSong(songs: SearchResult[], info: { artist: string; title: string }, facts: TrackFacts): { song: SearchResult; score: number } | null {
  const q = officialVideoQuery(info);
  const song = songs[0];
  if (!song?.album) return null;
  // a video runs longer or shorter than its song (intro, edit; up to 2 min in the test set): its length is not compared
  const score = matchScore({ title: q.title, artist: q.artist }, { title: song.title, artist: song.channel },
                          `${facts.title} ${info.title}`);
  return score ? { song, score } : null;
}

/** Among the first three songs, one whose title and an artist both occur in the upload's title and channel, within 3 s of its length. */
export function pickUploadSong(songs: SearchResult[], facts: TrackFacts): { song: SearchResult; score: number } | null {
  const hay = normText(`${facts.title} ${facts.channel}`);
  for (const song of songs.slice(0, 3)) {
    if (!song.album || !occursIn(baseTitle(song.title), hay)) continue;
    if (!credits(song.channel).some((c) => occursIn(c, hay))) continue;
    if (!(facts.duration && song.duration) || !lengthAgrees(facts.duration, song.duration, 3)) continue;
    if (!renditionAgrees(facts.title, song.title)) continue;
    const score = Math.round((0.45 + 0.35 + 0.2 * (lengthScore(facts.duration, song.duration) ?? 0.5)) * 1000) / 1000;
    return { song, score };
  }
  return null;
}

/** The song a video is, found by a YouTube Music song search; its own /next gives its year and square cover. */
async function searchedSong(info: MusicWatchInfo | null, facts: TrackFacts): Promise<TrackMetadata | null> {
  const search = async (q: string) => {
    await ytmSlot(YTM_SEARCH_GAP_MS);
    return songSearchFor(q).catch((e) => { failed(); console.error("[metadata] YouTube Music search error:", e); return [] as SearchResult[]; });
  };
  let found: { song: SearchResult; score: number } | null = null;
  if (info?.type === "OMV" && info.title) {
    const q = officialVideoQuery(info);
    found = pickOfficialVideoSong(await search(`${q.artist} ${q.title}`), info, facts);
    if (found && found.score < MIN_CONFIDENCE) {
      console.log(`[metadata] YouTube Music search: "${found.song.channel}" - "${found.song.title}", score ${found.score} < ${MIN_CONFIDENCE}`);
      found = null;
    }
  }
  if (!found) found = pickUploadSong(await search(uploadQuery(facts.title, facts.channel)), facts);
  if (!found) {
    console.log("[metadata] YouTube Music search: no matching song");
    return null;
  }
  const { song, score } = found;
  await ytmSlot(YTM_SEARCH_GAP_MS);
  const own = watchMetadata(await watchInfoFor(song.id).catch(() => { failed(); return null; }));
  const hit = own ?? musicMetadata({ title: song.title, artist: song.channel, album: song.album, year: song.year, cover: song.thumbnail });
  if (!hit) return null;
  hit.confidence = score;
  console.log(`[metadata] YouTube Music song ${song.id}: ${scoreLine(hit)}`);
  return score >= MIN_CONFIDENCE ? withOriginalNames(hit, song.id, facts) : hit;
}

/**
 * YouTube Music: what it already listed this session, else one /next request
 * for the video; given the video's facts, a song search when that names no album.
 */
export async function lookupYoutubeMusic(videoId: string, facts?: TrackFacts): Promise<TrackMetadata | null> {
  const known = musicMetadata(knownMusicInfo(videoId));
  if (known) {
    known.confidence = 1;
    console.log(`[metadata] YouTube Music (listed): ${videoId} "${known.artist}" - "${known.cleanTitle}" [${known.album}]`);
    return facts ? withOriginalNames(known, videoId, facts) : known;
  }
  console.log(`[metadata] YouTube Music lookup: ${videoId}`);
  try {
    await ytmSlot(300);
    const info = await watchInfoFor(videoId);
    const hit = watchMetadata(info);
    if (hit) {
      hit.confidence = 1;
      const paired = info!.type === "OMV" && info!.counterpart?.album;
      console.log(`[metadata] YouTube Music hit (${info!.type}${paired ? ", from its audio track" : ""}): "${hit.artist}" - "${hit.cleanTitle}" [${hit.album}]${hit.year ? ` (${hit.year})` : ""}`);
      return facts ? withOriginalNames(hit, paired ? info!.counterpart!.videoId : videoId, facts) : hit;
    }
    console.log(`[metadata] YouTube Music: no album for ${videoId} (${info?.type || "not listed"})`);
    return facts ? await searchedSong(info, facts) : null;
  } catch (err) {
    failed();
    console.error("[metadata] YouTube Music lookup error:", err);
    return null;
  }
}

// Which services a lookup asks, in chain order (settings: tagYoutubeMusic,
// tagLastfm, tagMusicBrainz, tagDeezer; Last.fm also needs a key, YouTube Music
// a video id). Every service query, fallbacks included, goes by it, so a
// switched-off service is never contacted.
export interface TagServices { ytmusic: boolean; lastfm: boolean; musicbrainz: boolean; deezer: boolean;
                               acoustid?: boolean; acoustidKey?: string }
export const ALL_SERVICES: TagServices = { ytmusic: true, lastfm: true, musicbrainz: true, deezer: true };
export type TagService = "ytmusic" | "lastfm" | "musicbrainz" | "deezer";

export function lookupOrder(services: TagServices, lastfmKey?: string, videoId?: string): TagService[] {
  const out: TagService[] = [];
  if (services.ytmusic && videoId) out.push("ytmusic");
  if (services.lastfm && lastfmKey) out.push("lastfm");
  if (services.musicbrainz) out.push("musicbrainz");
  if (services.deezer) out.push("deezer");
  return out;
}

async function lookupFrom(service: TagService, artist: string, title: string, lastfmKey?: string, videoId?: string, facts?: TrackFacts): Promise<TrackMetadata | null> {
  if (service === "ytmusic") return lookupYoutubeMusic(videoId!, facts);
  if (service === "lastfm") return lookupLastfm(artist, title, lastfmKey!, facts?.duration, facts?.title);
  if (service === "musicbrainz") return lookupMusicBrainz(artist, title, facts?.duration, facts?.title);   // cover art via coverartarchive
  return lookupDeezer(artist, title, facts?.duration, facts?.title);
}

// The results a lookup held back under the bar, for the review list
const heldBack = new AsyncLocalStorage<TrackMetadata[]>();

/** Runs a lookup and collects what it held back under MIN_CONFIDENCE, best first. */
export async function collectHeldBack<T>(fn: () => Promise<T>): Promise<{ value: T; held: TrackMetadata[] }> {
  const held: TrackMetadata[] = [];
  const value = await heldBack.run(held, fn);
  return { value, held: held.sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0)) };
}

/** A result is applied only at or above MIN_CONFIDENCE; under it it goes to the review list. */
function confident(hit: TrackMetadata | null): hit is TrackMetadata {
  if (!hit) return false;
  if ((hit.confidence ?? 0) >= MIN_CONFIDENCE) return true;
  console.log(`[metadata] ${hit.source}: score ${hit.confidence ?? 0} < ${MIN_CONFIDENCE}, held for review: "${hit.artist}" - "${hit.cleanTitle}"`);
  if ((hit.confidence ?? 0) > 0) heldBack.getStore()?.push(hit);
  return false;
}

/** A live clip is the song, but no album's track; a live album's own track keeps its album. */
export function asLiveTake(result: TrackMetadata, videoTitle: string): TrackMetadata {
  if (!isLiveTake(videoTitle, result.cleanTitle || "") || isLive(result.album || "")) return result;
  const { album: _a, albumArt: _b, year: _c, ...song } = result;
  if (song.names) song.names = { original: { ...song.names.original, album: undefined }, app: { ...song.names.app, album: undefined } };
  console.log(`[metadata] live: "${song.artist}" - "${song.cleanTitle}" without the album "${result.album}"`);
  return song;
}

/** Run the lookup chain for a single artist/title pair, over the services that are on */
async function runLookupChain(artist: string, title: string, lastfmKey: string | undefined, services: TagServices, videoId?: string, facts?: TrackFacts): Promise<TrackMetadata | null> {
  for (const service of lookupOrder(services, lastfmKey, videoId)) {
    const hit = await lookupFrom(service, artist, title, lastfmKey, videoId, facts);
    if (confident(hit)) return hit;
  }
  return null;
}

/** Try to find album art URL from the services that are on (skips the source that already failed) */
export async function lookupAlbumArt(artist: string, title: string, lastfmKey?: string, skipSource?: string, services: TagServices = ALL_SERVICES, videoId?: string, facts?: TrackFacts): Promise<string | null> {
  console.log(`[metadata] Album art fallback lookup: "${artist}" - "${title}" (skip: ${skipSource})`);
  for (const service of lookupOrder(services, lastfmKey, videoId)) {
    if (service === skipSource) continue;
    const hit = await lookupFrom(service, artist, title, lastfmKey, videoId, facts);
    if (confident(hit) && hit.albumArt) return hit.albumArt;
  }
  return null;
}

/** Detect and strip instrumental/karaoke markers from a title */
const INST_SUFFIX = /\s*[-–—]\s*(?:off\s*vocal(?:\s*ver(?:sion)?\.?)?|instrumental(?:\s*ver(?:sion)?\.?)?|karaoke|カラオケ|オフボーカル|inst\.?)\s*$/i;
const INST_PAREN = /\s*[（(](?:off\s*vocal(?:\s*ver(?:sion)?\.?)?|instrumental(?:\s*ver(?:sion)?\.?)?|karaoke|カラオケ|オフボーカル|inst\.?)[）)]/gi;

function stripInstrumental(title: string): { cleaned: string; wasInstrumental: boolean } {
  const wasInstrumental = INST_SUFFIX.test(title) || INST_PAREN.test(title);
  const cleaned = title.replace(INST_SUFFIX, "").replace(INST_PAREN, "").trim();
  return { cleaned, wasInstrumental };
}

/** If the original track was instrumental but the API returned the vocal version, tag it */
function maybeTagInstrumental(result: TrackMetadata, instrumental: boolean): TrackMetadata {
  if (!instrumental || !result.cleanTitle) return result;
  // Don't double-tag if the API already returned an instrumental version
  if (/\b(?:instrumental|inst\.?|off\s*vocal|karaoke|カラオケ|オフボーカル)\b/i.test(result.cleanTitle)) return result;
  return { ...result, cleanTitle: `${result.cleanTitle} (Instrumental)` };
}

/**
 * Chain: YouTube Music (with a video id) → Last.fm → MusicBrainz → Deezer, with
 * optional raw artist retry. `facts` (the video's own title, channel and length)
 * lets YouTube Music search for the song and every source compare lengths.
 */
export async function lookupMetadata(artist: string, title: string, lastfmKey?: string, rawArtist?: string, services: TagServices = ALL_SERVICES, videoId?: string, facts?: TrackFacts): Promise<TrackMetadata | null> {
  // Detect and strip instrumental markers before searching
  const { cleaned: searchTitle, wasInstrumental } = stripInstrumental(title);
  const actualTitle = wasInstrumental ? searchTitle : title;

  if (!searchableTitle(actualTitle) && !searchableTitle(artist)) {
    console.log(`[metadata] Nothing searchable in "${artist}" - "${actualTitle}", skipping`);
    return null;
  }

  console.log(`[metadata] Starting lookup chain for: "${artist}" - "${actualTitle}"${wasInstrumental ? " (instrumental)" : ""}`);

  // YouTube Music names the video itself, instrumental or not; it is asked once,
  // so the raw-artist retry below leaves it out
  const result = await lookupChainTitles(artist, actualTitle, lastfmKey, rawArtist, services, videoId, facts, wasInstrumental);
  return result && asLiveTake(result, facts?.title || title);
}

async function lookupChainTitles(artist: string, actualTitle: string, lastfmKey: string | undefined, rawArtist: string | undefined,
                                 services: TagServices, videoId: string | undefined, facts: TrackFacts | undefined,
                                 wasInstrumental: boolean): Promise<TrackMetadata | null> {
  const result = await runLookupChain(artist, actualTitle, lastfmKey, services, videoId, facts);
  if (result?.source === "ytmusic") return result;
  if (result) return maybeTagInstrumental(result, wasInstrumental);

  // Retry with raw artist name (e.g. Japanese name vs romanized)
  if (rawArtist && rawArtist !== artist) {
    console.log(`[metadata] Retrying with raw artist: "${rawArtist}" - "${actualTitle}"`);
    const retryResult = await runLookupChain(rawArtist, actualTitle, lastfmKey, services, undefined, facts);
    if (retryResult) return maybeTagInstrumental(retryResult, wasInstrumental);
  }

  // Final fallback: Deezer by title alone, kept only for one of the artists asked about
  const titleOnly = services.deezer
    ? await lookupDeezerTitleOnly(actualTitle, rawArtist && rawArtist !== artist ? [artist, rawArtist] : [artist], facts?.duration, facts?.title)
    : null;
  if (confident(titleOnly)) return maybeTagInstrumental(titleOnly, wasInstrumental);

  // Last: the audio itself, for a track with a file
  const file = typeof facts?.file === "function" ? facts.file() : facts?.file;
  if (services.acoustid && file) {
    const byAudio = await lookupAcoustid(file, acoustidKey(services.acoustidKey), () => rateSlot(ACOUSTID_GAP_MS), userAgent(), failed);
    if (confident(byAudio)) return byAudio;
  }

  console.log(`[metadata] No results from any API for: "${artist}" - "${actualTitle}"`);
  return null;
}
