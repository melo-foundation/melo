

export { suggestMetadata, stripTags, cleanChannelAsArtist, splitTitle, parseTopicChannel, cleanForQuery, chooseNames } from "./metadata-heuristic";
export type { TrackMetadata, NameSet, NameScript, MetadataPatch } from "./metadata-heuristic";
export { patchMetadata } from "./metadata-heuristic";

import type { TrackMetadata, NameSet } from "./metadata-heuristic";
import { cleanForQuery, stripTags, cleanChannelAsArtist } from "./metadata-heuristic";
import { fetchMusicWatchInfo, fetchMusicSearch, knownMusicInfo, isMusicArt, musicArtAt, onMusicWatch, searchVideosSignedOut,
         type MusicWatchInfo, type SearchResult } from "./innertube";
import { loadSettings, localePref } from "./settings";
import { AsyncLocalStorage } from "node:async_hooks";
import { compareSongs, lengthGap, LIKELY_LENGTH_S, musicVideoTitle, normalizeSide, searchText, type MatchSide, type MbAlias, type Recording } from "./songs/match";
import type { Identity, SongKey } from "./songs/model";
import { lookupAcoustid, acoustidKey, meloUserAgent, ACOUSTID_GAP_MS } from "./acoustid";
import { identityNames, mbHitNames } from "./names/sources";
import { scriptLanguage } from "./names/model";
import { matchScore, baseTitle, credits, normText, isRendition, isLive, isLiveTake, renditionAgrees,
         lengthScore, pickRelease, releaseClass, leadsRelease, MIN_CONFIDENCE } from "./tag-match";
import { timeoutSignal } from "./request-timeout";
import type { MusicPair, MusicWords } from "./library-db";
import { youtubeWatchUrlFor } from "./youtube-url";
import { RateGate } from "./lookup-priority";
import { sharedHold, sharedTurn } from "./mb-shared";

export { MIN_CONFIDENCE } from "./tag-match";
export { scriptLanguage } from "./names/model";

export interface TrackFacts { title: string; channel: string; duration?: number; file?: string | (() => string | undefined);
                             copy?: { source: string; id: string }; video?: string }

let apiGate: Promise<void> = Promise.resolve();

const userAgent = meloUserAgent;

function rateSlot(minInterval: number): Promise<void> {
  const mine = apiGate.then(() => new Promise<void>((r) => setTimeout(r, minInterval)));
  apiGate = mine.catch(() => {});
  return mine;
}

const acoustidGate = new RateGate({ gap: ACOUSTID_GAP_MS });
export const acoustidSlot = (): Promise<void> => acoustidGate.turn();

let failures = 0;
export function lookupFailures(): number { return failures; }
function failed(): void { failures++; }

const unanswered = new AsyncLocalStorage<Set<string>>();
function noAnswer(service: string): void { unanswered.getStore()?.add(service); }

export class UnansweredError extends Error {
  constructor(readonly services: string[]) { super(`unanswered: ${services.join(", ")}`); }
}

export async function collectUnanswered<T>(fn: () => Promise<T>): Promise<{ value: T; unanswered: string[] }> {
  const set = new Set<string>();
  const value = await unanswered.run(set, fn);
  return { value, unanswered: [...set] };
}

async function rateLimitedFetch(url: string, minInterval: number,
                                o: { tagging?: boolean; slot?: () => Promise<void>; signal?: AbortSignal; service?: string } = {}): Promise<Response> {
  await (o.slot ? o.slot() : rateSlot(minInterval));
  const fail = () => { if (o.service) noAnswer(o.service); if (o.tagging !== false) failed(); };
  try {
    const res = await fetch(url, { headers: { "User-Agent": userAgent() }, signal: o.signal ?? timeoutSignal() });
    if (res.status >= 500 || res.status === 429) fail();
    return res;
  } catch (e) { fail(); throw e; }
}

export const __rateLimitedFetchForTest = rateLimitedFetch;

const MB_GAP_MS = 1100;
const MB_HOLD_MS = 5000, MB_HOLD_MAX_MS = 60_000;
const MB_REFUSED_GAP_MS = 3000;
const MB_TIMEOUT_MS = 30_000;
const mbGate: RateGate = new RateGate({ gap: MB_GAP_MS, hold: MB_HOLD_MS, holdMax: MB_HOLD_MAX_MS, serial: true,
                              backgroundGap: (): number => (mbGate.holding ? MB_REFUSED_GAP_MS : 0) });

function retryAfterMs(res: Response): number | undefined {
  const v = res.headers.get("Retry-After")?.trim();
  if (!v) return undefined;
  const ms = /^\d+$/.test(v) ? Number(v) * 1000 : Date.parse(v) - Date.now();
  return Number.isFinite(ms) && ms >= 0 ? Math.min(ms, MB_HOLD_MAX_MS) : undefined;
}

export function __resetMbHoldForTest(): void { mbGate.reset(); }

function mbFetch(url: string, o: { tagging?: boolean } = {}): Promise<Response> {
  return mbTurn(url, o, true).then(({ res, again }) => {
    const refused = res.status === 503 || res.status === 429;
    if (refused && again) return mbTurn(url, o, false).then((x) => x.res);
    if (refused) { noAnswer("MusicBrainz"); if (o.tagging !== false) failed(); }
    return res;
  });
}

function mbTurn(url: string, o: { tagging?: boolean }, first: boolean): Promise<{ res: Response; again: boolean }> {
  return mbGate.run(async () => {
    await sharedTurn(MB_GAP_MS);
    const was = mbGate.holding;
    const res = await rateLimitedFetch(url, 0, { ...o, service: "MusicBrainz", ...(first ? { tagging: false, service: undefined } : {}),
                                                 slot: async () => {}, signal: AbortSignal.timeout(MB_TIMEOUT_MS) })
      .catch((e) => { if (first) { noAnswer("MusicBrainz"); if (o.tagging !== false) failed(); } throw e; });
    if (first && res.status >= 500 && res.status !== 503) { noAnswer("MusicBrainz"); if (o.tagging !== false) failed(); }
    if (res.status === 503 || res.status === 429) {
      const hold = mbGate.refused(retryAfterMs(res));
      sharedHold(Date.now() + hold);
      console.log(`[metadata] MusicBrainz HTTP ${res.status}: the next request waits ${Math.round(hold / 1000)} s`);
      return { res, again: first && !was };
    }
    mbGate.answered();
    return { res, again: false };
  });
}

export function searchableTitle(title: string): string {
  return (title || "")
    .toLowerCase()
    .replace(/[^\w\s\u3000-\u9FFF\uFF00-\uFFEF]/g, "")
    .trim();
}

export interface Ask { artist: string; title: string; duration?: number; renditionOf: string }

function askOf(artist: string, title: string, duration?: number, renditionOf?: string): Ask {
  const q = cleanForQuery(artist, title);
  return { artist: q.artist, title: q.title, duration, renditionOf: renditionOf || title };
}

function scoreLine(m: TrackMetadata): string {
  return `"${m.artist ?? ""}" - "${m.cleanTitle}"${m.album ? ` [${m.album}]` : ""}${m.year ? ` (${m.year})` : ""}, score ${m.confidence}`;
}

