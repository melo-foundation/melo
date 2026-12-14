import { dataDir } from "./env";
import { join, basename, extname } from "path";
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, copyFileSync, unlinkSync, renameSync,
         accessSync, constants as fsConstants } from "fs";
import { writeFileAtomic, backupOnce, backupPath } from "./atomic";
import { LibraryDb, SCHEMA, schemaOf, type LibraryChanges, type SortKey } from "./library-db";
import { isSafeIdForPath } from "./trackid";
import { createHash, randomUUID } from "crypto";
import { pathToFileURL } from "url";
import { updateOnEvidence, ytdlp } from "./ytdlp";
import { AUDIO_FORMAT } from "./ytdlp-proc";
import { type TrackMetadata, type NameScript, chooseNames } from "./metadata-heuristic";
import { writeFileTags, fileTagsOf, readFileTags } from "./file-tags";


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
  /** A lookup's answer held under the confidence bar, until it is accepted or rejected. */
  review?: { result: TrackMetadata; at: number };
  /** An imported file's linked YouTube video: its plays and suggestions count as that video. */
  youtubeId?: string;
  /** The uploader's channel (UC…); on a YouTube Music track its first artist's. */
  channelId?: string;
  /** One UC… per linked artist, same order as the artists YouTube Music named. */
  artistIds?: string[];
  /** The names those ids belong to; only ever stored beside them. */
  artists?: string[];
  /** When the channel backfill had its answer for this entry (found or gone); never asked again. */
  channelChecked?: number;
  /** The audio is a file the person chose (Replace…), not a download. */
  ownFile?: boolean;
  /** The downloaded picture, in <downloadPath>/video/. */
  videoFile?: string;
  /** A video file the person linked; played in place of YouTube's, never copied. */
  localVideo?: string;
  /** Audio delay against localVideo, ms; positive plays the audio later. */
  videoOffsetMs?: number;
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
// id -> entry; the first of a repeated id wins, as the list shows it
const byId = new Map<string, LibraryTrack>();
// library.db once migrated; before that an in-memory copy of library.v2.json, saved to the JSON
let db: LibraryDb | null = null;
let store: "db" | "json" = "json";
// rows changed since the last save
const pending: LibraryChanges = { tracks: [], dropTracks: [], playlists: [], dropPlaylists: [] };

const libraryJsonPath = () => join(dataDir(), "library.v2.json");
const libraryDbPath = () => join(dataDir(), "library.db");

function setLibrary(data: LibraryData): void {
  library = data;
  byId.clear();
  for (const t of library.tracks) if (!byId.has(t.id)) byId.set(t.id, t);
}

/** The entry with this id, or undefined. */
export function trackById(id: string): LibraryTrack | undefined {
  return byId.get(id);
}

export function initLibrary(dlPath: string): void {
  downloadPath = dlPath;
  mkdirSync(downloadPath, { recursive: true });
  mkdirSync(join(downloadPath, "thumbs"), { recursive: true });
  mkdirSync(join(downloadPath, "albumart"), { recursive: true });
  mkdirSync(join(downloadPath, VIDEO_DIR), { recursive: true });
  saveDisabled = false;
  setLibrary(openLibrary());
  // the first start moves the library into library.db by itself; library.v2.json stays as it was, the backup
  if (store === "json" && !libraryReadFailed) migrateLibrary();
  validateDownloads();
}

// A file that exists and will not parse is an error: read as empty, the next
// save would write an empty library over it. Absent means empty; unreadable
// means try the backup, and refuse to overwrite if that fails too.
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
  if (!existsSync(path)) return { tracks: [], playlists: [] };   // first run
  try {
    return parseLibrary(readFileSync(path, "utf-8"));
  } catch (e) {
    const bak = backupPath(path);
    if (bak) {
      try {
        const recovered = parseLibrary(readFileSync(bak, "utf-8"));
        process.stderr.write(`[library] ${path} is unreadable; recovered ${recovered.tracks.length} tracks from the backup\n`);
        return recovered;
      } catch { /* the backup is gone too */ }
    }
    // Refuse to save over it, so a torn file is never made permanent; the
    // user still gets a running app, and their file is intact
    // on disk for them to look at.
    libraryReadFailed = true;
    process.stderr.write(`[library] ${path} exists but will not parse (${String(e)}). NOT overwriting it; this session starts empty and will not save.\n`);
    return { tracks: [], playlists: [] };
  }
}

// A repeated id keeps its first entry: the database holds one row per id
function unique(data: LibraryData): LibraryData {
  const seenT = new Set<string>(), seenP = new Set<string>();
  const tracks = data.tracks.filter((t) => t && typeof t.id === "string" && !seenT.has(t.id) && !!seenT.add(t.id));
  const playlists = data.playlists.filter((p) => p && typeof p.playlistId === "string" && !seenP.has(p.playlistId) && !!seenP.add(p.playlistId));
  const dropped = data.tracks.length - tracks.length + data.playlists.length - playlists.length;
  if (dropped) process.stderr.write(`[library] ${dropped} repeated entries left out\n`);
  return { tracks, playlists };
}

// library.db is the library once it exists. Before that, library.v2.json is read into an
// in-memory database (the same order, filter and search) and saved whole.
// A library.db a newer melo saved is never opened: this melo keeps its own library in
// library-0.5.db once one is started, else the session runs empty and saves nothing.
function openLibrary(): LibraryData {
  db?.close(); db = null;
  libraryReadFailed = false;
  newerSchema = 0;
  const dbPath = libraryDbPath();
  if (existsSync(dbPath)) {
    const v = schemaOf(dbPath);
    if (v > SCHEMA) {
      newerSchema = v;
      if (existsSync(olderDbPath())) return openDbFile(olderDbPath());
      libraryReadFailed = true;
      store = "db";
      process.stderr.write(`[library] ${dbPath} was saved by a newer melo (schema ${v}; this build reads ${SCHEMA}). NOT opening it; this session starts empty and will not save.\n`);
      return { tracks: [], playlists: [] };
    }
    return openDbFile(dbPath);
  }
  store = "json";
  const data = unique(loadLibrary());
  db = new LibraryDb(":memory:");
  db.replaceAll(data);
  return data;
}

