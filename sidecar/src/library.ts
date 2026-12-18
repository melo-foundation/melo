import { dataDir, envSet } from "./env";
import { join, basename, extname } from "path";
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, copyFileSync, unlinkSync, renameSync,
         accessSync, statSync, openSync, writeSync, closeSync, constants as fsConstants, rmSync } from "fs";
import { writeFileAtomic, backupOnce, backupPath } from "./atomic";
import { isSharedDownload, loadSharedDownloads, removeOwnFile, shareDownloads } from "./shared-downloads";
import { LibraryDb, ownSong, setSortKeysOf, type LibraryChanges, type MergeCounts, type MusicPair, type MusicWords, type SortKey } from "./library-db";
import { downloadRules, sourceLibrary } from "./library-merge";
import { isSafeIdForPath, storageStemForTrack } from "./trackid";
import { createHash, randomUUID } from "crypto";
import { pathToFileURL, fileURLToPath } from "url";
import { updateOnEvidence, ytdlp } from "./ytdlp";
import { AUDIO_FORMAT } from "./ytdlp-proc";
import { artSourcesStoredOf, detailsStoredOf, identitySettingsOf, loadSettings, localePref, namesListOf, namesPatch, saveSettings, type IdentitySettings,
         type SettingsV2 } from "./settings";
import { fileSourceKey, plainDownload, playSettingsOf, streamKey, type Copy } from "./songs/copies";
import { canDecode, fileDecodable, formatName, formatOf, transcodeFor, type Transcode } from "./decodable";
import { cleanChannelAsArtist, patchMetadata, suggestMetadata, type MetadataPatch, type TrackMetadata } from "./metadata-heuristic";
import { project, resolve, type ClaimReader, type Projected } from "./claims/resolve";
import { ART_SOURCES, ART_SOURCES_DEFAULT, DETAILS_DEFAULT, artSourcesOrder, detailsOrder, rankOf, sourceIdOf, sourceOfCopy } from "./claims/rank";
import { isVideoPicture, pickArt, type ArtCandidate } from "./claims/art";
import { tidyLatin } from "./readings/tidy";
import { projected, reader, seedClaims, seedTrack, type Seeded } from "./claims/migrate";
import { claimText, FIELD_OF, userSubject, viaOfSource, type ClaimField } from "./claims/store";
import { MATCH_RULES } from "./songs/match";
import type { ArtistCache, MbArtist } from "./metadata";
import { LibraryNames, chooseTags, namesGen, serverAlbum, type AutoName, type NamesSettings, type ShownNames, type ShownRow } from "./names/library-names";
import { albumOwner, fold, langOf, splitTwoScripts, type NameField, type NameOrigin, type StoredName } from "./names/model";
import { artistLookupNames, namesOfTrack, refiledMbTitles, ownCopyOf, pageNames, pairNames, type LearnedNames, type PagePair } from "./names/sources";
import type { NamesLibrary, ReadingsLibrary } from "./names/queue";
import { uploadedNames, uploadedOf } from "./names/uploaded";
import { trackWords, type TrackWords } from "./names/music-words";
import { storedCreatorNames } from "./subscriptions";
import { writeFileTags, writeEditedTags, editsTags, fileTagsOf, readFileTags, probeAudio, probeVideo, measureLoudness, LoudnessUnavailable, type AlbumPlace, type FileTagEdits, type FileTags, type ReadTags } from "./file-tags";
import { fetchPublic, publicUrl } from "./songs/urls";
import { hasPair, isNoCopyId, levelsOf, listedQuality, normalizeQuality, sameQuality, withMeasured, type Levels, type Measure, type Quality, type SongLink,
         type StoredKey } from "./songs/model";
import type { SongStore } from "./songs/merge";
import { noCopyError } from "./songs/play";
import { qualityLabel } from "./songs/quality";
import { timeoutSignal } from "./request-timeout";
import { isImportedPlaylist } from "./source-import";
import { ArtistLinks } from "./artists/links";
import { youtubeWatchUrlFor } from "./youtube-url";


export interface LibraryTrack {
  id: string;
  title: string;
  channel: string;
  duration: number;
  thumbnail: string;
  thumbnailFile?: string;
  downloaded: boolean;
  fileName?: string;
  addedAt: number;
  metadata?: TrackMetadata;
  review?: { result: TrackMetadata; at: number };
  youtubeId?: string;
  channelId?: string;
  artistIds?: string[];
  artists?: string[];
  channelChecked?: number;
  ownFile?: boolean;
  handTags?: Array<keyof FileTags>;
  videoFile?: string;
  videoQuality?: Quality;
  videoStill?: true;
  fileFrom?: string;
  localVideo?: string;
  localVideoQuality?: Quality;
  source?: string;
  pageUrl?: string;
  privateLink?: boolean;
  videoOffsetMs?: number;
  songId?: string;
  songLink?: SongLink;
  fileQuality?: Quality;
  levelsChecked?: number;
  levelsRev?: string;
  tagsWritten?: string;
  fileNames?: { title?: string; artist?: string; album?: string };
  peakChecked?: number;
  placeChecked?: number;
  streamQuality?: Quality;
  listedQuality?: Quality;
  streamLevels?: Levels;
  published?: string;
  live?: boolean;
}

export interface LibraryPlaylist {
  playlistId: string;
  title: string;
  thumbnail: string;
  trackIds: string[];
  addedAt: number;
}

export interface LibraryData {
  tracks: LibraryTrack[];
  playlists: LibraryPlaylist[];
}

let library: LibraryData = { tracks: [], playlists: [] };
let downloadPath = "";
const byId = new Map<string, LibraryTrack>();
const bySong = new Map<string, LibraryTrack[]>();
let place = new WeakMap<LibraryTrack, number>();
let nextPlace = 0;

const songsMovedListeners = new Set<() => void>();
export function onSongsMoved(fn: () => void): () => void {
  songsMovedListeners.add(fn);
  return () => { songsMovedListeners.delete(fn); };
}
function songsMoved(): void { for (const f of songsMovedListeners) f(); }

function fileSong(t: LibraryTrack): void {
  songsMoved();
  if (!place.has(t)) place.set(t, nextPlace++);
  const k = t.songId || ownSong(t.id), at = place.get(t)!;
  let list = bySong.get(k);
  if (!list) bySong.set(k, list = []);
  let i = list.length;
  while (i > 0 && place.get(list[i - 1])! > at) i--;
  list.splice(i, 0, t);
}

function unfileSong(t: LibraryTrack): void {
  songsMoved();
  const k = t.songId || ownSong(t.id), list = bySong.get(k);
  const i = list ? list.indexOf(t) : -1;
  if (i < 0) return;
  list!.splice(i, 1);
  if (!list!.length) bySong.delete(k);
}
let db: LibraryDb | null = null;
let store: "db" | "json" = "json";
const pending: LibraryChanges = { tracks: [], dropTracks: [], playlists: [], dropPlaylists: [] };

const libraryJsonPath = () => join(dataDir(), "library.v2.json");
const libraryDbPath = () => join(dataDir(), "library.db");

const loadedListeners: Array<() => void> = [];
function setLibrary(data: LibraryData): void {
  library = data;
  byId.clear();
  bySong.clear();
  place = new WeakMap();
  nextPlace = 0;
  for (const t of library.tracks) {
    t.songId ||= ownSong(t.id);
    if (!byId.has(t.id)) byId.set(t.id, t);
    fileSong(t);
  }
  for (const f of loadedListeners) f();
}

export function onLibraryLoaded(f: () => void): void {
  loadedListeners.push(f);
  f();
}

export function trackById(id: string): LibraryTrack | undefined {
  return byId.get(id);
}

export function keptCopy(trackId: string): string | undefined {
  const t = byId.get(trackId);
  if (!t || !db) return undefined;
  const key = db.songData(t.songId || ownSong(t.id)).playFrom;
  return typeof key === "string" && key ? key : undefined;
}

export function setKeptCopy(trackId: string, key: string | null): boolean {
  const t = byId.get(trackId);
  if (!t || !db) return false;
  const song = t.songId || ownSong(t.id);
  const { playFrom: _was, ...data } = db.songData(song);
  db.setSongData(song, key ? { ...data, playFrom: key } : data);
  return true;
}

export function initLibrary(dlPath: string): void {
  downloadPath = dlPath;
  mkdirSync(downloadPath, { recursive: true });
  mkdirSync(join(downloadPath, "thumbs"), { recursive: true });
  mkdirSync(join(downloadPath, "albumart"), { recursive: true });
  mkdirSync(join(downloadPath, VIDEO_DIR), { recursive: true });
  saveDisabled = false;
  unreadable.clear();
  resetLevels();
  setLibrary(openLibrary());
  loadSharedDownloads(dataDir(), downloadPath);
  if (store === "json" && !libraryReadFailed) migrateLibrary();
  claimLibrary();
  retidyReadings();
  rereadUploaderTitles();
  rereadMusicWords();
  ownAlbums();
  uploadYears();
  songReleases();
  validateDownloads();
  if (db) namesFor(db).preload(library.tracks.map(songOfTrack));
  startPieceIndex();
  settleSearchSoon();
}

let searchToSettle: LibraryDb | null = null;
let settleTimer: ReturnType<typeof setTimeout> | null = null;
const SETTLE_FALLBACK_MS = 10_000;

function settleSearchSoon(): void {
  searchToSettle = db;
  if (settleTimer) clearTimeout(settleTimer);
  settleTimer = setTimeout(libraryAnswered, SETTLE_FALLBACK_MS);
  settleTimer.unref?.();
}

let settled: Promise<void> = Promise.resolve();
export function searchSettled(): Promise<void> { return settled; }

export function libraryAnswered(): void {
  const at = searchToSettle;
  if (!at) return;
  searchToSettle = null;
  if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
  let done!: () => void;
  settled = new Promise((ok) => { done = ok; });
  setImmediate(() => settleSearch(at, done));
}

let sliceMs = 50;
export function __setSettleSliceForTest(ms: number): void { sliceMs = ms; }

function settleSearch(at: LibraryDb, done: () => void): void {
  const work = settleWork(at);
  const step = (): void => {
    if (db !== at) { done(); return; }
    const end = performance.now() + sliceMs;
    try {
      for (;;) {
        if (work.next().done) { done(); return; }
        if (performance.now() >= end) break;
      }
    } catch (e) { console.error("[library] settle:", e); done(); return; }
    setImmediate(step);
  };
  step();
}

function* settleWork(at: LibraryDb): Generator<void> {
  let touched = new Set<string>();
  try {
    const pass = namesPass(at);
    touched = pass.touched;
    while (pass.step()) yield;
  } catch (e) { console.error("[library] names:", e); }
  yield;
  const v = view, filtered = v.filter.trim() !== "";
  const before = filtered ? at.query(v.sort, v.asc, v.filter, v.perSong) : "";
  try { yield* rekeyNames(at, touched); } catch (e) { console.error("[library] sort keys:", e); }
  try { yield* pickRulesOnce(at); } catch (e) { console.error("[library] names re-filed:", e); }
  const ms = performance.now();
  if (!(yield* at.settleSearchSteps())) return;
  process.stderr.write(`[library] search rows ready in ${Math.round(performance.now() - ms)} ms\n`);
  if (!filtered || db !== at) return;
  const after = at.query(v.sort, v.asc, v.filter, v.perSong);
  if (after === before) return;
  const was = new Set(before.split("\n").filter(Boolean)), now = new Set(after.split("\n").filter(Boolean));
  const moved = new Set([...was].filter((id) => !now.has(id)).concat([...now].filter((id) => !was.has(id))));
  queueDelta({ tracks: library.tracks.filter((t) => moved.has(t.id)), dropTracks: [], playlists: [], dropPlaylists: [] });
}

const NAMES_BATCH = 100;

const NAMES_STORED = "names.v1";
const KEYS_GEN = "keys.gen";
const keysGen = namesGen;

interface NamesPass { touched: Set<string>; step(): boolean }

function namesPass(d: LibraryDb): NamesPass {
  const first = d.getMeta(NAMES_STORED) !== "1";
  if (first) { namesOrderOnce(); creatorsOnce(d); }
  const s = namesSettings(), n = namesFor(d), at = Date.now(), ms = performance.now();
  const stale = first ? new Set<string>() : d.staleSongs();
  const named = first ? new Set<string>() : d.songsNamed("source");
  const due = library.tracks.filter((t) => stale.has(songOfTrack(t)) || !named.has(songOfTrack(t)));
  const touched = new Set(due.map(songOfTrack));
  let i = 0;
  return { touched, step() {
    const part = due.slice(i, i += NAMES_BATCH), last = i >= due.length;
    n.preload(part.map(songOfTrack));
    const before = part.map((t) => n.shown(t, s));
    d.searchLater(() => d.tx(() => {
      const put = new Map<string, StoredName[]>();
      for (const t of part) {
        const song = songOfTrack(t);
        const names = stale.has(song) ? freshNames(d, t, undefined, at, s.appLang) : namesOfTrack(t, s.appLang, at);
        put.set(song, [...put.get(song) ?? [], ...names]);
      }
      d.putNamesMany(put);
      if (last && first) d.setMeta(NAMES_STORED, "1");
    }));
    n.preload(part.map(songOfTrack));
    const rows: ShownRow[] = [];
    part.forEach((t, k) => {
      const now = n.shown(t, s), was = before[k];
      if (now.title !== was.title || now.artist !== was.artist || now.album !== was.album)
        rows.push({ id: t.id, shownTitle: now.title, shownArtist: now.artist, shownAlbum: now.album });
    });
    for (const r of rows) n.noteSent(r.id, { title: r.shownTitle, artist: r.shownArtist, album: r.shownAlbum });
    if (rows.length && !saveDisabled && !libraryReadFailed) shownListener?.(rows);
    if (last && due.length)
      process.stderr.write(`[library] names stored for ${due.length} tracks in ${Math.round(performance.now() - ms)} ms\n`);
    return !last;
  } };
}

function* rekeyNames(d: LibraryDb, songs: Set<string>): Generator<void> {
  const all = d.getMeta(KEYS_GEN) !== keysGen(namesSettings());
  yield* rekeyAll(d, all ? [...library.tracks] : library.tracks.filter((t) => songs.has(songOfTrack(t))));
  if (all) d.setMeta(KEYS_GEN, keysGen(namesSettings()));
}

function* rekeyAll(d: LibraryDb, tracks: LibraryTrack[]): Generator<void, LibraryTrack[]> {
  const moved: LibraryTrack[] = [];
  for (let i = 0; i < tracks.length; i += NAMES_BATCH) {
    const part = tracks.slice(i, i + NAMES_BATCH).filter((t) => byId.get(t.id) === t);
    moved.push(...rekey(d, namesFor(d), part, namesSettings()));
    yield;
  }
  return moved;
}

const NAMES_PICK = "names.pick";
const NAMES_PICK_RULES = "6";
const ARTIST_LATIN_RULES = 6;

function* pickRulesOnce(d: LibraryDb): Generator<void> {
  const was = d.getMeta(NAMES_PICK);
  if (was === NAMES_PICK_RULES) return;
  const titled = d.refileMbTitles((stale, recordings, langs) => refiledMbTitles(stale, recordings, langs, Date.now()));
  yield;
  const songs = [...d.refileVocadbAliases(), ...titled,
                 ...d.refileMbSortNames((a) => artistLookupNames(a, Date.now()).names.filter((n) => n.role === "romanised"))];
  yield;
  const artists = Number(was ?? 0) < ARTIST_LATIN_RULES;
  if (artists) yield* rekeyNames(d, new Set(library.tracks.map(songOfTrack)));
  else if (titled.length) yield* rekeyNames(d, new Set(titled));
  const retagged = db === d && (songs.length || artists || namesSettings().list.indexOf("latin") < 2) ? yield* applyNamesSteps(d) : 0;
  d.setMeta(NAMES_PICK, NAMES_PICK_RULES);
  if (songs.length || retagged) process.stderr.write(`[library] names re-filed: ${songs.length} songs and artists, ${retagged} tracks retagged\n`);
}

function creatorsOnce(d: LibraryDb): void {
  try {
    const { hl, names } = storedCreatorNames(), at = Date.now();
    d.putNamesMany(names.map(([id, name]) => [`artist:yt:${id}`, pageNames(name, "", hl || namesSettings().appLang, at)]));
  } catch (e) { console.error("[library] creator names:", e); }
}

function namesOrderOnce(): void {
  try {
    const s = loadSettings();
    if (!Array.isArray(s.names)) saveSettings(namesPatch(namesListOf(s)));
  } catch (e) { console.error("[library] names order:", e); }
}

const PIECE_BATCH = 20;
const PIECE_GAP_MS = 100;
let pieceTimer: ReturnType<typeof setTimeout> | null = null;

function startPieceIndex(): void {
  stopPieceIndex();
  const step = () => {
    pieceTimer = null;
    if (!db || store !== "db" || libraryReadFailed) return;
    try { if (!db.indexPrints(PIECE_BATCH)) return; }
    catch (e) { console.error("[library] print index:", e); return; }
    pieceTimer = setTimeout(step, PIECE_GAP_MS);
    pieceTimer.unref?.();
  };
  pieceTimer = setTimeout(step, PIECE_GAP_MS);
  pieceTimer.unref?.();
}

function stopPieceIndex(): void {
  if (pieceTimer) clearTimeout(pieceTimer);
  pieceTimer = null;
}

let libraryReadFailed = false;

function parseLibrary(raw: string): LibraryData {
  const parsed = JSON.parse(raw);
    return {
      tracks: Array.isArray(parsed.tracks) ? parsed.tracks : [],
      playlists: Array.isArray(parsed.playlists) ? parsed.playlists : [],
    };
}

function loadLibrary(): LibraryData {
  const path = libraryJsonPath();
  if (!existsSync(path)) return { tracks: [], playlists: [] };
  try {
    return parseLibrary(readFileSync(path, "utf-8"));
  } catch (e) {
    const bak = backupPath(path);
    if (bak) {
      try {
        const recovered = parseLibrary(readFileSync(bak, "utf-8"));
        process.stderr.write(`[library] ${path} is unreadable; recovered ${recovered.tracks.length} tracks from the backup\n`);
        return recovered;
      } catch { }
    }
    libraryReadFailed = true;
    process.stderr.write(`[library] ${path} exists but will not parse (${String(e)}). NOT overwriting it; this session starts empty and will not save.\n`);
    return { tracks: [], playlists: [] };
  }
}

function unique(data: LibraryData): LibraryData {
  const seenT = new Set<string>(), seenP = new Set<string>();
  const tracks = data.tracks.filter((t) => t && typeof t.id === "string" && !seenT.has(t.id) && !!seenT.add(t.id));
  const playlists = data.playlists.filter((p) => p && typeof p.playlistId === "string" && !seenP.has(p.playlistId) && !!seenP.add(p.playlistId));
  const dropped = data.tracks.length - tracks.length + data.playlists.length - playlists.length;
  if (dropped) process.stderr.write(`[library] ${dropped} repeated entries left out\n`);
  return { tracks, playlists };
}

function checkedQualities(data: LibraryData): LibraryData {
  for (const t of data.tracks) {
    for (const k of ["streamQuality", "listedQuality"] as const) {
      if (t[k] === undefined) continue;
      const q = normalizeQuality(t[k]);
      if (q) t[k] = q; else delete t[k];
    }
  }
  return data;
}

function openLibrary(): LibraryData {
  db?.close(); db = null;
  libraryReadFailed = false;
  const dbPath = libraryDbPath();
  if (existsSync(dbPath)) {
    try {
      db = new LibraryDb(dbPath);
      store = "db";
      return checkedQualities(db.loadAll());
    } catch (e) {
      db?.close(); db = null;
      libraryReadFailed = true;
      process.stderr.write(`[library] ${dbPath} will not open (${String(e)}). NOT overwriting it; this session starts empty and will not save.\n`);
      store = "db";
      return { tracks: [], playlists: [] };
    }
  }
  store = "json";
  const data = checkedQualities(unique(loadLibrary()));
  db = new LibraryDb(":memory:");
  db.replaceAll(data);
  return data;
}

let migrateError = "";
let failedOnceForTest = false;

export function libraryStatus(): { store: "db" | "json"; migrateError: string; tracks: number } {
  return { store, migrateError: store === "json" ? migrateError : "", tracks: library.tracks.length };
}

export function migrateLibrary(): { ok: boolean; tracks?: number; playlists?: number; error?: string } {
  if (store === "db") return { ok: true, tracks: library.tracks.length, playlists: library.playlists.length };
  if (libraryReadFailed) return { ok: false, error: "library.v2.json cannot be read" };
  const dbPath = libraryDbPath(), tmp = `${dbPath}.migrating-${process.pid}`;
  const data = unique(library);
  let made: LibraryDb | null = null;
  try {
    if (MELO_DEV_SWITCHES && process.env.MELO_LIBRARY_MIGRATE_FAIL === "1" && !failedOnceForTest) {
      failedOnceForTest = true;
      throw new Error("forced by MELO_LIBRARY_MIGRATE_FAIL");
    }
    made = new LibraryDb(tmp);
    made.replaceAll(data);
    made.setMeta("migratedFrom", "library.v2.json");
    made.setMeta("migratedAt", String(Date.now()));
    made.close(); made = null;
    db?.copyPlaysTo(tmp);
    renameSync(tmp, dbPath);
    db?.close();
    db = new LibraryDb(dbPath);
    store = "db";
    settleSearchSoon();
    for (const t of data.tracks) { delete t.localVideo; delete t.videoOffsetMs; delete t.localVideoQuality; }
    setLibrary(data);
    migrateError = "";
    wholeChanged();
    process.stderr.write(`[library] migrated ${data.tracks.length} tracks and ${data.playlists.length} playlists into library.db\n`);
    return { ok: true, tracks: data.tracks.length, playlists: data.playlists.length };
  } catch (e) {
    made?.close();
    for (const f of [tmp, `${tmp}-wal`, `${tmp}-shm`]) try { unlinkSync(f); } catch { }
    migrateError = String((e as Error)?.message ?? e);
    process.stderr.write(`[library] migration failed, running from library.v2.json: ${migrateError}\n`);
    process.stderr.write("[video] video links and copy leads last this session only while the library runs from library.v2.json\n");
    return { ok: false, error: migrateError };
  }
}

