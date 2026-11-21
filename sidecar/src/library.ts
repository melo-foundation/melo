import { dataDir } from "./env";
import { join, basename, extname } from "path";
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, copyFileSync, unlinkSync, renameSync,
         accessSync, constants as fsConstants } from "fs";
import { writeFileAtomic, backupOnce, backupPath } from "./atomic";
import { isSafeIdForPath } from "./trackid";
import { randomUUID } from "crypto";
import { pathToFileURL } from "url";
import { ytdlp } from "./ytdlp";
import { AUDIO_FORMAT } from "./ytdlp-proc";
import { type TrackMetadata } from "./metadata";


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

const libraryJsonPath = () => join(dataDir(), "library.v2.json");

export function initLibrary(dlPath: string): void {
  downloadPath = dlPath;
  mkdirSync(downloadPath, { recursive: true });
  mkdirSync(join(downloadPath, "thumbs"), { recursive: true });
  mkdirSync(join(downloadPath, "albumart"), { recursive: true });
  mkdirSync(join(downloadPath, VIDEO_DIR), { recursive: true });
  library = loadLibrary();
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

let saveDisabled = false;

function saveLibrary(): void {
  if (saveDisabled) return;
  if (libraryReadFailed) {

    process.stderr.write("[library] refusing to save over a library that failed to load\n");
    return;
  }
  const path = libraryJsonPath();
  backupOnce(path);
  writeFileAtomic(path, JSON.stringify(library, null, 2));
}

function validateDownloads(): void {
  let changed = false;
  for (const track of library.tracks) {
    if (track.downloaded && track.fileName) {
      if (!existsSync(join(downloadPath, track.fileName))) {
        track.downloaded = false;
        track.fileName = undefined;
        changed = true;
      }
    }
    if (track.videoFile && !existsSync(join(downloadPath, VIDEO_DIR, track.videoFile))) {
      delete track.videoFile;
      changed = true;
    }
  }
  if (changed) saveLibrary();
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
  const existing = library.tracks.find((t) => t.id === track.id);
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
    saveLibrary();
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
  saveLibrary();

  // Cache thumbnail in background
  if (track.thumbnail) {
    cacheThumbnail(track.id, track.thumbnail).catch(() => {});
  }

  return entry;
}

export function removeTrack(videoId: string, deleteFile: boolean): boolean {
  const idx = library.tracks.findIndex((t) => t.id === videoId);
  if (idx === -1) return false;

  const track = library.tracks[idx];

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

  for (const pl of library.playlists) {
    pl.trackIds = pl.trackIds.filter((id) => id !== videoId);
  }

  saveLibrary();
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

/** The yt-dlp arguments a download tries, one set per client, each built only when it is reached. */
export type DownloadAttempts = (videoId: string) => Array<() => Promise<string[]>>;

/** yt-dlp once per client until one leaves a file; the last client's error is kept for the report. */
async function viaClients(videoId: string, attempts: DownloadAttempts, args: string[], timeout: number,
                          found: () => string | undefined): Promise<string> {
  let err: unknown = null;
  for (const client of attempts(videoId)) {
    try {
      await ytdlp([...(await client()), ...args], { timeout });
      const got = found();
      if (got) return got;
      err = new Error("yt-dlp finished without a file");
    } catch (e) {
      err = e;
    }
  }
  throw err ?? new Error("no client to download with");
}

export function downloadTrack(videoId: string, attempts: DownloadAttempts): Promise<boolean> {
  return new Promise((resolve) => {
    downloadQueue.push({ run: () => doDownload(videoId, attempts), resolve });
    processQueue();
  });
}

async function doDownload(videoId: string, attempts: DownloadAttempts): Promise<boolean> {
  const track = library.tracks.find((t) => t.id === videoId);
  downloadErrors.delete(videoId);
  if (!track) { downloadErrors.set(videoId, "not in the library"); return false; }
  if (track.downloaded && track.fileName && existsSync(join(downloadPath, track.fileName))) return true;

  try {
    // the extension is yt-dlp's choice
    track.fileName = await viaClients(videoId, attempts, [
        "-f", AUDIO_FORMAT,
        "-o", join(downloadPath, `${videoId}.%(ext)s`),
        "--no-playlist",
        `https://www.youtube.com/watch?v=${videoId}`,
      ], 120000,
      () => readdirSync(downloadPath).find((f) => f.startsWith(videoId + ".") && !f.endsWith(".part")));
    track.downloaded = true;
    saveLibrary();
    cacheLargeArt(videoId).catch(() => {});
    return true;
  } catch (err) {
    console.error(`Download failed for ${videoId}:`, err);
    downloadErrors.set(videoId, String((err as Error)?.message ?? err).split("\n").slice(-3).join(" ").slice(0, 500));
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
  return new Promise((resolve) => {
    downloadQueue.push({ run: () => doDownloadVideo(videoId, attempts, maxHeight, codecs), resolve });
    processQueue();
  });
}

async function doDownloadVideo(videoId: string, attempts: DownloadAttempts,
                               maxHeight: number, codecs: string[]): Promise<boolean> {
  const track = library.tracks.find((t) => t.id === videoId);
  downloadErrors.delete(videoId);
  if (!track) { downloadErrors.set(videoId, "not in the library"); return false; }
  if (!isSafeIdForPath(videoId) || videoId.startsWith("local-")) {
    downloadErrors.set(videoId, "not a YouTube video"); return false;
  }
  if (!(await doDownload(videoId, attempts))) return false;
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
      () => readdirSync(dir).find((f) => f.startsWith(videoId + ".") && !f.endsWith(".part") && !f.endsWith(".ytdl")));
    saveLibrary();
    return true;
  } catch (err) {
    console.error(`Video download failed for ${videoId}:`, err);
    downloadErrors.set(videoId, String((err as Error)?.message ?? err).split("\n").slice(-3).join(" ").slice(0, 500));
    return false;
  }
}

// The downloaded audio goes and the track stays, streamed again; a file the person chose is not a download.
export function removeAudioDownload(id: string): boolean {
  const t = library.tracks.find((x) => x.id === id);
  if (!t?.downloaded || t.ownFile || t.id.startsWith("local-")) return false;
  if (t.fileName) try { unlinkSync(join(downloadPath, t.fileName)); } catch { /* already gone */ }
  t.downloaded = false;
  delete t.fileName;
  saveLibrary();
  return true;
}

export function removeVideoDownload(id: string): boolean {
  const t = library.tracks.find((x) => x.id === id);
  if (!t?.videoFile) return false;
  try { unlinkSync(join(downloadPath, VIDEO_DIR, t.videoFile)); } catch { /* already gone */ }
  delete t.videoFile;
  saveLibrary();
  return true;
}

// What GStreamer's usual plugins open; the picker offers the same list.
export const VIDEO_EXTS = new Set([".mp4", ".m4v", ".mkv", ".webm", ".mov", ".avi", ".ogv", ".mpg", ".mpeg", ".ts", ".wmv", ".flv"]);

/** Link a video file to an entry; it plays in place of YouTube's from its own place. */
export function setLocalVideo(id: string, path: string): { ok: boolean; error?: string } {
  const t = library.tracks.find((x) => x.id === id);
  if (!t) return { ok: false, error: "not in the library" };
  if (!path || !existsSync(path)) return { ok: false, error: "file not found" };
  if (!VIDEO_EXTS.has(extname(path).toLowerCase())) return { ok: false, error: "not a video file" };
  try { accessSync(path, fsConstants.R_OK); } catch { return { ok: false, error: "the file cannot be read" }; }
  if (t.localVideo !== path) delete t.videoOffsetMs;
  t.localVideo = path;
  saveLibrary();
  return { ok: true };
}

export function clearLocalVideo(id: string): boolean {
  const t = library.tracks.find((x) => x.id === id);
  if (!t?.localVideo) return false;
  delete t.localVideo;
  delete t.videoOffsetMs;
  saveLibrary();
  return true;
}

export const MAX_VIDEO_OFFSET_MS = 600000;

/** The linked video's audio delay, whole ms within 10 minutes; 0 is stored as none. */
export function setVideoOffset(id: string, ms: number): boolean {
  const t = library.tracks.find((x) => x.id === id);
  if (!t?.localVideo || !Number.isFinite(ms)) return false;
  const v = Math.max(-MAX_VIDEO_OFFSET_MS, Math.min(MAX_VIDEO_OFFSET_MS, Math.round(ms)));
  if (v) t.videoOffsetMs = v; else delete t.videoOffsetMs;
  saveLibrary();
  return true;
}

export function getDownloadedUrl(videoId: string): string | null {
  const track = library.tracks.find((t) => t.id === videoId);
  if (track?.downloaded && track.fileName && existsSync(join(downloadPath, track.fileName))) {
    // GStreamer consumes this directly, so it is a real file:// URI.
    return pathToFileURL(join(downloadPath, track.fileName)).href;
  }
  return null;
}

export function getTrackMetadata(videoId: string): LibraryTrack | undefined {
  return library.tracks.find((t) => t.id === videoId);
}

/** A channel id learned for a library entry elsewhere (a stream resolve, a search row). True when it was new. */
export function noteChannelId(id: string, channelId: string, save = true): boolean {
  const t = library.tracks.find((x) => x.id === id || (x.youtubeId && x.youtubeId === id));
  if (!t || t.channelId || !CHANNEL_ID.test(channelId)) return false;
  t.channelId = channelId;
  t.channelChecked = Date.now();
  if (save) saveLibrary();
  return true;
}

/** The channel backfill's answer for one entry: an id, or none for a video that is gone. */
export function markChannelChecked(id: string, channelId: string | null, at = Date.now()): void {
  const t = library.tracks.find((x) => x.id === id);
  if (!t) return;
  if (channelId && CHANNEL_ID.test(channelId)) t.channelId = channelId;
  t.channelChecked = at;
}

export function saveLibraryNow(): void { saveLibrary(); }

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
  library = data;
  saveDisabled = true;
}