function openDbFile(path: string): LibraryData {
  try {
    db = new LibraryDb(path);
    store = "db";
    return db.loadAll();
  } catch (e) {
    // never written over: the session runs empty and saves nothing
    db?.close(); db = null;
    libraryReadFailed = true;
    process.stderr.write(`[library] ${path} will not open (${String(e)}). NOT overwriting it; this session starts empty and will not save.\n`);
    store = "db";
    return { tracks: [], playlists: [] };
  }
}

// library.db's schema when a newer melo saved it; 0 when it is this build's own
let newerSchema = 0;
const olderDbPath = () => join(dataDir(), "library-0.5.db");

/** library.db was saved by a newer melo and this session has no library of its own yet. */
export function libraryNewer(): boolean {
  return newerSchema > 0 && libraryReadFailed && !existsSync(olderDbPath());
}

/** Start new library: an empty library-0.5.db beside the newer melo's library.db, which stays as it was. */
export function startOlderLibrary(): { ok: boolean; error?: string } {
  if (!libraryNewer()) return { ok: false, error: "the library opened" };
  try {
    const made = new LibraryDb(olderDbPath());
    made.setMeta("startedBeside", `library.db schema ${newerSchema}`);
    made.close();
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
  setLibrary(openLibrary());
  saveDisabled = false;
  wholeChanged();
  process.stderr.write(`[library] a new library in ${olderDbPath()}; library.db stays the newer melo's\n`);
  return { ok: !libraryReadFailed };
}

// why the last migration failed; the session runs from library.v2.json until one succeeds
let migrateError = "";
let failedOnceForTest = false;

/** migrateError: the last migration's failure, while the library still runs from library.v2.json. */
export function libraryStatus(): { store: "db" | "json"; migrateError: string; tracks: number; newer: boolean } {
  return { store, migrateError: store === "json" ? migrateError : "", tracks: library.tracks.length, newer: libraryNewer() };
}

/** library.v2.json's library written into library.db; the JSON is left as it was, for an older melo. */
export function migrateLibrary(): { ok: boolean; tracks?: number; playlists?: number; error?: string } {
  if (store === "db") return { ok: true, tracks: library.tracks.length, playlists: library.playlists.length };
  if (libraryReadFailed) return { ok: false, error: "library.v2.json cannot be read" };
  const dbPath = libraryDbPath(), tmp = `${dbPath}.migrating-${process.pid}`;
  const data = unique(library);
  let made: LibraryDb | null = null;
  try {
    // test switch, local builds only: MELO_LIBRARY_MIGRATE_FAIL=1 fails the first attempt
    if (MELO_DEV_SWITCHES && process.env.MELO_LIBRARY_MIGRATE_FAIL === "1" && !failedOnceForTest) {
      failedOnceForTest = true;
      throw new Error("forced by MELO_LIBRARY_MIGRATE_FAIL");
    }
    made = new LibraryDb(tmp);
    made.replaceAll(data);
    made.setMeta("migratedFrom", "library.v2.json");
    made.setMeta("migratedAt", String(Date.now()));
    made.close(); made = null;
    // whole or not at all: the file appears under its name only when written
    renameSync(tmp, dbPath);
    db?.close();
    db = new LibraryDb(dbPath);
    store = "db";
    setLibrary(data);
    migrateError = "";
    wholeChanged();
    process.stderr.write(`[library] migrated ${data.tracks.length} tracks and ${data.playlists.length} playlists into library.db\n`);
    return { ok: true, tracks: data.tracks.length, playlists: data.playlists.length };
  } catch (e) {
    made?.close();
    for (const f of [tmp, `${tmp}-wal`, `${tmp}-shm`]) try { unlinkSync(f); } catch { /* not made */ }
    migrateError = String((e as Error)?.message ?? e);
    process.stderr.write(`[library] migration failed, running from library.v2.json: ${migrateError}\n`);
    return { ok: false, error: migrateError };
  }
}

// the page's last question: each delta says where its tracks now stand in that answer
let view: { sort: SortKey; asc: boolean; filter: string } = { sort: "addedAt", asc: false, filter: "" };
const viewKey = (v: typeof view) => `${v.sort}|${v.asc ? 1 : 0}|${v.filter}`;

/** The ids in the Library page's order, one a line. */
export function queryLibrary(sort: SortKey, asc: boolean, filter: string): string {
  view = { sort, asc, filter: String(filter ?? "") };
  return db ? db.query(sort, asc, filter) : "";
}

let saveDisabled = false;

/** Writes the rows passed, and every row dropped since the last save. */
function saveLibrary(...rows: Array<LibraryTrack | LibraryPlaylist>): void {
  for (const r of rows) {
    if ("playlistId" in r) pending.playlists.push(r as LibraryPlaylist);
    else pending.tracks.push(r as LibraryTrack);
  }
  if (saveDisabled) { clearPending(); return; }
  // a save that names nothing changed something it did not say: every row is written, and the caller logged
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
  // only rows still in the library; a row dropped and then written again in the same save stays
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
  if (store === "json") {
    const path = libraryJsonPath();
    backupOnce(path);
    writeFileAtomic(path, JSON.stringify(library, null, 2));
  }
}

function clearPending(): void {
  pending.tracks.length = 0; pending.dropTracks.length = 0;
  pending.playlists.length = 0; pending.dropPlaylists.length = 0;
}

// ---- what changed, for Qt: one delta per 50 ms, numbered so a missed one is noticed ----
export interface LibraryDelta {
  rev: number;
  tracks: { upsert: LibraryTrack[]; remove: string[] };
  playlists: { upsert: LibraryPlaylist[]; remove: string[] };
  // each upserted track's index in the page's order after this delta (-1: not on the page),
  // for the question `view` names (sort|asc 0/1|filter)
  order?: { view: string; at: Array<[string, number]> };
}
const DELTA_MS = 50;
let rev = 0;
const outbox = { upsert: new Map<string, LibraryTrack>(), remove: new Set<string>(),
                 plUpsert: new Map<string, LibraryPlaylist>(), plRemove: new Set<string>() };
let deltaListener: ((d: LibraryDelta) => void) | null = null;
let deltaTimer: ReturnType<typeof setTimeout> | null = null;

export function onLibraryDelta(fn: (d: LibraryDelta) => void): void { deltaListener = fn; }

/** The last delta's number. A whole library read flushes first, so it is the read's revision. */
export function libraryRev(): number { return rev; }

function queueDelta(c: LibraryChanges): void {
  for (const id of c.dropTracks) { outbox.upsert.delete(id); outbox.remove.add(id); }
  for (const t of c.tracks) { outbox.remove.delete(t.id); outbox.upsert.set(t.id, t); }
  for (const id of c.dropPlaylists) { outbox.plUpsert.delete(id); outbox.plRemove.add(id); }
  for (const p of c.playlists) { outbox.plRemove.delete(p.playlistId); outbox.plUpsert.set(p.playlistId, p); }
  if (!deltaTimer && (outbox.upsert.size || outbox.remove.size || outbox.plUpsert.size || outbox.plRemove.size)) {
    deltaTimer = setTimeout(flushDelta, DELTA_MS);
    deltaTimer.unref?.();
  }
}

/** The changes waiting, sent now; the rows as they are at this moment. */
export function flushDelta(): void {
  if (deltaTimer) { clearTimeout(deltaTimer); deltaTimer = null; }
  if (!outbox.upsert.size && !outbox.remove.size && !outbox.plUpsert.size && !outbox.plRemove.size) return;
  const d: LibraryDelta = {
    rev: ++rev,
    tracks: { upsert: [...outbox.upsert.values()], remove: [...outbox.remove] },
    playlists: { upsert: [...outbox.plUpsert.values()], remove: [...outbox.plRemove] },
  };
  if (db && d.tracks.upsert.length)
    d.order = { view: viewKey(view), at: d.tracks.upsert.map((t) => [t.id, db!.position(t.id, view.sort, view.asc, view.filter)]) };
  outbox.upsert.clear(); outbox.remove.clear(); outbox.plUpsert.clear(); outbox.plRemove.clear();
  deltaListener?.(d);
}

/** Everything changed at once (a migration): Qt reads the whole library again. */
function wholeChanged(): void {
  if (deltaTimer) { clearTimeout(deltaTimer); deltaTimer = null; }
  outbox.upsert.clear(); outbox.remove.clear(); outbox.plUpsert.clear(); outbox.plRemove.clear();
  rev++;
}

/** @internal tests: the database closed, so the next initLibrary opens it fresh. */
export function closeLibrary(): void {
  db?.close(); db = null;
}

function validateDownloads(): void {
  const changed = new Set<LibraryTrack>();
  for (const track of library.tracks) {
    if (track.downloaded && track.fileName) {
      if (!existsSync(join(downloadPath, track.fileName))) {
        track.downloaded = false;
        delete track.fileName;
        changed.add(track);
      }
    }
    if (track.videoFile && !existsSync(join(downloadPath, VIDEO_DIR, track.videoFile))) {
      delete track.videoFile;
      changed.add(track);
    }
  }
  if (changed.size) saveLibrary(...changed);
}

export function getLibrary(): LibraryData {
  return library;
}

export const CHANNEL_ID = /^UC[\w-]{22}$/;

// The ids a sent track carries, kept only when they look like channel ids
function sentIds(track: { channelId?: unknown; artistIds?: unknown; artists?: unknown }): Pick<LibraryTrack, "channelId" | "artistIds" | "artists"> {
  const out: Pick<LibraryTrack, "channelId" | "artistIds" | "artists"> = {};
  if (typeof track.channelId === "string" && CHANNEL_ID.test(track.channelId)) out.channelId = track.channelId;
  if (Array.isArray(track.artistIds)) {
    const ids = track.artistIds.map(String);
    if (ids.length && ids.every((x) => CHANNEL_ID.test(x))) {
      out.artistIds = ids;
      if (Array.isArray(track.artists) && track.artists.length === ids.length) out.artists = track.artists.map(String);
    }
  }
  return out;
}

export function addTrack(track: Omit<LibraryTrack, "downloaded" | "addedAt" | "fileName" | "thumbnailFile">, download: boolean = false): LibraryTrack {
  const existing = trackById(track.id);
  const ids = sentIds(track);
  if (existing) {
    // Update metadata if it changed
    existing.title = track.title || existing.title;
    existing.channel = track.channel || existing.channel;
    existing.duration = track.duration || existing.duration;
    existing.thumbnail = track.thumbnail || existing.thumbnail;
    if (ids.channelId) existing.channelId = ids.channelId;
    if (ids.artistIds) existing.artistIds = ids.artistIds;
    if (ids.artists) existing.artists = ids.artists;
    saveLibrary(existing);
    if (download && !existing.downloaded) {
      // Queue download handled by caller
    }
    return existing;
  }

  const { channelId: _c, artistIds: _a, artists: _n, channelChecked: _k, ...rest } = track as LibraryTrack;

  const entry: LibraryTrack = {
    ...rest,
    ...ids,
    downloaded: false,
    addedAt: Date.now(),
  };
  library.tracks.push(entry);
  byId.set(entry.id, entry);
  saveLibrary(entry);

  // Cache thumbnail in background
  if (track.thumbnail) {
    cacheThumbnail(track.id, track.thumbnail).catch(() => {});
  }

  return entry;
}

export function removeTrack(videoId: string, deleteFile: boolean): boolean {
  const track = trackById(videoId);
  if (!track) return false;
  const idx = library.tracks.indexOf(track);

  if (deleteFile && track.downloaded && track.fileName) {
    try { unlinkSync(join(downloadPath, track.fileName)); } catch { /* ignore */ }
  }
  if (deleteFile && track.videoFile)
    try { unlinkSync(join(downloadPath, VIDEO_DIR, track.videoFile)); } catch { /* already gone */ }

  if (track.thumbnailFile) {
    try { unlinkSync(join(downloadPath, "thumbs", track.thumbnailFile)); } catch { /* ignore */ }
  }
  if (isSafeIdForPath(track.id))
    try { unlinkSync(join(downloadPath, "thumbs", `${track.id}-large.jpg`)); } catch { /* none kept */ }

  library.tracks.splice(idx, 1);
  byId.delete(videoId);
  pending.dropTracks.push(videoId);

  const lists: LibraryPlaylist[] = [];
  for (const pl of library.playlists) {
    if (!pl.trackIds.includes(videoId)) continue;
    pl.trackIds = pl.trackIds.filter((id) => id !== videoId);
    lists.push(pl);
  }

  saveLibrary(...lists);
  return true;
}

// Download queue — max 3 concurrent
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

// why the last download of each track failed, for the report
const downloadErrors = new Map<string, string>();
export function downloadError(videoId: string): string {
  return downloadErrors.get(videoId) ?? "";
}

// ---- what each download is doing, for every place a track shows ----
export interface DownloadState {
  videoId: string;
  kind: "audio" | "video";   // a video download includes its audio step
  state: "queued" | "active" | "done" | "failed";
  progress: number;          // 0..1, the whole download's
}
const downloading = new Map<string, DownloadState>();
let stateListener: (s: DownloadState) => void = () => {};
export function onDownloadState(fn: (s: DownloadState) => void): void { stateListener = fn; }
function report(s: DownloadState): void {
  // every state change goes to the log
  if (downloading.get(s.videoId)?.state !== s.state) console.error(`[download] ${s.videoId} ${s.kind} ${s.state}`);
  if (s.state === "done" || s.state === "failed") downloading.delete(s.videoId);
  else downloading.set(s.videoId, s);
  stateListener(s);
}
/** Downloads under way, and the ids whose audio or video is downloaded. */
export function downloadsNow(): { active: DownloadState[]; audio: string[]; video: string[] } {
  return {
    active: [...downloading.values()],
    // an import's file, or a file the person chose for a track, sits in the download folder,
    // but it was never downloaded
    audio: library.tracks.filter((t) => t.downloaded && !t.ownFile && !t.id.startsWith("local-")).map((t) => t.id),
    video: library.tracks.filter((t) => t.videoFile && !t.id.startsWith("local-")).map((t) => t.id),
  };
}

// yt-dlp's progress, as PROGRESS_ARGS ask for it: done bytes, total bytes, estimated total
export const PROGRESS_ARGS = ["--newline", "--progress-template",
  "download:melo-progress %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s"];
export function progressOf(line: string): number | null {
  const m = /^melo-progress (\S+) (\S+) (\S+)/.exec(line);
  if (!m) return null;
  const done = Number(m[1]), total = Number(m[2]) || Number(m[3]);
  return Number.isFinite(done) && total > 0 ? Math.min(1, done / total) : null;
}

// A step's progress, scaled into its share of the whole: a rise of 1% sent at most 5 times a
// second, or 5% at once.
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

/** The yt-dlp arguments a download tries, one set per client, each built only when it is reached. */
export type DownloadAttempts = (videoId: string) => Array<() => Promise<string[]>>;

/** yt-dlp once per client until one leaves a file; the last client's error is kept for the report. */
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

// One job per track and kind: a request while one is queued or running joins it.
const inflight = new Map<string, Promise<boolean>>();
const audioKey = (videoId: string) => `audio:${videoId}`;

function joinOrRun(key: string, start: () => Promise<boolean>): Promise<boolean> {
  const running = inflight.get(key);
  if (running) return running;
  const p = start().finally(() => { if (inflight.get(key) === p) inflight.delete(key); });
  inflight.set(key, p);
  return p;
}

function enqueue(videoId: string, kind: "audio" | "video", run: (s: DownloadState) => Promise<boolean>): Promise<boolean> {
  return joinOrRun(`${kind}:${videoId}`, () => new Promise((resolve) => {
    const s: DownloadState = { videoId, kind, state: "queued", progress: 0 };
    report({ ...s });
    downloadQueue.push({ run: () => tracked(s, run), resolve });
    processQueue();
  }));
}

function audioOnDisk(t: LibraryTrack | undefined): boolean {
  return !!(t?.downloaded && t.fileName && existsSync(join(downloadPath, t.fileName)));
}
function videoOnDisk(t: LibraryTrack | undefined): boolean {
  return !!(t?.videoFile && existsSync(join(downloadPath, VIDEO_DIR, t.videoFile)));
}

export function downloadTrack(videoId: string, attempts: DownloadAttempts): Promise<boolean> {
  if (audioOnDisk(trackById(videoId))) return Promise.resolve(true);
  return enqueue(videoId, "audio", (on) => doDownload(videoId, attempts, on));
}

// A video job's audio step: it waits for an audio download already under way, and an audio
// request during the step joins it. Its share of the progress, or false when the audio failed.
async function audioStep(track: LibraryTrack, attempts: DownloadAttempts, s?: DownloadState): Promise<number | false> {
  const running = inflight.get(audioKey(track.id));
  if (running && !(await running)) return false;
  const share = audioOnDisk(track) ? 0 : AUDIO_SHARE;
  const ok = await joinOrRun(audioKey(track.id), () => doDownload(track.id, attempts, s, [0, share]));
  return ok ? share : false;
}

// A job's states around its run: active from the start, done or failed at the end.
async function tracked(s: DownloadState, run: (s: DownloadState) => Promise<boolean>): Promise<boolean> {
  s.state = "active";
  report({ ...s });
  let ok = false;
  try { ok = await run(s); } finally {
    report({ ...s, state: ok ? "done" : "failed", progress: ok ? 1 : s.progress });
  }
  return ok;
}

async function doDownload(videoId: string, attempts: DownloadAttempts, s?: DownloadState,
                          share: [number, number] = [0, 1]): Promise<boolean> {
  const track = trackById(videoId);
  downloadErrors.delete(videoId);
  if (!track) { downloadErrors.set(videoId, "not in the library"); return false; }
  if (track.downloaded && track.fileName && existsSync(join(downloadPath, track.fileName))) return true;

  try {
    // the extension is yt-dlp's choice
    delete track.ownFile;
    track.fileName = await viaClients(videoId, attempts, [
        "-f", AUDIO_FORMAT,
        "-o", join(downloadPath, `${videoId}.%(ext)s`),
        "--no-playlist",
        `https://www.youtube.com/watch?v=${videoId}`,
      ], 120000,
      () => readdirSync(downloadPath).find((f) => f.startsWith(videoId + ".") && !f.endsWith(".part")),
      s ? progressReporter(s, share[0], share[1]) : undefined);
    track.downloaded = true;
    saveLibrary(track);
    cacheLargeArt(videoId).catch(() => {}).finally(() => tagFileSoon(videoId, 0));
    return true;
  } catch (err) {
    console.error(`Download failed for ${videoId}:`, err);
    downloadErrors.set(videoId, String((err as Error)?.message ?? err).split("\n").slice(-3).join(" ").slice(0, 500));
    void updateOnEvidence(downloadError(videoId));
    return false;
  }
}

export const VIDEO_DIR = "video";

const YT_CODEC: Record<string, string[]> = { av1: ["av01"], vp9: ["vp09", "vp9"], h264: ["avc1"] };

/** yt-dlp's format for the picture alone: the codecs in melo's order, at or under the height. */
export function videoFormat(maxHeight: number, codecs: string[]): string {
  const h = `[height<=${Math.max(144, Math.round(maxHeight) || 720)}]`;
  const tags = codecs.flatMap((c) => YT_CODEC[c] ?? []);
  // then any picture at the height, muxed or not, then any height: never "not available" while one exists
  return [...tags.map((t) => `bv${h}[vcodec^=${t}]`), `bv${h}`, `b${h}`, "bv", "b"].join("/");
}

/** The audio, if it is not downloaded yet, then the picture as video/<id>.<ext>. */
export function downloadVideo(videoId: string, attempts: DownloadAttempts,
                              maxHeight: number, codecs: string[]): Promise<boolean> {
  const t = trackById(videoId);
  if (audioOnDisk(t) && videoOnDisk(t)) return Promise.resolve(true);
  return enqueue(videoId, "video", (on) => doDownloadVideo(videoId, attempts, maxHeight, codecs, on));
}

// the audio step is the first quarter of a video download that needs it
const AUDIO_SHARE = 0.25;

async function doDownloadVideo(videoId: string, attempts: DownloadAttempts,
                               maxHeight: number, codecs: string[], s?: DownloadState): Promise<boolean> {
  const track = trackById(videoId);
  downloadErrors.delete(videoId);
  if (!track) { downloadErrors.set(videoId, "not in the library"); return false; }
  if (!isSafeIdForPath(videoId) || videoId.startsWith("local-")) {
    downloadErrors.set(videoId, "not a YouTube video"); return false;
  }
  const audioShare = await audioStep(track, attempts, s);
  if (audioShare === false) return false;
  const dir = join(downloadPath, VIDEO_DIR);
  if (track.videoFile && existsSync(join(dir, track.videoFile))) return true;
  try {
    mkdirSync(dir, { recursive: true });
    track.videoFile = await viaClients(videoId, attempts, [
        "-f", videoFormat(maxHeight, codecs),
        "-o", join(dir, `${videoId}.%(ext)s`),
        "--no-playlist",
        `https://www.youtube.com/watch?v=${videoId}`,
      ], 600000,
      () => readdirSync(dir).find((f) => f.startsWith(videoId + ".") && !f.endsWith(".part") && !f.endsWith(".ytdl")),
      s ? progressReporter(s, audioShare, 1) : undefined);
    saveLibrary(track);
    return true;
  } catch (err) {
    console.error(`Video download failed for ${videoId}:`, err);
    downloadErrors.set(videoId, String((err as Error)?.message ?? err).split("\n").slice(-3).join(" ").slice(0, 500));
    void updateOnEvidence(downloadError(videoId));
    return false;
  }
}

// The downloaded audio goes and the track stays, streamed again; a file the person chose is not a download.
export function removeAudioDownload(id: string): boolean {
  const t = trackById(id);
  if (!t?.downloaded || t.ownFile || t.id.startsWith("local-")) return false;
  if (t.fileName) try { unlinkSync(join(downloadPath, t.fileName)); } catch { /* already gone */ }
  t.downloaded = false;
  delete t.fileName;
  saveLibrary(t);
  return true;
}

export function removeVideoDownload(id: string): boolean {
  const t = trackById(id);
  if (!t?.videoFile) return false;
  try { unlinkSync(join(downloadPath, VIDEO_DIR, t.videoFile)); } catch { /* already gone */ }
  delete t.videoFile;
  saveLibrary(t);
  return true;
}

// What GStreamer's usual plugins open; the picker offers the same list.
export const VIDEO_EXTS = new Set([".mp4", ".m4v", ".mkv", ".webm", ".mov", ".avi", ".ogv", ".mpg", ".mpeg", ".ts", ".wmv", ".flv"]);

/** Link a video file to an entry; it plays in place of YouTube's from its own place. */
export function setLocalVideo(id: string, path: string): { ok: boolean; error?: string } {
  const t = trackById(id);
  if (!t) return { ok: false, error: "not in the library" };
  if (!path || !existsSync(path)) return { ok: false, error: "file not found" };
  if (!VIDEO_EXTS.has(extname(path).toLowerCase())) return { ok: false, error: "not a video file" };
  try { accessSync(path, fsConstants.R_OK); } catch { return { ok: false, error: "the file cannot be read" }; }
  if (t.localVideo !== path) delete t.videoOffsetMs;
  t.localVideo = path;
  saveLibrary(t);
  return { ok: true };
}

export function clearLocalVideo(id: string): boolean {
  const t = trackById(id);
  if (!t?.localVideo) return false;
  delete t.localVideo;
  delete t.videoOffsetMs;
  saveLibrary(t);
  return true;
}

export const MAX_VIDEO_OFFSET_MS = 600000;

/** The linked video's audio delay, whole ms within 10 minutes; 0 is stored as none. */
export function setVideoOffset(id: string, ms: number): boolean {
  const t = trackById(id);
  if (!t?.localVideo || !Number.isFinite(ms)) return false;
  const v = Math.max(-MAX_VIDEO_OFFSET_MS, Math.min(MAX_VIDEO_OFFSET_MS, Math.round(ms)));
  if (v) t.videoOffsetMs = v; else delete t.videoOffsetMs;
  saveLibrary(t);
  return true;
}

export function getDownloadedUrl(videoId: string): string | null {
  const track = trackById(videoId);
  if (track?.downloaded && track.fileName && existsSync(join(downloadPath, track.fileName))) {
    // GStreamer consumes this directly, so it is a real file:// URI.
    return pathToFileURL(join(downloadPath, track.fileName)).href;
  }
  return null;
}

/** The track's audio file on disk, when it has one. */
export function localFileOf(track: Pick<LibraryTrack, "downloaded" | "fileName">): string | undefined {
  if (!track.downloaded || !track.fileName) return undefined;
  const p = join(downloadPath, track.fileName);
  return existsSync(p) ? p : undefined;
}

export function getTrackMetadata(videoId: string): LibraryTrack | undefined {
  return trackById(videoId);
}

/** A channel id learned for a library entry elsewhere (a stream resolve, a search row). True when it was new. */
export function noteChannelId(id: string, channelId: string, save = true): boolean {
  const t = trackById(id) ?? library.tracks.find((x) => !!x.youtubeId && x.youtubeId === id);
  if (!t || t.channelId || !CHANNEL_ID.test(channelId)) return false;
  t.channelId = channelId;
  t.channelChecked = Date.now();
  if (save) saveLibrary(t); else pending.tracks.push(t);
  return true;
}

/** The channel backfill's answer for one entry: an id, or none for a video that is gone. */
export function markChannelChecked(id: string, channelId: string | null, at = Date.now()): void {
  const t = trackById(id);
  if (!t) return;
  if (channelId && CHANNEL_ID.test(channelId)) t.channelId = channelId;
  t.channelChecked = at;
  // written with the backfill's next save
  pending.tracks.push(t);
}

export function saveLibraryNow(): void {
  if (pending.tracks.length || pending.dropTracks.length || pending.playlists.length || pending.dropPlaylists.length) saveLibrary();
}

/** The one channel id the library pairs with this name, or "" when it has none or several. */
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

/** @internal tests: a library held in memory, never written. */
export function setLibraryForTest(data: LibraryData): void {
  setLibrary(data);
  db?.close();
  db = new LibraryDb(":memory:");
  db.replaceAll(unique(data));
  saveDisabled = true;
}

export function addPlaylist(playlistId: string, title: string, thumbnail: string, tracks: Array<Omit<LibraryTrack, "downloaded" | "addedAt" | "fileName" | "thumbnailFile">>): void {
  const trackIds: string[] = [];
  for (const t of tracks) {
    addTrack(t);
    trackIds.push(t.id);
  }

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
}

export function addTrackToPlaylist(
  playlistId: string,
  track: Omit<LibraryTrack, "downloaded" | "addedAt" | "fileName" | "thumbnailFile">,
): LibraryData {
  addTrack(track);

  const playlist = library.playlists.find((p) => p.playlistId === playlistId);
  if (playlist) {
    if (!playlist.trackIds.includes(track.id)) {
      playlist.trackIds.push(track.id);
    }
    if (!playlist.thumbnail && track.thumbnail) {
      playlist.thumbnail = track.thumbnail;
    }
    saveLibrary(playlist);
  }
  return library;
}

export function removeTrackFromPlaylist(playlistId: string, trackId: string): LibraryData {
  // The track stays in the library — a playlist holds ids, and dropping the
  // id is the whole of removing it from the playlist.
  const playlist = library.playlists.find((p) => p.playlistId === playlistId);
  if (playlist) {
    const i = playlist.trackIds.indexOf(trackId);
    if (i !== -1) {
      playlist.trackIds.splice(i, 1);
      saveLibrary(playlist);
    }
  }
  return library;
}

export function createPlaylist(title: string, trackId?: string): LibraryPlaylist {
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

/** A copy of a list as one of melo's own: a fresh local id, never tied to where it came from. */
export function copyPlaylist(title: string, thumbnail: string, tracks: Parameters<typeof addPlaylist>[3]): LibraryPlaylist {
  const playlistId = `local-${randomUUID()}`;
  addPlaylist(playlistId, title, thumbnail, tracks);
  return library.playlists.find((p) => p.playlistId === playlistId)!;
}

/** A playlist saved under a YouTube id takes a local id of its own, tracks and place kept; "" when there is none. */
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
  saveLibrary();
  return true;
}

export function renamePlaylist(playlistId: string, newTitle: string): boolean {
  const pl = library.playlists.find((p) => p.playlistId === playlistId);
  if (!pl) return false;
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
    };
    library.tracks.push(entry);
    byId.set(entry.id, entry);
    imported.push(entry);
  }
  if (imported.length > 0) saveLibrary(...imported);
  return imported;
}