export function mergeLibraryFrom(dir: string, theirDownloads: string): MergeCounts & { shared: number } {
  if (!db || store !== "db" || libraryReadFailed) throw new Error("This library can't take a merge until library.db opens");
  if (downloadsRunning()) throw new Error("Downloads are running. Try again when they finish.");
  saveLibraryNow();
  const work = join(dataDir(), `merge-work-${process.pid}`);
  try {
    const path = sourceLibrary(dir, work, (text) => checkedQualities(unique(parseLibrary(text))));
    if (!path) return { tracks: 0, songs: 0, playlists: 0, playlistTracks: 0, plays: 0, likes: 0, shared: 0 };
    const rules = downloadRules(theirDownloads, downloadPath);
    const counts = db.mergeFrom(path, rules);
    const shared = shareDownloads(dataDir(), rules.shared);
    const dl = downloadPath;
    closeLibrary();
    initLibrary(dl);
    wholeChanged();
    process.stderr.write(`[library] merged from ${dir}: ${counts.tracks} tracks (${counts.songs} songs), ${counts.playlists} playlists, `
      + `${counts.plays} plays, ${counts.likes} likes; ${shared} files shared\n`);
    return { ...counts, shared };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

let view: { sort: SortKey; asc: boolean; filter: string; perSong: boolean } = { sort: "addedAt", asc: false, filter: "", perSong: false };
const viewKey = (v: typeof view) => `${v.sort}|${v.asc ? 1 : 0}|${v.filter}`;

function mergeOn(): boolean {
  return identitySettings().merge !== "off";
}

export function identitySettings(): IdentitySettings {
  const s = identitySettingsOf(loadSettings());
  return songStoreOpen() ? s : { ...s, merge: "off" };
}

export function queryLibrary(sort: SortKey, asc: boolean, filter: string): string {
  view = { sort, asc, filter: String(filter ?? ""), perSong: mergeOn() };
  if (!db) return "";
  const open = !!view.filter.trim(), at = db;
  if (open) setImmediate(() => { if (db === at) at.nearWords(true); });
  else at.nearWords(false);
  return db.query(sort, asc, filter, view.perSong);
}

export interface UiTrack extends LibraryTrack {
  songSources: string[]; songStreams?: string[]; songVideoId?: string; songFile?: boolean; copyCount: number;
  shownTitle: string; shownArtist: string; shownAlbum: string;
  songThumbnail?: string;
  art?: string;
}

let songCoverOf: ((t: LibraryTrack) => string | undefined) | null = null;
export function setSongCover(f: ((t: LibraryTrack) => string | undefined) | null): void { songCoverOf = f; }
const ownCover = (t: LibraryTrack) => !!(t.thumbnail || t.thumbnailFile || t.metadata?.albumArt || t.metadata?.albumArtFile
  || t.metadata?.customArtFile);

const songOfTrack = (t: LibraryTrack) => t.songId || ownSong(t.id);

function fileChanged(t: LibraryTrack): void {
  if (db && store === "db") db.dropCopyLead(songOfTrack(t), `downloaded:${t.id}`);
}

const SHOWN_ONLY = ["songSources", "songStreams", "songVideoId", "songFile", "copyCount", "songRow", "playable", "likelyKey", "grouped",
                    "shownTitle", "shownArtist", "shownAlbum", "songThumbnail", "art"];
function withoutShown<T extends object>(t: T): T {
  if (!SHOWN_ONLY.some((k) => k in t)) return t;
  const out = { ...t } as Record<string, unknown>;
  for (const k of SHOWN_ONLY) delete out[k];
  return out as T;
}

function ownCopies(t: LibraryTrack): string[] {
  const out = t.downloaded && t.fileName ? [`downloaded:${t.id}`] : [];
  const s = streamKey(t);
  return s ? [...out, s] : out;
}

function fileSources(tracks: Iterable<LibraryTrack>): Set<string> {
  const out = new Set<string>();
  for (const t of tracks) {
    const k = t.downloaded && t.fileName ? fileSourceKey(t) : undefined;
    if (k) out.add(k);
  }
  return out;
}

function copiesShown(keys: Iterable<string>, held: Set<string>): { sources: string[]; streams: string[]; video?: string; count: number;
                                                                   files: string[] } {
  const seen = new Set<string>(), sources: string[] = [], streams: string[] = [], files: string[] = [];
  let video: string | undefined;
  for (const k of keys) {
    if (seen.has(k)) continue;
    seen.add(k);
    const at = k.indexOf(":"), source = k.slice(0, at);
    if (source === "downloaded") { files.push(k.slice(at + 1)); continue; }
    streams.push(source);
    if (!sources.includes(source)) sources.push(source);
    if (video === undefined && source === "youtube") video = k.slice(at + 1);
  }
  return { sources, streams, video, files, count: seen.size - [...held].filter((k) => seen.has(k)).length };
}

function forUi(tracks: LibraryTrack[]): UiTrack[] {
  const on = mergeOn() && db !== null;
  const songs = new Map<string, ReturnType<typeof copiesShown>>();
  if (on) {
    const wanted = new Set(tracks.map(songOfTrack));
    const keys = new Map<string, string[]>(), members = new Map<string, LibraryTrack[]>();
    for (const t of library.tracks) {
      const s = songOfTrack(t);
      if (!wanted.has(s)) continue;
      const at = keys.get(s);
      if (at) at.push(...ownCopies(t)); else keys.set(s, ownCopies(t));
      const m = members.get(s);
      if (m) m.push(t); else members.set(s, [t]);
    }
    let merged = new Map<string, Array<{ source: string; id: string }>>();
    try { merged = db!.mergedCopies(wanted); }
    catch (e) { process.stderr.write(`[library] merged copies: ${String(e)}\n`); }
    for (const s of wanted)
      songs.set(s, copiesShown([...(keys.get(s) ?? []), ...(merged.get(s) ?? []).map((c) => `${c.source}:${c.id}`)],
                               fileSources(members.get(s) ?? [])));
  }
  const names = db ? namesFor(db) : null, ns = namesSettings();
  const all = () => tracks.map((t) => {
    const shown = (on ? songs.get(songOfTrack(t)) : undefined) ?? copiesShown(ownCopies(t), fileSources([t]));
    const named = names ? names.shown(t, ns) : tagNames(t);
    names?.noteSent(t.id, named);
    const video = (t.source || "youtube") === "youtube" && !t.id.startsWith("local-") ? undefined : shown.video;
    const ownFile = t.downloaded && t.fileName ? 1 : 0;
    let picture: string | undefined;
    if (on && songCoverOf && !ownCover(t)) {
      try { picture = songCoverOf(t); }
      catch (e) { process.stderr.write(`[library] song cover: ${String(e)}\n`); }
    }
    const art = trackArt(t);
    return { ...withoutShown(t), songSources: shown.sources,
             ...(shown.streams.length > shown.sources.length ? { songStreams: shown.streams } : {}),
             ...(video ? { songVideoId: video } : {}),
             ...(shown.files.some((id) => id !== t.id) ? { songFile: true } : {}),
             copyCount: shown.count - ownFile,
             shownTitle: named.title, shownArtist: named.artist, shownAlbum: named.album,
             ...(picture ? { songThumbnail: picture } : {}), ...(art ? { art } : {}) };
  });
  names?.preload(tracks.map(songOfTrack));
  return all();
}

const tagNames = (t: LibraryTrack): ShownNames =>
  ({ title: t.metadata?.cleanTitle || t.title || "", artist: t.metadata?.artist || t.channel || "", album: t.metadata?.album ?? serverAlbum(t) });

let namesMemo: { s: SettingsV2; v: NamesSettings } | null = null;
let namesSettingsForTest: (() => NamesSettings) | null = null;

export function namesSettings(): NamesSettings {
  if (namesSettingsForTest) return namesSettingsForTest();
  let s: SettingsV2;
  try { s = loadSettings(); } catch { return NAMES_UNSET; }
  if (namesMemo?.s !== s) {
    const ids = identifierSources();
    namesMemo = { s, v: { list: namesListOf(s), appLang: localePref().hl,
                          sources: detailsOrder(detailsStoredOf(s), [...DETAILS_DEFAULT, ...ids], ids),
                          artSources: artSourcesOrder(artSourcesStoredOf(s), [...ART_SOURCES_DEFAULT, ...ids], ids) } };
  }
  return namesMemo.v;
}

let identifierSources: () => string[] = () => [];
export function setIdentifierSources(fn: () => string[]): void { identifierSources = fn; }

function rankedReader(d: LibraryDb, s: NamesSettings = namesSettings()): ClaimReader {
  const rank = rankOf(s.sources ?? DETAILS_DEFAULT);
  return { ...reader(d), rank: (c) => rank(sourceIdOf(c.origin, c.copy)) };
}
const artRank = (s: NamesSettings) => rankOf(s.artSources ?? ART_SOURCES_DEFAULT, identifierSources(), ART_SOURCES);
export const claimReader = (d: LibraryDb): ClaimReader => rankedReader(d);
const NAMES_UNSET: NamesSettings = { list: ["original", "app", "latin"], appLang: "en" };

export function __setNamesSettingsForTest(f: (() => NamesSettings) | null): void { namesSettingsForTest = f; }

const namesOfDb = new WeakMap<LibraryDb, LibraryNames>();
let shownListener: ((rows: ShownRow[]) => void) | null = null;

export function onLibraryShown(fn: ((rows: ShownRow[]) => void) | null): void { shownListener = fn; }

let songNamesHook: ((song: string | null) => void) | null = null;

export function onSongNamesChanged(fn: ((song: string | null) => void) | null): void { songNamesHook = fn; }

const songNamesChanged = (song: string | null) => {
  try { songNamesHook?.(song); } catch (e) { process.stderr.write(`[library] names hook: ${String(e)}\n`); }
};

function namesFor(d: LibraryDb): LibraryNames {
  let n = namesOfDb.get(d);
  if (!n) {
    d.watchNames((owner) => { if (d === db && (owner === null || owner.startsWith("song:"))) songNamesChanged(owner); });
    namesOfDb.set(d, n = new LibraryNames({
      db: d, settings: namesSettings, now: () => Date.now(),
      tracksOf: (song) => d === db ? tracksOfSong(song) : [],
      allTracks: () => d === db ? library.tracks : [],
      onShown: (rows) => { if (d === db && !saveDisabled && !libraryReadFailed) shownListener?.(rows); },
    }));
  }
  return n;
}
setSortKeysOf((d, t) => namesFor(d).sortKeys(t));

export function libraryNames(): LibraryNames | null {
  return db ? namesFor(db) : null;
}

export const namesLibrary: NamesLibrary = {
  tracks: () => library.tracks, track: (id) => trackById(id), songOf: (t) => songOfTrack(t), appLang: () => namesSettings().appLang,
  musicWords: (t) => musicWordsOf(t),
};

export const readingsLibrary: ReadingsLibrary = {
  tracks: () => library.tracks, tracksOfSong: (song) => tracksOfSong(song), songOf: (t) => songOfTrack(t),
  namesOf: (songs) => (db ? db.namesOfOwners(songs) : new Map()),
  creditNames: (t) => (db ? namesFor(db).creditNames(t) : []),
  workLanguagesOf: (song) => workLanguagesOf(song), speechLanguagesOf: (song) => speechLanguagesOf(song),
  landReadings: (song, names, drop) => {
    const d = db;
    if (!d || libraryReadFailed) return;
    const n = namesFor(d);
    d.tx(() => n.land(song, names, drop));
    rekey(d, n, tracksOfSong(song), namesSettings());
  },
};

let trackAddedHook: ((trackId: string, alone: boolean) => void) | null = null;
let addingList = false;

export function onTrackAdded(fn: ((trackId: string, alone: boolean) => void) | null): void { trackAddedHook = fn; }

export function landNames(songId: string, names: StoredName[], asked = false): void {
  if (!db) return;
  const n = namesFor(db);
  n.land(songId, names, [], asked || asking > 0);
  ownAlbumNames(db, songId, names);
  rekey(db, n, tracksOfSong(songId), namesSettings());
}

function ownAlbumNames(d: LibraryDb, songId: string, names: StoredName[]): void {
  const album = names.filter((x) => x.field === "album" && x.role !== "hint" && x.role !== "sort");
  if (!album.length) return;
  const owners = new Set(tracksOfSong(songId).map((t) => albumOwner(t.metadata?.album, t.metadata?.albumArtist || t.metadata?.artist)).filter(Boolean));
  for (const o of owners) d.putNames(o, album.map((x) => ({ ...x, copy: "" })));
  if (!owners.size) return;
  const n = namesFor(d);
  for (const o of owners) n.forget(o);
  rekey(d, n, library.tracks.filter((t) => owners.has(albumOwner(t.metadata?.album, t.metadata?.albumArtist || t.metadata?.artist))), namesSettings());
}

function rekey(d: LibraryDb, n: LibraryNames, tracks: LibraryTrack[], s: NamesSettings): LibraryTrack[] {
  n.preload(tracks.map(songOfTrack));
  const ids = new Set(d.rekey(tracks.map((t) => {
    const k = n.sortKeys(t, s);
    return [t.id, k.title, k.artist] as [string, string, string];
  })));
  return tracks.filter((t) => ids.has(t.id));
}

export function storeArtistPairs(pairs: PagePair[]): void {
  const appLang = namesSettings().appLang, at = Date.now();
  storeArtistNames(pairs.map((p) => [`artist:yt:${p.channelId}`, pairNames(p, appLang, at)]));
}

const ARTIST_NAMES_MS = 60_000;
const artistNamesRead = new Map<string, { names: string[]; at: number }>();
const ARTIST_NAMES_KEPT = 5000;

export function storedArtistNames(name: string): string[] {
  const f = fold(String(name ?? "").trim()), d = db;
  if (!f || !d) return [];
  const was = artistNamesRead.get(f), now = Date.now();
  if (was && now - was.at < ARTIST_NAMES_MS) return was.names;
  let names: string[] = [];
  try { names = d.mbArtistNamesFor(f); } catch { }
  artistNamesRead.set(f, { names, at: now });
  while (artistNamesRead.size > ARTIST_NAMES_KEPT) artistNamesRead.delete(artistNamesRead.keys().next().value!);
  return names;
}

export function storeArtistNames(owners: Array<[string, StoredName[]]>, asked = false): number {
  const d = db;
  if (!d || libraryReadFailed || !owners.length) return 0;
  try {
    const n = namesFor(d);
    const moved = d.tx(() => n.landArtists(owners, asked || asking > 0));
    for (const song of new Set(moved.map(songOfTrack))) songNamesChanged(song);
    return moved.length ? rekey(d, n, moved, namesSettings()).length : 0;
  } catch (e) { console.error("[library] artist names:", e); return 0; }
}

export function workLanguagesOf(songId: string): string[] {
  return db ? db.workLangsOf(songId) : [];
}

export function storeSpeechLanguage(trackId: string, lang: string): void {
  const t = trackById(trackId), d = db;
  if (!t || !d || libraryReadFailed || !lang) return;
  let changed: boolean;
  try { changed = d.putSpeechLang(songOfTrack(t), ownCopyOf(t), lang, Date.now()); }
  catch (e) { process.stderr.write(`[library] speech language of ${trackId}: ${String(e)}\n`); return; }
  if (changed) songNamesChanged(songOfTrack(t));
}

export function speechLanguagesOf(songId: string): string[] {
  return db ? db.speechLangsOf(songId) : [];
}

const unsavedArtists = new Map<string, MbArtist | null>();

export const artistCache: ArtistCache = {
  get: (mbid) => (db && !libraryReadFailed ? db.mbArtistOf(mbid) : unsavedArtists.get(mbid)),
  put: (mbid, a) => {
    if (db && !libraryReadFailed) {
      db.putMbArtist(mbid, a, Date.now());
      if (a) artistLinks()?.noteMbArtist(a, Date.now());
    } else unsavedArtists.set(mbid, a);
  },
};

let links: { of: LibraryDb; links: ArtistLinks } | null = null;
const MB_LINKS_READ = "artistLinksMbRead";
export function artistLinks(): ArtistLinks | null {
  if (!db || libraryReadFailed) return null;
  if (links?.of !== db) {
    links = { of: db, links: new ArtistLinks(db) };
    if (db.getMeta(MB_LINKS_READ) !== "1") {
      links.links.backfillMb(Date.now());
      db.setMeta(MB_LINKS_READ, "1");
    }
  }
  return links.links;
}

export function storeSourcePage(t: LibraryTrack, origin: string, url: string): void {
  const d = db;
  if (!d || libraryReadFailed) return;
  try { d.putSourcePage(ownCopyOf(t), origin, url, Date.now()); }
  catch (e) { console.error(`[library] source page of ${t.id}: ${String((e as Error)?.message ?? e).split("\n")[0]}`); }
}

let asking = 0;
export async function whileAsked<T>(work: () => Promise<T>): Promise<T> {
  asking++;
  try { return await work(); } finally { asking--; }
}

export function storeRecordingNames(copy: string, learned: LearnedNames, asked = false): void {
  const t = trackById(copy.slice(copy.indexOf(":") + 1)), d = db;
  if (!d || libraryReadFailed) return;
  const song = t ? songOfTrack(t) : heldSong(d, copy);
  if (!song) return;
  try {
    if (learned.workLanguage) d.putWorkLang(song, copy, learned.workLanguage, Date.now());
    storeArtistNames(learned.artists.map((a) => [a.owner, a.names]), asked);
    if (learned.song.length) landNames(song, learned.song, asked);
  } catch (e) { process.stderr.write(`[library] recording names of ${copy}: ${String(e)}\n`); }
}

const TAG_ORIGINS: NameOrigin[] = ["source", "ytm", "deezer", "lastfm", "file", "split", "user"];
const nameKey = (x: StoredName) => `${x.field}\n${x.value}\n${x.origin}`;
const ownText = (x: StoredName) => x.origin === "source" && x.role === "hint";

function freshNames(d: LibraryDb, t: LibraryTrack, learned: LearnedNames | undefined, at: number, appLang: string): StoredName[] {
  const song = songOfTrack(t), mine = [ownCopyOf(t), `downloaded:${t.id}`];
  const had = d.namesOf(song).filter((x) => mine.includes(x.copy));
  const uploaded = had.find((x) => x.origin === "youtube" && x.field === "title" && x.role === "original")?.value;
  const words = musicWordsOf(t);
  const own = namesOfTrack(t, appLang, at, { previous: had, ...(uploaded ? { uploaded } : {}), ...(words ? { words } : {}) });
  const edit = ownEdit(t, had);
  const names = [...(edit ? own.filter((x) => x.origin !== "user").concat(edit) : own),
                 ...(learned?.song ?? []).map((x) => ({ ...x, copy: x.copy || mine[0], at }))];
  const now = new Set(names.map(nameKey));
  const gone = had.filter((x) => TAG_ORIGINS.includes(x.origin) && !ownText(x) && !now.has(nameKey(x)));
  for (const x of new Map(gone.map((x) => [`${x.origin}\n${x.copy}`, x])).values())
    d.dropNames(song, x.origin, x.copy, x.origin === "source" ? "hint" : undefined);
  return names;
}

function ownEdit(t: LibraryTrack, had: StoredName[]): StoredName[] | undefined {
  const m = t.metadata;
  if (m?.source !== "manual") return undefined;
  const copy = ownCopyOf(t), edit = had.filter((x) => x.origin === "user" && x.copy === copy);
  const tags: Record<NameField, string> = { title: m.cleanTitle ?? "", artist: m.artist ?? "", album: m.album ?? "" };
  return edit.length && edit.every((x) => tags[x.field] === x.value) ? edit : undefined;
}

export function storeTrackNames(id: string, learned?: LearnedNames): void {
  const t = trackById(id);
  if (t) storeNamesOf(t, learned);
}

function storeNamesOf(t: LibraryTrack, learned?: LearnedNames): void {
  const d = db, id = t.id;
  if (!d || libraryReadFailed) return;
  const song = songOfTrack(t), at = Date.now(), n = namesFor(d), s = namesSettings(), tracks = tracksOfSong(song);
  try {
    const before = tracks.map((x) => n.shown(x, s));
    const fresh = freshNames(d, t, learned, at, s.appLang);
    d.tx(() => d.putNames(song, fresh));
    ownAlbumNames(d, song, fresh);
    rekey(d, n, tracks, s);
    storeArtistNames((learned?.artists ?? []).map((a) => [a.owner, a.names.map((x) => ({ ...x, at: x.at || at }))]));
    const moved = tracks.filter((x, i) => x !== t && JSON.stringify(n.shown(x, s)) !== JSON.stringify(before[i]));
    if (moved.length && !saveDisabled) queueDelta({ tracks: moved, dropTracks: [], playlists: [], dropPlaylists: [] });
  } catch (e) {
    process.stderr.write(`[library] names of ${id}: ${String(e)}\n`);
  }
}

function storeOwnNames(tracks: LibraryTrack[]): void {
  const d = db;
  if (!d || libraryReadFailed || !tracks.length) return;
  const appLang = namesSettings().appLang, at = Date.now();
  try { d.putNamesMany(tracks.map((t) => [songOfTrack(t), namesOfTrack(t, appLang, at)])); }
  catch (e) { process.stderr.write(`[library] names of new tracks: ${String(e)}\n`); }
}

export function uploaderTitleOf(t: LibraryTrack): string | undefined {
  if (!db || (t.source && t.source !== "youtube") || t.id.startsWith("local-")) return undefined;
  const up = uploadedOf(t, db.namesOf(songOfTrack(t)));
  return up && fold(up.title) !== fold(t.title ?? "") ? up.title : undefined;
}

export function originalNames(songId: string): { title?: string; artist?: string; album?: string } {
  return db ? namesFor(db).original(songId) : {};
}

export function libraryForUi(): { tracks: UiTrack[]; playlists: LibraryPlaylist[] } {
  return { tracks: forUi(library.tracks), playlists: library.playlists };
}

let saveDisabled = false;

let holdSaves = false;

function saveLibrary(...rows: Array<LibraryTrack | LibraryPlaylist>): void {
  for (const r of rows) {
    if ("playlistId" in r) pending.playlists.push(r as LibraryPlaylist);
    else pending.tracks.push(r as LibraryTrack);
  }
  if (holdSaves && rows.length) return;
  if (saveDisabled) { clearPending(); return; }
  if (!pending.tracks.length && !pending.dropTracks.length && !pending.playlists.length && !pending.dropPlaylists.length) {
    process.stderr.write(`[library] a save named no rows, so all were written: ${new Error().stack?.split("\n")[2]?.trim() ?? "?"}\n`);
    pending.tracks.push(...library.tracks);
    pending.playlists.push(...library.playlists);
  }
  if (libraryReadFailed || !db) {
    process.stderr.write("[library] refusing to save over a library that failed to load\n");
    clearPending();
    return;
  }
  const tracks = [...new Map(pending.tracks.filter((t) => byId.get(t.id) === t).map((t) => [t.id, t])).values()];
  const live = new Set(library.playlists);
  const playlists = [...new Map(pending.playlists.filter((p) => live.has(p)).map((p) => [p.playlistId, p])).values()];
  const keptP = new Set(playlists.map((p) => p.playlistId));
  const changes: LibraryChanges = { tracks, playlists,
    dropTracks: [...new Set(pending.dropTracks)].filter((id) => !byId.has(id)),
    dropPlaylists: [...new Set(pending.dropPlaylists)].filter((id) => !keptP.has(id)) };
  db.write(changes);
  queueDelta(changes);
  clearPending();
  if (store === "json") saveJson();
}

function saveJson(): void {
  const path = libraryJsonPath();
  backupOnce(path);
  writeFileAtomic(path, JSON.stringify(library, null, 2));
}

function clearPending(): void {
  pending.tracks.length = 0; pending.dropTracks.length = 0;
  pending.playlists.length = 0; pending.dropPlaylists.length = 0;
}

export interface LibraryDelta {
  rev: number;
  tracks: { upsert: LibraryTrack[]; remove: string[] };
  playlists: { upsert: LibraryPlaylist[]; remove: string[] };
  order?: { view: string; at: Array<[string, number]> };
}
const DELTA_MS = 50;
let rev = 0;
const outbox = { upsert: new Map<string, LibraryTrack>(), remove: new Set<string>(),
                 plUpsert: new Map<string, LibraryPlaylist>(), plRemove: new Set<string>(), songs: new Set<string>() };
let deltaListener: ((d: LibraryDelta) => void) | null = null;
let deltaTimer: ReturnType<typeof setTimeout> | null = null;

export function onLibraryDelta(fn: (d: LibraryDelta) => void): void { deltaListener = fn; }

export function libraryRev(): number { return rev; }

function queueDelta(c: LibraryChanges): void {
  for (const id of c.dropTracks) { outbox.upsert.delete(id); outbox.remove.add(id); }
  for (const t of c.tracks) { outbox.remove.delete(t.id); outbox.upsert.set(t.id, t); }
  for (const id of c.dropPlaylists) { outbox.plUpsert.delete(id); outbox.plRemove.add(id); }
  for (const p of c.playlists) { outbox.plRemove.delete(p.playlistId); outbox.plUpsert.set(p.playlistId, p); }
  if (!deltaTimer && (outbox.upsert.size || outbox.remove.size || outbox.plUpsert.size || outbox.plRemove.size)) {
    deltaTimer = setTimeout(sendDelta, DELTA_MS);
    deltaTimer.unref?.();
  }
}

function songMoved(songId: string): void {
  outbox.songs.add(songId);
  if (!deltaTimer) {
    deltaTimer = setTimeout(sendDelta, DELTA_MS);
    deltaTimer.unref?.();
  }
}

function sendDelta(): void {
  if (envSet()) flushDelta(); else deltaTimer = null;
}

export function flushDelta(): void {
  if (deltaTimer) { clearTimeout(deltaTimer); deltaTimer = null; }
  if (mergeOn()) {
    for (const t of outbox.upsert.values()) outbox.songs.add(songOfTrack(t));
    if (outbox.songs.size)
      for (const t of library.tracks) if (outbox.songs.has(songOfTrack(t)) && !outbox.upsert.has(t.id)) outbox.upsert.set(t.id, t);
  }
  outbox.songs.clear();
  if (!outbox.upsert.size && !outbox.remove.size && !outbox.plUpsert.size && !outbox.plRemove.size) return;
  const upsert = forUi([...outbox.upsert.values()]);
  const d: LibraryDelta = {
    rev: ++rev,
    tracks: { upsert, remove: [...outbox.remove] },
    playlists: { upsert: [...outbox.plUpsert.values()], remove: [...outbox.plRemove] },
  };
  if (db && upsert.length) d.order = { view: viewKey(view), at: placesOf(upsert.map((t) => t.id)) };
  outbox.upsert.clear(); outbox.remove.clear(); outbox.plUpsert.clear(); outbox.plRemove.clear();
  deltaListener?.(d);
}

function placesOf(ids: string[]): Array<[string, number]> {
  const { sort, asc, filter, perSong } = view;
  if (ids.length <= (perSong ? 2 : 16)) return ids.map((id) => [id, db!.position(id, sort, asc, filter, perSong)]);
  const at = new Map<string, number>();
  const order = db!.query(sort, asc, filter, perSong);
  if (order) order.split("\n").forEach((id, i) => at.set(id, i));
  return ids.map((id) => [id, at.get(id) ?? -1]);
}

function wholeChanged(): void {
  if (deltaTimer) { clearTimeout(deltaTimer); deltaTimer = null; }
  outbox.upsert.clear(); outbox.remove.clear(); outbox.plUpsert.clear(); outbox.plRemove.clear(); outbox.songs.clear();
  rev++;
}

export function closeLibrary(): void {
  stopPrints();
  heldUntil = 0;
  turnEnded = 0;
  stopPieceIndex();
  if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
  searchToSettle = null;
  if (db) namesFor(db).stop();
  db?.close(); db = null;
  editedLists = null;
}

function validateDownloads(): void {
  const changed = new Set<LibraryTrack>();
  for (const track of library.tracks) {
    if (track.downloaded && track.fileName) {
      if (!existsSync(join(downloadPath, track.fileName))) {
        track.downloaded = false;
        delete track.fileName;
        dropFileQuality(track);
        changed.add(track);
      }
    }
    if (track.videoFile && !existsSync(join(downloadPath, VIDEO_DIR, track.videoFile))) {
      delete track.videoFile;
      delete track.videoQuality;
      changed.add(track);
    }
  }
  if (changed.size) saveLibrary(...changed);
}

export function getLibrary(): LibraryData {
  return library;
}

const localArt = (sub: string, f: string | undefined) => {
  if (!downloadPath || !f) return "";
  const path = join(downloadPath, sub, f);
  return existsSync(path) ? pathToFileURL(path).href : "";
};
const cacheName = (id: string, f: string) => {
  const m = /^(.*?)(?:-([0-9a-f]{8}))?\.(jpg|webp|png)$/.exec(f);
  return m && m[1] === id ? { hash: m[2] ?? "" } : null;
};
const urlHash = (url: string) => createHash("sha1").update(url).digest("hex").slice(0, 8);
function cachedFor(t: LibraryTrack, f: string | undefined, url: string | undefined): boolean {
  const c = f && url ? cacheName(t.id, f) : null;
  return !!c && (c.hash ? c.hash === urlHash(url!) : url === t.metadata?.albumArt);
}

export function artFiles(t: LibraryTrack): { custom: string; cover: string } {
  const m = t.metadata;
  return { custom: localArt("albumart", m?.customArtFile),
           cover: m?.albumArtFile?.startsWith("file-") ? localArt("albumart", m.albumArtFile) : "" };
}

export interface ArtShown { value: string; shown: string; origin: string }

export function artOf(t: LibraryTrack, s: NamesSettings = namesSettings(), chosen = true): ArtShown | undefined {
  const m = t.metadata, files = artFiles(t);
  if (chosen && files.custom) return { value: files.custom, shown: files.custom, origin: "user" };
  const d = claimsOn() && byId.get(t.id) === t ? openDb() : null;
  const fetched = (url: string) => (cachedFor(t, m?.albumArtFile, url) && localArt("albumart", m?.albumArtFile)) || url;
  const picked = chosen && d ? [`track:${t.id}`, songOfTrack(t)].map((x) => d.chosen(x, "art")).find((c) => c) : undefined;
  if (picked?.value) return { value: picked.value, shown: fetched(picked.value), origin: picked.origin };
  const own = localArt("thumbs", t.thumbnailFile) || t.thumbnail || "", ownSource = sourceOfCopy(ownCopyOf(t));
  const video = isVideo(t);
  const cands: ArtCandidate<ArtShown>[] = [];
  const add = (source: string, value: string, shown: string, origin: string) =>
    value && cands.push({ source, value, data: { value, shown, origin } });
  const web = /^https?:\/\//.test(t.thumbnail ?? "") ? t.thumbnail! : "";
  if (video) {
    const yt = web || `https://i.ytimg.com/vi/${encodeURIComponent(t.id)}/hqdefault.jpg`;
    add("youtube", yt, localArt("thumbs", t.thumbnailFile) || yt, ownSource);
  }
  add("file", files.cover, files.cover, "file");
  const rank = artRank(s);
  const artSource = (x: { value: string; origin: string; copy: string }) => isVideoPicture(x.value) ? "youtube" : sourceIdOf(x.origin, x.copy);
  const c = d ? resolve(projectedOf(d, t), "art", { ...reader(d), rank: (x) => rank(artSource(x)), chosen: () => undefined })
    : m?.albumArt ? { value: m.albumArt, origin: m.source ?? "heuristic", copy: ownCopyOf(t) } : undefined;
  if (c?.value) add(artSource(c), c.value, fetched(c.value), c.origin);
  if (!video) add(ownSource, t.thumbnail || own, own, ownSource);
  return pickArt(cands, rank)?.data;
}

export function trackArt(t: LibraryTrack, s?: NamesSettings): string {
  return artOf(t, s)?.shown ?? "";
}

export function trackArtWeb(t: LibraryTrack): string {
  const a = artOf(t);
  return a && /^https?:\/\//.test(a.value) ? a.value : "";
}

export const CHANNEL_ID = /^UC[\w-]{22}$/;
const OWNER_ID = /^artist:[^:\s]+:.{1,256}$/s;

function sentIds(track: { channelId?: unknown; artistIds?: unknown; artists?: unknown }): Pick<LibraryTrack, "channelId" | "artistIds" | "artists"> {
  const out: Pick<LibraryTrack, "channelId" | "artistIds" | "artists"> = {};
  if (typeof track.channelId === "string" && CHANNEL_ID.test(track.channelId)) out.channelId = track.channelId;
  if (Array.isArray(track.artistIds)) {
    const ids = track.artistIds.map(String);
    if (ids.length && ids.every((x) => CHANNEL_ID.test(x))) {
      out.artistIds = ids;
      if (Array.isArray(track.artists) && track.artists.length === ids.length) out.artists = track.artists.map(String);
    } else if (ids.some((x) => OWNER_ID.test(x)) && ids.every((x) => !x || CHANNEL_ID.test(x) || OWNER_ID.test(x))
               && Array.isArray(track.artists) && track.artists.length === ids.length) {
      out.artistIds = ids;
      out.artists = track.artists.map(String);
    }
  }
  return out;
}

function listedQualityOf(track: { source?: string; quality?: unknown }): Quality | undefined {
  return track.source && track.source !== "youtube" ? listedQuality(track.quality) : undefined;
}

export function addTrack(track: Omit<LibraryTrack, "downloaded" | "addedAt" | "fileName" | "thumbnailFile">, download: boolean = false): LibraryTrack {
  if (isNoCopyId(track.id)) throw noCopyError(track.title || "This song", "add");
  const existing = trackById(track.id);
  const ids = sentIds(track);
  const listed = listedQualityOf(track);
  if (existing) {
    existing.title = existing.title || track.title;
    existing.channel = existing.channel || track.channel;
    existing.duration = track.duration || existing.duration;
    existing.thumbnail = track.thumbnail || existing.thumbnail;
    if (track.source) existing.source = track.source;
    if (track.pageUrl) existing.pageUrl = track.pageUrl;
    if (track.privateLink === true) existing.privateLink = true;
    if (track.live === true) { existing.live = true; existing.duration = 0; }
    if (ids.channelId) existing.channelId = ids.channelId;
    if (ids.artistIds) existing.artistIds = ids.artistIds;
    if (ids.artists) existing.artists = ids.artists;
    if (listed) existing.listedQuality = listed;
    saveLibrary(existing);
    if (download && !existing.downloaded) {
    }
    return existing;
  }

  const { channelId: _c, artistIds: _a, artists: _n, channelChecked: _k, privateLink: priv, listedQuality: _l, ...sentRest } = track as LibraryTrack;
  const { quality: _q, ...rest } = withoutShown(sentRest) as LibraryTrack & { quality?: unknown };

  const entry: LibraryTrack = {
    ...rest,
    ...ids,
    ...(priv === true ? { privateLink: true } : {}),
    ...(listed ? { listedQuality: listed } : {}),
    ...(rest.live === true ? { live: true, duration: 0 } : {}),
    downloaded: false,
    addedAt: Date.now(),
    songId: ownSong(track.id),
  };
  library.tracks.push(entry);
  byId.set(entry.id, entry);
  fileSong(entry);
  if (claimsOn() && openDb().hasClaims([ownCopyOf(entry)])) reproject(entry);
  saveLibrary(entry);
  storeOwnNames([entry]);
  const seen = seenDates.get(entry.id);
  if (seen) { seenDates.delete(entry.id); storePublished(entry.id, seen); }
  trackAddedHook?.(entry.id, !addingList);

  if (track.thumbnail && /^https?:/i.test(track.thumbnail)) {
    cacheThumbnail(track.id, track.thumbnail).catch(() => {});
  }

  return entry;
}

export async function removeTrack(videoId: string, deleteFile: boolean): Promise<boolean> {
  const track = trackById(videoId);
  if (!track) return false;
  if (deleteFile) {
    await stopLevelsOf(videoId);
    if (trackById(videoId) !== track) return false;
  }
  const idx = library.tracks.indexOf(track);

  if (deleteFile && track.downloaded && track.fileName) {
    try { removeOwnFile(join(downloadPath, track.fileName)); } catch { }
  }
  if (deleteFile && track.videoFile)
    try { removeOwnFile(join(downloadPath, VIDEO_DIR, track.videoFile)); } catch { }

  if (track.thumbnailFile) {
    try { removeOwnFile(join(downloadPath, "thumbs", track.thumbnailFile)); } catch { }
  }
  if (isSafeIdForPath(track.id))
    try { removeOwnFile(join(downloadPath, "thumbs", `${track.id}-large.jpg`)); } catch { }

  library.tracks.splice(idx, 1);
  byId.delete(videoId);
  unfileSong(track);
  pending.dropTracks.push(videoId);
  const song = track.songId || ownSong(track.id);
  if (!saveDisabled && !libraryReadFailed) songMoved(song);
  if (db && !libraryReadFailed && !tracksOfSong(song).length)
    try { db.touchSong(song, Date.now()); } catch (e) { process.stderr.write(`[library] touch ${song}: ${String(e)}\n`); }

  const lists: LibraryPlaylist[] = [];
  for (const pl of library.playlists) {
    if (!pl.trackIds.includes(videoId)) continue;
    pl.trackIds = pl.trackIds.filter((id) => id !== videoId);
    setImportEdited(pl.playlistId, true);
    lists.push(pl);
  }

  saveLibrary(...lists);
  return true;
}

export async function removeSong(videoId: string, deleteFile: boolean): Promise<boolean> {
  const track = trackById(videoId);
  if (!track) return false;
  if (!mergeOn()) return removeTrack(videoId, deleteFile);
  for (const t of tracksOfSong(songOfTrack(track))) await removeTrack(t.id, deleteFile);
  return true;
}

const downloadQueue: Array<{ run: () => Promise<boolean>; resolve: (ok: boolean) => void }> = [];
let activeDownloads = 0;
const MAX_CONCURRENT = 3;

function processQueue(): void {
  while (activeDownloads < MAX_CONCURRENT && downloadQueue.length > 0) {
    const job = downloadQueue.shift()!;
    activeDownloads++;
    job.run().then(
      (ok) => { activeDownloads--; job.resolve(ok); processQueue(); },
      () => { activeDownloads--; job.resolve(false); processQueue(); },
    );
  }
}

const downloadErrors = new Map<string, string>();
export function downloadError(videoId: string): string {
  return downloadErrors.get(videoId) ?? "";
}

export interface DownloadState {
  videoId: string;
  kind: "audio" | "video";
  state: "queued" | "active" | "done" | "failed";
  progress: number;
}
const downloading = new Map<string, DownloadState>();
let stateListener: (s: DownloadState) => void = () => {};
export function onDownloadState(fn: (s: DownloadState) => void): void { stateListener = fn; }
const endLogged = new WeakSet<DownloadState>();
function report(s: DownloadState, logged = false): void {
  if (!logged && downloading.get(s.videoId)?.state !== s.state) console.error(`[download] ${s.videoId} ${s.kind} ${s.state}`);
  if (s.state === "done" || s.state === "failed") downloading.delete(s.videoId);
  else downloading.set(s.videoId, s);
  stateListener(s);
}
export function downloadsRunning(): boolean {
  return activeDownloads > 0 || downloadQueue.length > 0 || downloading.size > 0;
}

export function downloadsNow(): { active: DownloadState[]; audio: string[]; video: string[] } {
  return {
    active: [...downloading.values()],
    audio: library.tracks.filter((t) => t.downloaded && !t.ownFile && !t.id.startsWith("local-")).map((t) => t.id),
    video: library.tracks.filter((t) => t.videoFile && !t.id.startsWith("local-")).map((t) => t.id),
  };
}

export const PROGRESS_ARGS = ["--newline", "--progress-template",
  "download:melo-progress %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s"];
export function progressOf(line: string): number | null {
  const m = /^melo-progress (\S+) (\S+) (\S+)/.exec(line);
  if (!m) return null;
  const done = Number(m[1]), total = Number(m[2]) || Number(m[3]);
  return Number.isFinite(done) && total > 0 ? Math.min(1, done / total) : null;
}

function progressReporter(s: DownloadState, from: number, to: number): (line: string) => boolean {
  let at = 0;
  return (line) => {
    const p = progressOf(line);
    if (p === null) return line.startsWith("melo-progress");
    const whole = from + (to - from) * p;
    const rise = whole - s.progress, now = Date.now();
    if (rise >= 0.05 || (rise >= 0.01 && now - at >= 200) || (p === 1 && rise > 0)) {
      at = now;
      report({ ...s, progress: whole });
      s.progress = whole;
    }
    return true;
  };
}

export type DownloadAttempts = (videoId: string) => Array<() => Promise<string[]>>;

async function viaClients(videoId: string, attempts: DownloadAttempts, args: string[], timeout: number,
                          found: () => string | undefined, onLine?: (line: string) => boolean): Promise<string> {
  let err: unknown = null;
  for (const client of attempts(videoId)) {
    try {
      await ytdlp([...(await client()), ...(onLine ? PROGRESS_ARGS : []), ...args], { timeout, onLine });
      const got = found();
      if (got) return got;
      err = new Error("yt-dlp finished without a file");
    } catch (e) {
      err = e;
    }
  }
  throw err ?? new Error("no client to download with");
}

export interface PluginDownloadHooks {
  resolve: (sourceId: string, trackId: string, o?: { transcode?: Transcode }) => Promise<{
    url: string; pageUrl?: string; video?: boolean; ext?: string; mime?: string; quality?: { codec?: unknown; lossless?: unknown };
    live?: boolean;
  }>;
  caps: (sourceId: string) => { running: boolean; download: boolean; video: boolean; name: string;
                                 state?: "running" | "disabled" | "crashed" | "error" | "starting" | "missing" };
  isPublic: (url: string, sourceId?: string) => Promise<boolean>;
}

function unavailableLine(caps: ReturnType<PluginDownloadHooks["caps"]> | undefined, src: string, what: string): string {
  const name = caps?.name || src;
  switch (caps?.state) {
  case "crashed": case "error": return `${name} is not running. Check it in Settings → Sources.`;
  case "starting": return `${name} is still starting up. Try again in a moment.`;
  case "missing": return `The plugin for ${name} isn't installed.`;
  }
  return `${name} is turned off. Turn it on in Settings → Sources to download this ${what}.`;
}

async function publicPage(hooks: PluginDownloadHooks, ...urls: (string | undefined)[]): Promise<string | undefined> {
  for (const raw of urls) {
    if (!raw) continue;
    try {
      const u = new URL(raw);
      if ((u.protocol === "https:" || u.protocol === "http:") && await hooks.isPublic(u.href)) return u.href;
    } catch { }
  }
  return undefined;
}

export function downloadedFile(dir: string, stem: string): string | undefined {
  const mine = readdirSync(dir).filter((f) => f.startsWith(stem + ".") && /^[A-Za-z0-9]+$/.test(f.slice(stem.length + 1))
                                              && !f.endsWith(".part") && !f.endsWith(".ytdl"));
  const age = (f: string) => { try { return statSync(join(dir, f)).mtimeMs; } catch { return 0; } };
  return mine.sort((a, b) => age(b) - age(a))[0];
}

function isPluginTrack(t: Pick<LibraryTrack, "source">): boolean {
  return typeof t.source === "string" && t.source.length > 0 && t.source !== "youtube";
}

const MIME_AUDIO_EXT: Record<string, string> = {
  "audio/mpeg": ".mp3", "audio/mp3": ".mp3",
  "audio/mp4": ".m4a", "audio/x-m4a": ".m4a", "audio/aac": ".m4a",
  "audio/opus": ".opus", "audio/ogg": ".ogg", "audio/webm": ".webm",
  "audio/flac": ".flac", "audio/x-flac": ".flac",
  "audio/wav": ".wav", "audio/x-wav": ".wav", "audio/wave": ".wav",
  "audio/x-ms-wma": ".wma", "audio/x-ape": ".ape", "audio/x-wavpack": ".wv",
  "audio/aiff": ".aiff", "audio/x-aiff": ".aiff", "audio/dsf": ".dsf",
};
const DOWNLOAD_ONLY_AUDIO_EXTS = new Set([".wma", ".ape", ".dsf", ".dff", ".mka"]);
const MIME_VIDEO_EXT: Record<string, string> = {
  "video/mp4": ".mp4", "video/webm": ".webm", "video/x-matroska": ".mkv",
  "video/mp2t": ".ts", "video/ogg": ".ogv", "video/quicktime": ".mov",
};

function isHlsStream(url: string, mime?: string): boolean {
  const m = (mime ?? "").toLowerCase();
  if (m.includes("mpegurl") || m.includes("m3u8")) return true;
  try { return new URL(url).pathname.toLowerCase().endsWith(".m3u8"); } catch { return false; }
}

function pickDownloadExt(kind: "audio" | "video", url: string, explicitExt?: string, mime?: string, contentType?: string | null): string {
  const allowed = kind === "video" ? VIDEO_EXTS : AUDIO_EXTS;
  const mimeMap = kind === "video" ? MIME_VIDEO_EXT : MIME_AUDIO_EXT;
  if (explicitExt) {
    const dot = explicitExt.startsWith(".") ? explicitExt.toLowerCase() : `.${explicitExt.toLowerCase()}`;
    if (allowed.has(dot) || (kind === "audio" && DOWNLOAD_ONLY_AUDIO_EXTS.has(dot))) return dot;
  }
  for (const rawMime of [contentType, mime]) {
    const base = String(rawMime ?? "").split(";")[0].trim().toLowerCase();
    if (base && mimeMap[base]) return mimeMap[base];
  }
  try {
    const ext = extname(url.startsWith("file:") ? fileURLToPath(url) : new URL(url).pathname).toLowerCase();
    if (allowed.has(ext)) return ext;
  } catch { }
  return kind === "video" ? ".mp4" : ".m4a";
}

function reportShare(s: DownloadState | undefined, share: [number, number], frac: number, lastAt: { t: number }): void {
  if (!s) return;
  const p = Math.max(0, Math.min(1, frac));
  const whole = share[0] + (share[1] - share[0]) * p;
  const rise = whole - s.progress, now = Date.now();
  if (rise >= 0.05 || (rise >= 0.01 && now - lastAt.t >= 200) || (p === 1 && rise > 0)) {
    lastAt.t = now;
    report({ ...s, progress: whole });
    s.progress = whole;
  }
}

async function downloadDirectStream(
  dir: string, stem: string, kind: "audio" | "video",
  resolved: { url: string; ext?: string; mime?: string },
  isPublic: (url: string) => Promise<boolean>,
  s?: DownloadState, share: [number, number] = [0, 1],
): Promise<string> {
  mkdirSync(dir, { recursive: true });
  const lastAt = { t: 0 };
  if (resolved.url.startsWith("file:")) {
    const srcPath = fileURLToPath(resolved.url);
    const ext = pickDownloadExt(kind, resolved.url, resolved.ext, resolved.mime, null);
    const fileName = `${stem}${ext}`;
    const dest = join(dir, fileName);
    const part = `${dest}.part`;
    try {
      copyFileSync(srcPath, part);
      renameSync(part, dest);
    } catch (e) {
      try { if (existsSync(part)) unlinkSync(part); } catch { }
      throw e;
    }
    reportShare(s, share, 1, lastAt);
    return fileName;
  }
  const abort = new AbortController();
  let stalled = "";
  let timer: NodeJS.Timeout | undefined;
  const arm = (ms: number, why: string) => {
    clearTimeout(timer);
    timer = setTimeout(() => { stalled = why; abort.abort(); }, ms);
  };
  arm(DIRECT_TIMEOUTS.connectMs, `the stream timed out: no answer in ${DIRECT_TIMEOUTS.connectMs / 1000} s`);
  let fd = -1, part = "";
  try {
    const { res, url } = await fetchPublic(resolved.url, isPublic, abort.signal);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const ct = res.headers.get("content-type");
    if (isHlsStream(url, ct ?? resolved.mime))
      throw new Error("HLS stream requires pageUrl or yt-dlp");
    const ext = pickDownloadExt(kind, url, resolved.ext, resolved.mime, ct);
    const fileName = `${stem}${ext}`;
    const dest = join(dir, fileName);
    part = `${dest}.part`;
    const total = Number(res.headers.get("content-length")) || 0;
    let done = 0;
    const idle = `the stream timed out: no data for ${DIRECT_TIMEOUTS.idleMs / 1000} s`;
    arm(DIRECT_TIMEOUTS.idleMs, idle);
    fd = openSync(part, "w");
    if (res.body && typeof res.body.getReader === "function") {
      const reader = res.body.getReader();
      for (;;) {
        const { value, done: eof } = await reader.read();
        if (eof) break;
        if (value && value.byteLength) {
          arm(DIRECT_TIMEOUTS.idleMs, idle);
          writeSync(fd, value);
          done += value.byteLength;
          if (total > 0) reportShare(s, share, done / total, lastAt);
        }
      }
    } else {
      const buf = Buffer.from(await res.arrayBuffer());
      writeSync(fd, buf);
      done = buf.byteLength;
    }
    clearTimeout(timer);
    closeSync(fd);
    fd = -1;
    if (done === 0) throw new Error("empty stream response");
    renameSync(part, dest);
    reportShare(s, share, 1, lastAt);
    return fileName;
  } catch (e) {
    clearTimeout(timer);
    if (fd >= 0) { try { closeSync(fd); } catch { } }
    try { if (part && existsSync(part)) unlinkSync(part); } catch { }
    throw stalled ? new Error(stalled) : e;
  }
}

export const DIRECT_TIMEOUTS = { connectMs: 30000, idleMs: 60000 };
const inflight = new Map<string, Promise<boolean>>();
const audioKey = (videoId: string) => `audio:${videoId}`;

export function audioQueued(videoId: string): boolean { return inflight.has(audioKey(videoId)); }

function joinOrRun(key: string, start: () => Promise<boolean>): Promise<boolean> {
  const running = inflight.get(key);
  if (running) return running;
  const p = start().finally(() => { if (inflight.get(key) === p) inflight.delete(key); });
  inflight.set(key, p);
  return p;
}

function enqueue(videoId: string, kind: "audio" | "video", run: (s: DownloadState) => Promise<boolean>,
                 ready?: Promise<unknown>): Promise<boolean> {
  return joinOrRun(`${kind}:${videoId}`, () => new Promise((resolve) => {
    const s: DownloadState = { videoId, kind, state: "queued", progress: 0 };
    report({ ...s });
    const push = () => { downloadQueue.push({ run: () => tracked(s, run), resolve }); processQueue(); };
    if (ready) void ready.then(push, push); else push();
  }));
}

function audioOnDisk(t: LibraryTrack | undefined): boolean {
  return !!(t?.downloaded && t.fileName && existsSync(join(downloadPath, t.fileName)));
}
function videoOnDisk(t: LibraryTrack | undefined): boolean {
  return !!(t?.videoFile && existsSync(join(downloadPath, VIDEO_DIR, t.videoFile)));
}

export function needsDownload(id: string, sourceDownloads: (source: string) => boolean): boolean {
  const t = trackById(id);
  if (!t || t.downloaded || t.live || t.id.startsWith("local-")) return false;
  return !isPluginTrack(t) || sourceDownloads(t.source!) || !!playingCopy?.(t);
}

export type DownloadFrom = Pick<Copy, "key" | "source" | "id" | "pageUrl">;

let playingCopy: ((t: LibraryTrack) => DownloadFrom | undefined) | null = null;
export function setPlainDownload(f: ((t: LibraryTrack) => DownloadFrom | undefined) | null): void {
  playingCopy = f;
}

let downloadCopies: ((t: LibraryTrack) => DownloadFrom[]) | null = null;
export function setDownloadCopies(f: ((t: LibraryTrack) => DownloadFrom[]) | null): void {
  downloadCopies = f;
}

export function keepTrackLength(id: string, seconds: number): boolean {
  const t = byId.get(id);
  if (!t || t.duration > 0 || !(seconds > 0) || !Number.isFinite(seconds)) return false;
  t.duration = seconds;
  saveLibrary(t);
  return true;
}

let copyLengthHeard: ((copyKey: string, seconds: number) => void) | null = null;
export function setCopyLength(f: ((copyKey: string, seconds: number) => void) | null): void {
  copyLengthHeard = f;
}

type Resolved = Awaited<ReturnType<PluginDownloadHooks["resolve"]>>;
async function storable(track: LibraryTrack, copy: DownloadFrom, plain: boolean,
                        plugin: PluginDownloadHooks): Promise<{ copy: DownloadFrom; resolved?: Resolved }> {
  const order = [copy, ...(plain ? (downloadCopies?.(track) ?? []).filter((c) => c.key !== copy.key) : [])];
  let unplayable: { copy: DownloadFrom; resolved: Resolved } | undefined;
  for (const c of order) {
    if (c.source === "youtube") return { copy: c };
    const caps = plugin.caps(c.source);
    if (c !== copy && !(caps?.running && caps.download)) continue;
    let resolved: Resolved;
    try { resolved = await plugin.resolve(c.source, c.id); }
    catch (e) { if (c === copy) throw e; continue; }
    if (canDecode(resolved, fileDecodable())) return { copy: c, resolved };
    stepLine(track.id, "audio", `${c.key} is ${formatOf(resolved)}, which melo cannot play`);
    const t = transcodeFor(resolved);
    try {
      const converted = await plugin.resolve(c.source, c.id, { transcode: t });
      if (canDecode(converted, fileDecodable()) && converted.url !== resolved.url) {
        stepLine(track.id, "audio", `${c.key} converted to ${t.codec}`);
        return { copy: c, resolved: converted };
      }
      stepLine(track.id, "audio", `${c.key} was not converted`);
    } catch (e) { stepLine(track.id, "audio", `${c.key} was not converted: ${firstLine(e)}`); }
    unplayable ??= { copy: c, resolved };
  }
  const { copy: from, resolved } = unplayable!;
  throw new Unsavable(`Can't save this song: melo can't play ${formatName(formatOf(resolved) ?? "this format")}, `
                      + `and ${plugin.caps(from.source)?.name || from.source} didn't convert it`);
}
class Unsavable extends Error {}

export function downloadTrack(videoId: string, attempts: DownloadAttempts, plugin?: PluginDownloadHooks,
                              from?: DownloadFrom, ready?: Promise<unknown>): Promise<boolean> {
  if (isNoCopyId(videoId)) throw noCopyError("This song", "download");
  if (audioOnDisk(trackById(videoId))) return Promise.resolve(true);
  return enqueue(videoId, "audio", (on) => doDownload(videoId, attempts, on, [0, 1], plugin, from), ready);
}

async function audioStep(track: LibraryTrack, attempts: DownloadAttempts, s?: DownloadState,
                         plugin?: PluginDownloadHooks): Promise<number | false> {
  const running = inflight.get(audioKey(track.id));
  if (running && !(await running)) return false;
  const share = audioOnDisk(track) ? 0 : AUDIO_SHARE;
  const ok = await joinOrRun(audioKey(track.id), () => doDownload(track.id, attempts, s, [0, share], plugin));
  return ok ? share : false;
}

async function tracked(s: DownloadState, run: (s: DownloadState) => Promise<boolean>): Promise<boolean> {
  s.state = "active";
  report({ ...s });
  let ok = false;
  try { ok = await run(s); } finally {
    report({ ...s, state: ok ? "done" : "failed", progress: ok ? 1 : s.progress }, endLogged.has(s));
  }
  return ok;
}

function stepLine(id: string, kind: "audio" | "video", what: string, s?: DownloadState, ends = false): void {
  console.error(`[download] ${id} ${kind} ${what}`);
  if (ends && s?.kind === kind) endLogged.add(s);
}

function refuse(id: string, kind: "audio" | "video", why: string, s?: DownloadState): false {
  downloadErrors.set(id, why);
  stepLine(id, kind, `refused: ${why}`, s, true);
  return false;
}

function failed(id: string, kind: "audio" | "video", err: unknown, s?: DownloadState): false {
  const why = String((err as Error)?.message ?? err).split("\n").slice(-3).join(" ").slice(0, 500);
  downloadErrors.set(id, why);
  stepLine(id, kind, `failed: ${why}`, s, true);
  return false;
}

const firstLine = (e: unknown) => String((e as Error)?.message ?? e).split("\n")[0];

export const LIVE_REFUSED = "A live stream can't be downloaded.";

export const IMPORT_MISSING = "the imported file is missing";

async function doDownload(videoId: string, attempts: DownloadAttempts, s?: DownloadState,
                          share: [number, number] = [0, 1], plugin?: PluginDownloadHooks, from?: DownloadFrom): Promise<boolean> {
  const track = trackById(videoId);
  downloadErrors.delete(videoId);
  if (!track) return refuse(videoId, "audio", "not in the library", s);
  if (track.downloaded && track.fileName && existsSync(join(downloadPath, track.fileName))) return true;
  if (track.id.startsWith("local-")) return refuse(videoId, "audio", IMPORT_MISSING, s);
  if (track.live) return refuse(videoId, "audio", LIVE_REFUSED, s);
  const play = playSettingsOf(loadSettings());
  let copy = from ?? playingCopy?.(track) ?? plainDownload(track, play);
  if (!copy) return refuse(videoId, "audio", "nothing to download this from", s);
  const stem = storageStemForTrack(videoId);
  if (!stem) return refuse(videoId, "audio", "this entry cannot hold a file", s);
  const stored = () => {
    const q = qualityLabel(track.fileQuality);
    stepLine(videoId, "audio", `done: ${track.fileName}${q ? `, ${q}` : ""}`, s, true);
  };
  const art = () => isPluginTrack(track)
    ? (track.thumbnail && !track.thumbnailFile ? cacheThumbnail(videoId, track.thumbnail).catch(() => {}) : Promise.resolve())
    : cacheLargeArt(videoId).catch(() => {});

  let resolved: Resolved | undefined;
  if (copy.source !== "youtube") {
    const caps = plugin?.caps(copy.source);
    if (!plugin || !caps || !caps.running) return refuse(videoId, "audio", unavailableLine(caps, copy.source, "track"), s);
    if (!caps.download) return refuse(videoId, "audio", "This source does not support downloading.", s);
    stepLine(videoId, "audio", `from ${copy.key} (${caps.name || copy.source}: plugin stream)`);
    try { ({ copy, resolved } = await storable(track, copy, !from, plugin)); }
    catch (err) { return err instanceof Unsavable ? refuse(videoId, "audio", err.message, s) : failed(videoId, "audio", err, s); }
    if (resolved?.live === true && !(track.duration > 0)) {
      track.live = true;
      track.duration = 0;
      saveLibrary(track);
      return refuse(videoId, "audio", LIVE_REFUSED, s);
    }
  }
  if (plugin && resolved) {
    const src = copy.source;
    try {
      delete track.ownFile;
      const pageUrl = await publicPage(plugin, resolved.pageUrl, copy.pageUrl);
      let fileName: string;
      const directHls = isHlsStream(resolved.url, resolved.mime);
      if (!directHls) {
        try {
          fileName = await downloadDirectStream(downloadPath, stem, "audio", resolved, (u) => plugin.isPublic(u, src), s, share);
        } catch (directErr) {
          if (!pageUrl) throw directErr;
          stepLine(videoId, "audio", `from its page (${AUDIO_FORMAT}): ${firstLine(directErr)}`);
          await ytdlp([
            ...(s ? PROGRESS_ARGS : []),
            "-f", AUDIO_FORMAT,
            "-o", join(downloadPath, `${stem}.%(ext)s`),
            "--no-playlist",
            pageUrl,
          ], { timeout: 120000, onLine: s ? progressReporter(s, share[0], share[1]) : undefined });
          const got = downloadedFile(downloadPath, stem);
          if (!got) throw new Error("yt-dlp finished without a file");
          fileName = got;
        }
      } else if (pageUrl) {
        stepLine(videoId, "audio", `from its page (${AUDIO_FORMAT}): HLS stream`);
        await ytdlp([
          ...(s ? PROGRESS_ARGS : []),
          "-f", AUDIO_FORMAT,
          "-o", join(downloadPath, `${stem}.%(ext)s`),
          "--no-playlist",
          pageUrl,
        ], { timeout: 120000, onLine: s ? progressReporter(s, share[0], share[1]) : undefined });
        const got = downloadedFile(downloadPath, stem);
        if (!got) throw new Error("yt-dlp finished without a file");
        fileName = got;
      } else {
        throw new Error("HLS stream without a pageUrl cannot be downloaded");
      }
      track.fileName = fileName;
      track.fileFrom = copy.key;
      fileChanged(track);
      await probeFile(track);
      track.downloaded = true;
      saveLibrary(track);
      printSoon(track);
      void art().finally(() => { tagFileSoon(videoId, 0); levelsSoon(track); });
      stored();
      return true;
    } catch (err) {
      return failed(videoId, "audio", err, s);
    }
  }

  stepLine(videoId, "audio", `from ${copy.key} (YouTube: ${AUDIO_FORMAT})`);
  try {
    delete track.ownFile;
    track.fileName = await viaClients(copy.id, attempts, [
        "-f", AUDIO_FORMAT,
        "-o", join(downloadPath, `${stem}.%(ext)s`),
        "--no-playlist",
        youtubeWatchUrlFor(copy.id, "download audio"),
      ], 120000,
      () => downloadedFile(downloadPath, stem),
      s ? progressReporter(s, share[0], share[1]) : undefined);
    track.fileFrom = copy.key;
    fileChanged(track);
    await probeFile(track);
    track.downloaded = true;
    saveLibrary(track);
    printSoon(track);
    void art().finally(() => { tagFileSoon(videoId, 0); levelsSoon(track); });
    stored();
    return true;
  } catch (err) {
    failed(videoId, "audio", err, s);
    void updateOnEvidence(downloadError(videoId));
    return false;
  }
}

export const VIDEO_DIR = "video";

const YT_CODEC: Record<string, string[]> = { av1: ["av01"], vp9: ["vp09", "vp9"], h264: ["avc1"] };

export function videoFormat(maxHeight: number, codecs: string[]): string {
  const h = `[height<=${Math.max(144, Math.round(maxHeight) || 720)}]`;
  const tags = codecs.flatMap((c) => YT_CODEC[c] ?? []);
  return [...tags.map((t) => `bv${h}[vcodec^=${t}]`), `bv${h}`, `b${h}`, "bv", "b"].join("/");
}

export function downloadVideo(videoId: string, attempts: DownloadAttempts,
                              maxHeight: number, codecs: string[], plugin?: PluginDownloadHooks): Promise<boolean> {
  if (isNoCopyId(videoId)) throw noCopyError("This song", "download");
  const t = trackById(videoId);
  if (audioOnDisk(t) && videoOnDisk(t)) return Promise.resolve(true);
  return enqueue(videoId, "video", (on) => doDownloadVideo(videoId, attempts, maxHeight, codecs, on, plugin));
}

const AUDIO_SHARE = 0.25;

async function doDownloadVideo(videoId: string, attempts: DownloadAttempts,
                               maxHeight: number, codecs: string[], s?: DownloadState,
                               plugin?: PluginDownloadHooks): Promise<boolean> {
  const track = trackById(videoId);
  downloadErrors.delete(videoId);
  if (!track) return refuse(videoId, "video", "not in the library", s);
  const height = `${Math.max(144, Math.round(maxHeight) || 720)}p`;
  if (isPluginTrack(track)) {
    const src = track.source!;
    const caps = plugin?.caps(src);
    if (!plugin || !caps || !caps.running) return refuse(videoId, "video", unavailableLine(caps, src, "video"), s);
    if (!caps.download || !caps.video) return refuse(videoId, "video", "This source does not support video downloads.", s);
    const stem = storageStemForTrack(videoId);
    if (!stem) return refuse(videoId, "video", "this entry cannot hold a file", s);
    const audioShare = await audioStep(track, attempts, s, plugin);
    if (audioShare === false) return false;
    const dir = join(downloadPath, VIDEO_DIR);
    if (track.videoFile && existsSync(join(dir, track.videoFile))) return true;
    try {
      mkdirSync(dir, { recursive: true });
      const resolved = await plugin.resolve(src, videoId);
      const pageUrl = await publicPage(plugin, resolved.pageUrl, track.pageUrl);
      const direct = resolved.video === true && !isHlsStream(resolved.url, resolved.mime);
      if (direct || pageUrl) stepLine(videoId, "video", `from ${src}:${videoId} (${caps.name || src}, ${height}: ${
        direct ? "plugin stream" : videoFormat(maxHeight, codecs)})`);
      if (direct) {
        track.videoFile = await downloadDirectStream(dir, stem, "video", resolved, (u) => plugin.isPublic(u, src), s,
                                                     [audioShare, 1]);
      } else if (pageUrl) {
        await ytdlp([
          ...(s ? PROGRESS_ARGS : []),
          "-f", videoFormat(maxHeight, codecs),
          "-o", join(dir, `${stem}.%(ext)s`),
          "--no-playlist",
          pageUrl,
        ], { timeout: 600000, onLine: s ? progressReporter(s, audioShare, 1) : undefined });
        const got = downloadedFile(dir, stem);
        if (!got) throw new Error("yt-dlp finished without a file");
        track.videoFile = got;
      } else {
        throw new Error("This track has no downloadable video.");
      }
      await probeVideoFile(track, dir);
      saveLibrary(track);
      stepLine(videoId, "video", `done: ${track.videoFile}`, s, true);
      return true;
    } catch (err) {
      return failed(videoId, "video", err, s);
    }
  }
  if (!isSafeIdForPath(videoId) || videoId.startsWith("local-")) return refuse(videoId, "video", "not a YouTube video", s);
  const audioShare = await audioStep(track, attempts, s);
  if (audioShare === false) return false;
  const dir = join(downloadPath, VIDEO_DIR);
  if (track.videoFile && existsSync(join(dir, track.videoFile))) return true;
  stepLine(videoId, "video", `from youtube:${videoId} (YouTube, ${height}: ${videoFormat(maxHeight, codecs)})`);
  try {
    mkdirSync(dir, { recursive: true });
    track.videoFile = await viaClients(videoId, attempts, [
        "-f", videoFormat(maxHeight, codecs),
        "-o", join(dir, `${videoId}.%(ext)s`),
        "--no-playlist",
        youtubeWatchUrlFor(videoId, "download video"),
      ], 600000,
      () => downloadedFile(dir, videoId),
      s ? progressReporter(s, audioShare, 1) : undefined);
    await probeVideoFile(track, dir);
    saveLibrary(track);
    stepLine(videoId, "video", `done: ${track.videoFile}`, s, true);
    return true;
  } catch (err) {
    failed(videoId, "video", err, s);
    void updateOnEvidence(downloadError(videoId));
    return false;
  }
}

export async function removeAudioDownload(id: string): Promise<boolean> {
  const t = trackById(id);
  if (!t?.downloaded || t.ownFile || t.id.startsWith("local-")) return false;
  await stopLevelsOf(id);
  if (trackById(id) !== t || !t.downloaded || t.ownFile) return false;
  if (t.fileName) try { removeOwnFile(join(downloadPath, t.fileName)); } catch { }
  t.downloaded = false;
  delete t.fileName;
  dropFileQuality(t);
  saveLibrary(t);
  return true;
}

async function probedQuality(path: string): Promise<Quality | undefined> {
  const q = await probeVideo(path);
  return q === null ? { estimated: true } : q;
}

async function probeVideoFile(t: LibraryTrack, dir: string): Promise<void> {
  const q = t.videoFile ? await probedQuality(join(dir, t.videoFile)) : undefined;
  if (q) t.videoQuality = q; else delete t.videoQuality;
}

async function probeLinkedVideo(t: LibraryTrack): Promise<Quality | undefined> {
  const path = t.localVideo;
  const q = path ? await probedQuality(path) : undefined;
  if (!q || t.localVideo !== path) return undefined;
  t.localVideoQuality = q;
  return q;
}

const linkProbes = new Set<Promise<void>>();

export async function videoProbesSettled(): Promise<void> {
  while (linkProbes.size) await Promise.all([...linkProbes]);
}

export async function backfillVideoQuality(): Promise<number> {
  let n = 0;
  for (const t of library.tracks.filter((x) => (x.videoFile && !x.videoQuality) || (x.localVideo && !x.localVideoQuality))) {
    const found: (Quality | undefined)[] = [];
    if (t.videoFile && !t.videoQuality) {
      const file = t.videoFile, path = join(downloadPath, VIDEO_DIR, file);
      const q = existsSync(path) ? await probedQuality(path) : undefined;
      if (q && t.videoFile === file) { t.videoQuality = q; found.push(q); }
    }
    if (t.localVideo && !t.localVideoQuality && existsSync(t.localVideo)) found.push(await probeLinkedVideo(t));
    const written = found.filter((q): q is Quality => !!q);
    n += written.filter((q) => q.codec).length;
    if (written.length) saveLibrary(t);
  }
  if (n) console.error(`[library] probed the picture of ${n} video files`);
  return n;
}

export function removeVideoDownload(id: string): boolean {
  const t = trackById(id);
  if (!t?.videoFile) return false;
  try { removeOwnFile(join(downloadPath, VIDEO_DIR, t.videoFile)); } catch { }
  delete t.videoFile;
  delete t.videoQuality;
  saveLibrary(t);
  return true;
}

export const VIDEO_EXTS = new Set([".mp4", ".m4v", ".mkv", ".webm", ".mov", ".avi", ".ogv", ".mpg", ".mpeg", ".ts", ".wmv", ".flv"]);

export function videoFileError(path: string): string {
  if (!path || !existsSync(path)) return "file not found";
  if (!VIDEO_EXTS.has(extname(path).toLowerCase())) return "not a video file";
  try { accessSync(path, fsConstants.R_OK); } catch { return "the file cannot be read"; }
  return "";
}

export async function videoFileHeight(path: string): Promise<number | undefined> {
  const q = await probedQuality(path).catch(() => undefined);
  return q?.height;
}

export function setLocalVideo(id: string, path: string): { ok: boolean; error?: string } {
  const t = trackById(id);
  if (!t) return { ok: false, error: "not in the library" };
  const error = videoFileError(path);
  if (error) return { ok: false, error };
  if (t.localVideo !== path) { delete t.videoOffsetMs; delete t.localVideoQuality; }
  t.localVideo = path;
  saveLibrary(t);
  if (!t.localVideoQuality) {
    const p = probeLinkedVideo(t).then((q) => { if (q) saveLibrary(t); }).finally(() => linkProbes.delete(p));
    linkProbes.add(p);
  }
  return { ok: true };
}

export function clearLocalVideo(id: string): boolean {
  const t = trackById(id);
  if (!t?.localVideo) return false;
  delete t.localVideo;
  delete t.videoOffsetMs;
  delete t.localVideoQuality;
  saveLibrary(t);
  return true;
}

export const MAX_VIDEO_OFFSET_MS = 600000;

export function setVideoOffset(id: string, ms: number): boolean {
  const t = trackById(id);
  if (!t?.localVideo || !Number.isFinite(ms)) return false;
  const v = Math.max(-MAX_VIDEO_OFFSET_MS, Math.min(MAX_VIDEO_OFFSET_MS, Math.round(ms)));
  if (v) t.videoOffsetMs = v; else delete t.videoOffsetMs;
  saveLibrary(t);
  return true;
}

export function videoFileOf(t: LibraryTrack): string | null {
  return videoOnDisk(t) ? join(downloadPath, VIDEO_DIR, t.videoFile!) : null;
}

export function markVideoStill(id: string): void {
  const t = trackById(id);
  if (!t || t.videoStill) return;
  t.videoStill = true;
  saveLibrary(t);
}

export function getDownloadedUrl(videoId: string): string | null {
  const track = trackById(videoId);
  if (track?.downloaded && track.fileName && existsSync(join(downloadPath, track.fileName))) {
    return pathToFileURL(join(downloadPath, track.fileName)).href;
  }
  return null;
}

export function localFileOf(track: Pick<LibraryTrack, "downloaded" | "fileName">): string | undefined {
  if (!track.downloaded || !track.fileName) return undefined;
  const p = join(downloadPath, track.fileName);
  return existsSync(p) ? p : undefined;
}

function dropFileQuality(t: LibraryTrack): void {
  delete t.fileQuality;
  delete t.levelsChecked;
  delete t.levelsRev;
  delete t.peakChecked;
}

async function probeFile(t: LibraryTrack): Promise<void> {
  let length = 0;
  const q = t.fileName ? await probeAudio(join(downloadPath, t.fileName), undefined, (s) => { length = s; }) : undefined;
  dropFileQuality(t);
  if (q) t.fileQuality = q;
  if (length > 0 && t.fileFrom && copyLengthHeard) {
    try { copyLengthHeard(t.fileFrom, length); }
    catch (e) { console.error(`[library] length of ${t.id}:`, e); }
  }
}

function probeSoon(t: LibraryTrack): void {
  const name = t.fileName;
  if (!name) return;
  void probeAudio(join(downloadPath, name)).then((q) => {
    if (!q || t.fileName !== name || !t.downloaded) return;
    dropFileQuality(t);
    t.fileQuality = q;
    saveLibrary(t);
    levelsSoon(t);
  }).catch((e) => console.error(`[library] quality of ${t.id}:`, e));
}

const unreadable = new Set<string>();
const probing = new Map<string, Promise<Quality | undefined>>();

export async function fileQualityOf(t: LibraryTrack, measure = true): Promise<Quality | undefined> {
  if (t.fileQuality) { if (measure) levelsSoon(t, true); return t.fileQuality; }
  const name = t.fileName;
  const file = localFileOf(t);
  if (!file) return undefined;
  const key = `${t.id}\n${name}`;
  if (unreadable.has(key)) return undefined;
  const running = probing.get(key);
  if (running) return running;
  const run = probeAudio(file).then((q) => {
    if (!q) unreadable.add(key);
    else if (t.fileName === name) { t.fileQuality = q; saveLibrary(t); if (measure) levelsSoon(t, true); }
    return q;
  }).finally(() => probing.delete(key));
  probing.set(key, run);
  return run;
}

const PLAY_HOLD_MS = 5000;
const FILE_GAP_MS = 2000;
let heldUntil = 0;
let turnOwner: string | undefined;
let turnEnded = 0;
const turnWaits = new Map<string, number>();

export function holdBackground(ms = PLAY_HOLD_MS): void {
  heldUntil = Math.max(heldUntil, Date.now() + ms);
}

export function backgroundHeld(): boolean {
  return Date.now() < heldUntil;
}

function takeTurn(pass: string, busy: () => boolean): boolean {
  if (!turnWaits.has(pass)) turnWaits.set(pass, Date.now());
  if (turnOwner || busy() || backgroundHeld() || tagTimers.size > 0 || tagsWriting > 0) return false;
  if (Date.now() < turnEnded + FILE_GAP_MS) return false;
  const since = turnWaits.get(pass)!;
  for (const [other, at] of turnWaits) if (other !== pass && at < since) return false;
  turnWaits.delete(pass);
  turnOwner = pass;
  return true;
}

function endTurn(pass: string, ran: boolean): void {
  if (turnOwner === pass) turnOwner = undefined;
  if (ran) turnEnded = Date.now();
}

function leaveTurns(pass: string): void {
  turnWaits.delete(pass);
  if (turnOwner === pass) turnOwner = undefined;
}

const LEVELS_BUSY_MS = 250;
const levelsQueue: LibraryTrack[] = [];
const levelsQueued = new Set<string>();
const levelsSkipped = new Set<string>();
let levelsRunning = false;
let levelsStarted = false;
let levelsCurrent: { id: string; abort: AbortController } | undefined;
let measureOff = false;
let levelsBusy: () => boolean = () => false;
let levelsDone = 0;
let levelsReading: Promise<unknown> = Promise.resolve();
let levelsWake: (() => void) | undefined;
const levelsSleep = (ms: number) => new Promise<void>((ok) => {
  const timer = setTimeout(ok, ms);
  levelsWake = () => { clearTimeout(timer); ok(); };
});

function resetLevels(): void {
  levelsWake?.();
  turnEnded = 0;
  heldUntil = 0;
  leaveTurns("levels");
  levelsStarted = false;
  levelsQueue.length = 0;
  levelsQueued.clear();
  levelsSkipped.clear();
  measureOff = false;
}

function needsPlace(t: LibraryTrack): boolean {
  return t.metadata?.source === "file" && t.metadata.trackNumber === undefined && !t.placeChecked;
}

function needsPeak(t: LibraryTrack): boolean {
  return levelsOf(t.fileQuality) !== undefined && !hasPair(t.fileQuality) && !t.peakChecked;
}

function mayNeedLevels(t: LibraryTrack): boolean {
  if (!t.downloaded || !t.fileName || levelsSkipped.has(`${t.id}\n${t.fileName}`)) return false;
  return !t.levelsChecked || t.levelsRev !== undefined || needsPlace(t) || needsPeak(t);
}

function needsLevels(t: LibraryTrack): boolean {
  if (!mayNeedLevels(t)) return false;
  return !t.levelsChecked || needsPlace(t) || needsPeak(t) || t.levelsRev !== fileRev(t);
}

function levelsSoon(t: LibraryTrack, played = false): void {
  if (trackById(t.id) !== t || !mayNeedLevels(t) || levelsQueued.has(t.id)) return;
  levelsQueued.add(t.id);
  if (played) levelsQueue.unshift(t); else levelsQueue.push(t);
  if (levelsStarted && !levelsRunning) void runLevels();
}

export function setLevelsBusy(busy: () => boolean): void {
  levelsBusy = busy;
}

export function startLevelsPass(busy?: () => boolean): void {
  if (busy) levelsBusy = busy;
  levelsStarted = true;
  for (const t of [...library.tracks].sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0))) levelsSoon(t);
  if (levelsQueue.length && !levelsRunning) void runLevels();
}