const mbEscape = (s: string) => s.replace(/(["\\])/g, "\\$1");
const MB_NOT_STUDIO = /\b(live|remix|demo|karaoke|instrumental|mix|acoustic|rehearsal)\b/i;
const mbCredit = (rec: any): string =>
  (rec?.["artist-credit"] || []).map((a: any) => (a.name || "") + (a.joinphrase || "")).join("").trim();

async function mbRecordings(title: string, artist: string): Promise<any[] | null> {
  const query = `recording:"${mbEscape(title)}" AND artist:"${mbEscape(artist)}"`;
  const url = `https://musicbrainz.org/ws/2/recording?query=${encodeURIComponent(query)}&limit=25&fmt=json`;
  const res = await mbFetch(url);
  if (!res.ok) {
    console.log(`[metadata] MusicBrainz request failed: HTTP ${res.status}`);
    return null;
  }
  const data = await res.json();
  const recordings = Array.isArray(data?.recordings) ? data.recordings : [];
  console.log(`[metadata] MusicBrainz: ${recordings.length} recordings`);
  return recordings;
}

export function pickMbRecording(recordings: any[], ask: Ask): TrackMetadata | null {
  let best: { key: string; score: number; rec: any; rel: any } | null = null;
  const asked = normText(ask.renditionOf);
  for (const rec of recordings || []) {
    if (MB_NOT_STUDIO.test(rec.disambiguation || "") && !isRendition(ask.renditionOf)) continue;
    const marks = mbTitleMarks(rec.title || "").filter((m) => !asked.includes(normText(m)));
    if (marks.some((m) => MB_DATED.test(m)) && !isRendition(ask.renditionOf)) continue;
    const lengthS = rec.length > 0 ? rec.length / 1000 : undefined;
    const score = matchScore(ask, { title: rec.title || "", artist: mbCredit(rec), duration: lengthS }, ask.renditionOf);
    if (!score) continue;
    const lead = rec["artist-credit"]?.[0]?.name || ask.artist;
    const rel = pickRelease(rec.releases || [], lead);
    if (!rel && rec.releases?.length) continue;
    const key = (marks.length ? "1" : "0") + (rel ? `${leadsRelease(rel, lead) ? 0 : 1}${releaseClass(rel)}${(1 - score).toFixed(3)}${rel.date || "9999"}`
      : `2${(1 - score).toFixed(3)}`);
    if (!best || key < best.key) best = { key, score, rec, rel };
  }
  if (!best) return null;
  return mbHit(best.rec, best.rel, best.score, ask);
}

const MB_DATED = /\b(19|20)\d\d[./-]\d{1,2}[./-]\d{1,2}\b/;
function mbTitleMarks(title: string): string[] {
  return (mbSongTitle(title).match(/[(\[（【][^)\]）】]*[)\]）】]/g) || [])
    .map((m) => m.slice(1, -1).trim()).filter((m) => m && !/^(feat\.?|ft\.?|with)\s/i.test(m));
}

const MB_VIDEO_MARK = /\s*[([](?:official\s+)?(?:music\s+video|lyric\s+video|video|mv|pv|m\/v)[)\]]\s*$/i;
export function mbSongTitle(title: string): string {
  let t = title;
  for (let was = ""; was !== t;) { was = t; t = t.replace(MB_VIDEO_MARK, ""); }
  return t || title;
}

function mbHit(rec: any, rel: any, score: number, ask?: { artist: string; title: string }): TrackMetadata {
  const result: TrackMetadata = {
    artist: mbCredit(rec) || ask?.artist,
    cleanTitle: (rec.title && mbSongTitle(rec.title)) || ask?.title,
    ...(rel?.title ? { album: rel.title } : {}),
    source: "musicbrainz",
    confidence: score,
    learned: mbHitNames(rec),
  };
  const keys: SongKey[] = [...(typeof rec.id === "string" && MBID.test(rec.id) ? [{ kind: "mbid" as const, value: rec.id }] : []),
                           ...(Array.isArray(rec.isrcs) ? rec.isrcs : []).filter((v: unknown) => typeof v === "string" && ISRC.test(v))
                             .map((value: string) => ({ kind: "isrc" as const, value }))];
  if (keys.length) result.keys = keys;
  const year = parseInt(String(rec["first-release-date"] || rel?.date || linkedDate(rec) || "").slice(0, 4));
  if (!isNaN(year)) result.year = year;
  const rg = rel?.["release-group"]?.id;
  if (rg) result.albumArt = `https://coverartarchive.org/release-group/${rg}/front-500`;
  else if (rel?.id) result.albumArt = `https://coverartarchive.org/release/${rel.id}/front-500`;
  if (Array.isArray(rec.tags) && rec.tags.length > 0) {
    const tags = [...rec.tags].sort((a: any, b: any) => (b.count || 0) - (a.count || 0));
    result.genre = tags[0].name;
  }
  return result;
}

const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ISRC = /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/;
const LATIN_NAME = /^[a-zA-Z\d\s'’.,&()-]+$/u;
const ARTIST_NAMES = 4;
const namesOf = (aliases: unknown, own: string): string[] =>
  (Array.isArray(aliases) ? aliases : []).map((a: any) => typeof a?.name === "string" && a.primary === true ? a.name.trim() : "")
    .filter((n: string) => n && n !== own && LATIN_NAME.test(n)).slice(0, ARTIST_NAMES);

function mbAliases(list: unknown): MbAlias[] {
  const out: MbAlias[] = [];
  for (const a of Array.isArray(list) ? list : []) {
    const name = typeof a?.name === "string" ? a.name.trim() : "";
    if (!name) continue;
    out.push({ name, ...(typeof a.locale === "string" && a.locale ? { locale: a.locale } : {}), primary: a.primary === true,
               ...(typeof a.type === "string" && a.type ? { type: a.type } : {}), ended: a.ended === true || !!a.end });
  }
  return out;
}

function mbWorkOf(rels: unknown): string | undefined {
  for (const r of Array.isArray(rels) ? rels : []) {
    const id = typeof r?.work?.id === "string" ? r.work.id.toLowerCase() : "";
    if (r?.type === "performance" && MBID.test(id)) return id;
  }
  return undefined;
}

const workAliases = new Map<string, Promise<MbAlias[]>>();
const WORKS = 500;

export function mbWorkAliases(mbid: string): Promise<MbAlias[]> {
  const id = String(mbid ?? "").toLowerCase();
  if (!MBID.test(id)) return Promise.resolve([]);
  let run = workAliases.get(id);
  if (!run) {
    run = mbFetch(`https://musicbrainz.org/ws/2/work/${id}?inc=aliases&fmt=json`, { tagging: false }).then(async (res) => {
      if (!res.ok && res.status !== 404 && res.status !== 400) throw new Error(`MusicBrainz HTTP ${res.status}`);
      return res.ok ? mbAliases((await res.json())?.aliases) : [];
    });
    workAliases.set(id, run);
    while (workAliases.size > WORKS) workAliases.delete(workAliases.keys().next().value!);
    const asked = run;
    run.catch(() => { if (workAliases.get(id) === asked) workAliases.delete(id); });
  }
  return run;
}

function mbWorkLanguage(rels: unknown): string | undefined {
  for (const r of Array.isArray(rels) ? rels : []) {
    const lang = r?.work?.language;
    if (typeof lang === "string" && /^[a-z]{3}$/.test(lang)) return lang;
  }
  return undefined;
}

const RECORDING_KEPT_MS = 3_600_000;
const RECORDINGS_KEPT = 500;
const keptRecordings = new Map<string, { at: number; rec: Recording | null }>();

export async function mbRecording(mbid: string): Promise<Recording | null> {
  const id = String(mbid ?? "").toLowerCase();
  if (!MBID.test(id)) return null;
  const kept = keptRecordings.get(id);
  if (kept && Date.now() - kept.at < RECORDING_KEPT_MS) return kept.rec;
  const res = await mbFetch(`https://musicbrainz.org/ws/2/recording/${id}?inc=isrcs+artist-credits+aliases+work-rels+url-rels&fmt=json`,
                            { tagging: false });
  if (res.status >= 500 || res.status === 429) throw new Error(`MusicBrainz HTTP ${res.status}`);
  if (!res.ok) {
    console.log(`[metadata] MusicBrainz recording ${id}: HTTP ${res.status}`);
    return null;
  }
  const rec = mbRecordingOf(await res.json());
  keep(keptRecordings, RECORDINGS_KEPT, id, { at: Date.now(), rec });
  return rec;
}

export interface MbArtist {
  mbid: string;
  name: string;
  sortName?: string;
  type?: string;
  country?: string;
  aliases: MbAlias[];
  urls: Array<{ type: string; url: string }>;
}

export interface ArtistCache {
  get(mbid: string): MbArtist | null | undefined;
  put(mbid: string, a: MbArtist | null): void;
}

export function mbArtistOf(a: any): MbArtist | null {
  const mbid = typeof a?.id === "string" ? a.id.toLowerCase() : "", name = typeof a?.name === "string" ? a.name.trim() : "";
  if (!MBID.test(mbid) || !name) return null;
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const urls = (Array.isArray(a.relations) ? a.relations : [])
    .filter((r: any) => typeof r?.type === "string" && typeof r?.url?.resource === "string")
    .map((r: any) => ({ type: r.type, url: r.url.resource }));
  const sortName = str(a["sort-name"]), type = str(a.type), country = str(a.country);
  return { mbid, name, ...(sortName ? { sortName } : {}), ...(type ? { type } : {}), ...(country ? { country } : {}),
           aliases: mbAliases(a.aliases), urls };
}

const artistsAsked = new Map<string, Promise<MbArtist | null>>();

export function mbArtist(mbid: string, cache: ArtistCache): Promise<MbArtist | null> {
  const id = String(mbid ?? "").toLowerCase();
  if (!MBID.test(id)) return Promise.resolve(null);
  const known = cache.get(id);
  if (known !== undefined) return Promise.resolve(known);
  let run = artistsAsked.get(id);
  if (!run) {
    run = askArtist(id, cache).finally(() => artistsAsked.delete(id));
    artistsAsked.set(id, run);
  }
  return run;
}

async function askArtist(id: string, cache: ArtistCache): Promise<MbArtist | null> {
  const res = await mbFetch(`https://musicbrainz.org/ws/2/artist/${id}?inc=aliases+url-rels&fmt=json`, { tagging: false });
  if (!res.ok && res.status !== 404 && res.status !== 400) throw new Error(`MusicBrainz HTTP ${res.status}`);
  if (!res.ok) {
    console.log(`[metadata] MusicBrainz artist ${id}: HTTP ${res.status}, not asked again`);
    cache.put(id, null);
    return null;
  }
  const a = mbArtistOf(await res.json());
  cache.put(id, a);
  return a;
}

export function mbRecordingOf(rec: any): Recording | null {
  const title = typeof rec?.title === "string" ? mbSongTitle(rec.title.trim()) : "";
  if (!title) return null;
  const credit: any[] = Array.isArray(rec["artist-credit"]) ? rec["artist-credit"] : [];
  const artists = credit.map((a: any) => (typeof a?.name === "string" ? a.name.trim() : "")).filter(Boolean);
  const credits: Recording["credits"] = [], artistAliases: string[][] = [];
  for (const c of credit) {
    const a = c?.artist, cid = typeof a?.id === "string" ? a.id.toLowerCase() : "";
    const name = typeof a?.name === "string" ? a.name.trim() : "", credited = typeof c?.name === "string" ? c.name.trim() : "";
    const sortName = typeof a?.["sort-name"] === "string" ? a["sort-name"].trim() : "";
    const type = typeof a?.type === "string" ? a.type : "", country = typeof a?.country === "string" ? a.country : "";
    if (MBID.test(cid) && name)
      credits.push({ mbid: cid, name, ...(credited && credited !== name ? { credited } : {}),
                     ...(sortName && sortName !== name ? { sortName } : {}), ...(type ? { type } : {}),
                     ...(country ? { country } : {}), aliases: mbAliases(a.aliases) });
    if (credited) artistAliases.push(namesOf(a?.aliases, credited));
  }
  const isrcs = (Array.isArray(rec.isrcs) ? rec.isrcs : []).filter((x: unknown): x is string => typeof x === "string" && ISRC.test(x));
  const disambiguation = typeof rec.disambiguation === "string" ? rec.disambiguation.trim() : "";
  const workLanguage = mbWorkLanguage(rec.relations), work = mbWorkOf(rec.relations);
  const mbid = typeof rec.id === "string" && MBID.test(rec.id.toLowerCase()) ? rec.id.toLowerCase() : "";
  const videos = mbVideos(rec.relations);
  return {
    title, artists, ...(mbid ? { mbid } : {}),
    ...(videos.length ? { videos } : {}),
    ...(typeof rec.length === "number" && rec.length > 0 ? { duration: rec.length / 1000 } : {}),
    ...(disambiguation ? { disambiguation } : {}),
    keys: [...new Set<string>(isrcs)].map((value) => ({ kind: "isrc" as const, value, how: "inferred" as const, copy: "" })),
    aliases: mbAliases(rec.aliases), credits,
    ...(workLanguage ? { workLanguage } : {}), ...(work ? { work } : {}),
    ...(artistAliases.some((a) => a.length) ? { artistAliases } : {}),
  };
}

export function youtubeVideoOf(link: string): string | undefined {
  let u: URL;
  try { u = new URL(link); } catch { return undefined; }
  const host = u.hostname.toLowerCase().replace(/^(www|m)\./, "");
  const id = host === "youtu.be" ? u.pathname.slice(1)
    : host === "youtube.com" || host === "music.youtube.com" || host === "youtube-nocookie.com"
      ? u.searchParams.get("v") ?? /^\/(?:shorts|embed|live|v)\/([^/?#]+)/.exec(u.pathname)?.[1] : undefined;
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : undefined;
}

function mbVideos(rels: unknown): string[] {
  const out = new Set<string>();
  for (const r of Array.isArray(rels) ? rels : []) {
    const v = typeof r?.url?.resource === "string" ? youtubeVideoOf(r.url.resource) : undefined;
    if (v) out.add(v);
  }
  return [...out];
}

const videoLinks = new Map<string, Promise<TrackMetadata | null>>();
const VIDEO_LINKS = 500;

export function __resetVideoLinksForTest(): void { videoLinks.clear(); }

export function lookupMusicBrainzByVideo(videoId: string): Promise<TrackMetadata | null> {
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return Promise.resolve(null);
  const was = videoLinks.get(videoId);
  if (was) return was;
  const p = askVideoLink(videoId);
  videoLinks.set(videoId, p);
  while (videoLinks.size > VIDEO_LINKS) videoLinks.delete(videoLinks.keys().next().value!);
  p.catch(() => { if (videoLinks.get(videoId) === p) videoLinks.delete(videoId); });
  return p;
}

class MbRefused extends Error {}

async function askVideoLink(videoId: string): Promise<TrackMetadata | null> {
  const resource = youtubeWatchUrlFor(videoId, "MusicBrainz link lookup");
  console.log(`[metadata] MusicBrainz link lookup: ${resource}`);
  try {
    const res = await mbFetch(`https://musicbrainz.org/ws/2/url?resource=${encodeURIComponent(resource)}&inc=recording-rels&fmt=json`);
    if (res.status === 404) { console.log("[metadata] MusicBrainz: no recording links the video"); return null; }
    if (!res.ok) { console.log(`[metadata] MusicBrainz request failed: HTTP ${res.status}`); throw new MbRefused(`HTTP ${res.status}`); }
    const data = await res.json();
    const ids = [...new Set((Array.isArray(data?.relations) ? data.relations : [])
      .map((r: any) => (r?.["target-type"] === "recording" && typeof r.recording?.id === "string" ? r.recording.id.toLowerCase() : ""))
      .filter((id: string) => MBID.test(id)))] as string[];
    if (ids.length !== 1) {
      console.log(`[metadata] MusicBrainz: ${ids.length ? `${ids.length} recordings link` : "no recording links"} the video`);
      return null;
    }
    const hit = await recordingHit(ids[0]);
    if (hit) console.log(`[metadata] MusicBrainz hit by the video's link: ${scoreLine(hit)}`);
    return hit;
  } catch (err) {
    if (!(err instanceof MbRefused)) { failed(); noAnswer("MusicBrainz"); }
    console.error(`[metadata] MusicBrainz link lookup error: ${String((err as Error)?.message ?? err).split("\n")[0]}`);
    throw err;
  }
}

function linkedDate(rec: any): string {
  const dates = (Array.isArray(rec?.relations) ? rec.relations : [])
    .filter((r: any) => r?.["target-type"] === "url" && typeof r.begin === "string" && /^\d{4}/.test(r.begin))
    .map((r: any) => r.begin as string).sort();
  return dates[0] ?? "";
}

async function recordingHit(mbid: string): Promise<TrackMetadata | null> {
  const got = await mbFetch(`https://musicbrainz.org/ws/2/recording/${mbid}?inc=artist-credits+releases+release-groups+isrcs+aliases+tags+url-rels&fmt=json`);
  if (got.status === 404) return null;
  if (!got.ok) { console.log(`[metadata] MusicBrainz recording ${mbid}: HTTP ${got.status}`); throw new MbRefused(`HTTP ${got.status}`); }
  const rec = await got.json();
  if (typeof rec?.title !== "string" || !rec.title) return null;
  return mbHit(rec, pickRelease(rec.releases || [], rec["artist-credit"]?.[0]?.name), 1);
}

export async function lookupMusicBrainzRecording(mbid: string): Promise<TrackMetadata | null> {
  const id = String(mbid ?? "").toLowerCase();
  if (!MBID.test(id)) return null;
  console.log(`[metadata] MusicBrainz recording the song holds: ${id}`);
  try {
    const hit = await recordingHit(id);
    if (hit) console.log(`[metadata] MusicBrainz hit by the song's recording: ${scoreLine(hit)}`);
    return hit;
  } catch (err) {
    if (!(err instanceof MbRefused)) { failed(); noAnswer("MusicBrainz"); }
    console.error(`[metadata] MusicBrainz recording error: ${String((err as Error)?.message ?? err).split("\n")[0]}`);
    return null;
  }
}

async function mbResolveArtist(artist: string): Promise<string | null> {
  console.log(`[metadata] MusicBrainz artist alias lookup: "${artist}"`);
  const url = `https://musicbrainz.org/ws/2/artist?query=${encodeURIComponent(`alias:"${mbEscape(artist)}"`)}&limit=1&fmt=json`;
  const res = await mbFetch(url);
  if (!res.ok) return null;
  const data = await res.json();
  if (!data?.artists?.length) return null;
  const match = data.artists[0];
  if (match.score < 80 || match.name === artist) return null;
  console.log(`[metadata] MusicBrainz resolved artist alias: "${artist}" → "${match.name}"`);
  return match.name;
}

export async function lookupMusicBrainz(artist: string, title: string, duration?: number, renditionOf?: string,
                                        o: { aliases?: boolean } = {}): Promise<TrackMetadata | null> {
  const ask = askOf(artist, title, duration, renditionOf);
  console.log(`[metadata] MusicBrainz lookup: "${ask.artist}" - "${ask.title}"`);
  try {
    const recs = await mbRecordings(ask.title, ask.artist);
    let hit = recs ? pickMbRecording(recs, ask) : null;
    if (recs && !hit && o.aliases !== false) {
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
    failed(); noAnswer("MusicBrainz");
    console.error("[metadata] MusicBrainz lookup error:", err);
    return null;
  }
}

const DEEZER_GAP_MS = 150;
const deezerGate = new RateGate({ gap: DEEZER_GAP_MS });
const deezerSlot = (): Promise<void> => deezerGate.turn();
let ytmNameRequests: (() => void) | undefined;
export function setNamesYtmRequests(count: (() => void) | undefined): void { ytmNameRequests = count; }
let deezerRequests: (() => void) | undefined;
export function setDeezerRequests(count: (() => void) | undefined): void { deezerRequests = count; }

async function deezerGet(url: string, o: { count?: () => void; strict?: boolean } = {}): Promise<any | null> {
  (o.count ?? deezerRequests)?.();
  const res = await rateLimitedFetch(url, DEEZER_GAP_MS, { slot: deezerSlot, service: "Deezer", ...(o.strict ? { tagging: false } : {}) });
  if (!res.ok) {
    if (o.strict && (res.status >= 500 || res.status === 429)) throw new Error(`Deezer HTTP ${res.status}`);
    console.log(`[metadata] Deezer request failed: HTTP ${res.status}`);
    return null;
  }
  const data = await res.json();
  if (o.strict && data?.error) throw new Error(`Deezer: ${String(data.error.message ?? data.error.type ?? "error")}`);
  return data;
}

const SEARCH_KEPT_MS = 3_600_000;
const SEARCHES_KEPT = 500;
const deezerSearches = new Map<string, { at: number; rows: any[] }>();
let keeping = !process.env.VITEST;
export function __keepAnswersForTest(on: boolean): void { keeping = on; deezerSearches.clear(); keptRecordings.clear(); }

function keep<T>(m: Map<string, { at: number } & T>, cap: number, key: string, v: { at: number } & T): void {
  if (!keeping) return;
  m.delete(key);
  m.set(key, v);
  while (m.size > cap) m.delete(m.keys().next().value!);
}

async function deezerSearch(q: string, o: { count?: () => void; strict?: boolean } = {}): Promise<any[] | null> {
  const url = `https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=5`;
  const kept = deezerSearches.get(url);
  if (kept && Date.now() - kept.at < SEARCH_KEPT_MS) return kept.rows;
  const data = await deezerGet(url, o);
  if (!data) return null;
  const rows = Array.isArray(data?.data) ? data.data : [];
  if (!data.error) keep(deezerSearches, SEARCHES_KEPT, url, { at: Date.now(), rows });
  return rows;
}

function bestDeezer(tracks: any[], ask: Ask, artists: string[]): { hit: TrackMetadata; row: any } | null {
  let best: { hit: TrackMetadata; row: any } | null = null;
  for (const t of tracks) {
    const found = { title: t.title || "", artist: t.artist?.name || "", duration: Number(t.duration) || undefined };
    const score = Math.max(0, ...artists.map((a) => matchScore({ ...ask, artist: a }, found, ask.renditionOf)));
    if (!score || (best && best.hit.confidence! >= score)) continue;
    const hit: TrackMetadata = { artist: found.artist, cleanTitle: found.title, source: "deezer", confidence: score };
    if (t.album) {
      hit.album = t.album.title;
      const art = t.album.cover_xl || t.album.cover_big;
      if (art) hit.albumArt = art;
    }
    best = { hit, row: t };
  }
  return best;
}

function pickDeezer(tracks: any[], ask: Ask, artists: string[]): TrackMetadata | null {
  return bestDeezer(tracks, ask, artists)?.hit ?? null;
}

const isrcOf = (v: unknown) => {
  const s = typeof v === "string" ? v.replace(/-/g, "").toUpperCase() : "";
  return ISRC.test(s) ? s : null;
};

export interface DeezerAsk { title: string; artists?: string[]; channel?: string; duration?: number; mv?: boolean }

async function isrcAmong(rows: any[], side: DeezerAsk, o: { read: boolean; count?: () => void }): Promise<string | null> {
  if (!side.duration || side.duration <= 0) return null;
  const me = normalizeSide({ ...side, keys: [] });
  const isrcs = new Set<string>();
  for (const r of rows) {
    const duration = Number(r?.duration) || 0;
    if (!((lengthGap(me, { duration }) ?? Infinity) <= LIKELY_LENGTH_S)) continue;
    const them = normalizeSide({ title: String(r?.title ?? ""), artists: r?.artist?.name ? [String(r.artist.name)] : [], duration, keys: [] });
    if (compareSongs(me, them).level === "none") continue;
    let isrc = isrcOf(r.isrc);
    const id = Number(r.id);
    if (!isrc && o.read && Number.isSafeInteger(id) && id > 0)
      isrc = isrcOf((await deezerGet(`https://api.deezer.com/track/${id}`, { count: o.count, strict: true }))?.isrc);
    if (!isrc) return null;
    isrcs.add(isrc);
  }
  return isrcs.size === 1 ? [...isrcs][0] : null;
}

export async function deezerIsrc(side: DeezerAsk, count?: () => void): Promise<string | null> {
  if (!side.duration || side.duration <= 0 || !searchableTitle(side.title)) return null;
  const tracks = await deezerSearch(searchText({ title: side.title, artists: side.artists, channel: side.channel, keys: [] }), { count, strict: true });
  return tracks ? isrcAmong(tracks, side, { read: true, count }) : null;
}

export async function deezerIsrcRecord(code: string, count?: () => void): Promise<{ title: string; artists: string[]; duration?: number } | null> {
  const isrc = isrcOf(code);
  if (!isrc) return null;
  (count ?? deezerRequests)?.();
  const res = await rateLimitedFetch(`https://api.deezer.com/track/isrc:${isrc}`, DEEZER_GAP_MS, { slot: deezerSlot, tagging: false });
  if (!res.ok) throw new Error(`Deezer HTTP ${res.status}`);
  const data = await res.json();
  if (data?.error) { if (data.error.code === 800) return null; throw new Error(`Deezer: ${String(data.error.message ?? "error")}`); }
  const title = typeof data?.title === "string" ? data.title : "";
  if (!title) return null;
  const duration = Number(data.duration);
  const artists = [data.artist?.name, ...(Array.isArray(data.contributors) ? data.contributors.map((c: any) => c?.name) : [])]
    .filter((a, i, all): a is string => typeof a === "string" && !!a && all.indexOf(a) === i);
  return { title, artists, ...(duration > 0 ? { duration } : {}) };
}

export async function lookupDeezer(artist: string, title: string, duration?: number, renditionOf?: string): Promise<TrackMetadata | null> {
  const ask = askOf(artist, title, duration, renditionOf);
  console.log(`[metadata] Deezer lookup: "${ask.artist}" - "${ask.title}"`);
  try {
    const tracks = await deezerSearch(`${ask.artist} ${ask.title}`);
    const best = tracks ? bestDeezer(tracks, ask, [ask.artist]) : null;
    const hit = best?.hit ?? null;
    if (hit && (hit.confidence ?? 0) >= MIN_CONFIDENCE && ask.duration) {
      const isrc = await isrcAmong(tracks!, { title: ask.title, artists: [ask.artist], duration: ask.duration,
                                              ...(musicVideoTitle(renditionOf) ? { mv: true } : {}) }, { read: false });
      if (isrc && isrcOf(best!.row.isrc) === isrc) hit.isrc = isrc;
    }
    if (hit) console.log(`[metadata] Deezer hit: ${scoreLine(hit)}`);
    else console.log("[metadata] Deezer: no matching track");
    return hit;
  } catch (err) {
    failed(); noAnswer("Deezer");
    console.error("[metadata] Deezer lookup error:", err);
    return null;
  }
}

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
    failed(); noAnswer("Deezer");
    console.error("[metadata] Deezer title-only error:", err);
    return null;
  }
}

const LIBRARY_YTM_GAP_MS = 18000;
let libraryGap = 0;
const ytmGate = new RateGate({ gap: 0, backgroundGap: () => libraryGap });

let paced = 0;
export function setLibraryPace(on: boolean): void {
  paced = Math.max(0, paced + (on ? 1 : -1));
  libraryGap = paced ? LIBRARY_YTM_GAP_MS : 0;
}
export function __setLibraryPaceForTest(ms: number): void { libraryGap = ms; paced = 0; }

function ytmSlot(minInterval: number): Promise<void> {
  return ytmGate.turn(minInterval);
}

export function namesPageSlot(): Promise<void> { return ytmSlot(300); }

const MUSIC_ART_PX = 1000;
const YTM_SEARCH_GAP_MS = 1200;

export function musicMetadata(info: { title: string; artist: string; album?: string; year?: number; cover?: string } | null | undefined): TrackMetadata | null {
  if (!info?.album) return null;
  const r: TrackMetadata = { album: info.album, source: "ytmusic" };
  if (info.artist) r.artist = info.artist;
  if (info.title) r.cleanTitle = info.title;
  if (info.year) r.year = info.year;
  if (info.cover && isMusicArt(info.cover)) r.albumArt = musicArtAt(info.cover, MUSIC_ART_PX);
  return r;
}

export function pairedTrack(info: MusicWatchInfo | null | undefined): MusicWatchInfo | undefined {
  return info?.type === "OMV" && info.counterpart?.album ? info.counterpart : undefined;
}

export function watchMetadata(info: MusicWatchInfo | null): TrackMetadata | null {
  if (!info || info.type === "UGC") return null;
  const paired = pairedTrack(info), r = musicMetadata(paired ?? info);
  if (r && paired?.duration) r.duration = paired.duration;
  return r;
}

let watchInfoFor = (videoId: string, hl?: string): Promise<MusicWatchInfo | null> => {
  const s = loadSettings();
  return fetchMusicWatchInfo(videoId, s.cookieSource, s.browser, s.cookieProfile, hl);
};
export function __setWatchInfoForTest(fn: (videoId: string, hl?: string) => Promise<MusicWatchInfo | null>): void {
  watchInfoFor = fn;
}

let appLanguage = (): string => localePref().hl;
export function __setAppLanguageForTest(fn: () => string): void { appLanguage = fn; }

const sameLanguage = (a: string, b: string) => a.split("-")[0] === b.split("-")[0];
const nameSet = (m: TrackMetadata): NameSet => ({ artist: m.artist, cleanTitle: m.cleanTitle, album: m.album });

export async function withOriginalNames(hit: TrackMetadata, songId: string, facts?: TrackFacts): Promise<TrackMetadata> {
  const app = appLanguage();
  const lang = scriptLanguage(`${facts?.title ?? ""} ${facts?.channel ?? ""} ${hit.artist ?? ""} ${hit.cleanTitle ?? ""}`);
  if (!lang || sameLanguage(lang, app) || !songId) return hit;
  try {
    await ytmSlot(300);
    ytmNameRequests?.();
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
export async function musicSongSearch(query: string): Promise<SearchResult[]> {
  await ytmSlot(YTM_SEARCH_GAP_MS);
  return songSearchFor(query);
}
export function __setSongSearchForTest(fn: (query: string) => Promise<SearchResult[]>): void {
  songSearchFor = fn;
}

const VIDEO_MARKS = /\s*[([][^)\]]*(official|video|audio|remaster|4k|hd|m\/v|mv)[^)\]]*[)\]]/gi;

export function officialVideoQuery(info: { artist: string; title: string }): { artist: string; title: string } {
  return { artist: info.artist, title: info.title.replace(VIDEO_MARKS, "").trim() };
}

export function uploadQuery(title: string, channel: string): string {
  let t = stripTags(title).replace(/[([（【][^)\]）】]*[)\]）】]/g, " ").replace(/[「『《》』」|｜/／:：‒–—-]+/g, " ")
    .replace(/\b(official|music|video|audio|lyrics?|lyric|hd|hq|4k|mv|m\/v|full song|with)\b/gi, " ").replace(/\s+/g, " ").trim();
  const ch = cleanChannelAsArtist(channel.replace(/\s*-\s*Topic$/, ""));
  if (!t.toLowerCase().includes(ch.toLowerCase()) && t.split(" ").length < 4) t = `${ch} ${t}`;
  return t;
}