/**
 * An imported file's own tags become its tags (source "file", which auto-tag
 * leaves alone, as it does hand edits), its length the track's, its embedded
 * picture the cover. True when anything was read.
 */
export async function readImportedTags(id: string): Promise<boolean> {
  const t = trackById(id);
  if (!t?.fileName) return false;
  const r = await readFileTags(join(downloadPath, t.fileName));
  if (r.duration && !t.duration) t.duration = r.duration;
  const md: TrackMetadata = { source: "file" };
  if (r.artist) md.artist = r.artist;
  if (r.title) md.cleanTitle = r.title;
  if (r.album) md.album = r.album;
  if (r.year) md.year = r.year;
  if (r.genre) md.genre = r.genre;
  if (r.cover) {
    const artFile = `file-${id}.${r.cover.ext}`;
    try {
      mkdirSync(join(downloadPath, "albumart"), { recursive: true });
      writeFileSync(join(downloadPath, "albumart", artFile), r.cover.img);
      md.albumArtFile = artFile;
    } catch (e) { console.error(`[tags] cover of ${id}:`, e); }
  }
  const any = Object.keys(md).length > 1;
  // an edit saved before the file was read keeps its fields; the file fills the rest
  const edit = t.metadata?.source === "manual" ? t.metadata as Record<string, unknown> : undefined;
  if (any) t.metadata = edit ? { ...Object.fromEntries(Object.entries(md).filter(([k]) => k !== "source" && edit[k] === undefined)),
                                 ...t.metadata } as TrackMetadata : md;
  if (any || r.duration) saveLibrary(t);
  return any;
}

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/** A YouTube video id from what a person pastes: a bare id, or a watch,
 *  youtu.be, music.youtube.com, shorts, embed or live link. */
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