async function stopLevelsOf(id: string): Promise<void> {
  if (levelsCurrent?.id !== id) return;
  levelsCurrent.abort.abort();
  await levelsReading;
}

async function runLevels(): Promise<void> {
  levelsRunning = true;
  try {
    while (levelsStarted && levelsQueue.length) {
      await new Promise((ok) => setImmediate(ok));
      if (!levelsStarted || !levelsQueue.length) break;
      if (!takeTurn("levels", levelsBusy)) {
        await levelsSleep(LEVELS_BUSY_MS);
        continue;
      }
      let ran = false;
      try {
        const t = levelsQueue.shift()!;
        levelsQueued.delete(t.id);
        if (trackById(t.id) !== t || !needsLevels(t)) continue;
        const abort = new AbortController();
        levelsCurrent = { id: t.id, abort };
        const run = readLevels(t, abort.signal);
        levelsReading = run.catch(() => {});
        try { ran = await run; } finally { levelsCurrent = undefined; }
      } finally { endTurn("levels", ran); }
    }
  } catch (e) {
    console.error("[library] levels:", e);
  } finally {
    leaveTurns("levels");
    levelsRunning = false;
    if (levelsDone) console.error(`[library] read the levels of ${levelsDone} files`);
    levelsDone = 0;
  }
}

