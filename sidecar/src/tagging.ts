import * as lib from "./library";
import * as meta from "./metadata";
import { localePref, namesListOf, tagServicesOf, type SettingsV2 } from "./settings";
import { chooseTags } from "./names/library-names";
import { aliasNames, artistLookupNames, ownCopyOf, type LearnedNames } from "./names/sources";
import type { MbAlias, Recording } from "./songs/match";
import { trustedHow } from "./songs/model";
import type { StoredName } from "./names/model";
import type { SongKey } from "./songs/model";
import { lookupRounds, type NameSource, type RoundResult, type RoundService } from "./songs/lookup-rounds";

export interface ArtistLearning {
  lookup(mbid: string): Promise<meta.MbArtist | null>;
  store(owners: Array<[string, StoredName[]]>): number;
  now(): number;
  log(m: string): void;
}

const artistLearning: ArtistLearning = {
  lookup: (mbid) => meta.mbArtist(mbid, lib.artistCache), store: (owners) => lib.storeArtistNames(owners), now: () => Date.now(),
  log: (m) => console.error(m),
};

export async function learnArtists(learned: LearnedNames | undefined, d: ArtistLearning = artistLearning): Promise<void> {
  const ids = [...new Set((learned?.artists ?? []).map((a) => /^artist:mb:(.+)$/.exec(a.owner)?.[1]).filter((x): x is string => !!x))];
  for (const id of ids) {
    let a: meta.MbArtist | null;
    try { a = await d.lookup(id); }
    catch (e) { d.log(`[tagging] artist ${id}: ${String(e).split("\n")[0]}`); return; }
    if (a) { const { owner, names } = artistLookupNames(a, d.now()); d.store([[owner, names]]); }
  }
}

export interface RecordingLearning {
  recording(mbid: string): Promise<Recording | null>;
  work(mbid: string): Promise<MbAlias[]>;
  held(t: lib.LibraryTrack): string[];
  store(copy: string, learned: LearnedNames): void;
  now(): number;
  log(m: string): void;
}

const recordingLearning: RecordingLearning = {
  recording: meta.mbRecording, work: meta.mbWorkAliases,
  held: (t) => (lib.claimsStore()?.keysOfSong(t.songId || `song:${t.id}`) ?? [])
    .filter((k) => k.kind === "mbid" && trustedHow(k.how)).map((k) => k.value),
  store: (copy, learned) => lib.storeRecordingNames(copy, learned), now: () => Date.now(), log: (m) => console.error(m),
};

const learnedRecordings = new Set<string>();
const LEARNED_RECORDINGS = 2000;

export async function learnRecordingNames(copy: string, rec: Recording, d: RecordingLearning = recordingLearning): Promise<void> {
  let work: MbAlias[] = [];
  if (rec.work) {
    try { work = await d.work(rec.work); }
    catch (e) { d.log(`[tagging] work ${rec.work}: ${String(e).split("\n")[0]}`); }
  }
  d.store(copy, aliasNames(rec, copy, d.now(), work));
  if (rec.mbid) {
    learnedRecordings.add(`${copy} ${rec.mbid}`);
    while (learnedRecordings.size > LEARNED_RECORDINGS) learnedRecordings.delete(learnedRecordings.values().next().value!);
  }
}

export async function learnRecordings(track: lib.LibraryTrack, found: string[], d: RecordingLearning = recordingLearning): Promise<void> {
  const copy = ownCopyOf(track);
  for (const mbid of new Set([...d.held(track), ...found].map((x) => x.toLowerCase()))) {
    if (learnedRecordings.has(`${copy} ${mbid}`)) continue;
    let rec: Recording | null;
    try { rec = await d.recording(mbid); }
    catch (e) { d.log(`[tagging] recording ${mbid}: ${String(e).split("\n")[0]}`); return; }
    if (rec) await learnRecordingNames(copy, { ...rec, mbid }, d);
  }
}

export function __resetLearnedRecordingsForTest(): void { learnedRecordings.clear(); }

type TagSettings = Pick<SettingsV2, "tagYoutubeMusic" | "tagMusicBrainz" | "tagDeezer"> &
  { ui?: Record<string, unknown>; names?: SettingsV2["names"] };

export interface MusicExtras { artists?: string[]; album?: string; albumId?: string; year?: number }