export function addPlaylist(playlistId: string, title: string, thumbnail: string, tracks: Array<Omit<LibraryTrack, "downloaded" | "addedAt" | "fileName" | "thumbnailFile">>): void {
  const trackIds: string[] = [];
  for (const t of tracks) {
    addTrack(t);
    trackIds.push(t.id);
  }

  const existing = library.playlists.find((p) => p.playlistId === playlistId);
  if (existing) {
    existing.title = title;
    existing.thumbnail = thumbnail;
    existing.trackIds = trackIds;
  } else {
    library.playlists.push({
      playlistId,
      title,
      thumbnail,
      trackIds,
      addedAt: Date.now(),
    });
  }

  saveLibrary();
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
    saveLibrary();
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
      saveLibrary();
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
  saveLibrary();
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
  pl.playlistId = `local-${randomUUID()}`;
  saveLibrary();
  return pl.playlistId;
}

export function removePlaylist(playlistId: string): boolean {
  const idx = library.playlists.findIndex((p) => p.playlistId === playlistId);
  if (idx === -1) return false;
  library.playlists.splice(idx, 1);
  saveLibrary();
  return true;
}

export function renamePlaylist(playlistId: string, newTitle: string): boolean {
  const pl = library.playlists.find((p) => p.playlistId === playlistId);
  if (!pl) return false;
  pl.title = newTitle;
  saveLibrary();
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
    imported.push(entry);
  }
  if (imported.length > 0) saveLibrary();
  return imported;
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
  const t = library.tracks.find((x) => x.id === id);
  if (!t) return { ok: false, error: "not in the library" };
  if (!t.id.startsWith("local-")) return { ok: false, error: "a YouTube track is already its video" };
  if (!String(link ?? "").trim()) {
    delete t.youtubeId;
    saveLibrary();
    return { ok: true };
  }
  const y = parseYoutubeId(link);
  if (!y) return { ok: false, error: "not a YouTube link" };
  t.youtubeId = y;
  saveLibrary();
  return { ok: true, youtubeId: y };
}