async function readLevels(t: LibraryTrack, signal: AbortSignal): Promise<boolean> {
  const name = t.fileName!;
  const file = localFileOf(t);
  if (!file) return false;
  const was = t.fileQuality;
  let q = was;
  let ran = false;
  let settled = true;
  const stale = !q || q.channels === undefined;
  const wantPlace = needsPlace(t);
  let place: AlbumPlace | undefined;
  if (stale || wantPlace) {
    const probed = await probeAudio(file, (p) => { place = p; });
    if (stale || probed) q = probed && withMeasured(probed, levelsOf(was));
    ran = true;
  }
  const peakOnly = !!levelsOf(q) && !hasPair(q);
  if (q && (q.loudness === undefined || (peakOnly && !t.peakChecked))) {
    if (measureOff) settled = false;
    else {
      ran = true;
      try {
        const m = await measureLoudness(file, signal);
        if (m) q = normalizeQuality(withMeasured(q, m)) ?? q;
      } catch (e) {
        settled = false;
        if (e instanceof LoudnessUnavailable) {
          measureOff = true;
          console.error(`[library] cannot measure loudness: ${e.message}`);
        } else if (!signal.aborted) {
          levelsSkipped.add(`${t.id}\n${name}`);
          console.error(`[library] levels of ${t.id}: ${(e as Error).message}`);
        }
      }
    }
  }
  if (trackById(t.id) !== t || t.fileName !== name || t.fileQuality !== was) return ran;
  if (q) t.fileQuality = q;
  if (settled) {
    t.levelsChecked = Date.now();
    t.levelsRev = fileRev(t);
    if (peakOnly) t.peakChecked = t.levelsChecked;
    levelsDone++;
  }
  if (wantPlace && needsPlace(t)) {
    const md = t.metadata!;
    const p = place as AlbumPlace | undefined;
    if (p?.track) md.trackNumber = p.track;
    if (p?.disc && md.discNumber === undefined) md.discNumber = p.disc;
    if (p?.albumArtist && !md.albumArtist) md.albumArtist = p.albumArtist;
    t.placeChecked = Date.now();
  }
  if (q !== was || settled || wantPlace) saveLibrary(t);
  return ran;
}