export function splitMusicExtras(track: any): { track: any; extras: MusicExtras } {
  const { artists, album, albumId, year, ...rest } = track;
  const extras: MusicExtras = {};
  if (Array.isArray(artists) && artists.length) extras.artists = artists.map(String);
  if (typeof album === "string" && album) extras.album = album;
  if (typeof albumId === "string" && albumId) extras.albumId = albumId;
  if (Number(year) > 0) extras.year = Number(year);
  if (extras.artists && Array.isArray(rest.artistIds) && rest.artistIds.length === extras.artists.length)
    return { track: { ...rest, artists: extras.artists }, extras };
  return { track: rest, extras };
}

export function videoIdOf(track: { id: string; youtubeId?: string; source?: string }): string | undefined {
  if (track.youtubeId) return track.youtubeId;
  if (track.source && track.source !== "youtube") return undefined;
  return /^[A-Za-z0-9_-]{11}$/.test(track.id) ? track.id : undefined;
}

function factsOf(track: lib.LibraryTrack): meta.TrackFacts {
  const video = videoIdOf(track);
  const copy = video ? { source: "youtube", id: video } : track.id.startsWith("local-") ? undefined : { source: track.source || "youtube", id: track.id };
  return { title: track.title, channel: track.channel, duration: track.duration || undefined,
           file: () => lib.localFileOf(lib.getTrackMetadata(track.id) ?? track), ...(copy ? { copy } : {}), ...(video ? { video } : {}) };
}

let taggedIsrc: ((t: lib.LibraryTrack, isrc: string) => void) | undefined;
export function setTaggedIsrc(f: ((t: lib.LibraryTrack, isrc: string) => void) | undefined): void { taggedIsrc = f; }

let lookingUp: ((t: lib.LibraryTrack) => void) | undefined;
export function setLookingUp(f: ((t: lib.LibraryTrack) => void) | undefined): void { lookingUp = f; }

let taggedKeys: ((t: lib.LibraryTrack, keys: SongKey[]) => void) | undefined;
export function setTaggedKeys(f: ((t: lib.LibraryTrack, keys: SongKey[]) => void) | undefined): void { taggedKeys = f; }

const AUTO_SPARES = ["manual", "file"] as const;

const HIT_OWN = ["names", "duration", "confidence", "tagInput"] as const;
const ALBUM_OWN = ["year", "albumArt", "albumArtFile"] as const;

async function store(track: lib.LibraryTrack, tagged: meta.TrackMetadata, artist: string, title: string,
                     s: TagSettings, videoId?: string): Promise<boolean> {
  const { isrc: _isrc, learned, keys, page, ...tags } = tagged;
  const result = chooseTags(tags, { list: namesListOf(s), appLang: localePref().hl });
  let artOrigin: string | undefined;
  if (result.albumArt) {
    let artFile = await lib.cacheAlbumArt(track.id, result.albumArt);
    if (!artFile && result.source) {
      const alt = await meta.lookupAlbumArtFrom(artist, title, result.source, tagServicesOf(s), videoId, factsOf(track));
      if (alt) {
        artFile = await lib.cacheAlbumArt(track.id, alt.url);
        if (artFile) { result.albumArt = alt.url; artOrigin = alt.source; }
      }
    }
    if (artFile) result.albumArtFile = artFile;
  }
  const was = lib.getTrackMetadata(track.id)?.metadata ?? track.metadata;
  const patch: meta.MetadataPatch = { ...result };
  for (const k of HIT_OWN) if (result[k] === undefined) patch[k] = null;
  if (result.album && result.album !== was?.album) for (const k of ALBUM_OWN) if (result[k] === undefined) patch[k] = null;
  if (!lib.updateTrackMetadata(track.id, patch, AUTO_SPARES, { answer: true, ...(artOrigin ? { origins: { albumArt: artOrigin } } : {}) })) return false;
  lib.storeTrackNames(track.id, learned);
  if (page && result.source) lib.storeSourcePage(track, result.source, page);
  if (keys?.length) taggedKeys?.(track, keys);
  void learnArtists(learned);
  void learnRecordings(track, (keys ?? []).filter((k) => k.kind === "mbid").map((k) => k.value))
    .catch((e) => console.error(`[tagging] recordings of ${track.id}: ${String(e).split("\n")[0]}`));
  return true;
}