const AUDIO_EXTS = new Set([".mp3", ".opus", ".ogg", ".webm", ".m4a", ".flac", ".wav"]);

/** Use a file the person chose as an entry's audio, replacing any download.
 *  The entry keeps its id, so a YouTube track still counts as its video. */
export function replaceFile(id: string, path: string): { ok: boolean; error?: string } {
  const t = library.tracks.find((x) => x.id === id);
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
  saveLibrary();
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
    const track = library.tracks.find((t) => t.id === videoId);
    if (track && !track.thumbnailFile) {
      track.thumbnailFile = `${videoId}.${existing}`;
      saveLibrary();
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

    const track = library.tracks.find((t) => t.id === videoId);
    if (track) {
      track.thumbnailFile = fileName;
      saveLibrary();
    }
  } catch (err) {
    console.error(`Failed to cache thumbnail for ${videoId}:`, err);
  }
}

export function updateTrackMetadata(videoId: string, metadata: TrackMetadata | null): boolean {
  const track = library.tracks.find((t) => t.id === videoId);
  if (!track) return false;
  if (metadata === null) {
    delete track.metadata;
  } else {
    track.metadata = metadata;
  }
  saveLibrary();
  return true;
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

export async function cacheAlbumArt(videoId: string, artUrl: string): Promise<string | null> {
  const artDir = join(downloadPath, "albumart");
  mkdirSync(artDir, { recursive: true });

  const existing = ["jpg", "webp", "png"].find((ext) =>
    existsSync(join(artDir, `${videoId}.${ext}`)),
  );
  if (existing) return `${videoId}.${existing}`;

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

    const fileName = `${videoId}.${ext}`;
    writeFileSync(join(artDir, fileName), buf);
    return fileName;
  } catch (err) {
    console.error(`Failed to cache album art for ${videoId}:`, err);
    return null;
  }
}