const PRINT_BUSY_MS = 250;

export type PrintResult = "done" | "failed" | "missing" | "skipped";
export interface FilePrints {
  print(t: LibraryTrack): Promise<PrintResult>;
  lookup(t: LibraryTrack): Promise<PrintResult>;
  lookups(): boolean;
  stale?(copy: string): boolean;
  busy(): boolean;
}
type PrintJob = "print" | "lookup";
const printQueue: LibraryTrack[] = [];
const printJobs = new Map<string, PrintJob>();
const printFailed = new Set<string>();
let files: FilePrints | undefined;
let printsRunning = false;
let printsOff = false;
let printWake: (() => void) | undefined;
const printSleep = (ms: number) => new Promise<void>((ok) => {
  const timer = setTimeout(() => { printWake = undefined; ok(); }, ms);
  printWake = () => { clearTimeout(timer); printWake = undefined; ok(); };
});

function queuePrint(t: LibraryTrack, job: PrintJob): void {
  if (printsOff || !t.downloaded || !t.fileName) return;
  const was = printJobs.get(t.id);
  if (was === "print" || was === job) return;
  printJobs.set(t.id, job);
  if (!was) printQueue.push(t);
}

function kickPrints(): void {
  if (files && printQueue.length && !printsRunning) void runPrints();
}

function printSoon(t: LibraryTrack): void {
  printFailed.delete(t.id);
  queuePrint(t, "print");
  kickPrints();
}

function sweepPrints(): void {
  if (!files || !db) return;
  const printed = db.printedCopies();
  const asked = files.lookups() ? db.checkedCopies("acoustid") : undefined;
  for (const t of [...library.tracks].sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0))) {
    const copy = `downloaded:${t.id}`;
    if (!printed.has(copy)) { if (!printFailed.has(t.id)) queuePrint(t, "print"); }
    else if (asked && (!asked.has(copy) || !!files.stale?.(copy))) queuePrint(t, "lookup");
  }
  kickPrints();
}

export function startPrints(f: FilePrints): void {
  files = f;
  sweepPrints();
}

export function resweepPrints(): void {
  sweepPrints();
}

export function stopPrints(): void {
  files = undefined;
  printsOff = false;
  leaveTurns("prints");
  printQueue.length = 0;
  printJobs.clear();
  printFailed.clear();
  printWake?.();
}

async function runPrints(): Promise<void> {
  printsRunning = true;
  try {
    while (printQueue.length && files) {
      await new Promise((ok) => setImmediate(ok));
      if (!printQueue.length || !files) break;
      if (!takeTurn("prints", files.busy)) {
        await printSleep(PRINT_BUSY_MS);
        continue;
      }
      let r: PrintResult = "skipped";
      try {
        const f = files, t = printQueue.shift()!, job = printJobs.get(t.id)!;
        printJobs.delete(t.id);
        if (trackById(t.id) !== t || !t.downloaded || !t.fileName) continue;
        if (job === "lookup" && !f.lookups()) continue;
        try { r = await (job === "print" ? f.print(t) : f.lookup(t)); }
        catch (e) { console.error(`[library] fingerprint of ${t.id}:`, e); r = "failed"; }
        if (r === "missing") {
          console.log("[library] fingerprints: fpcalc is missing; none this session");
          stopPrints();
          printsOff = true;
          break;
        }
        if (r === "failed" && job === "print") printFailed.add(t.id);
      } finally { endTurn("prints", r !== "skipped" && r !== "missing"); }
    }
  } finally {
    leaveTurns("prints");
    printsRunning = false;
  }
}

export function tracksOfSong(songId: string): LibraryTrack[] {
  return [...bySong.get(songId) ?? []];
}

const PRUNE_AFTER_MS = 90 * 86_400_000;

export function pruneCopies(now = Date.now()): number {
  if (!db || libraryReadFailed) return 0;
  return db.pruneCopies(now - PRUNE_AFTER_MS);
}

const OWED_BATCH = 20;

export function owedRecordings(): Record<string, string> {
  if (!db) return {};
  return Object.fromEntries(db.owedRecordings(OWED_BATCH).map((r) => [r.copy, r.mbid]));
}

export function oweRecording(copy: string, mbid: string): void {
  if (!db || libraryReadFailed) return;
  db.oweRecording(copy, mbid, Date.now());
}

export function paidRecording(copy: string): void {
  if (!db || libraryReadFailed) return;
  db.paidRecording(copy);
}

const SCAN_RUNNING = "scanRunning";

export function scanWasRunning(): boolean {
  return db?.getMeta(SCAN_RUNNING) === "1";
}

export function noteScanRunning(running: boolean): void {
  if (!db || libraryReadFailed) return;
  db.setMeta(SCAN_RUNNING, running ? "1" : "0");
}

const DOWNLOAD_ALL = "downloadAllPending";

export function downloadAllPending(): string[] | null {
  try {
    const v = JSON.parse(db?.getMeta(DOWNLOAD_ALL) ?? "null");
    return Array.isArray(v) ? v.map(String) : null;
  } catch { return null; }
}

export function noteDownloadAll(ids: string[] | null): void {
  if (!db || libraryReadFailed) return;
  db.setMeta(DOWNLOAD_ALL, ids ? JSON.stringify(ids) : "null");
}

const SOURCE_QUALITY = "sourceQuality";