export function asksOf(track: lib.LibraryTrack): Array<{ artist: string; title: string }> {
  const out: Array<{ artist: string; title: string }> = [];
  const add = (m: meta.TrackMetadata, raw: string) => {
    const a = { artist: m.artist || track.channel, title: m.cleanTitle || raw };
    if (!out.some((x) => x.artist === a.artist && x.title === a.title)) out.push(a);
  };
  const words = lib.ownWords(track), parsed = meta.suggestMetadata(track.title, track.channel);
  if (words.cleanTitle !== parsed.cleanTitle || words.artist !== parsed.artist) add(words, track.title);
  const own = lib.uploaderTitleOf(track);
  if (own) add(meta.suggestMetadata(own, track.channel), own);
  add(meta.suggestMetadata(track.title, track.channel), track.title);
  return out;
}

export interface LookupAnswer { hits: meta.TrackMetadata[]; error?: string; soundError?: string }

export interface LookupAllDeps {
  sound?(t: lib.LibraryTrack): Promise<{ hit: meta.TrackMetadata | null; error?: string }>;
  recording?(t: lib.LibraryTrack): string | undefined;
  names?(t: lib.LibraryTrack): NameSource[];
  recordings?(t: lib.LibraryTrack, found: string[]): Promise<void>;
  signal?: AbortSignal;
  early?(hit: meta.TrackMetadata): void;
  log(m: string): void;
}

type Found = { hit: meta.TrackMetadata };

function answerNames(f: Found, from: string): NameSource | undefined {
  const h = f.hit;
  const titles = [h.names?.original?.cleanTitle, h.names?.app?.cleanTitle,
                  ...(h.learned?.song ?? []).filter((n) => n.field === "title" && n.role !== "reading" && n.role !== "sort").map((n) => n.value)];
  const artists = [h.names?.original?.artist, h.names?.app?.artist,
                   ...(h.learned?.song ?? []).filter((n) => n.field === "artist" && n.role !== "reading" && n.role !== "sort").map((n) => n.value)];
  return { from, title: h.cleanTitle, artist: h.artist, titles: titles.filter((x): x is string => !!x), artists: artists.filter((x): x is string => !!x) };
}