function occursIn(needle: string, hay: string): boolean {
  if (!needle) return false;
  return /^[\x00-\x7f]*$/.test(needle) ? ` ${hay} `.includes(` ${needle} `) : hay.includes(needle);
}

export function pickOfficialVideoSong(songs: SearchResult[], info: { artist: string; title: string }, facts: TrackFacts): { song: SearchResult; score: number } | null {
  const q = officialVideoQuery(info);
  const song = songs[0];
  if (!song?.album) return null;
  const score = matchScore({ title: q.title, artist: q.artist }, { title: song.title, artist: song.channel },
                          `${facts.title} ${info.title}`);
  return score ? { song, score } : null;
}

export function pickUploadSong(songs: SearchResult[], facts: TrackFacts): { song: SearchResult; score: number } | null {
  const hay = normText(`${facts.title} ${facts.channel}`), mv = musicVideoTitle(facts.title);
  for (const song of songs.slice(0, 3)) {
    if (!song.album || !occursIn(baseTitle(song.title), hay)) continue;
    if (!credits(song.channel).some((c) => occursIn(c, hay))) continue;
    const gap = facts.duration && song.duration ? lengthGap({ duration: facts.duration, mv }, { duration: song.duration }) : undefined;
    if (gap === undefined || gap > 3) continue;
    if (!renditionAgrees(facts.title, song.title)) continue;
    const heard = gap === 0 ? song.duration : facts.duration;
    const score = Math.round((0.45 + 0.35 + 0.2 * (lengthScore(heard, song.duration) ?? 0.5)) * 1000) / 1000;
    return { song, score };
  }
  return null;
}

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