export function sourceQualities(): Record<string, Quality> {
  try {
    const v = JSON.parse(db?.getMeta(SOURCE_QUALITY) ?? "{}");
    return v !== null && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch { return {}; }
}

export function noteSourceQuality(source: string, q: Quality): void {
  if (!db || libraryReadFailed) return;
  const all = sourceQualities();
  if (JSON.stringify(all[source]) === JSON.stringify(q)) return;
  db.setMeta(SOURCE_QUALITY, JSON.stringify({ ...all, [source]: q }));
}

export function copyLevels(key: string): Measure | undefined {
  return db && !libraryReadFailed ? db.copyLevels(key) : undefined;
}

export function noteCopyLevels(key: string, m: Measure): void {
  if (db && !libraryReadFailed) db.putCopyLevels(key, m, Date.now());
}

export function musicPair(key: string): MusicPair | undefined {
  return db && !libraryReadFailed ? db.musicPair(key) : undefined;
}

export function noteMusicPair(key: string, p: MusicPair): void {
  if (db && !libraryReadFailed) db.putMusicPair(key, p);
}

export function noteMusicWords(key: string, type: string, words: MusicWords): void {
  if (db && !libraryReadFailed) db.putMusicWords(key, type, words);
}

const isYoutubeTrack = (t: LibraryTrack) => (!t.source || t.source === "youtube") && !t.id.startsWith("local-");

export function musicWordsOf(t: LibraryTrack): TrackWords | undefined {
  if (!isYoutubeTrack(t) || !db || libraryReadFailed) return undefined;
  const p = db.musicPair(`youtube:${t.id}`);
  if (!p?.words) return undefined;
  const raw = uploadedOf(t, db.namesOf(songOfTrack(t)))?.title ?? t.title;
  return trackWords(p.type, p.words, { raw, title: t.title, channel: t.channel ?? "" });
}

export function ownWords(t: LibraryTrack): TrackMetadata {
  const w = musicWordsOf(t), guess = suggestMetadata(t.title, t.channel);
  return w ? { ...guess, artist: w.artist, cleanTitle: w.title ?? guess.cleanTitle, source: "heuristic" } : guess;
}

export function landMusicWords(videoId: string): boolean {
  const d = db;
  if (!d || libraryReadFailed) return false;
  let changed = false;
  for (const t of library.tracks) {
    if (t.id !== videoId || !isYoutubeTrack(t)) continue;
    const w = musicWordsOf(t);
    if (!w) continue;
    const song = songOfTrack(t), stored = d.namesOf(song);
    if (stored.some((n) => n.origin === "user")) continue;
    try {
      const copy = ownCopyOf(t), at = Date.now(), appLang = namesSettings().appLang;
      const up = uploadedOf(t, stored) ?? { title: t.title, author: t.channel ?? "" };
      const fresh = uploadedNames(t, up, appLang, at, w) ?? [];
      const key = (n: StoredName) => `${n.field}\n${n.value}\n${n.origin}\n${n.role}`;
      const had = stored.filter((n) => n.copy === copy && n.origin === "youtube"), now = fresh.filter((n) => n.origin === "youtube");
      const moved = !(had.length === now.length && now.every((n) => had.some((h) => key(h) === key(n))));
      if (moved) {
        const halves = new Set(had.filter((n) => n.field === "title" && n.role === "original").flatMap((n) => splitTwoScripts(n.value).map((x) => x.value)));
        const keep = stored.filter((n) => n.copy === copy && n.origin === "split" && !halves.has(n.value));
        d.tx(() => {
          d.dropNames(song, "youtube", copy);
          d.dropNames(song, "split", copy);
          d.dropNames(song, "generated", copy);
          d.putNames(song, [...keep, ...fresh]);
        });
      }
      const m = t.metadata;
      let retagged = false;
      const own = ownWords(t);
      if (m?.source === "heuristic" && (m.cleanTitle !== own.cleanTitle || m.artist !== own.artist)) {
        updateTrackMetadata(t.id, { cleanTitle: own.cleanTitle, artist: own.artist }, ["manual", "file"]);
        storeTrackNames(t.id);
        d.tx(() => d.putNames(song, fresh.filter((n) => n.origin === "split")));
        retagged = true;
      }
      if (moved || retagged) { rekey(d, namesFor(d), tracksOfSong(song), namesSettings()); changed = true; }
    } catch (e) { process.stderr.write(`[library] YouTube Music's words for ${videoId}: ${String(e)}\n`); }
  }
  return changed;
}

const NAME_FROM = (n: StoredName) => `${n.origin}${n.role ? ` ${n.role}` : ""}`;

export function lookupNamesOf(t: LibraryTrack): Array<{ from: string; title?: string; artist?: string; titles?: string[]; artists?: string[] }> {
  const out: Array<{ from: string; title?: string; artist?: string; titles?: string[]; artists?: string[] }> = [];
  const w = musicWordsOf(t);
  if (w) out.push({ from: "youtube music's words", ...(w.title ? { title: w.title } : {}), artist: w.artist,
                    titles: [w.translation, w.romanized].filter((x): x is string => !!x) });
  const d = db;
  if (d && !libraryReadFailed) {
    const names = d.namesOf(songOfTrack(t)).filter((n) => n.role !== "reading" && n.role !== "sort");
    const rank = (n: StoredName) => n.role === "hint" ? 2 : n.origin === "generated" ? 1 : 0;
    for (const n of [...names].sort((a, b) => rank(a) - rank(b)))
      out.push(n.field === "title" ? { from: NAME_FROM(n), titles: [n.value] } : n.field === "artist" ? { from: NAME_FROM(n), artists: [n.value] } : { from: "" });
  }
  out.push({ from: "upload", titles: [t.title], artists: [t.channel.replace(/\s*-\s*Topic$/, "")] });
  return out.filter((x) => x.from);
}

const MUSIC_WORDS = "musicWords";
function rereadMusicWords(): void {
  const d = db;
  if (!d || libraryReadFailed || d.getMeta(MUSIC_WORDS) === "1") return;
  try {
    let n = 0;
    for (const { copy } of d.musicWordsAll()) if (copy.startsWith("youtube:") && landMusicWords(copy.slice(8))) n++;
    d.setMeta(MUSIC_WORDS, "1");
    if (n) process.stderr.write(`[library] ${n} tracks' titles read again from YouTube Music\n`);
  } catch (e) { process.stderr.write(`[library] YouTube Music's words: ${String(e)}\n`); }
}

export function pairSearched(key: string): number | undefined {
  return db && !libraryReadFailed ? db.pairSearched(key) : undefined;
}

export function notePairSearched(key: string, at: number): void {
  if (db && !libraryReadFailed) db.markPairSearched(key, at);
}

export function songStoreOpen(): boolean {
  return db !== null && store === "db";
}

export function songsChanged(songIds: string[]): void {
  if (saveDisabled || libraryReadFailed) return;
  const ids = new Set(songIds);
  const tracks = library.tracks.filter((t) => ids.has(t.songId || ownSong(t.id)));
  if (tracks.length) queueDelta({ tracks, dropTracks: [], playlists: [], dropPlaylists: [] });
}

export function setSongOf(trackIds: string[], songId: string, link: SongLink | null): void {
  const d = openDb();
  const moved: LibraryTrack[] = [];
  d.tx(() => {
    for (const id of trackIds) {
      const t = byId.get(id);
      if (!t) continue;
      d.setTrackSong(id, songId, link);
      moved.push(t);
    }
  });
  d.afterCommit(() => {
    const reprojected: LibraryTrack[] = [];
    for (const t of moved) {
      if (!saveDisabled && !libraryReadFailed) songMoved(songOfTrack(t));
      unfileSong(t);
      t.songId = songId;
      fileSong(t);
      if (link) t.songLink = link; else delete t.songLink;
      if (reproject(t)) reprojected.push(t);
    }
    if (reprojected.length && !saveDisabled && !libraryReadFailed) saveLibrary(...reprojected);
    if (!moved.length || saveDisabled || libraryReadFailed) return;
    queueDelta({ tracks: moved, dropTracks: [], playlists: [], dropPlaylists: [] });
    if (store === "json") saveJson();
  });
}

function openDb(): LibraryDb {
  if (!db) throw new Error("the library is not open");
  return db;
}

const PLAY_METHODS = ["addPlay", "renameProfile", "playSeconds", "endPlay", "openPlays", "playsPage", "playProfiles", "removePlay", "clearPlays",
  "playCount", "setLike", "likeOf", "likesOf", "enqueueScrobble", "dueScrobbles", "firstScrobble", "removeScrobble", "scrobbleTargets",
  "retryScrobble", "settleScrobble", "dropScrobbles", "trimScrobbles", "missedPlays",
  "missedCount", "pastQueued", "scrobblesFrom", "dropPastScrobbles", "getMeta", "setMeta", "dropMeta", "metaKeys", "tx"] as const;
export type PlayStore = Pick<LibraryDb, typeof PLAY_METHODS[number]>;

export function playStore(): PlayStore {
  return Object.fromEntries(PLAY_METHODS.map((m) => [m, (...a: unknown[]) =>
    (openDb() as unknown as Record<string, (...x: unknown[]) => unknown>)[m](...a)])) as unknown as PlayStore;
}

export type LibrarySongStore = SongStore & Pick<LibraryDb, "addKey" | "dropKey" | "isApart" | "apartOf" | "clearApart" | "putPrint"
  | "noteCheck" | "noteFailed" | "checkOf" | "checksUnder" | "checksSince" | "noteRequest" | "requestsSince" | "pruneRequests"
  | "storedPrint" | "songOfKey" | "songsOfKey" | "keyClaimsOfSong" | "linkArtists" | "storedCopy" | "lastMergeFrom" | "touchCopy" | "soundCandidates" | "printedCopies"
  | "videoLinks" | "putVideoLink" | "setVideoMap" | "dropVideoLink" | "leads" | "putLead"
  | "putSuggestion" | "suggestionsOf" | "suggestionsCappedBy" | "dropSuggestion" | "moveSuggestions" | "putPairing" | "pairings" | "dropPairing"
  | "putNames" | "namesOf" | "rejectRecording" | "rejectedRecordings" | "clearRejected" | "heldSongs" | "guessedSongs" | "soundLinkedSongs" | "unheardLinkSongs" | "getMeta" | "setMeta"
  | "putRecording" | "recordingsOf" | "soundChecked" | "wasSoundChecked" | "checksOf" | "putEvidence" | "evidenceOf" | "evidenceBefore"
  | "evidenceWith"> & { libraryTracks(): LibraryTrack[]; trackById(id: string): LibraryTrack | undefined };

export function privatePages(): string[] {
  const out = library.tracks.filter((t) => t.privateLink === true && t.pageUrl).map((t) => t.pageUrl!);
  if (db) {
    try { out.push(...db.privateCopyPages()); }
    catch (e) { console.error(`[library] private pages: ${String((e as Error)?.message ?? e)}`); }
  }
  return out;
}

export function songStore(): LibrarySongStore {
  return {
    songOfCopy: (source, id) => openDb().songOfCopy(source, id),
    copiesOfSong: (songId) => openDb().copiesOfSong(songId),
    putCopy: (c) => { openDb().putCopy(c); songsMoved(); },
    dropCopy: (source, id) => { openDb().dropCopy(source, id); songsMoved(); },
    addKey: (songId, key) => openDb().addKey(songId, key),
    dropKey: (key, of) => openDb().dropKey(key, of),
    keysOfSong: (songId) => openDb().keysOfSong(songId),
    moveKeys: (from, to, copy) => openDb().moveKeys(from, to, copy),
    carryCustom: (from, to, move) => openDb().carryCustom(from, to, move),
    logMerge: (r) => openDb().logMerge(r),
    lastMergeOf: (songId, copyKey, before) => openDb().lastMergeOf(songId, copyKey, before),
    setApart: (a, b, at) => openDb().setApart(a, b, at),
    isApart: (a, b) => openDb().isApart(a, b),
    apartOf: (copyKey) => openDb().apartOf(copyKey),
    clearApart: (a, b) => openDb().clearApart(a, b),
    putPrint: (copy, p, at) => openDb().putPrint(copy, p, at),
    noteCheck: (copy, source, found, at, rules) => openDb().noteCheck(copy, source, found, at, rules),
    noteFailed: (copy, source, at) => openDb().noteFailed(copy, source, at),
    checkOf: (copy, source) => openDb().checkOf(copy, source),
    checksUnder: (source, rules) => openDb().checksUnder(source, rules),
    checksOf: (copy) => openDb().checksOf(copy),
    checksSince: (at) => openDb().checksSince(at),
    noteRequest: (source, at) => openDb().noteRequest(source, at),
    requestsSince: (at) => openDb().requestsSince(at),
    pruneRequests: (at) => openDb().pruneRequests(at),
    storedPrint: (copy) => openDb().storedPrint(copy),
    soundCandidates: (raw, exclude) => openDb().soundCandidates(raw, exclude),
    printedCopies: () => openDb().printedCopies(),
    soundChecked: (a, b, at) => openDb().soundChecked(a, b, at),
    wasSoundChecked: (a, b) => openDb().wasSoundChecked(a, b),
    putEvidence: (e) => openDb().putEvidence(e),
    evidenceOf: (a, b) => openDb().evidenceOf(a, b),
    evidenceBefore: (rules) => openDb().evidenceBefore(rules),
    evidenceWith: (key) => openDb().evidenceWith(key),
    putSuggestion: (x) => openDb().putSuggestion(x),
    suggestionsOf: (song) => openDb().suggestionsOf(song),
    suggestionsCappedBy: (copy) => openDb().suggestionsCappedBy(copy),
    dropSuggestion: (song, source, id) => openDb().dropSuggestion(song, source, id),
    moveSuggestions: (from, into) => openDb().moveSuggestions(from, into),
    putPairing: (x, at) => openDb().putPairing(x, at),
    pairings: () => openDb().pairings(),
    heldSongs: () => openDb().heldSongs(),
    soundLinkedSongs: () => openDb().soundLinkedSongs(),
    unheardLinkSongs: () => openDb().unheardLinkSongs(),
    guessedSongs: (offers) => openDb().guessedSongs(offers),
    getMeta: (key) => openDb().getMeta(key),
    setMeta: (key, value) => openDb().setMeta(key, value),
    putRecording: (mbid, names, at) => openDb().putRecording(mbid, names, at),
    recordingsOf: (mbids) => openDb().recordingsOf(mbids),
    dropPairing: (track) => openDb().dropPairing(track),
    putNames: (owner, names) => openDb().putNames(owner, names),
    namesOf: (owner) => openDb().namesOf(owner),
    rejectRecording: (copy, mbid, why, at) => openDb().rejectRecording(copy, mbid, why, at),
    rejectedRecordings: (songId) => openDb().rejectedRecordings(songId),
    clearRejected: (copy) => openDb().clearRejected(copy),
    moveNames: (from, to, copy) => openDb().moveNames(from, to, copy),
    songOfKey: (key) => openDb().songOfKey(key),
    songsOfKey: (key) => openDb().songsOfKey(key),
    keyClaimsOfSong: (songId) => openDb().keyClaimsOfSong(songId),
    linkArtists: (a, b, why, at) => openDb().linkArtists(a, b, why, at),
    storedCopy: (source, id) => openDb().storedCopy(source, id),
    lastMergeFrom: (songId) => openDb().lastMergeFrom(songId),
    touchCopy: (source, id, at) => openDb().touchCopy(source, id, at),
    songData: (songId) => openDb().songData(songId),
    setSongData: (songId, data) => openDb().setSongData(songId, data),
    dropSongData: (songId) => openDb().dropSongData(songId),
    videoLinks: (songId) => openDb().videoLinks(songId),
    putVideoLink: (l) => openDb().putVideoLink(l),
    setVideoMap: (songId, source, id, map) => openDb().setVideoMap(songId, source, id, map),
    dropVideoLink: (songId, source, id) => openDb().dropVideoLink(songId, source, id),
    leads: (songId) => openDb().leads(songId),
    putLead: (songId, copy, lead, how) => openDb().putLead(songId, copy, lead, how),
    dropLeads: (songId, copies) => openDb().dropLeads(songId, copies),
    moveVideoData: (from, into, shift) => openDb().moveVideoData(from, into, shift),
    tx: (f) => openDb().tx(f),
    tracksOfSong,
    setSongOf,
    libraryTracks: () => library.tracks,
    trackById,
    now: () => Date.now(),
  };
}

export function noteStreamQuality(id: string, q: Quality): void {
  const t = byId.get(id);
  if (!t) return;
  const was = t.streamQuality;
  if (was && sameQuality(was, q)) return;
  t.streamQuality = q;
  saveLibrary(t);
}

export function noteStreamLevels(id: string, levels: Levels): void {
  const t = byId.get(id);
  if (!t || t.streamLevels) return;
  t.streamLevels = levels;
  saveLibrary(t);
}

export function fileRev(t: LibraryTrack): string | undefined {
  const file = localFileOf(t);
  if (!file) return undefined;
  try {
    const st = statSync(file);
    return `${t.fileName}:${st.size}:${Math.trunc(st.mtimeMs)}`;
  } catch { return undefined; }
}

export async function noteFileLevels(id: string, rev: string, levels: Levels): Promise<{ ok: boolean; written: boolean }> {
  const refused = { ok: false, written: false };
  const t = byId.get(id);
  if (!t || fileRev(t) !== rev) return refused;
  const q = t.fileQuality ?? await fileQualityOf(t, false);
  if (!q || byId.get(id) !== t || t.fileQuality !== q || fileRev(t) !== rev) return refused;
  if (hasPair(q)) return { ok: true, written: false };
  t.fileQuality = withMeasured(q, levels);
  saveLibrary(t);
  return { ok: true, written: true };
}

export function getTrackMetadata(videoId: string): LibraryTrack | undefined {
  return trackById(videoId);
}

export function noteChannelId(id: string, channelId: string, save = true): boolean {
  const t = trackById(id) ?? library.tracks.find((x) => !!x.youtubeId && x.youtubeId === id);
  if (!t || t.channelId || !CHANNEL_ID.test(channelId)) return false;
  t.channelId = channelId;
  t.channelChecked = Date.now();
  if (save) saveLibrary(t); else pending.tracks.push(t);
  return true;
}

export function markChannelChecked(id: string, channelId: string | null, at = Date.now()): void {
  const t = trackById(id);
  if (!t) return;
  if (channelId && CHANNEL_ID.test(channelId)) t.channelId = channelId;
  t.channelChecked = at;
  pending.tracks.push(t);
}

export function saveLibraryNow(): void {
  if (pending.tracks.length || pending.dropTracks.length || pending.playlists.length || pending.dropPlaylists.length) saveLibrary();
}

export function channelIdForName(name: string): string {
  const want = String(name ?? "").trim().toLowerCase();
  if (!want) return "";
  let found = "";
  for (const t of library.tracks) {
    if (!t.channelId || (t.channel ?? "").trim().toLowerCase() !== want) continue;
    if (found && found !== t.channelId) return "";
    found = t.channelId;
  }
  return found;
}

export function libraryDbForTest(): LibraryDb {
  return openDb();
}

export function setLibraryForTest(data: LibraryData): void {
  setLibrary(data);
  db?.close();
  db = new LibraryDb(":memory:");
  db.replaceAll(unique(data));
  db.settleSearch();
  store = "db";
  saveDisabled = true;
  claimLibrary();
}

let tracksAddedHook: ((trackIds: string[]) => void) | null = null;

export function onTracksAdded(fn: ((trackIds: string[]) => void) | null): void {
  tracksAddedHook = fn;
}

function addNew(tracks: Parameters<typeof addTrack>[0][], fresh: string[]): void {
  addingList = true;
  try {
    for (const t of tracks) {
      if (!trackById(t.id) && !fresh.includes(t.id)) fresh.push(t.id);
      addTrack(t);
    }
  } finally { addingList = false; }
}

export function addTracks(tracks: Array<Omit<LibraryTrack, "downloaded" | "addedAt" | "fileName" | "thumbnailFile">>): number {
  const fresh: string[] = [];
  holdSaves = true;
  try { addNew(tracks.filter((x) => !isNoCopyId(x.id)), fresh); }
  finally { holdSaves = false; }
  saveLibraryNow();
  if (fresh.length) tracksAddedHook?.(fresh);
  return fresh.length;
}

export function refreshPictures(tracks: { id?: unknown; thumbnail?: unknown }[]): number {
  let n = 0;
  for (const r of tracks) {
    const t = typeof r.id === "string" ? trackById(r.id) : undefined;
    const pic = typeof r.thumbnail === "string" ? r.thumbnail : "";
    if (!t || !pic || t.thumbnail === pic) continue;
    t.thumbnail = pic;
    delete t.thumbnailFile;
    saveLibrary(t);
    n++;
  }
  return n;
}

export function heldFrom(sourceId: string): number {
  const pre = sourceId + ":";
  let n = 0;
  for (const id of byId.keys()) if (id.startsWith(pre)) n++;
  return n;
}

const IMPORT_SEEN = "import.";

export function importSeen(sourceId: string): { songs: string[]; playlists: string[] } | null {
  try {
    const v = JSON.parse(db?.getMeta(IMPORT_SEEN + sourceId) ?? "null");
    return v && Array.isArray(v.songs) && Array.isArray(v.playlists) ? v : null;
  } catch { return null; }
}

export function noteImportSeen(sourceId: string, seen: { songs: string[]; playlists: string[] }): void {
  if (!db || libraryReadFailed) return;
  db.setMeta(IMPORT_SEEN + sourceId, JSON.stringify(seen));
}

const IMPORT_EDITED = "importEdited";
let editedLists: Set<string> | null = null;
const editedSet = (): Set<string> => {
  if (!editedLists) {
    try { const v = JSON.parse(db?.getMeta(IMPORT_EDITED) ?? "[]"); editedLists = new Set(Array.isArray(v) ? v.map(String) : []); }
    catch { editedLists = new Set(); }
  }
  return editedLists;
};
function setImportEdited(playlistId: string, on: boolean): void {
  if (!isImportedPlaylist(playlistId)) return;
  const set = editedSet();
  if (set.has(playlistId) === on) return;
  if (on) set.add(playlistId); else set.delete(playlistId);
  if (db && !libraryReadFailed && !saveDisabled) db.setMeta(IMPORT_EDITED, JSON.stringify([...set]));
}
export function importEdited(playlistId: string): boolean { return editedSet().has(playlistId); }
export function playlistHeld(playlistId: string): boolean { return library.playlists.some((p) => p.playlistId === playlistId); }

export function addPlaylist(playlistId: string, title: string, thumbnail: string, tracks: Array<Omit<LibraryTrack, "downloaded" | "addedAt" | "fileName" | "thumbnailFile">>): void {
  const kept = tracks.filter((x) => !isNoCopyId(x.id)), fresh: string[] = [];
  addNew(kept, fresh);
  const trackIds = kept.map((t) => t.id);

  let pl = library.playlists.find((p) => p.playlistId === playlistId);
  if (pl) {
    pl.title = title;
    pl.thumbnail = thumbnail;
    pl.trackIds = trackIds;
  } else {
    pl = { playlistId, title, thumbnail, trackIds, addedAt: Date.now() };
    library.playlists.push(pl);
  }

  saveLibrary(pl);
  if (fresh.length) tracksAddedHook?.(fresh);
}

export function addTrackToPlaylist(
  playlistId: string,
  track: Omit<LibraryTrack, "downloaded" | "addedAt" | "fileName" | "thumbnailFile">,
): LibraryData {
  const fresh: string[] = [];
  addNew([track], fresh);

  const playlist = library.playlists.find((p) => p.playlistId === playlistId);
  if (playlist) {
    if (!playlist.trackIds.includes(track.id)) {
      playlist.trackIds.push(track.id);
      setImportEdited(playlistId, true);
    }
    if (!playlist.thumbnail && track.thumbnail) {
      playlist.thumbnail = track.thumbnail;
    }
    saveLibrary(playlist);
  }
  if (fresh.length) tracksAddedHook?.(fresh);
  return library;
}

export function removeTrackFromPlaylist(playlistId: string, trackId: string): LibraryData {
  const playlist = library.playlists.find((p) => p.playlistId === playlistId);
  if (playlist) {
    const i = playlist.trackIds.indexOf(trackId);
    if (i !== -1) {
      playlist.trackIds.splice(i, 1);
      setImportEdited(playlistId, true);
      saveLibrary(playlist);
    }
  }
  return library;
}

export function createPlaylist(title: string, trackId?: string): LibraryPlaylist {
  if (isNoCopyId(trackId)) throw noCopyError("This song", "add");
  const playlist: LibraryPlaylist = {
    playlistId: "local-" + Date.now(),
    title,
    thumbnail: "",
    trackIds: trackId ? [trackId] : [],
    addedAt: Date.now(),
  };
  library.playlists.push(playlist);
  saveLibrary(playlist);
  return playlist;
}

export function copyPlaylist(title: string, thumbnail: string, tracks: Parameters<typeof addPlaylist>[3]): LibraryPlaylist {
  const playlistId = `local-${randomUUID()}`;
  addPlaylist(playlistId, title, thumbnail, tracks);
  return library.playlists.find((p) => p.playlistId === playlistId)!;
}

export function rehomePlaylist(playlistId: string): string {
  const pl = library.playlists.find((p) => p.playlistId === playlistId);
  if (!pl || playlistId.startsWith("local-")) return "";
  const was = pl.playlistId;
  pl.playlistId = `local-${randomUUID()}`;
  if (!saveDisabled && !libraryReadFailed) db?.renamePlaylist(was, pl);
  queueDelta({ tracks: [], dropTracks: [], playlists: [], dropPlaylists: [was] });
  saveLibrary(pl);
  return pl.playlistId;
}

export function removePlaylist(playlistId: string): boolean {
  const idx = library.playlists.findIndex((p) => p.playlistId === playlistId);
  if (idx === -1) return false;
  pending.dropPlaylists.push(playlistId);
  library.playlists.splice(idx, 1);
  setImportEdited(playlistId, false);
  saveLibrary();
  return true;
}

export function renamePlaylist(playlistId: string, newTitle: string): boolean {
  const pl = library.playlists.find((p) => p.playlistId === playlistId);
  if (!pl) return false;
  if (pl.title !== newTitle) setImportEdited(playlistId, true);
  pl.title = newTitle;
  saveLibrary(pl);
  return true;
}

export function importLocalFiles(filePaths: string[]): LibraryTrack[] {
  const imported: LibraryTrack[] = [];
  for (const fp of filePaths) {
    if (!existsSync(fp)) continue;
    const ext = extname(fp);
    const name = basename(fp, ext);
    const id = `local-${randomUUID()}`;
    const destName = `${id}${ext}`;
    const dest = join(downloadPath, destName);

    try {
      copyFileSync(fp, dest);
    } catch (err) {
      console.error(`Failed to copy ${fp}:`, err);
      continue;
    }

    const entry: LibraryTrack = {
      id,
      title: name,
      channel: "Local file",
      duration: 0,
      thumbnail: "",
      downloaded: true,
      fileName: destName,
      addedAt: Date.now(),
      songId: ownSong(id),
    };
    library.tracks.push(entry);
    byId.set(entry.id, entry);
    fileSong(entry);
    imported.push(entry);
  }
  if (imported.length > 0) { saveLibrary(...imported); storeOwnNames(imported); }
  for (const t of imported) { probeSoon(t); printSoon(t); }
  return imported;
}

export async function readImportedTags(id: string, onTags?: (t: LibraryTrack, tags: ReadTags) => void): Promise<boolean> {
  const t = trackById(id);
  if (!t?.fileName) return false;
  const r = await readFileTags(join(downloadPath, t.fileName));
  onTags?.(t, r);
  if (r.duration && !t.duration) t.duration = r.duration;
  const md: TrackMetadata = { source: "file" };
  if (r.artist) md.artist = r.artist;
  if (r.title) md.cleanTitle = r.title;
  if (r.album) md.album = r.album;
  if (r.year) md.year = r.year;
  if (r.genre) md.genre = r.genre;
  if (r.albumArtist) md.albumArtist = r.albumArtist;
  if (r.track) md.trackNumber = r.track;
  if (r.disc) md.discNumber = r.disc;
  if (r.cover) {
    const artFile = `file-${id}.${r.cover.ext}`;
    try {
      mkdirSync(join(downloadPath, "albumart"), { recursive: true });
      writeFileSync(join(downloadPath, "albumart", artFile), r.cover.img);
      md.albumArtFile = artFile;
    } catch (e) { console.error(`[tags] cover of ${id}:`, e); }
  }
  const any = Object.keys(md).length > 1;
  const edit = t.metadata?.source === "manual" ? t.metadata as Record<string, unknown> : undefined;
  const patch = edit ? Object.fromEntries(Object.entries(md).filter(([k]) => k !== "source" && edit[k] === undefined)) : md;
  if (any) updateTrackMetadata(t.id, patch, [], { origin: "file" });
  else if (r.duration) saveLibrary(t);
  const sorts = Object.entries(r.sort ?? {}).filter((e): e is [NameField, string] => !!e[1])
    .map(([field, value]) => ({ field, value, lang: langOf(value), origin: "file" as const, role: "sort" as const,
                                copy: `downloaded:${t.id}`, at: 0 }));
  if (any || sorts.length) storeTrackNames(t.id, { song: sorts, artists: [] });
  return any;
}

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

export function parseYoutubeId(input: string): string | null {
  const s = String(input ?? "").trim();
  if (!s) return null;
  if (VIDEO_ID.test(s)) return s;
  let u: URL;
  try { u = new URL(s.includes("://") ? s : `https://${s}`); } catch { return null; }
  const host = u.hostname.replace(/^(www|m)\./, "");
  if (host === "youtu.be") {
    const id = u.pathname.slice(1, 12);
    return VIDEO_ID.test(id) ? id : null;
  }
  if (host === "youtube.com" || host === "music.youtube.com") {
    const v = u.searchParams.get("v");
    if (v && VIDEO_ID.test(v)) return v;
    const m = u.pathname.match(/^\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{11})/);
    if (m) return m[1];
  }
  return null;
}

export function setYoutubeLink(id: string, link: string): { ok: boolean; youtubeId?: string; error?: string } {
  const t = trackById(id);
  if (!t) return { ok: false, error: "not in the library" };
  if (!t.id.startsWith("local-")) return { ok: false, error: "a YouTube track is already its video" };
  if (!String(link ?? "").trim()) {
    delete t.youtubeId;
    delete t.streamQuality;
    delete t.streamLevels;
    saveLibrary(t);
    return { ok: true };
  }
  const y = parseYoutubeId(link);
  if (!y) return { ok: false, error: "not a YouTube link" };
  if (t.youtubeId !== y) { delete t.streamQuality; delete t.streamLevels; }
  t.youtubeId = y;
  saveLibrary(t);
  return { ok: true, youtubeId: y };
}

const AUDIO_EXTS = new Set([".mp3", ".opus", ".ogg", ".webm", ".m4a", ".flac", ".wav", ".wv", ".aif", ".aiff"]);

export async function replaceFile(id: string, path: string): Promise<{ ok: boolean; error?: string }> {
  const t = trackById(id);
  if (!t) return { ok: false, error: "not in the library" };
  const stem = storageStemForTrack(t.id);
  if (!stem) return { ok: false, error: "this entry cannot hold a file" };
  if (!downloadPath) return { ok: false, error: "no download folder is set" };
  if (!existsSync(path)) return { ok: false, error: "file not found" };
  const ext = extname(path).toLowerCase();
  if (!AUDIO_EXTS.has(ext)) return { ok: false, error: "not an audio file" };
  try { accessSync(path, fsConstants.R_OK); } catch { return { ok: false, error: "the file cannot be read" }; }
  const dest = `${stem}${ext}`;
  if (isSharedDownload(join(downloadPath, dest))) return { ok: false, error: "melo's library uses this file too" };
  const part = join(downloadPath, `${dest}.part`);
  await stopLevelsOf(id);
  try {
    copyFileSync(path, part);
    if (t.fileName && t.fileName !== dest && existsSync(join(downloadPath, t.fileName)))
      removeOwnFile(join(downloadPath, t.fileName));
    renameSync(part, join(downloadPath, dest));
  } catch (err) {
    try { if (existsSync(part)) unlinkSync(part); } catch { }
    return { ok: false, error: String((err as Error).message ?? err) };
  }
  t.fileName = dest;
  t.downloaded = true;
  t.ownFile = true;
  dropFileQuality(t);
  saveLibrary(t);
  db?.dropPrint(`downloaded:${t.id}`);
  probeSoon(t);
  printSoon(t);
  return { ok: true };
}