export async function lookupAll(track: lib.LibraryTrack, s: TagSettings, d: LookupAllDeps): Promise<LookupAnswer> {
  lookingUp?.(track);
  const asks = asksOf(track);
  const services = { ...tagServicesOf(s), acoustid: false };
  const videoId = services.ytmusic ? videoIdOf(track) : undefined;
  const cleanChannel = track.channel.replace(/\s*-\s*Topic$/, "");
  const rawOf = (artist: string) => (artist !== cleanChannel ? cleanChannel : undefined);
  const facts = factsOf(track);
  const firstOf = async (svc: meta.TagService): Promise<meta.TrackMetadata | null> => {
    for (const [i, a] of asks.entries()) {
      if (i && svc === "ytmusic") break;
      const hit = await meta.lookupOne(svc, a.artist, a.title, rawOf(a.artist), services, videoId, facts);
      if (hit) return hit;
    }
    return null;
  };
  let soundError: string | undefined, chainError: string | undefined;
  const said = (e: unknown) => String((e as Error)?.message ?? e);
  const asFound = (hit: meta.TrackMetadata | null): Found | null => (hit ? { hit } : null);
  const refused = new Set<string>();
  const NAME: Record<meta.TagService, string> = { ytmusic: "YouTube Music", musicbrainz: "MusicBrainz", deezer: "Deezer" };
  const rounds: Array<RoundService<Found>> = meta.lookupOrder(services, videoId).map((svc) => ({
    id: svc,
    first: async () => {
      const { value, unanswered } = await meta.collectUnanswered(() => firstOf(svc).then(asFound, (e) => { chainError = said(e); return null; }));
      if (unanswered.includes(NAME[svc])) refused.add(svc);
      if (value || svc !== "musicbrainz") return value;
      const video = facts.video, held = d.recording?.(track);
      const known = (video ? await meta.lookupMusicBrainzByVideo(video).catch(() => null) : null)
        ?? (held ? await meta.lookupMusicBrainzRecording(held) : null);
      if (known) refused.delete(svc);
      return asFound(known);
    },
    refused: () => refused.has(svc),
    byName: async (p) => {
      const { value, unanswered } = await meta.collectUnanswered(() => meta.lookupByName(svc, p.artist, p.title, facts));
      if (!value && unanswered.includes(NAME[svc])) throw new meta.UnansweredError([NAME[svc]]);
      refused.delete(svc);
      return asFound(value);
    },
  }));
  if (d.sound) {
    const sound = d.sound;
    rounds.push({ id: "acoustid", first: async () => {
      const r = await sound(track).catch((e): { hit: null; error: string } => ({ hit: null, error: said(e) }));
      if (r.error) soundError = r.error;
      return asFound(r.hit);
    } });
  }
  const applied = (h: meta.TrackMetadata): meta.TrackMetadata =>
    ({ ...named(h, s), ...(h.learned && h.source !== "musicbrainz" ? { learned: h.learned } : {}), ...(h.page ? { page: h.page } : {}) });
  const stop = d.signal;
  if (stop) for (const r of rounds) {
    const first = r.first, byName = r.byName;
    r.first = async () => (stop.aborted ? null : first());
    if (byName) r.byName = async (p) => (stop.aborted ? null : byName(p));
  }
  const results = await lookupRounds(rounds, {
    words: answerNames, more: () => (d.names ?? lib.lookupNamesOf)(track), log: (m) => d.log(`${m.replace("[lookup]", `[lookup] ${track.id}`)}`),
    asked: asks.flatMap((a) => [a, ...(rawOf(a.artist) ? [{ title: a.title, artist: rawOf(a.artist)! }] : [])]),
    clean: (t, a) => meta.cleanForQuery(a, t),
    ...(d.early ? { hit: (r: RoundResult<Found>) => { if (!stop?.aborted && r.hit) d.early!(applied(r.hit.hit)); } } : {}),
  });
  if (stop?.aborted) return { hits: [], error: "skipped" };
  const chainOrder = meta.lookupOrder(services, videoId) as string[];
  const hitOf = (r: RoundResult<Found>) => r.hit?.hit;
  const second = results.filter((r) => r.round === 2 && hitOf(r)).reverse();
  const sound = results.filter((r) => r.round === 1 && r.id === "acoustid" && hitOf(r));
  const chain = results.filter((r) => r.round === 1 && chainOrder.includes(r.id) && hitOf(r)).reverse();
  const found: string[] = [];
  const hits = [...second, ...sound, ...chain].map((r) => {
    const h = hitOf(r)!;
    if (h.keys?.length) taggedKeys?.(track, h.keys);
    if (h.isrc) taggedIsrc?.(track, h.isrc);
    const mbid = h.keys?.find((k) => k.kind === "mbid")?.value;
    if (mbid) found.push(mbid);
    d.log(`[lookup] ${track.id}: ${r.id} ${r.round === 2 ? `by "${r.by!.artist}" - "${r.by!.title}" (from ${r.by!.from})` : "as asked"}: "${h.artist}" - "${h.cleanTitle}"${h.album ? ` [${h.album}]` : ""}${mbid ? ` mbid ${mbid}` : ""}${h.isrc ? ` isrc ${h.isrc}` : ""}`);
    return applied(h);
  });
  await (d.recordings ?? learnRecordings)(track, found).catch((e) => d.log(`[lookup] ${track.id}: recordings: ${String(e).split("\n")[0]}`));
  const unanswered = [...refused].filter((svc) => !results.some((r) => r.id === svc && r.hit)).map((svc) => NAME[svc as meta.TagService]);
  if (!chainError && unanswered.length) chainError = new meta.UnansweredError(unanswered).message;
  return { hits, ...(chainError ? { error: chainError } : {}), ...(soundError ? { soundError } : {}) };
}

export function named(value: meta.TrackMetadata, s: TagSettings): meta.TrackMetadata {
  const { isrc: _i, learned: _l, keys: _k, page: _p, ...tags } = value;
  return chooseTags(tags, { list: namesListOf(s), appLang: localePref().hl });
}

export async function settleReview(track: lib.LibraryTrack, accept: boolean, s: TagSettings): Promise<boolean> {
  const held = track.review?.result;
  if (!held) return false;
  lib.setTrackReview(track.id, null);
  if (!accept || track.metadata?.source === "manual") return true;
  const tagInput = track.metadata?.tagInput;
  const heuristic = lib.ownWords(track);
  await store(track, { ...held, ...(tagInput ? { tagInput } : {}) },
              heuristic.artist || track.channel, heuristic.cleanTitle || track.title, s, videoIdOf(track));
  return true;
}