export async function lookupYoutubeMusicByName(artist: string, title: string, facts?: TrackFacts): Promise<TrackMetadata | null> {
  const ask = askOf(artist, title, facts?.duration, facts?.title);
  if (!searchableTitle(ask.title)) return null;
  console.log(`[metadata] YouTube Music search: "${ask.artist}" - "${ask.title}"`);
  try {
    await ytmSlot(YTM_SEARCH_GAP_MS);
    const songs = await songSearchFor(`${ask.artist} ${ask.title}`.trim());
    let found: { song: SearchResult; score: number } | null = null;
    for (const song of songs.slice(0, 3)) {
      if (!song.album) continue;
      const score = matchScore(ask, { title: song.title, artist: song.channel, duration: song.duration }, ask.renditionOf);
      if (score >= MIN_CONFIDENCE && (!found || score > found.score)) found = { song, score };
    }
    if (!found) { console.log("[metadata] YouTube Music search: no matching song"); return null; }
    const { song, score } = found;
    await ytmSlot(YTM_SEARCH_GAP_MS);
    const own = watchMetadata(await watchInfoFor(song.id).catch(() => { failed(); return null; }));
    const hit = own ?? musicMetadata({ title: song.title, artist: song.channel, album: song.album, year: song.year, cover: song.thumbnail });
    if (!hit) return null;
    hit.confidence = score;
    console.log(`[metadata] YouTube Music song ${song.id}: ${scoreLine(hit)}`);
    return withOriginalNames(hit, song.id, facts);
  } catch (err) {
    failed();
    console.error("[metadata] YouTube Music search error:", err);
    return null;
  }
}