/** Link an imported file to a YouTube video, or clear the link with "". */
export function setYoutubeLink(id: string, link: string): { ok: boolean; youtubeId?: string; error?: string } {
  const t = trackById(id);
  if (!t) return { ok: false, error: "not in the library" };
  if (!t.id.startsWith("local-")) return { ok: false, error: "a YouTube track is already its video" };
  if (!String(link ?? "").trim()) {
    delete t.youtubeId;
    saveLibrary(t);
    return { ok: true };
  }
  const y = parseYoutubeId(link);
  if (!y) return { ok: false, error: "not a YouTube link" };
  t.youtubeId = y;
  saveLibrary(t);
  return { ok: true, youtubeId: y };
}

const AUDIO_EXTS = new Set([".mp3", ".opus", ".ogg", ".webm", ".m4a", ".flac", ".wav"]);

/** Use a file the person chose as an entry's audio, replacing any download.
 *  The entry keeps its id, so a YouTube track still counts as its video. */
export function replaceFile(id: string, path: string): { ok: boolean; error?: string } {
  const t = trackById(id);
  if (!t) return { ok: false, error: "not in the library" };
  if (!isSafeIdForPath(t.id)) return { ok: false, error: "this entry cannot hold a file" };
  if (!downloadPath) return { ok: false, error: "no download folder is set" };
  if (!existsSync(path)) return { ok: false, error: "file not found" };
  const ext = extname(path).toLowerCase();
  if (!AUDIO_EXTS.has(ext)) return { ok: false, error: "not an audio file" };
  // a source that cannot be read is told apart from a folder that cannot be written
  try { accessSync(path, fsConstants.R_OK); } catch { return { ok: false, error: "the file cannot be read" }; }
  const dest = `${t.id}${ext}`;
  const part = join(downloadPath, `${dest}.part`);
  try {
    copyFileSync(path, part);
    if (t.fileName && t.fileName !== dest && existsSync(join(downloadPath, t.fileName)))
      unlinkSync(join(downloadPath, t.fileName));
    renameSync(part, join(downloadPath, dest));
  } catch (err) {
    try { if (existsSync(part)) unlinkSync(part); } catch { /* nothing left to clean */ }
    return { ok: false, error: String((err as Error).message ?? err) };
  }
  t.fileName = dest;
  t.downloaded = true;
  t.ownFile = true;
  saveLibrary(t);
  return { ok: true };
}