export const LARGE_ART_URLS = (id: string) => [
  `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`, `https://i.ytimg.com/vi/${id}/hq720.jpg`];
export async function cacheLargeArt(videoId: string, fetchFn: typeof fetch = fetch): Promise<boolean> {
  if (!isSafeIdForPath(videoId) || !downloadPath) return false;
  const dest = join(downloadPath, "thumbs", `${videoId}-large.jpg`);
  if (existsSync(dest)) return true;
  for (const url of LARGE_ART_URLS(videoId)) {
    try {
      const res = await fetchFn(url);
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) continue;
      writeFileSync(`${dest}.part`, buf);
      renameSync(`${dest}.part`, dest);
      return true;
    } catch { }
  }
  return false;
}

export async function backfillLargeArt(fetchFn: typeof fetch = fetch): Promise<number> {
  let n = 0;
  for (const t of library.tracks.filter((x) => x.downloaded && !isPluginTrack(x) && isSafeIdForPath(x.id)))
    if (!existsSync(join(downloadPath, "thumbs", `${t.id}-large.jpg`)) && await cacheLargeArt(t.id, fetchFn)) n++;
  if (n) console.error(`[library] kept the large picture for ${n} downloads`);
  return n;
}

type PictureSigner = (url: string, sourceId: string | undefined) => Promise<string>;
type PictureCheck = (url: string, sourceId: string | undefined) => Promise<boolean>;
const unsigned: PictureSigner = async (url) => url;
let signPicture: PictureSigner = unsigned;
let pictureAllowed: PictureCheck = (url) => publicUrl(url);

export function setPictureSigner(f: PictureSigner | null, allowed?: PictureCheck | null): void {
  signPicture = f ?? unsigned;
  pictureAllowed = allowed ?? ((url) => publicUrl(url));
}

const PICTURE_TIMEOUT_MS = 30_000;

async function cacheThumbnail(videoId: string, thumbnailUrl: string): Promise<void> {
  const stem = storageStemForTrack(videoId);
  if (!stem) {
    process.stderr.write(`[library] refusing to cache a thumbnail under an unsafe id\n`);
    return;
  }
  const thumbDir = join(downloadPath, "thumbs");
  mkdirSync(thumbDir, { recursive: true });

  const existing = ["jpg", "webp", "png"].find((ext) =>
    existsSync(join(thumbDir, `${stem}.${ext}`)),
  );
  if (existing) {
    const track = trackById(videoId);
    if (track && !track.thumbnailFile) {
      track.thumbnailFile = `${stem}.${existing}`;
      saveLibrary(track);
    }
    return;
  }

  try {
    const source = trackById(videoId)?.source;
    const { res: response } = await fetchPublic(await signPicture(thumbnailUrl, source), (u) => pictureAllowed(u, source),
                                                AbortSignal.timeout(PICTURE_TIMEOUT_MS));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const buf = Buffer.from(await response.arrayBuffer());

    let ext = "jpg";
    if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
      ext = "webp";
    } else if (buf.length >= 8 && buf[0] === 0x89 && buf.toString("ascii", 1, 4) === "PNG") {
      ext = "png";
    }

    const fileName = `${stem}.${ext}`;
    writeFileSync(join(thumbDir, fileName), buf);

    const track = trackById(videoId);
    if (track) {
      track.thumbnailFile = fileName;
      saveLibrary(track);
    }
  } catch (err) {
    console.error(`Failed to cache thumbnail for ${videoId}:`, err);
  }
}

let tagsListener: ((t: LibraryTrack, change: () => void) => void) | null = null;
export function onTrackTags(fn: ((t: LibraryTrack, change: () => void) => void) | null): () => void {
  tagsListener = fn;
  return () => { if (tagsListener === fn) tagsListener = null; };
}

export function updateTrackMetadata(videoId: string, metadata: MetadataPatch | null,
                                    spare: ReadonlyArray<TrackMetadata["source"]> = [],
                                    o: { origin?: string; origins?: Partial<Record<keyof TrackMetadata, string>>; answer?: true } = {}): boolean {
  const track = trackById(videoId);
  if (!track) return false;
  if (o.answer && metadata) replaceAnswer(track, metadata as TrackMetadata);
  const before = track.metadata;
  if (before?.source && spare.includes(before.source)) {
    if (before.source === "manual" && metadata && metadata.source !== "manual" && claimsOn()) holdClaims(track, metadata, o.origins);
    return false;
  }
  retag(track, metadata, () => {
    noteHandTags(track, before, metadata);
    saveLibrary(track);
    tagFileSoon(videoId);
    if (before?.source === "manual" || metadata?.source === "manual") userNames(track, before);
  }, o.origin, o.origins);
  return true;
}

function retag(track: LibraryTrack, metadata: MetadataPatch | null, after?: () => void, origin?: string,
               origins?: Partial<Record<keyof TrackMetadata, string>>): void {
  const change = () => {
    const was = track.metadata;
    const next = claimsOn() ? claimTags(track, metadata, origin, origins)
      : metadata === null ? undefined : patchMetadata(track.metadata, metadata);
    if (next && Object.keys(next).length) track.metadata = next;
    else delete track.metadata;
    followArt(track, was);
    after?.();
  };
  if (tagsListener) tagsListener(track, change);
  else change();
}

const claimsOn = () => !!db && db.claimsReady();
let lastClaimAt = 0;
const claimAt = () => (lastClaimAt = Math.max(Date.now(), lastClaimAt + 0.001));

function claimTags(t: LibraryTrack, patch: MetadataPatch | null, origin?: string,
                   origins: Partial<Record<keyof TrackMetadata, string>> = {}): TrackMetadata | undefined {
  const d = openDb(), song = songOfTrack(t), at = claimAt();
  const own = ownCopyOf(t), file = `downloaded:${t.id}`;
  if (!d.hasClaims([own, file])) seedTrack(d, t);
  if (patch === null) {
    d.tx(() => {
      d.dropCustom(song);
      d.dropCustom(`track:${t.id}`);
      const was = t.metadata?.source ?? "heuristic";
      for (const [, field] of FIELD_OF) {
        d.putClaim({ subject: song, field, value: "", origin: was, copy: was === "file" ? file : own, via: viaOfSource(t.metadata?.source),
                     score: 1, rules: MATCH_RULES, at });
        const said = new Map(d.claimsOf([own, file], field).filter((c) => c.origin !== "user" && c.origin !== was && c.value !== "")
          .map((c) => [`${c.origin}\n${c.copy}`, c]));
        for (const c of said.values())
          d.putClaim({ subject: song, field, value: "", origin: c.origin, copy: c.copy, via: c.via, score: 1, rules: MATCH_RULES, at });
      }
    });
    return undefined;
  }
  const rest: MetadataPatch = {};
  const user = patch.source === "manual" && !origin;
  const by = origin ?? patch.source ?? t.metadata?.source ?? "heuristic";
  d.tx(() => {
    for (const [k, v] of Object.entries(patch) as Array<[keyof TrackMetadata, unknown]>) {
      const field = FIELD_OF.get(k);
      if (!field) { (rest as Record<string, unknown>)[k] = v; continue; }
      const value = v === null || v === undefined ? "" : String(v);
      if (user) {
        const subject = userSubject(field, song, t.id);
        d.choose(subject, field, d.putClaim({ subject, field, value, origin: "user", copy: "", via: "user", score: 1, rules: MATCH_RULES, at }), at);
      } else {
        const who = origins[k] ?? by;
        d.putClaim({ subject: song, field, value, origin: who, copy: who === "file" ? file : own, via: who === "names" ? "names" : viaOfSource(who as TrackMetadata["source"]),
                     score: typeof patch.confidence === "number" ? patch.confidence : 1, rules: MATCH_RULES, at });
      }
    }
  });
  return project({ ...projectedOf(d, t), metadata: patchMetadata(t.metadata, rest) }, rankedReader(d));
}

const OWN_NAME_RULES = new Set(["source", "youtube", "ytm", "mb", "deezer", "lastfm", "file", "split", "generated", "user", "names", "heuristic"]);

export function replaceAnswer(t: LibraryTrack, hit: TrackMetadata): void {
  const d = db, by = hit.source;
  if (!d || libraryReadFailed || !claimsOn() || !by) return;
  const song = songOfTrack(t), own = ownCopyOf(t);
  const keep: Array<[ClaimField, string]> = [];
  for (const [k, field] of FIELD_OF) { const v = claimText(hit[k]); if (v) keep.push([field, v]); }
  d.dropAnswer(song, by, own, keep);
  if (!OWN_NAME_RULES.has(by)) d.dropNames(song, by, own);
}

export function applyLookup(trackId: string, hit: TrackMetadata): void {
  const t = trackById(trackId);
  if (!t || !claimsOn()) return;
  replaceAnswer(t, hit);
  if (hit.learned) {
    const own = ownCopyOf(t);
    storeRecordingNames(own, { ...hit.learned, song: hit.learned.song.map((n) => ({ ...n, copy: n.copy || own })) }, true);
  }
  if (hit.page && hit.source) storeSourcePage(t, hit.source, hit.page);
  const d = openDb(), song = songOfTrack(t);
  const free: Record<string, unknown> = {}, held: Record<string, unknown> = {};
  for (const [k, field] of FIELD_OF) {
    const v = hit[k];
    if (v === undefined || v === null || v === "") continue;
    (d.chosen(userSubject(field, song, t.id), field) ? held : free)[k] = v;
  }
  const by = hit.source ?? "heuristic";
  if (Object.keys(held).length) holdClaims(t, { ...held, source: by, confidence: hit.confidence } as MetadataPatch);
  if (!Object.keys(free).length) return;
  const keep = t.metadata?.source === "manual";
  updateTrackMetadata(trackId, { ...free, ...(keep ? {} : { source: by }), ...(hit.names ? { names: hit.names } : {}),
                                 ...(typeof hit.confidence === "number" ? { confidence: hit.confidence } : {}) } as MetadataPatch,
                      [], { origin: by });
  if (!keep) storeTrackNames(trackId);
}

function holdClaims(t: LibraryTrack, patch: MetadataPatch, origins: Partial<Record<keyof TrackMetadata, string>> = {}): void {
  const d = openDb(), song = songOfTrack(t), at = claimAt(), own = ownCopyOf(t), by = patch.source ?? "heuristic";
  d.tx(() => {
    for (const [k, v] of Object.entries(patch) as Array<[keyof TrackMetadata, unknown]>) {
      const field = FIELD_OF.get(k);
      if (!field || v === null || v === undefined || v === "") continue;
      d.putClaim({ subject: song, field, value: String(v), origin: origins[k] ?? by, copy: own, via: "held",
                   score: typeof patch.confidence === "number" ? patch.confidence : 1, rules: MATCH_RULES, at });
    }
  });
  if (typeof patch.tagInput === "string" && t.metadata && t.metadata.tagInput !== patch.tagInput) {
    t.metadata = { ...t.metadata, tagInput: patch.tagInput };
    saveLibrary(t);
  }
}

export function claimsStore(): LibraryDb | null {
  return db && !libraryReadFailed && db.claimsReady() ? db : null;
}

export interface LastLookup { found?: number; missed?: number; misses?: number; failed?: number; fails?: number }

const LOOKUP_CHECK = "lookup";

export function lastLookup(t: LibraryTrack): LastLookup {
  const d = openDb(), song = songOfTrack(t), members = tracksOfSong(song);
  let found = d.lookedUpAt(song), missed: number | undefined, misses = 0, failed: number | undefined, fails = 0;
  const stored = found !== undefined || d.lookupClaimed(song);
  const copies = new Set([...(members.includes(t) ? members : [...members, t]).map(ownCopyOf),
                          ...d.copiesOfSong(song).filter((c) => c.state === "merged").map((c) => `${c.source}:${c.id}`)]);
  for (const copy of copies) {
    const c = d.checkOf(copy, LOOKUP_CHECK);
    if (!c) continue;
    if (c.found) { if (stored) found = Math.max(found ?? 0, c.at); }
    else if (c.fails) { if (c.at > (failed ?? -1)) { failed = c.at; fails = c.fails; } }
    else if (c.at > (missed ?? -1)) { missed = c.at; misses = d.missesOf(copy, LOOKUP_CHECK); }
  }
  return { ...(found !== undefined ? { found } : {}), ...(missed !== undefined ? { missed, misses: Math.max(1, misses) } : {}),
           ...(failed !== undefined ? { failed, fails } : {}) };
}

export function noteLookupFailed(t: LibraryTrack): void {
  if (!db || libraryReadFailed) return;
  try { db.noteFailed(ownCopyOf(t), LOOKUP_CHECK, Date.now()); }
  catch (e) { console.error(`[lookup] ${t.id}: ${String((e as Error)?.message ?? e).split("\n")[0]}`); }
}

export function noteLookup(t: LibraryTrack, found: boolean): void {
  if (!db || libraryReadFailed) return;
  try { db.noteCheck(ownCopyOf(t), LOOKUP_CHECK, found, Date.now()); }
  catch (e) { console.error(`[lookup] ${t.id}: ${String((e as Error)?.message ?? e).split("\n")[0]}`); }
}

function heldSong(d: LibraryDb, copy: string): string | undefined {
  const i = copy.indexOf(":");
  if (i < 0) return undefined;
  const row = d.storedCopy(copy.slice(0, i), copy.slice(i + 1));
  return row && row.state === "merged" ? row.songId : undefined;
}

export interface OutsideRow { id: string; source?: string; title?: string; channel?: string; duration?: number; thumbnail?: string;
                              youtubeId?: string; live?: boolean }

export function outsideTrack(row: OutsideRow): LibraryTrack | undefined {
  const d = db;
  if (!d || libraryReadFailed || !claimsOn() || !row?.id || row.live === true || row.id.startsWith("local-")) return undefined;
  if (typeof row.title !== "string" || !row.title || trackById(row.id)) return undefined;
  const source = row.source || "youtube", song = heldSong(d, `${source}:${row.id}`);
  if (!song) return undefined;
  return { id: row.id, title: row.title, channel: row.channel ?? "", duration: Number(row.duration) || 0, thumbnail: row.thumbnail ?? "",
           downloaded: false, addedAt: 0, songId: song, ...(source !== "youtube" ? { source } : {}),
           ...(row.youtubeId ? { youtubeId: row.youtubeId } : {}) };
}

export function applyOutsideLookup(t: LibraryTrack, hit: TrackMetadata): boolean {
  const d = db;
  if (!d || libraryReadFailed || !claimsOn() || trackById(t.id)) return false;
  const song = songOfTrack(t), own = ownCopyOf(t), at = claimAt(), by = hit.source ?? "heuristic";
  try {
    replaceAnswer(t, hit);
    if (hit.learned) {
      const learned = { ...hit.learned, song: hit.learned.song.map((n) => ({ ...n, copy: n.copy || own })) };
      if (learned.workLanguage) d.putWorkLang(song, own, learned.workLanguage, Date.now());
      storeArtistNames(learned.artists.map((a) => [a.owner, a.names]));
      if (learned.song.length) landNames(song, learned.song);
    }
    if (hit.page && hit.source) storeSourcePage(t, hit.source, hit.page);
    d.tx(() => {
      for (const [k, field] of FIELD_OF) {
        const v = hit[k];
        if (v === undefined || v === null || v === "") continue;
        const held = !!d.chosen(userSubject(field, song, t.id), field);
        d.putClaim({ subject: song, field, value: String(v), origin: by, copy: own, via: held ? "held" : viaOfSource(by),
                     score: typeof hit.confidence === "number" ? hit.confidence : 1, rules: MATCH_RULES, at });
      }
    });
    const tagged = { ...t, metadata: project(projectedOf(d, t), rankedReader(d)) };
    storeNamesOf(tagged);
    return true;
  } catch (e) { process.stderr.write(`[library] lookup of ${own}: ${String((e as Error)?.message ?? e).split("\n")[0]}\n`); return false; }
}

export function outsideNames(songId: string, row: { id: string; source?: string; title?: string; channel?: string; album?: string }): ShownNames | undefined {
  const d = db;
  if (!d || libraryReadFailed || !claimsOn() || !d.claimedSong(songId)) return undefined;
  const t = { id: row.id, title: row.title ?? "", channel: row.channel ?? "", duration: 0, thumbnail: "", downloaded: false, addedAt: 0,
              songId, ...(row.source && row.source !== "youtube" ? { source: row.source } : {}),
              ...(row.album ? { album: row.album } : {}) } as LibraryTrack;
  return namesFor(d).shown(t);
}

export function outsideTags(songId: string, row: { id: string; source?: string; title?: string; channel?: string }): { title: string; artist: string } | undefined {
  const d = db;
  if (!d || libraryReadFailed || !claimsOn() || !d.claimedSong(songId)) return undefined;
  const t = { id: row.id, title: row.title ?? "", channel: row.channel ?? "", duration: 0, thumbnail: "", downloaded: false, addedAt: 0,
              songId, ...(row.source && row.source !== "youtube" ? { source: row.source } : {}) } as LibraryTrack;
  const m = project(projectedOf(d, t), rankedReader(d));
  return m?.cleanTitle ? { title: m.cleanTitle, artist: m.artist ?? "" } : undefined;
}

const OUTSIDE_KEPT = 3000;

export function pruneOutsideLookups(keep = OUTSIDE_KEPT): number {
  if (!db || libraryReadFailed) return 0;
  return db.pruneLooseClaims(keep);
}

export function showLookedUp(): void {
  if (db && !libraryReadFailed) namesFor(db).catchUp(library.tracks, namesSettings());
}

export function reprojectSong(songId: string): LibraryTrack[] {
  const changed = tracksOfSong(songId).filter((t) => reproject(t));
  if (changed.length) saveLibrary(...changed);
  return changed;
}

export function shownNamesOf(t: LibraryTrack): { shown: { title: string; artist: string; album: string };
                                                 from: { title?: StoredName; artist?: StoredName; album?: StoredName } } {
  if (!db) { const n = tagNames(t); return { shown: n, from: {} }; }
  const n = namesFor(db), s = namesSettings();
  return { shown: n.shown(t, s), from: n.shownNames(t, s) };
}

export function autoNamesOf(t: LibraryTrack): { title?: AutoName; artist?: AutoName; album?: AutoName } {
  return db ? namesFor(db).autoNames(t, namesSettings()) : {};
}

const PICKED = (field: NameField) => `picked:${field}`;

export function pinName(songId: string, field: NameField, value: string | null): void {
  const d = db;
  if (!d || libraryReadFailed) return;
  d.tx(() => {
    d.dropNames(songId, "user", PICKED(field));
    if (value) d.putNames(songId, [{ field, value, lang: langOf(value), origin: "user", role: "", copy: PICKED(field), at: Date.now() }]);
  });
  rekey(d, namesFor(d), tracksOfSong(songId), namesSettings());
}

export function dropCustomName(songId: string, field: NameField): void {
  const d = db;
  if (!d || libraryReadFailed) return;
  const key = field === "title" ? "cleanTitle" : field;
  for (const t of tracksOfSong(songId))
    if (t.metadata?.source === "manual" && key in t.metadata) {
      const m = { ...t.metadata } as Record<string, unknown>;
      delete m[key];
      t.metadata = m as TrackMetadata;
    }
  const mine = d.namesOf(songId).filter((n) => n.origin === "user" && n.field === field && !n.copy.startsWith("picked:"));
  d.tx(() => {
    for (const copy of new Set(mine.map((n) => n.copy))) {
      const keep = d.namesOf(songId).filter((n) => n.origin === "user" && n.copy === copy && n.field !== field);
      d.dropNames(songId, "user", copy);
      d.putNames(songId, keep);
    }
  });
  rekey(d, namesFor(d), tracksOfSong(songId), namesSettings());
}

export function claimFields(copyKey: string, origin: string, fields: { title?: string; artist?: string; album?: string }): void {
  const d = db;
  if (!d || libraryReadFailed || !d.claimsReady()) return;
  const song = d.songOfCopy(...splitCopyKeyOf(copyKey)) ?? `song:${copyKey.slice(copyKey.indexOf(":") + 1)}`, at = claimAt();
  d.tx(() => {
    d.dropAnswer(song, origin, copyKey, (Object.entries(fields) as Array<[ClaimField, string | undefined]>).filter((e): e is [ClaimField, string] => !!e[1]),
                 ["title", "artist", "album"]);
    for (const [field, value] of Object.entries(fields) as Array<[ClaimField, string | undefined]>)
      if (value) d.putClaim({ subject: song, field, value, origin, copy: copyKey, via: "kept", score: 1, rules: MATCH_RULES, at });
  });
}
const splitCopyKeyOf = (key: string): [string, string] => { const i = key.indexOf(":"); return [key.slice(0, i), key.slice(i + 1)]; };

function projectedOf(d: LibraryDb, t: LibraryTrack): Projected {
  const song = songOfTrack(t), songCopies: string[] = [];
  for (const x of tracksOfSong(song)) songCopies.push(ownCopyOf(x), `downloaded:${x.id}`);
  for (const c of d.copiesOfSong(song)) if (c.state === "merged") songCopies.push(`${c.source}:${c.id}`);
  return { ...projected(t), songCopies };
}

function reproject(t: LibraryTrack): boolean {
  if (!claimsOn()) return false;
  const d = openDb();
  if (t.metadata && !d.hasClaims([ownCopyOf(t), `downloaded:${t.id}`])) seedTrack(d, t);
  const next = project(projectedOf(d, t), rankedReader(d));
  if (JSON.stringify(next) === JSON.stringify(t.metadata)) return false;
  const was = t.metadata;
  if (next) t.metadata = next; else delete t.metadata;
  followArt(t, was);
  return true;
}