const watched = new Map<string, MusicWatchInfo>();
function rememberWatch(videoId: string, info: MusicWatchInfo | null): void {
  keepPair(videoId, info);
  if (!info) return;
  watched.delete(videoId);
  watched.set(videoId, info);
  if (watched.size > 500) watched.delete(watched.keys().next().value!);
}

export interface MusicPairStore {
  get(videoId: string): MusicPair | undefined; put(videoId: string, p: MusicPair): void;
  searched?(videoId: string): number | undefined; markSearched?(videoId: string, at: number): void;
  putWords?(videoId: string, type: string, words: MusicWords): void;
  worded?(videoId: string): void;
}
let pairs: MusicPairStore | undefined;
export function setMusicPairStore(store: MusicPairStore | undefined): void { pairs = store; }

const wordsOfInfo = (i: MusicWatchInfo): MusicWords | undefined => i.title ? {
  title: i.title, artist: i.artist, ...(i.artists?.length ? { artists: i.artists } : {}) } : undefined;

function keepPair(videoId: string, info: MusicWatchInfo | null): void {
  if (!pairs) return;
  const at = Date.now(), cp = info?.counterpart, words = info ? wordsOfInfo(info) : undefined, cpWords = cp && wordsOfInfo(cp);
  try {
    pairs.put(videoId, { type: info?.type ?? "", ...(words ? { words } : {}),
                         ...(cp ? { pair: { videoId: cp.videoId, type: cp.type, title: cp.title } } : {}), at });
    if (info && cp) pairs.put(cp.videoId, { type: cp.type, ...(cpWords ? { words: cpWords } : {}),
                                            pair: { videoId, type: info.type, title: info.title }, at });
  } catch (e) { console.error("[metadata] pairing:", e); return; }
  if (words) pairs.worded?.(videoId);
  if (cp && cpWords) pairs.worded?.(cp.videoId);
}