// Now Playing's picture for a download, kept beside the card's thumbnail as
// thumbs/<id>-large.jpg (nowplaying/artsizes.js reads it offline): YouTube's
// 1280 version, else its 720. The card keeps the small one: decoding is the scroll cost.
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
      if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) continue;   // a JPEG, not an error page
      writeFileSync(`${dest}.part`, buf);
      renameSync(`${dest}.part`, dest);
      return true;
    } catch { /* the next size */ }
  }
  return false;
}

// Downloads made before the large picture was kept get it once, one at a time.
export async function backfillLargeArt(fetchFn: typeof fetch = fetch): Promise<number> {
  let n = 0;
  for (const t of library.tracks.filter((x) => x.downloaded && isSafeIdForPath(x.id)))
    if (!existsSync(join(downloadPath, "thumbs", `${t.id}-large.jpg`)) && await cacheLargeArt(t.id, fetchFn)) n++;
  if (n) console.error(`[library] kept the large picture for ${n} downloads`);
  return n;
}

async function cacheThumbnail(videoId: string, thumbnailUrl: string): Promise<void> {
  // videoId reaches here from track.id, and a plugin's search result is where
  // a track can come from. It is about to be a filename.
  if (!isSafeIdForPath(videoId)) {
    process.stderr.write(`[library] refusing to cache a thumbnail under an unsafe id\n`);
    return;
  }
  const thumbDir = join(downloadPath, "thumbs");
  mkdirSync(thumbDir, { recursive: true });

  // Check if already cached (any extension)
  const existing = ["jpg", "webp", "png"].find((ext) =>
    existsSync(join(thumbDir, `${videoId}.${ext}`)),
  );
  if (existing) {
    const track = trackById(videoId);
    if (track && !track.thumbnailFile) {
      track.thumbnailFile = `${videoId}.${existing}`;
      saveLibrary(track);
    }
    return;
  }

  try {
    const response = await fetch(thumbnailUrl);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const buf = Buffer.from(await response.arrayBuffer());

    // Detect actual format from magic bytes
    let ext = "jpg";
    if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
      ext = "webp";
    } else if (buf.length >= 8 && buf[0] === 0x89 && buf.toString("ascii", 1, 4) === "PNG") {
      ext = "png";
    }

    const fileName = `${videoId}.${ext}`;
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

/** `spare`: tags of these sources are left as they are, read at the write. False when nothing was written. */
export function updateTrackMetadata(videoId: string, metadata: TrackMetadata | null,
                                    spare: ReadonlyArray<TrackMetadata["source"]> = []): boolean {
  const track = trackById(videoId);
  if (!track) return false;
  if (track.metadata?.source && spare.includes(track.metadata.source)) return false;
  if (metadata === null) {
    delete track.metadata;
  } else {
    track.metadata = metadata;
  }
  saveLibrary(track);
  tagFileSoon(videoId);
  return true;
}

// --- tags inside downloaded files ---

/** A download melo made, which carries melo's tags: not a file the person chose or imported. */
function carriesTags(t: LibraryTrack): boolean {
  return !!(t.downloaded && t.fileName && !t.ownFile && !t.id.startsWith("local-"));
}

/** The picture a downloaded file carries: the chosen cover, the album's, else the video's. */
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

/** Writes a downloaded track's tags into its file after its tags settle; one file at a time. */
export function tagFileSoon(videoId: string, delayMs = 1000): void {
  const t = trackById(videoId);
  if (!t || !carriesTags(t) || saveDisabled) return;
  clearTimeout(tagTimers.get(videoId));
  tagTimers.set(videoId, setTimeout(() => {
    tagTimers.delete(videoId);
    tagChain = tagChain.then(() => tagFile(videoId)).then(() => {}, (e) => console.error(`[tags] ${videoId}:`, e));
  }, delayMs));
}

/** Writes the track's tags and cover into its downloaded file now; WebM becomes .opus. */
export async function tagFile(videoId: string): Promise<boolean> {
  const t = trackById(videoId);
  if (!t || !carriesTags(t)) return false;
  const path = join(downloadPath, t.fileName!);
  const out = await writeFileTags(path, fileTagsOf(t), coverFileOf(t));
  if (!out) return false;
  const name = basename(out);
  if (name !== t.fileName) { t.fileName = name; saveLibrary(t); }
  console.log(`[tags] ${name}: "${fileTagsOf(t).artist}" - "${fileTagsOf(t).title}"`);
  return true;
}

/** Puts a held-back answer on the review list, or takes the track off it (null). */
export function setTrackReview(videoId: string, result: TrackMetadata | null, at = Date.now()): boolean {
  const track = trackById(videoId);
  if (!track) return false;
  if (!result && !track.review) return true;
  if (result) track.review = { result, at };
  else delete track.review;
  saveLibrary(track);
  return true;
}

/** Shows every track's names in the chosen script, where both are stored; the number changed. */
export function applyNameScript(script: NameScript): number {
  const changed = new Set<LibraryTrack>();
  let n = 0;
  for (const t of library.tracks) {
    if (t.metadata?.names && t.metadata.source !== "manual") {
      const next = chooseNames(t.metadata, script);
      if (JSON.stringify(next) !== JSON.stringify(t.metadata)) { t.metadata = next; n++; changed.add(t); tagFileSoon(t.id); }
    }
    if (t.review?.result.names) {
      const next = chooseNames(t.review.result, script);
      if (JSON.stringify(next) !== JSON.stringify(t.review.result)) { t.review.result = next; changed.add(t); }
    }
  }
  if (changed.size) saveLibrary(...changed);
  return n;
}

/** The tracks on the review list, oldest first. */
export function reviewList(): LibraryTrack[] {
  return library.tracks.filter((t) => t.review).sort((a, b) => a.review!.at - b.review!.at);
}

/** Copy a user-picked local image into albumart/. */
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

// removes a track's fetched covers except the ones `keep` names
function pruneAlbumArt(artDir: string, videoId: string, keep: Array<string | undefined>): void {
  const mine = new RegExp(`^${videoId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(-[0-9a-f]{8})?\\.(${ART_EXTS.join("|")})$`);
  try {
    for (const f of readdirSync(artDir)) if (mine.test(f) && !keep.includes(f)) unlinkSync(join(artDir, f));
  } catch (e) { console.error(`[art] ${videoId}:`, e); }
}

export async function cacheAlbumArt(videoId: string, artUrl: string): Promise<string | null> {
  const artDir = join(downloadPath, "albumart");
  mkdirSync(artDir, { recursive: true });

  // one file per picture URL: another album's cover is fetched, never the old file shown
  const stem = `${videoId}-${createHash("sha1").update(artUrl).digest("hex").slice(0, 8)}`;
  const m = trackById(videoId)?.metadata;
  const cands = [...ART_EXTS.map((ext) => `${stem}.${ext}`), ...(m?.albumArt === artUrl && m.albumArtFile ? [m.albumArtFile] : [])];
  const existing = cands.find((f) => existsSync(join(artDir, f)));
  if (existing) return existing;

  try {
    const response = await fetch(artUrl);
    if (!response.ok) return null;
    const buf = Buffer.from(await response.arrayBuffer());

    // Detect format from magic bytes
    let ext = "jpg";
    if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
      ext = "webp";
    } else if (buf.length >= 8 && buf[0] === 0x89 && buf.toString("ascii", 1, 4) === "PNG") {
      ext = "png";
    }

    const fileName = `${stem}.${ext}`;
    writeFileSync(join(artDir, fileName), buf);
    pruneAlbumArt(artDir, videoId, [fileName, m?.albumArtFile, m?.customArtFile]);
    return fileName;
  } catch (err) {
    console.error(`Failed to cache album art for ${videoId}:`, err);
    return null;
  }
}