function followArt(t: LibraryTrack, was: TrackMetadata | undefined): void {
  const m = t.metadata;
  if (!m) return;
  const c = m.albumArtFile ? cacheName(t.id, m.albumArtFile) : null;
  const same = m.albumArtFile !== was?.albumArtFile || m.albumArt === was?.albumArt;
  if (c && !(m.albumArt && (c.hash ? c.hash === urlHash(m.albumArt) : same))) {
    const { albumArtFile: _gone, ...rest } = m;
    t.metadata = rest;
  }
  const url = t.metadata?.albumArt;
  if (!url || t.metadata?.albumArtFile || !/^https?:\/\//.test(url) || !downloadPath || saveDisabled) return;
  if (t.source && t.source !== "youtube") return;
  const key = `${t.id}\n${url}`;
  if (artFetching.has(key)) return;
  artFetching.add(key);
  void cacheAlbumArt(t.id, url).then((file) => {
    const x = trackById(t.id);
    if (!file || !x?.metadata || x.metadata.albumArt !== url || x.metadata.albumArtFile) return;
    x.metadata = { ...x.metadata, albumArtFile: file };
    saveLibrary(x);
  }).catch(() => {}).finally(() => artFetching.delete(key));
}
const artFetching = new Set<string>();

export function dropCustomArt(trackId: string): void {
  const t = trackById(trackId);
  if (!t?.metadata?.customArtFile) return;
  const { customArtFile: _gone, artSource: _was, ...rest } = t.metadata as TrackMetadata & { artSource?: string };
  t.metadata = rest;
  saveLibrary(t);
}

const DAY = /^\d{4}(?:-\d{2}-\d{2})?$/;
const isVideo = (t: LibraryTrack) => (t.source || "youtube") === "youtube" && !t.id.startsWith("local-") && /^[\w-]{11}$/.test(t.id);

export function wantsPublished(t: LibraryTrack): boolean {
  return isVideo(t) && t.published === undefined;
}

export function storePublished(trackId: string, date: string): void {
  const t = trackById(trackId);
  if (!t || !isVideo(t)) return;
  const day = DAY.test(date) ? date : "";
  if (t.published === day) return;
  t.published = day;
  claimUploadYear(t);
  saveLibrary(t);
}

const seenDates = new Map<string, string>();
const SEEN_DATES = 64;

export function notePublished(trackId: string, date: string): void {
  if (!DAY.test(date)) return;
  const t = trackById(trackId);
  if (t) { if (isVideo(t) && !t.published) storePublished(trackId, date); return; }
  seenDates.delete(trackId);
  seenDates.set(trackId, date);
  while (seenDates.size > SEEN_DATES) seenDates.delete(seenDates.keys().next().value!);
}

function claimUploadYear(t: LibraryTrack): boolean {
  if (!claimsOn() || !t.published || !DAY.test(t.published)) return false;
  const d = openDb(), own = ownCopyOf(t), year = t.published.slice(0, 4);
  if (d.claimsOf([own], "year").some((c) => c.via === "upload" && c.value === year)) return false;
  if (!d.hasClaims([own, `downloaded:${t.id}`])) seedTrack(d, t);
  d.putClaim({ subject: songOfTrack(t), field: "year", value: year, origin: "youtube", copy: own, via: "upload", score: 1,
               rules: MATCH_RULES, at: 0 });
  const next = project(projectedOf(d, t), rankedReader(d));
  if (JSON.stringify(next) === JSON.stringify(t.metadata)) return false;
  if (next) t.metadata = next; else delete t.metadata;
  return true;
}

function uploadYears(): void {
  if (!db || libraryReadFailed || !claimsOn()) return;
  try {
    const changed = library.tracks.filter((t) => t.published && claimUploadYear(t));
    if (changed.length) saveLibrary(...changed);
  } catch (e) { process.stderr.write(`[library] upload years: ${String(e)}\n`); }
}

const SONG_RELEASES = "songReleases";
function songReleases(): void {
  const d = db;
  if (!d || libraryReadFailed || !claimsOn() || d.getMeta(SONG_RELEASES) === "1") return;
  try {
    const others = (t: LibraryTrack) => tracksOfSong(songOfTrack(t)).length > 1 || d.copiesOfSong(songOfTrack(t)).some((c) => c.state === "merged");
    const changed = library.tracks.filter((t) => !t.metadata && others(t) && reproject(t));
    if (changed.length) saveLibrary(...changed);
    d.setMeta(SONG_RELEASES, "1");
  } catch (e) { process.stderr.write(`[library] song releases: ${String(e)}\n`); }
}

const ALBUM_OWNERS = "albumOwners";
function ownAlbums(): void {
  const d = db;
  if (!d || libraryReadFailed || d.getMeta(ALBUM_OWNERS) === "1") return;
  try {
    for (const song of new Set(library.tracks.filter((t) => t.metadata?.album).map(songOfTrack)))
      ownAlbumNames(d, song, d.namesOf(song));
    d.setMeta(ALBUM_OWNERS, "1");
  } catch (e) { process.stderr.write(`[library] album names: ${String(e)}\n`); }
}

const READINGS_TIDY = "readingsTidy";
function retidyReadings(): void {
  const d = db;
  const was = d?.getMeta(READINGS_TIDY);
  if (!d || libraryReadFailed || was === "2") return;
  try {
    const n = was === "1" ? 0 : d.retidyGenerated(tidyLatin);
    const ko = d.dropGenerated("ko-Latn").length;
    d.setMeta(READINGS_TIDY, "2");
    if (n || ko) process.stderr.write(`[library] ${n} generated names joined again, ${ko} songs' Korean readings to read again\n`);
  } catch (e) { process.stderr.write(`[library] generated names: ${String(e)}\n`); }
}

const UPLOADER_TITLES = "uploaderTitles";
const UPLOADER_TITLES_RULES = "2";
function rereadUploaderTitles(): void {
  const d = db;
  if (!d || libraryReadFailed || d.getMeta(UPLOADER_TITLES) === UPLOADER_TITLES_RULES) return;
  try {
    const appLang = namesSettings().appLang, at = Date.now();
    let tags = 0, titles = 0;
    for (const t of library.tracks) {
      if ((t.source && t.source !== "youtube") || t.id.startsWith("local-")) continue;
      const song = songOfTrack(t);
      if (d.namesOf(song).some((n) => n.origin === "user")) continue;
      const stored = d.namesOf(song), up = uploadedOf(t, stored);
      const fresh = up ? uploadedNames(t, up, appLang, at, musicWordsOf(t)) : null;
      const copy = ownCopyOf(t), key = (n: StoredName) => `${n.field}\n${n.value}\n${n.role}`;
      const had = stored.filter((n) => n.copy === copy && n.origin === "youtube");
      const now = fresh?.filter((n) => n.origin === "youtube") ?? [];
      const moved = !!fresh && !(had.length === now.length && now.every((n) => had.some((h) => key(h) === key(n))));
      if (moved) {
        const was = had.find((n) => n.field === "title" && n.role === "original")?.value ?? up!.title;
        const halves = new Set(splitTwoScripts(was).map((x) => x.value));
        const keep = stored.filter((n) => n.copy === copy && n.origin === "split" && !halves.has(n.value));
        d.tx(() => {
          d.dropNames(song, "youtube", copy);
          d.dropNames(song, "split", copy);
          d.dropNames(song, "generated", copy);
          d.putNames(song, [...keep, ...fresh!]);
        });
        titles++;
      }
      const m = t.metadata;
      let retagged = false;
      if (m?.source === "heuristic" && /[/\uff0f]/.test(t.title)) {
        const g = suggestMetadata(t.title, t.channel), title = g.cleanTitle || t.title, artist = g.artist || cleanChannelAsArtist(t.channel);
        if (title !== m.cleanTitle || artist !== m.artist) {
          updateTrackMetadata(t.id, { cleanTitle: title, artist }, ["manual", "file"]);
          storeTrackNames(t.id);
          if (fresh) d.tx(() => d.putNames(song, fresh.filter((n) => n.origin === "split")));
          if (!moved) d.dropNames(song, "generated", copy);
          tags++;
          retagged = true;
        }
      }
      if (moved || retagged) rekey(d, namesFor(d), tracksOfSong(song), namesSettings());
    }
    d.setMeta(UPLOADER_TITLES, UPLOADER_TITLES_RULES);
    if (tags || titles) process.stderr.write(`[library] ${tags} tracks' tags and ${titles} uploaders' titles read again\n`);
  } catch (e) { process.stderr.write(`[library] uploaders' titles: ${String(e)}\n`); }
}

export function claimLibrary(): Seeded | undefined {
  const d = db;
  if (!d || libraryReadFailed || d.claimsReady()) return undefined;
  try {
    const count = () => ({ claims: d.rowCount("claims"), choices: d.rowCount("choices") });
    const r = seedClaims(d, library.tracks, count);
    const changed = new Set(r.changes.map((c) => c.track));
    const tracks = library.tracks.filter((t) => changed.has(t.id) && reproject(t));
    if (tracks.length) saveLibrary(...tracks);
    process.stderr.write(`[library] tags are claims: ${r.claims} claims, ${r.choices} choices, ${r.changes.length} changes\n`);
    return r;
  } catch (e) {
    process.stderr.write(`[library] tags stay as they are: ${String((e as Error)?.message ?? e)}\n`);
    return undefined;
  }
}

function userNames(t: LibraryTrack, before: TrackMetadata | undefined): void {
  const d = db;
  if (!d) return;
  const song = songOfTrack(t), copy = `${t.source || "youtube"}:${t.id}`, at = Date.now();
  const mine = d.namesOf(song).filter((n) => n.origin === "user" && n.copy === copy);
  const m = t.metadata?.source === "manual" ? t.metadata : undefined;
  const opened: Record<NameField, string> = { title: before?.cleanTitle || t.title || "", artist: before?.artist || t.channel || "",
                                              album: before?.album ?? "" };
  const names: StoredName[] = [];
  const mine_ = (field: NameField) => !claimsOn() || d.chosen(userSubject(field, song, t.id), field)?.origin === "user";
  if (m) for (const [field, value] of [["title", m.cleanTitle], ["artist", m.artist], ["album", m.album]] as Array<[NameField, string | undefined]>) {
    if (!value || !mine_(field)) continue;
    const kept = mine.find((n) => n.field === field && n.value === value);
    if (kept) names.push(kept);
    else if (value !== opened[field]) names.push({ field, value, lang: langOf(value), origin: "user", role: "", copy, at });
  }
  try {
    d.tx(() => { d.dropNames(song, "user", copy); d.putNames(song, names); });
    rekey(d, namesFor(d), tracksOfSong(song), namesSettings());
  } catch (e) {
    process.stderr.write(`[library] hand-edited names: ${String(e)}\n`);
  }
  songsChanged([song]);
}

function carriesTags(t: LibraryTrack): boolean {
  return !!(t.downloaded && t.fileName && !t.ownFile && !t.id.startsWith("local-"));
}

const HAND_TAGS: Partial<Record<keyof TrackMetadata, keyof FileTags>> =
  { cleanTitle: "title", artist: "artist", album: "album", year: "year", genre: "genre", albumArtist: "albumArtist",
    trackNumber: "track", discNumber: "disc" };

function noteHandTags(t: LibraryTrack, before: TrackMetadata | undefined, patch: MetadataPatch | null): void {
  if (t.metadata?.source !== "manual") { delete t.handTags; return; }
  if (patch?.source !== "manual") return;
  const named = Object.keys(patch).map((k) => HAND_TAGS[k as keyof TrackMetadata]).filter((k): k is keyof FileTags => !!k);
  const all = [...new Set([...(before?.source === "manual" ? t.handTags ?? [] : []), ...named])];
  if (all.length) t.handTags = all;
  else delete t.handTags;
}

function takesHandTags(t: LibraryTrack): boolean {
  return !!(t.downloaded && t.fileName && !carriesTags(t) && t.metadata?.source === "manual" && t.handTags?.length);
}

async function writeHandTags(t: LibraryTrack): Promise<boolean> {
  if (!takesHandTags(t)) return false;
  if (!editsTags(t.fileName!)) {
    console.log(`[tags] ${t.fileName}: no tag writer for ${extname(t.fileName!).toLowerCase()}; left as it was`);
    return false;
  }
  const m = t.metadata!, value: FileTags = { title: m.cleanTitle, artist: m.artist, album: m.album, year: m.year, genre: m.genre,
                                             albumArtist: m.albumArtist, track: m.trackNumber, disc: m.discNumber };
  const edits: FileTagEdits = Object.fromEntries(t.handTags!.map((k) => [k, value[k] ?? null]));
  if (await writeEditedTags(join(downloadPath, t.fileName!), edits) !== "written") return false;
  if (t.levelsChecked !== undefined) { t.levelsRev = fileRev(t); saveLibrary(t); }
  console.log(`[tags] ${t.fileName}: ${Object.keys(edits).join(", ")} written`);
  return true;
}

function coverFileOf(t: LibraryTrack): string | undefined {
  const m = t.metadata;
  const cands = [m?.customArtFile && join(downloadPath, "albumart", m.customArtFile),
                 m?.albumArtFile && join(downloadPath, "albumart", m.albumArtFile),
                 join(downloadPath, "thumbs", `${t.id}-large.jpg`),
                 t.thumbnailFile && join(downloadPath, "thumbs", t.thumbnailFile)];
  return cands.find((p): p is string => !!p && existsSync(p));
}

const tagTimers = new Map<string, ReturnType<typeof setTimeout>>();
let tagChain: Promise<void> = Promise.resolve();
let tagsWriting = 0;

export function tagFileSoon(videoId: string, delayMs = 1000): void {
  const t = trackById(videoId);
  if (!t || !(carriesTags(t) || takesHandTags(t)) || saveDisabled) return;
  clearTimeout(tagTimers.get(videoId));
  tagTimers.set(videoId, setTimeout(() => {
    tagTimers.delete(videoId);
    tagsWriting++;
    tagChain = tagChain.then(() => levelsReading).then(() => tagFile(videoId))
      .then(() => {}, (e) => console.error(`[tags] ${videoId}:`, e)).finally(() => { tagsWriting--; });
  }, delayMs));
}

export async function tagFile(videoId: string): Promise<boolean> {
  const t = trackById(videoId);
  if (!t) return false;
  if (!carriesTags(t)) return writeHandTags(t);
  const path = join(downloadPath, t.fileName!);
  let keys: StoredKey[] = [];
  try { keys = db?.keysOfSong(songOfTrack(t)) ?? []; } catch { }
  const tags = fileTagsOf(fileTagged(t), keys), cover = coverFileOf(t), sig = tagsSig(tags, cover);
  if (t.tagsWritten && t.tagsWritten === `${sig}|${fileRev(t)}`) return false;
  const out = await writeFileTags(path, tags, cover);
  if (!out) return false;
  const name = basename(out);
  if (name !== t.fileName) t.fileName = name;
  if (t.levelsChecked !== undefined) t.levelsRev = fileRev(t);
  t.tagsWritten = `${sig}|${fileRev(t)}`;
  saveLibrary(t);
  console.log(`[tags] ${name}: "${tags.artist}" - "${tags.title}"`);
  return true;
}

function fileTagged(t: LibraryTrack): LibraryTrack {
  const m = t.metadata;
  if (!m || m.source === "manual" || m.source === "file" || !db) return t;
  const n = t.fileNames ?? namesFor(db).fileNames(t);
  return { ...t, metadata: { ...m, ...(n.title ? { cleanTitle: n.title } : {}), ...(n.artist ? { artist: n.artist } : {}),
                             ...(n.album && m.album ? { album: n.album } : {}) } };
}

function tagsSig(tags: FileTags, cover?: string): string {
  let c = "";
  if (cover) { try { const st = statSync(cover); c = `${cover}:${st.size}:${Math.trunc(st.mtimeMs)}`; } catch { } }
  return createHash("sha1").update(JSON.stringify([tags, c])).digest("hex").slice(0, 16);
}

export type FileNamesMode = "original" | "shown";
export interface RetagState { running: boolean; mode: FileNamesMode | ""; done: number; total: number; written: number }
let retag$: RetagState = { running: false, mode: "", done: 0, total: 0, written: 0 };
let retagStop = false;
let retagRun: Promise<void> = Promise.resolve();

export function retagState(): RetagState { return { ...retag$ }; }
export function stopRetag(): void { if (retag$.running) retagStop = true; }

export function retagFiles(mode: FileNamesMode, ids: string[] | undefined, progress: (s: RetagState) => void): boolean {
  if (retag$.running || saveDisabled) return false;
  const tracks = (ids?.length ? ids.map((id) => trackById(id)).filter((t): t is LibraryTrack => !!t) : library.tracks)
    .filter((t) => carriesTags(t) && !!localFileOf(t));
  retag$ = { running: true, mode, done: 0, total: tracks.length, written: 0 };
  retagStop = false;
  progress(retagState());
  retagRun = (async () => {
    try {
      for (const t of tracks) {
        if (retagStop) break;
        setFileNames(t, mode);
        const run = tagChain.then(() => levelsReading).then(() => tagFile(t.id));
        tagChain = run.then(() => {}, () => {});
        try { if (await run) retag$.written++; }
        catch (e) { console.error(`[tags] ${t.id}:`, e); }
        retag$.done++;
        progress(retagState());
      }
    } finally {
      retag$.running = false;
      console.log(`[tags] ${mode} names: ${retag$.written} of ${retag$.total} files written${retagStop ? ", stopped" : ""}`);
      progress(retagState());
    }
  })();
  return true;
}

export function whenRetagged(): Promise<void> { return retagRun; }

function setFileNames(t: LibraryTrack, mode: FileNamesMode): void {
  if (mode === "original") {
    if (!t.fileNames) return;
    delete t.fileNames;
  } else {
    if (!db) return;
    const n = namesFor(db).shown(t, namesSettings());
    const next = { ...(n.title ? { title: n.title } : {}), ...(n.artist ? { artist: n.artist } : {}), ...(n.album ? { album: n.album } : {}) };
    if (JSON.stringify(next) === JSON.stringify(t.fileNames)) return;
    t.fileNames = next;
  }
  saveLibrary(t);
}

export function setTrackReview(videoId: string, result: TrackMetadata | null, at = Date.now()): boolean {
  const track = trackById(videoId);
  if (!track) return false;
  if (!result && !track.review) return true;
  if (result) { const { learned: _names, ...held } = result; track.review = { result: held, at }; }
  else delete track.review;
  saveLibrary(track);
  return true;
}

export function followNames(before: NamesSettings): boolean {
  if (JSON.stringify(namesSettings()) === JSON.stringify(before)) return false;
  setImmediate(() => applyNames(before));
  return true;
}

export function applyNames(before?: NamesSettings): number {
  const s = namesSettings(), d = db, n = d ? namesFor(d) : null;
  const { count, changed, shown } = applyNamesTo(library.tracks, before);
  if (d && n) {
    for (const t of rekey(d, n, library.tracks, s)) shown.add(t);
    d.setMeta(KEYS_GEN, keysGen(s));
  }
  sendShown(shown, changed);
  return count;
}

function* applyNamesSteps(d: LibraryDb): Generator<void, number> {
  const tracks = [...library.tracks], changed = new Set<LibraryTrack>();
  let count = 0;
  for (let i = 0; i < tracks.length; i += NAMES_BATCH) {
    const part = applyNamesTo(tracks.slice(i, i + NAMES_BATCH).filter((t) => byId.get(t.id) === t));
    count += part.count;
    for (const t of part.changed) changed.add(t);
    sendShown(part.shown, part.changed);
    yield;
  }
  const shown = new Set(yield* rekeyAll(d, [...library.tracks]));
  d.setMeta(KEYS_GEN, keysGen(namesSettings()));
  sendShown(shown, changed);
  return count;
}

function sendShown(shown: Set<LibraryTrack>, changed: Set<LibraryTrack>): void {
  for (const t of changed) shown.delete(t);
  if (shown.size && !saveDisabled && !libraryReadFailed)
    queueDelta({ tracks: [...shown], dropTracks: [], playlists: [], dropPlaylists: [] });
}

function applyNamesTo(tracks: LibraryTrack[], before?: NamesSettings): { count: number; changed: Set<LibraryTrack>; shown: Set<LibraryTrack> } {
  const s = namesSettings(), d = db, n = d ? namesFor(d) : null;
  n?.preload(tracks.map(songOfTrack));
  const changed = new Set<LibraryTrack>(), shown = new Set<LibraryTrack>();
  const artMoved = !!before && JSON.stringify(before.artSources) !== JSON.stringify(s.artSources);
  let count = 0;
  for (const t of tracks) {
    const was = before && n ? n.shown(t, before) : undefined;
    if (t.metadata && t.metadata.source !== "manual" && t.metadata.source !== "file") {
      const next = { ...chooseTags(t.metadata, s) }, real = n?.real(t, s) ?? {};
      if (real.title) next.cleanTitle = real.title;
      if (real.artist) next.artist = real.artist;
      if (real.album) next.album = real.album;
      if (JSON.stringify(next) !== JSON.stringify(t.metadata)) {
        const was = t.metadata as Record<string, unknown>, is = next as Record<string, unknown>;
        const diff = Object.fromEntries([...new Set([...Object.keys(was), ...Object.keys(is)])]
          .filter((k) => JSON.stringify(was[k]) !== JSON.stringify(is[k])).map((k) => [k, k in is ? is[k] : null]));
        retag(t, diff as MetadataPatch, undefined, "names");
        count++; changed.add(t); tagFileSoon(t.id);
      }
    }
    if (before && JSON.stringify(before.sources) !== JSON.stringify(s.sources) && reproject(t)) changed.add(t);
    if (t.review?.result.names) {
      const next = chooseTags(t.review.result, s);
      if (JSON.stringify(next) !== JSON.stringify(t.review.result)) { t.review.result = next; changed.add(t); }
    }
    if (was && !changed.has(t)) {
      const now = n!.shown(t, s);
      if (now.title !== was.title || now.artist !== was.artist || now.album !== was.album) shown.add(t);
    }
    if (artMoved && !changed.has(t) && trackArt(t, before) !== trackArt(t, s)) shown.add(t);
  }
  if (changed.size) saveLibrary(...changed);
  return { count, changed, shown };
}

export function reviewList(): LibraryTrack[] {
  return library.tracks.filter((t) => t.review).sort((a, b) => a.review!.at - b.review!.at);
}

export function importAlbumArtFile(videoId: string, srcPath: string): string | null {
  try {
    const artDir = join(downloadPath, "albumart");
    mkdirSync(artDir, { recursive: true });
    const ext = (extname(srcPath) || ".jpg").toLowerCase();
    const fileName = `custom-${videoId}${ext}`;
    copyFileSync(srcPath, join(artDir, fileName));
    return fileName;
  } catch {
    return null;
  }
}

const ART_EXTS = ["jpg", "webp", "png"];

function pruneAlbumArt(artDir: string, videoId: string, keep: Array<string | undefined>): void {
  const mine = new RegExp(`^${videoId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(-[0-9a-f]{8})?\\.(${ART_EXTS.join("|")})$`);
  const m = trackById(videoId)?.metadata;
  const named = new Set([...keep, m?.albumArtFile, m?.customArtFile]);
  const dirUrl = pathToFileURL(artDir).href + "/";
  for (const x of [...library.tracks, ...library.playlists])
    if (x.thumbnail?.startsWith(dirUrl)) named.add(decodeURIComponent(x.thumbnail.slice(dirUrl.length)));
  try {
    for (const f of readdirSync(artDir)) if (mine.test(f) && !named.has(f)) removeOwnFile(join(artDir, f));
  } catch (e) { console.error(`[art] ${videoId}:`, e); }
}

export async function cacheAlbumArt(videoId: string, artUrl: string): Promise<string | null> {
  const artDir = join(downloadPath, "albumart");
  mkdirSync(artDir, { recursive: true });

  const stem = `${videoId}-${createHash("sha1").update(artUrl).digest("hex").slice(0, 8)}`;
  const m = trackById(videoId)?.metadata;
  const cands = [...ART_EXTS.map((ext) => `${stem}.${ext}`), ...(m?.albumArt === artUrl && m.albumArtFile ? [m.albumArtFile] : [])];
  const existing = cands.find((f) => existsSync(join(artDir, f)));
  if (existing) return existing;

  try {
    const response = await fetch(artUrl, { signal: timeoutSignal() });
    if (!response.ok) return null;
    const buf = Buffer.from(await response.arrayBuffer());

    let ext = "jpg";
    if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
      ext = "webp";
    } else if (buf.length >= 8 && buf[0] === 0x89 && buf.toString("ascii", 1, 4) === "PNG") {
      ext = "png";
    }

    const fileName = `${stem}.${ext}`;
    writeFileSync(join(artDir, fileName), buf);
    pruneAlbumArt(artDir, videoId, [fileName]);
    return fileName;
  } catch (err) {
    console.error(`Failed to cache album art for ${videoId}:`, err);
    return null;
  }
}