onMusicWatch((info) => {
  const words = wordsOfInfo(info);
  if (!pairs?.putWords || !words || !info.type) return;
  try { pairs.putWords(info.videoId, info.type, words); } catch (e) { console.error("[metadata] words:", e); return; }
  pairs.worded?.(info.videoId);
});

const asInfo = (videoId: string, p: MusicPair): MusicWatchInfo | undefined => !p.type ? undefined : {
  videoId, type: p.type, title: p.words?.title ?? "", artist: p.words?.artist ?? "", cover: "",
  ...(p.words?.artists ? { artists: p.words.artists } : {}),
  ...(p.pair ? { counterpart: { videoId: p.pair.videoId, type: p.pair.type, title: p.pair.title, artist: "", cover: "" } } : {}),
};
const TRACK_TYPES = new Set(["ATV", "OMV", "OFFICIAL_SOURCE_MUSIC"]);
const wordless = (p: MusicPair) => !p.words && TRACK_TYPES.has(p.type);

export function storedPair(videoId: string): MusicWatchInfo | undefined {
  const known = watched.get(videoId);
  if (known) return known;
  const p = pairs?.get(videoId);
  return p && asInfo(videoId, p);
}

const PAIR_AGAIN_MS = 30 * 86_400_000;

export async function musicPair(videoId: string): Promise<MusicWatchInfo | undefined> {
  const known = watched.get(videoId);
  if (known) return known;
  const p = pairs?.get(videoId);
  const kept = p && (p.pair || Date.now() - p.at < PAIR_AGAIN_MS);
  if (p && kept && !wordless(p)) return asInfo(videoId, p);
  await ytmSlot(300);
  const info = await watchInfoFor(videoId);
  if (p && kept && !info?.title) return asInfo(videoId, p);
  rememberWatch(videoId, info);
  return info ?? undefined;
}

type VideoRow = SearchResult & { videoType?: string };
let videoSearch = (query: string): Promise<VideoRow[]> => searchVideosSignedOut(query);
export function __setVideoSearchForTest(fn: (query: string) => Promise<VideoRow[]>): void { videoSearch = fn; }

export async function searchedPair(videoId: string, query: string,
                                   pick: (rows: VideoRow[]) => VideoRow | undefined): Promise<MusicWatchInfo | undefined> {
  const p = pairs?.get(videoId);
  if (p?.pair) return asInfo(videoId, p);
  const last = pairs?.searched?.(videoId);
  if (last !== undefined && Date.now() - last < PAIR_AGAIN_MS) return undefined;
  await ytmSlot(YTM_SEARCH_GAP_MS);
  const hit = pick(await videoSearch(query));
  console.log(`[metadata] YouTube Music videos search for ${videoId}: ${hit ? `music video ${hit.id}` : "none"}`);
  const at = Date.now();
  try { pairs?.markSearched?.(videoId, at); } catch (e) { console.error("[metadata] pairing:", e); }
  if (!hit) return undefined;
  const artist = hit.artists?.[0] ?? hit.channel ?? "";
  const info: MusicWatchInfo = { videoId, type: "ATV", title: "", artist: "", cover: "",
    counterpart: { videoId: hit.id, type: "OMV", title: hit.title, artist, ...(hit.artists?.length ? { artists: hit.artists } : {}), cover: "" } };
  keepPair(videoId, info);
  return info;
}

export async function musicCounterpart(videoId: string): Promise<MusicWatchInfo | undefined> {
  const known = watched.get(videoId);
  if (known) return known;
  await ytmSlot(300);
  const info = await watchInfoFor(videoId);
  rememberWatch(videoId, info);
  return info ?? undefined;
}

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
    rememberWatch(videoId, info);
    const hit = watchMetadata(info);
    if (hit) {
      hit.confidence = 1;
      const paired = pairedTrack(info);
      console.log(`[metadata] YouTube Music hit (${info!.type}${paired ? ", from its audio track" : ""}): "${hit.artist}" - "${hit.cleanTitle}" [${hit.album}]${hit.year ? ` (${hit.year})` : ""}`);
      return facts ? withOriginalNames(hit, paired?.videoId ?? videoId, facts) : hit;
    }
    console.log(`[metadata] YouTube Music: no album for ${videoId} (${info?.type || "not listed"})`);
    return facts ? await searchedSong(info, facts) : null;
  } catch (err) {
    failed(); noAnswer("YouTube Music");
    console.error("[metadata] YouTube Music lookup error:", err);
    return null;
  }
}

export interface TagServices { ytmusic: boolean; musicbrainz: boolean; deezer: boolean;
                               acoustid?: boolean; acoustidKey?: string; acoustidUserKey?: string;
                               identifiers?: string[] }
export const ALL_SERVICES: TagServices = { ytmusic: true, musicbrainz: true, deezer: true };
const BUILT_IN = ["ytmusic", "musicbrainz", "deezer"] as const;
export type TagService = (typeof BUILT_IN)[number] | (string & {});

export type PluginIdentity = Identity;
export interface Identifiers {
  list(): string[];
  identify(sourceId: string, song: { title: string; artists: string[]; duration?: number; keys: SongKey[];
                                     copy?: { source: string; id: string; media: "sound" | "both" } }): Promise<PluginIdentity | null>;
}
let identifiers: Identifiers | null = null;
export function setIdentifiers(x: Identifiers | null): void { identifiers = x; }
const isBuiltIn = (service: string) => (BUILT_IN as readonly string[]).includes(service);
export function identifierPlugins(): string[] {
  try { return (identifiers?.list() ?? []).filter((id) => !isBuiltIn(id)); }
  catch { return []; }
}

export function lookupOrder(services: TagServices, videoId?: string): TagService[] {
  const out: TagService[] = [];
  if (services.ytmusic && videoId) out.push("ytmusic");
  out.push(...identifierPlugins().filter((id) => !services.identifiers || services.identifiers.includes(id)));
  if (services.musicbrainz) out.push("musicbrainz");
  if (services.deezer) out.push("deezer");
  return out;
}

async function lookupFrom(service: TagService, artist: string, title: string, videoId?: string, facts?: TrackFacts): Promise<TrackMetadata | null> {
  if (service === "ytmusic") return lookupYoutubeMusic(videoId!, facts);
  if (service === "musicbrainz") return lookupMusicBrainzOrLink(artist, title, facts);
  if (service === "deezer") return lookupDeezer(artist, title, facts?.duration, facts?.title);
  return lookupPlugin(service, artist, title, facts?.duration, facts?.title, facts?.copy);
}

async function lookupMusicBrainzOrLink(artist: string, title: string, facts?: TrackFacts): Promise<TrackMetadata | null> {
  const hit = await lookupMusicBrainz(artist, title, facts?.duration, facts?.title);
  if ((hit?.confidence ?? 0) >= MIN_CONFIDENCE || !facts?.video || mbGate.holding) return hit;
  const linked = await lookupMusicBrainzByVideo(facts.video).catch(() => null);
  return linked ?? hit;
}

export async function lookupPlugin(sourceId: string, artist: string, title: string, duration?: number, renditionOf?: string,
                                   copy?: { source: string; id: string }): Promise<TrackMetadata | null> {
  if (!identifiers) return null;
  const ask = askOf(artist, title, duration, renditionOf);
  console.log(`[metadata] ${sourceId} lookup: "${ask.artist}" - "${ask.title}"${copy ? ` (${copy.source}:${copy.id})` : ""}`);
  let a: PluginIdentity | null;
  try {
    a = await identifiers.identify(sourceId, { title: ask.title, artists: [ask.artist], ...(duration ? { duration } : {}), keys: [],
                                               ...(copy ? { copy: { ...copy, media: copy.source === "youtube" ? "both" as const : "sound" as const } } : {}) });
  } catch (err) {
    failed();
    console.error(`[metadata] ${sourceId} lookup error: ${String((err as Error)?.message ?? err).split("\n")[0]}`);
    return null;
  }
  if (!a?.title) return null;
  const credit = a.credit || a.artists?.filter(Boolean).join(", ") || "";
  const learned = identityNames(a, sourceId);
  const result: TrackMetadata = { ...(credit ? { artist: credit } : {}), cleanTitle: a.title, ...(a.album ? { album: a.album } : {}),
                                  ...(a.year ? { year: a.year } : {}), source: sourceId, ...(a.url ? { page: a.url } : {}),
                                  ...(a.keys.length ? { keys: a.keys } : {}),
                                  ...(learned.song.length || learned.artists.length ? { learned } : {}) };
  const titles = [a.title, ...learned.song.filter((n) => n.field === "title").map((n) => n.value)];
  const artists = [credit, ...learned.song.filter((n) => n.field === "artist").map((n) => n.value)];
  const sure = (t: string) => baseTitle(t) === baseTitle(ask.title) && (lengthScore(ask.duration, a!.duration) ?? 0) >= Math.exp(-0.2);
  result.confidence = a.byCopy && copy ? 1
    : credit ? Math.max(...titles.flatMap((t) => artists.map((c) => matchScore(ask, { title: t, artist: c, duration: a!.duration }, ask.renditionOf))))
    : Math.max(...titles.map((t) => matchScore(ask, { title: t, artist: sure(t) ? ask.artist : "", duration: a!.duration }, ask.renditionOf)));
  const mbid = a.keys.find((k) => k.kind === "mbid")?.value;
  console.log(`[metadata] ${sourceId} hit${a.byCopy && copy ? " by its copy" : ""}: ${scoreLine(result)}${a.duration ? `, ${a.duration} s` : ""}${mbid ? `, mbid ${mbid}` : ""}`);
  return result;
}

const heldBack = new AsyncLocalStorage<TrackMetadata[]>();

export async function collectHeldBack<T>(fn: () => Promise<T>): Promise<{ value: T; held: TrackMetadata[] }> {
  const held: TrackMetadata[] = [];
  const value = await heldBack.run(held, fn);
  return { value, held: held.sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0)) };
}

function confident(hit: TrackMetadata | null): hit is TrackMetadata {
  if (!hit) return false;
  if ((hit.confidence ?? 0) >= MIN_CONFIDENCE) return true;
  console.log(`[metadata] ${hit.source}: score ${hit.confidence ?? 0} < ${MIN_CONFIDENCE}, held for review: "${hit.artist}" - "${hit.cleanTitle}"`);
  if ((hit.confidence ?? 0) > 0) heldBack.getStore()?.push(hit);
  return false;
}

export function asLiveTake(result: TrackMetadata, videoTitle: string): TrackMetadata {
  if (!isLiveTake(videoTitle, result.cleanTitle || "") || isLive(result.album || "")) return result;
  const { album: _a, albumArt: _b, year: _c, isrc: _d, ...song } = result;
  if (song.names) song.names = { original: { ...song.names.original, album: undefined }, app: { ...song.names.app, album: undefined } };
  console.log(`[metadata] live: "${song.artist}" - "${song.cleanTitle}" without the album "${result.album}"`);
  return song;
}

export function lookupOne(service: TagService, artist: string, title: string, rawArtist: string | undefined,
                          services: TagServices, videoId?: string, facts?: TrackFacts): Promise<TrackMetadata | null> {
  const plugin = !isBuiltIn(service);
  const only: TagServices = { ytmusic: service === "ytmusic", musicbrainz: service === "musicbrainz", deezer: service === "deezer",
                              acoustid: false, identifiers: plugin ? [service] : [] };
  if (plugin ? !lookupOrder(services).includes(service) : !services[service as (typeof BUILT_IN)[number]]) return Promise.resolve(null);
  return lookupMetadata(artist, title, rawArtist, only, videoId, facts);
}

export async function lookupByName(service: TagService, artist: string, title: string, facts?: TrackFacts): Promise<TrackMetadata | null> {
  const { cleaned, wasInstrumental } = stripInstrumental(title);
  const hit = service === "ytmusic" ? await lookupYoutubeMusicByName(artist, cleaned, facts)
    : service === "musicbrainz" ? await lookupMusicBrainz(artist, cleaned, facts?.duration, facts?.title, { aliases: false })
    : service === "deezer" ? await lookupDeezer(artist, cleaned, facts?.duration, facts?.title)
    : await lookupPlugin(service, artist, cleaned, facts?.duration, facts?.title, facts?.copy);
  if (!confident(hit)) return null;
  const tagged = hit.source === "ytmusic" ? hit : maybeTagInstrumental(hit, wasInstrumental);
  return asLiveTake(tagged, facts?.title || title);
}

async function runLookupChain(artist: string, title: string, services: TagServices, videoId?: string, facts?: TrackFacts): Promise<TrackMetadata | null> {
  for (const service of lookupOrder(services, videoId)) {
    const hit = await lookupFrom(service, artist, title, videoId, facts);
    if (confident(hit)) return hit;
  }
  return null;
}

export async function lookupAlbumArt(artist: string, title: string, skipSource?: string, services: TagServices = ALL_SERVICES, videoId?: string, facts?: TrackFacts): Promise<string | null> {
  return (await lookupAlbumArtFrom(artist, title, skipSource, services, videoId, facts))?.url ?? null;
}

export async function lookupAlbumArtFrom(artist: string, title: string, skipSource?: string, services: TagServices = ALL_SERVICES,
                                         videoId?: string, facts?: TrackFacts): Promise<{ url: string; source: string } | null> {
  console.log(`[metadata] Album art fallback lookup: "${artist}" - "${title}" (skip: ${skipSource})`);
  for (const service of lookupOrder(services, videoId)) {
    if (service === skipSource || !isBuiltIn(service)) continue;
    const hit = await lookupFrom(service, artist, title, videoId, facts);
    if (confident(hit) && hit.albumArt) return { url: hit.albumArt, source: hit.source ?? service };
  }
  return null;
}

const INST_SUFFIX = /\s*[-–—]\s*(?:off\s*vocal(?:\s*ver(?:sion)?\.?)?|instrumental(?:\s*ver(?:sion)?\.?)?|karaoke|カラオケ|オフボーカル|inst\.?)\s*$/i;
const INST_PAREN = /\s*[（(](?:off\s*vocal(?:\s*ver(?:sion)?\.?)?|instrumental(?:\s*ver(?:sion)?\.?)?|karaoke|カラオケ|オフボーカル|inst\.?)[）)]/gi;

function stripInstrumental(title: string): { cleaned: string; wasInstrumental: boolean } {
  const wasInstrumental = INST_SUFFIX.test(title) || INST_PAREN.test(title);
  const cleaned = title.replace(INST_SUFFIX, "").replace(INST_PAREN, "").trim();
  return { cleaned, wasInstrumental };
}

function maybeTagInstrumental(result: TrackMetadata, instrumental: boolean): TrackMetadata {
  if (!instrumental || !result.cleanTitle) return result;
  if (/\b(?:instrumental|inst\.?|off\s*vocal|karaoke|カラオケ|オフボーカル)\b/i.test(result.cleanTitle)) return result;
  const { isrc: _isrc, ...rest } = result;
  return { ...rest, cleanTitle: `${result.cleanTitle} (Instrumental)` };
}

export async function lookupMetadata(artist: string, title: string, rawArtist?: string, services: TagServices = ALL_SERVICES, videoId?: string, facts?: TrackFacts): Promise<TrackMetadata | null> {
  const { cleaned: searchTitle, wasInstrumental } = stripInstrumental(title);
  const actualTitle = wasInstrumental ? searchTitle : title;

  if (!searchableTitle(actualTitle) && !searchableTitle(artist)) {
    console.log(`[metadata] Nothing searchable in "${artist}" - "${actualTitle}", skipping`);
    return null;
  }

  console.log(`[metadata] Starting lookup chain for: "${artist}" - "${actualTitle}"${wasInstrumental ? " (instrumental)" : ""}`);

  const result = await lookupChainTitles(artist, actualTitle, rawArtist, services, videoId, facts, wasInstrumental);
  return result && asLiveTake(result, facts?.title || title);
}

async function lookupChainTitles(artist: string, actualTitle: string, rawArtist: string | undefined,
                                 services: TagServices, videoId: string | undefined, facts: TrackFacts | undefined,
                                 wasInstrumental: boolean): Promise<TrackMetadata | null> {
  const result = await runLookupChain(artist, actualTitle, services, videoId, facts);
  if (result?.source === "ytmusic") return result;
  if (result) return maybeTagInstrumental(result, wasInstrumental);

  if (rawArtist && rawArtist !== artist) {
    console.log(`[metadata] Retrying with raw artist: "${rawArtist}" - "${actualTitle}"`);
    const retryResult = await runLookupChain(rawArtist, actualTitle, services, undefined, facts);
    if (retryResult) return maybeTagInstrumental(retryResult, wasInstrumental);
  }

  const titleOnly = services.deezer
    ? await lookupDeezerTitleOnly(actualTitle, rawArtist && rawArtist !== artist ? [artist, rawArtist] : [artist], facts?.duration, facts?.title)
    : null;
  if (confident(titleOnly)) return maybeTagInstrumental(titleOnly, wasInstrumental);

  const file = typeof facts?.file === "function" ? facts.file() : facts?.file;
  if (services.acoustid && file) {
    const byAudio = await lookupAcoustid(file, acoustidKey(services.acoustidKey), acoustidSlot, userAgent(), failed,
                                        services.acoustidUserKey ?? "");
    if (confident(byAudio)) return byAudio;
  }

  console.log(`[metadata] No results from any API for: "${artist}" - "${actualTitle}"`);
  return null;
}
