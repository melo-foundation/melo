import { DatabaseSync, type StatementSync } from "node:sqlite";
import { copyFileSync, renameSync } from "fs";
import type { LibraryData, LibraryPlaylist, LibraryTrack } from "./library";
import type { KeyHow, LinkData, Measure, Quality, RecordingNames, Segment, SongKey, SongLink, StoredKey, StoredLink } from "./songs/model";
import type { Print } from "./songs/fingerprint";
import type { Fact } from "./songs/judge";
import type { Claim, ClaimField } from "./claims/store";
import type { MbArtist } from "./metadata";
import { alignHits, lookupKeys, piecesOf } from "./songs/print-index";
import { streamKey } from "./songs/copies";
import { trustedHow } from "./songs/keys";
import { tailShifted, toRecording } from "./songs/syncmap";
import { ArtistLinks, type LinkHow } from "./artists/links";
import { hayWords, looseLines, sortedWords, standIns } from "./library-search";
import { albumOwner, fold, searchForms, type NameField, type NameOrigin, type NameRole, type StoredName } from "./names/model";

export interface LibraryChanges {
  tracks: LibraryTrack[];
  dropTracks: string[];
  playlists: LibraryPlaylist[];
  dropPlaylists: string[];
}

export type SortKey = "addedAt" | "title" | "channel" | "duration";

export interface Evidence { a: string; b: string; rules: number; level: string; score: number; facts: Fact[]; at: number }

export interface CopyData {
  title: string; artists: string[]; channel?: string; duration?: number; pageUrl?: string; privateLink?: boolean; album?: string;
  thumbnail?: string;
  listedQuality?: Quality;
  videoType?: "atv" | "omv" | "ugc";
  artistsMayBeUploaders?: boolean;
  keys?: StoredKey[];
}
export interface MergeCounts { tracks: number; songs: number; playlists: number; playlistTracks: number; plays: number; likes: number }
export interface MergeOptions {
  adopt?: (t: LibraryTrack) => LibraryTrack | null;
  fill?: (mine: LibraryTrack, theirs: LibraryTrack) => LibraryTrack | null;
}
export interface StoredCopy {
  songId: string; source: string; id: string; state: "merged" | "offered"; link: SongLink; data: CopyData; used: number;
}
export interface MergeRecord {
  id: number; at: number; into: string; from: string;
  tracks: Array<{ id: string; link: SongLink | null }>; copies: string[]; keys: StoredKey[]; fromData: Record<string, unknown>;
}

const HOW_RANK: Record<KeyHow, number> = { inferred: 0, deezer: 1, sound: 2, declared: 3 };

const SCHEMA = 3;

export function claimSource(how: KeyHow, copy: string): string {
  if (how === "deezer") return "deezer";
  if (how === "sound") return "acoustid";
  if (copy.startsWith("song:")) return "";
  const src = copy.slice(0, Math.max(0, copy.indexOf(":")));
  return src === "downloaded" ? "file" : src;
}

export const ownSong = (trackId: string) => `song:${trackId}`;

const fileLinkMap = (t: LibraryTrack) => JSON.stringify([{ from: 0, to: 0, videoAt: (Number(t.videoOffsetMs) || 0) / 1000 }]);

const displayTitle = (t: LibraryTrack) => t.metadata?.cleanTitle || t.title || "";
const displayArtist = (t: LibraryTrack) => t.metadata?.artist || t.channel || "";
const lower = (s: string) => s.toLowerCase();

let sortKeysOf: ((db: LibraryDb, t: LibraryTrack) => { title: string; artist: string }) | null = null;
export function setSortKeysOf(f: typeof sortKeysOf): void { sortKeysOf = f; }

const SORT_SQL: Record<SortKey, string> = {
  addedAt: "added_at", title: "title_key", channel: "artist_key", duration: "duration",
};

const FIRST_OF_SONG = "NOT EXISTS (SELECT 1 FROM tracks o WHERE o.song_id = t.song_id AND o.seq < t.seq)";

const KEY_CLAIMS = `
  CREATE TABLE IF NOT EXISTS key_claims (kind TEXT NOT NULL, value TEXT NOT NULL, copy TEXT NOT NULL, how TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT '', at REAL NOT NULL DEFAULT 0, PRIMARY KEY (kind, value, copy));
  CREATE INDEX IF NOT EXISTS key_claims_copy ON key_claims (copy);`;
const SONG_TABLES = `
  CREATE TABLE IF NOT EXISTS songs (id TEXT PRIMARY KEY, data TEXT NOT NULL);
  ${KEY_CLAIMS}
  CREATE TABLE IF NOT EXISTS video_links (song_id TEXT NOT NULL, source TEXT NOT NULL, copy_id TEXT NOT NULL,
    map TEXT NOT NULL, PRIMARY KEY (song_id, source, copy_id));
  CREATE TABLE IF NOT EXISTS copy_leads (song_id TEXT NOT NULL, copy TEXT NOT NULL, lead REAL NOT NULL, how TEXT NOT NULL,
    at REAL NOT NULL, PRIMARY KEY (song_id, copy));`;

const KEY_COLUMNS: Array<[string, string]> = [["how", "TEXT NOT NULL DEFAULT 'inferred'"], ["copy", "TEXT NOT NULL DEFAULT ''"]];
const LINK_COLUMNS: Array<[string, string]> = [["data", "TEXT NOT NULL DEFAULT '{}'"]];

const LINK_HOWS = new Set<LinkData["how"]>(["isrc", "likely", "user", "counterpart", "file"]);
const num = (x: unknown) => typeof x === "number" && Number.isFinite(x);

function objectOf(text: string | undefined): Record<string, unknown> {
  try { const x = JSON.parse(text ?? "{}"); return x && typeof x === "object" && !Array.isArray(x) ? x : {}; } catch { return {}; }
}

function plainFor(map: Segment[], t: LibraryTrack): boolean {
  const [g] = map, d = Number(t.duration) || 0;
  return map.length === 1 && !g.user && g.from === 0 && (g.to === d || g.to <= g.from)
    && Math.round(g.videoAt * 1000) === Math.round(Number(t.videoOffsetMs) || 0);
}

function mapOf(text: string): Segment[] {
  let a: unknown;
  try { a = JSON.parse(text); } catch { return []; }
  if (!Array.isArray(a)) return [];
  const out: Segment[] = [];
  for (const x of a as Array<Record<string, unknown>>) {
    if (!x || typeof x !== "object" || !num(x.from) || !num(x.to) || !num(x.videoAt)) continue;
    const seg: Segment = { from: x.from as number, to: x.to as number, videoAt: x.videoAt as number };
    if (x.user === true) seg.user = true;
    if (num(x.score)) seg.score = x.score as number;
    out.push(seg);
  }
  return out;
}

function linkDataOf(source: string, text: string): LinkData {
  let d: Record<string, unknown> = {};
  try { const x = JSON.parse(text); if (x && typeof x === "object" && !Array.isArray(x)) d = x; } catch { }
  const out: LinkData = {
    how: LINK_HOWS.has(d.how as LinkData["how"]) ? d.how as LinkData["how"] : source === "file" ? "file" : "user",
    state: d.state === "unmatched" || d.state === "tooLong" ? d.state : "linked",
    at: num(d.at) ? d.at as number : 0,
  };
  if (typeof d.title === "string") out.title = d.title;
  if (num(d.duration)) out.duration = d.duration as number;
  if (typeof d.reanchor === "string") out.reanchor = d.reanchor;
  if (num(d.unmatchedFrom)) out.unmatchedFrom = d.unmatchedFrom as number;
  if (num(d.mapper)) out.mapper = d.mapper as number;
  if (num(d.delay)) out.delay = d.delay as number;
  if (num(d.height) && (d.height as number) > 0) out.height = d.height as number;
  if (typeof d.page === "string" && /^https:\/\//i.test(d.page)) out.page = d.page;
  if (Array.isArray(d.triedOver) && d.triedOver.length && d.triedOver.every((k) => typeof k === "string" && k))
    out.triedOver = [...d.triedOver as string[]];
  return out;
}

const IDENTITY_TABLES = `
  CREATE TABLE IF NOT EXISTS copies (source TEXT NOT NULL, id TEXT NOT NULL, song_id TEXT NOT NULL, state TEXT NOT NULL,
    link TEXT NOT NULL, data TEXT NOT NULL, used REAL NOT NULL, PRIMARY KEY (source, id));
  CREATE INDEX IF NOT EXISTS copies_song ON copies (song_id);
  CREATE TABLE IF NOT EXISTS merges (id INTEGER PRIMARY KEY, at REAL NOT NULL, into_song TEXT NOT NULL,
    from_song TEXT NOT NULL, data TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS merges_into ON merges (into_song);
  CREATE INDEX IF NOT EXISTS merges_from ON merges (from_song);
  CREATE TABLE IF NOT EXISTS apart (a TEXT NOT NULL, b TEXT NOT NULL, at REAL NOT NULL, PRIMARY KEY (a, b));
  CREATE INDEX IF NOT EXISTS apart_b ON apart (b);
  CREATE TABLE IF NOT EXISTS evidence (a TEXT NOT NULL, b TEXT NOT NULL, rules INTEGER NOT NULL, level TEXT NOT NULL,
    score REAL NOT NULL, facts TEXT NOT NULL, at REAL NOT NULL, PRIMARY KEY (a, b));
  CREATE INDEX IF NOT EXISTS evidence_b ON evidence (b);
  CREATE TABLE IF NOT EXISTS prints (copy TEXT PRIMARY KEY, duration REAL NOT NULL, raw BLOB,
    compressed TEXT NOT NULL, at REAL NOT NULL);
  CREATE TABLE IF NOT EXISTS checks (copy TEXT NOT NULL, source TEXT NOT NULL, at REAL NOT NULL, found INTEGER NOT NULL,
    rules INTEGER NOT NULL DEFAULT 0, fails INTEGER NOT NULL DEFAULT 0, misses INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (copy, source));
  CREATE TABLE IF NOT EXISTS requests (source TEXT NOT NULL, at REAL NOT NULL);
  CREATE INDEX IF NOT EXISTS requests_at ON requests (at);`;

const PIECE_TABLES = `
  CREATE TABLE IF NOT EXISTS print_ids (id INTEGER PRIMARY KEY, copy TEXT NOT NULL UNIQUE, at REAL NOT NULL);
  CREATE TABLE IF NOT EXISTS pieces (key INTEGER NOT NULL, print INTEGER NOT NULL, pos INTEGER NOT NULL,
    PRIMARY KEY (key, print, pos)) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS pieces_print ON pieces (print);
  CREATE INDEX IF NOT EXISTS prints_at ON prints (copy, at);`;

const SUGGESTION_TABLES = `
  CREATE TABLE IF NOT EXISTS suggestions (song TEXT NOT NULL, track TEXT NOT NULL, source TEXT NOT NULL, id TEXT NOT NULL,
    fine TEXT NOT NULL DEFAULT '', at REAL NOT NULL, cap TEXT NOT NULL DEFAULT '', PRIMARY KEY (song, source, id));
  CREATE INDEX IF NOT EXISTS suggestions_track ON suggestions (track);
  CREATE TABLE IF NOT EXISTS owed_recordings (copy TEXT PRIMARY KEY, mbid TEXT NOT NULL, at REAL NOT NULL);
  CREATE TABLE IF NOT EXISTS pairings (track TEXT PRIMARY KEY, copy TEXT NOT NULL DEFAULT '', holders TEXT NOT NULL DEFAULT '{}',
    at REAL NOT NULL);`;

const SEARCH_NOW = 64, SEARCH_BATCH = 250;
const SEARCH_SLICE = 25;
const NAMES_CHUNK = 200;
const namesUpsert = (rows: number) => `INSERT INTO names (owner, field, value, origin, lang, role, copy, folded, at)
  VALUES ${Array.from({ length: rows }, () => "(?, ?, ?, ?, ?, ?, ?, ?, ?)").join(", ")}
  ON CONFLICT(owner, field, value, origin) DO UPDATE SET lang = excluded.lang, role = excluded.role, copy = excluded.copy
  WHERE NOT (names.origin = 'source'
             AND (names.role = 'hint' OR (names.field = 'title' AND excluded.role NOT IN ('translation', ''))))`;
const NAME_TRIGGERS = `
  CREATE TRIGGER IF NOT EXISTS name_search_ai AFTER INSERT ON name_search BEGIN
    INSERT INTO names_fts (rowid, hay) VALUES (new.id, new.hay); END;
  CREATE TRIGGER IF NOT EXISTS name_search_ad AFTER DELETE ON name_search BEGIN
    INSERT INTO names_fts (names_fts, rowid, hay) VALUES ('delete', old.id, old.hay); END;
  CREATE TRIGGER IF NOT EXISTS name_search_au AFTER UPDATE ON name_search BEGIN
    INSERT INTO names_fts (names_fts, rowid, hay) VALUES ('delete', old.id, old.hay);
    INSERT INTO names_fts (rowid, hay) VALUES (new.id, new.hay); END;`;

const NAME_TABLES = `
  CREATE TABLE IF NOT EXISTS names (owner TEXT NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL, origin TEXT NOT NULL,
    lang TEXT NOT NULL DEFAULT '', role TEXT NOT NULL DEFAULT '', copy TEXT NOT NULL DEFAULT '', folded TEXT NOT NULL,
    at REAL NOT NULL, PRIMARY KEY (owner, field, value, origin)) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS names_folded ON names (field, folded);
  CREATE TABLE IF NOT EXISTS work_langs (owner TEXT NOT NULL, copy TEXT NOT NULL, lang TEXT NOT NULL, at REAL NOT NULL,
    PRIMARY KEY (owner, copy)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS mb_artists (mbid TEXT PRIMARY KEY, data TEXT NOT NULL, at REAL NOT NULL);
  CREATE TABLE IF NOT EXISTS speech_langs (owner TEXT NOT NULL, copy TEXT NOT NULL, lang TEXT NOT NULL, at REAL NOT NULL,
    PRIMARY KEY (owner, copy)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS rejected_recordings (copy TEXT PRIMARY KEY, mbid TEXT NOT NULL, why TEXT NOT NULL,
    at REAL NOT NULL);
  CREATE TABLE IF NOT EXISTS name_givers (owner TEXT NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL, origin TEXT NOT NULL,
    copy TEXT NOT NULL, PRIMARY KEY (owner, field, value, origin, copy)) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS name_givers_copy ON name_givers (owner, copy);`;

const CLAIM_TABLES = `
  CREATE TABLE IF NOT EXISTS claims (id INTEGER PRIMARY KEY, subject TEXT NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT '', lang TEXT NOT NULL DEFAULT '', origin TEXT NOT NULL, copy TEXT NOT NULL DEFAULT '',
    via TEXT NOT NULL, score REAL NOT NULL DEFAULT 1, rules INTEGER NOT NULL, at REAL NOT NULL, folded TEXT NOT NULL DEFAULT '',
    UNIQUE (subject, field, value, origin, copy, lang));
  CREATE INDEX IF NOT EXISTS claims_copy ON claims (copy, field);
  CREATE TABLE IF NOT EXISTS choices (subject TEXT NOT NULL, field TEXT NOT NULL, slot TEXT NOT NULL DEFAULT '',
    claim INTEGER NOT NULL REFERENCES claims(id), at REAL NOT NULL, PRIMARY KEY (subject, field, slot));`;

const ARTIST_TABLES = `
  CREATE TABLE IF NOT EXISTS artist_links (a TEXT NOT NULL, b TEXT NOT NULL, how TEXT NOT NULL,
    evidence TEXT NOT NULL DEFAULT '{}', at REAL NOT NULL, PRIMARY KEY (a, b, how));
  CREATE INDEX IF NOT EXISTS artist_links_b ON artist_links (b);
  CREATE TABLE IF NOT EXISTS artist_apart (a TEXT NOT NULL, b TEXT NOT NULL, at REAL NOT NULL, PRIMARY KEY (a, b));
  CREATE INDEX IF NOT EXISTS artist_apart_b ON artist_apart (b);`;

const SEARCH_TABLES = `
  CREATE TABLE IF NOT EXISTS name_search (id INTEGER PRIMARY KEY, song TEXT NOT NULL UNIQUE, hay TEXT NOT NULL,
    digest TEXT NOT NULL);
  CREATE VIRTUAL TABLE IF NOT EXISTS names_fts USING fts5 (hay, content = 'name_search', content_rowid = 'id',
    tokenize = 'trigram');
  ${NAME_TRIGGERS}
  CREATE TABLE IF NOT EXISTS name_grams (gram TEXT NOT NULL, song TEXT NOT NULL, PRIMARY KEY (gram, song)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS track_search (track TEXT PRIMARY KEY, hay TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS owned_search (song TEXT PRIMARY KEY, hay TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS search_due (song TEXT PRIMARY KEY) WITHOUT ROWID;`;
const SEARCH_DROP = "DROP TABLE IF EXISTS names_fts; DROP TABLE IF EXISTS name_search; DROP TABLE IF EXISTS name_grams; " +
  "DROP TABLE IF EXISTS owned_search; DROP TABLE IF EXISTS track_search; DROP TABLE IF EXISTS search_due;";
const SEARCH_BUILT = "nameSearchBuilt";
const SEARCH_FORMS = "searchForms", SEARCH_FORMS_NOW = "loose-1";

export interface ArtistLinkRow { a: string; b: string; how: string; evidence: Record<string, unknown>; at: number }

type NameRow = { owner: string; field: string; value: string; lang: string; origin: string; role: string; copy: string; at: number };
const nameOf = (r: NameRow): StoredName => ({ field: r.field as NameField, value: r.value, lang: r.lang, origin: r.origin as NameOrigin,
                                              role: r.role as NameRole, copy: r.copy, at: Number(r.at) });

const trackNames = (t: Partial<LibraryTrack>) =>
  [t.title, t.metadata?.cleanTitle, t.metadata?.artist, t.channel, t.metadata?.album];

export function trackHay(t: Partial<LibraryTrack>): string {
  return looseLines(trackNames(t).map((n) => fold(String(n ?? "")))).join("\n");
}

function gramsOf(hay: string): Set<string> {
  const out = new Set<string>();
  for (const line of hay.split("\n")) {
    if (!/[^\u0000-\u007f]/.test(line)) continue;
    const cps = [...line];
    for (let i = 0; i + 1 < cps.length; i++) out.add(cps[i] + cps[i + 1]);
  }
  return out;
}

function digestOf(datas: string, count: number, at: number): string {
  const s = `${datas}\u0000${count}\u0000${at}`;
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(36) + "." + (h1 >>> 0).toString(36) + "." + s.length.toString(36);
}

const ASCII_ONLY = /^[\u0000-\u007f]*$/;

function wordsOf(raw: string): MusicWords | undefined {
  if (!raw) return undefined;
  try {
    const w = JSON.parse(raw);
    if (typeof w?.title !== "string" || !w.title) return undefined;
    const artists = Array.isArray(w.artists) ? w.artists.filter((a: unknown): a is string => typeof a === "string" && !!a) : [];
    return { title: w.title, artist: typeof w.artist === "string" ? w.artist : "", ...(artists.length ? { artists } : {}) };
  } catch { return undefined; }
}

type SearchTrack = { id: string; data: string };
const RECORDING_TABLES = `
  CREATE TABLE IF NOT EXISTS recordings (mbid TEXT PRIMARY KEY, data TEXT NOT NULL, at REAL NOT NULL);
  CREATE TABLE IF NOT EXISTS source_pages (copy TEXT NOT NULL, origin TEXT NOT NULL, url TEXT NOT NULL, at REAL NOT NULL,
    PRIMARY KEY (copy, origin)) WITHOUT ROWID;`;

const LEVEL_TABLES = `
  CREATE TABLE IF NOT EXISTS copy_levels (copy TEXT PRIMARY KEY, loudness REAL NOT NULL, peak REAL NOT NULL,
    seconds REAL NOT NULL, estimate INTEGER NOT NULL, at REAL NOT NULL);`;

const PAIR_TABLES = `
  CREATE TABLE IF NOT EXISTS music_pairs (copy TEXT PRIMARY KEY, type TEXT NOT NULL, pair TEXT NOT NULL DEFAULT '',
    pair_type TEXT NOT NULL DEFAULT '', pair_title TEXT NOT NULL DEFAULT '', words TEXT NOT NULL DEFAULT '',
    at REAL NOT NULL);
  CREATE TABLE IF NOT EXISTS music_searches (copy TEXT PRIMARY KEY, at REAL NOT NULL);`;

export interface MusicWords { title: string; artist: string; artists?: string[] }
export interface MusicPair { type: string; words?: MusicWords; pair?: { videoId: string; type: string; title: string }; at: number }

const PLAY_TABLES = `
  CREATE TABLE IF NOT EXISTS plays (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, at REAL NOT NULL,
    song_id TEXT NOT NULL, copy TEXT NOT NULL, profile TEXT NOT NULL, seconds REAL NOT NULL, duration REAL NOT NULL,
    ended INTEGER NOT NULL DEFAULT 0, track TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS plays_at ON plays (at, id);
  CREATE INDEX IF NOT EXISTS plays_profile ON plays (profile, at, id);
  CREATE INDEX IF NOT EXISTS plays_open ON plays (at, id) WHERE ended = 0;
  CREATE TABLE IF NOT EXISTS likes (copy TEXT NOT NULL, profile TEXT NOT NULL, song_id TEXT NOT NULL, rating TEXT NOT NULL,
    at REAL NOT NULL, PRIMARY KEY (copy, profile));
  CREATE TABLE IF NOT EXISTS scrobble_queue (id INTEGER PRIMARY KEY, target TEXT NOT NULL, kind TEXT NOT NULL,
    play INTEGER NOT NULL DEFAULT 0, payload TEXT NOT NULL, made REAL NOT NULL, tries INTEGER NOT NULL DEFAULT 0,
    next_at REAL NOT NULL, past INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS scrobble_queue_due ON scrobble_queue (target, next_at, id);
  CREATE INDEX IF NOT EXISTS scrobble_queue_play ON scrobble_queue (target, play);
  CREATE TABLE IF NOT EXISTS scrobble_sent (target TEXT NOT NULL, play INTEGER NOT NULL, at REAL NOT NULL,
    PRIMARY KEY (target, play)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS scrobble_log (target TEXT NOT NULL, at REAL NOT NULL);
  CREATE INDEX IF NOT EXISTS scrobble_log_at ON scrobble_log (target, at);`;

type CheckRow = { at: number; found: number; rules: number; fails: number };
export interface Check { at: number; found: boolean; rules?: number; fails?: number }
const checkOfRow = (r: CheckRow): Check => ({ at: Number(r.at), found: Number(r.found) !== 0,
                                              ...(Number(r.rules) ? { rules: Number(r.rules) } : {}), ...(Number(r.fails) ? { fails: Number(r.fails) } : {}) });

export interface PlayRow {
  id: number; key: string; at: number; songId: string; copy: string; profile: string; seconds: number; duration: number;
  ended: boolean; track: Record<string, unknown>;
}

export interface QueueRow {
  id: number; target: string; kind: "played" | "liked"; play: number; payload: string; made: number; tries: number;
  nextAt: number; past: boolean;
}

export type Rating = "like" | "dislike" | "none";

export interface PendingPairing { track: string; copy: string; holders: Record<string, string> }

export interface Suggestion { song: string; track: string; source: string; id: string; fine: "" | "same" | "different"; at: number; cap?: string }

export interface SoundCandidate { copy: string; shared: number; offsets: number[] }

function rawBlob(raw: number[]): Uint8Array {
  const out = new Uint8Array(raw.length * 4), v = new DataView(out.buffer);
  raw.forEach((x, i) => v.setUint32(i * 4, x >>> 0, true));
  return out;
}
function rawOf(blob: Uint8Array): number[] {
  const v = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  return Array.from({ length: blob.byteLength >> 2 }, (_, i) => v.getUint32(i * 4, true));
}

const splitCopyKey = (key: string): [string, string] => {
  const at = key.indexOf(":");
  return at < 0 ? [key, ""] : [key.slice(0, at), key.slice(at + 1)];
};

type CopyRow = { song_id: string; source: string; id: string; state: string; link: string; data: string; used: number };
const copyOfRow = (r: CopyRow): StoredCopy => ({
  songId: r.song_id, source: r.source, id: r.id, state: r.state === "offered" ? "offered" : "merged",
  link: JSON.parse(r.link) as SongLink, data: JSON.parse(r.data) as CopyData, used: Number(r.used),
});

type ClaimRow = { id: number; subject: string; field: string; value: string; kind: string; lang: string; origin: string; copy: string;
  via: string; score: number; rules: number; at: number };
const claimOfRow = (r: ClaimRow): Claim => ({
  id: Number(r.id), subject: r.subject, field: r.field as ClaimField, value: r.value, kind: r.kind, lang: r.lang, origin: r.origin,
  copy: r.copy, via: r.via as Claim["via"], score: Number(r.score), rules: Number(r.rules), at: Number(r.at),
});

type EvidenceRow = { a: string; b: string; rules: number; level: string; score: number; facts: string; at: number };
const evidenceOfRow = (r: EvidenceRow): Evidence => {
  let facts: Fact[] = [];
  try { const x = JSON.parse(r.facts); if (Array.isArray(x)) facts = x; } catch { }
  return { a: r.a, b: r.b, rules: Number(r.rules), level: r.level, score: Number(r.score), facts, at: Number(r.at) };
};

type PlaySqlRow = { id: number; key: string; at: number; song_id: string; copy: string; profile: string; seconds: number;
  duration: number; ended: number; track: string };
const PLAY_COLUMNS = "id, key, at, song_id, copy, profile, seconds, duration, ended, track";
const playOfRow = (r: PlaySqlRow): PlayRow => {
  let track: Record<string, unknown> = {};
  try { const x = JSON.parse(r.track); if (x && typeof x === "object" && !Array.isArray(x)) track = x; } catch { }
  return { id: Number(r.id), key: r.key, at: Number(r.at), songId: r.song_id, copy: r.copy, profile: r.profile,
           seconds: Number(r.seconds), duration: Number(r.duration), ended: Number(r.ended) !== 0, track };
};
type QueueSqlRow = { id: number; target: string; kind: string; play: number; payload: string; made: number; tries: number;
  next_at: number; past: number };
const queueOfRow = (r: QueueSqlRow): QueueRow => ({
  id: Number(r.id), target: r.target, kind: r.kind === "liked" ? "liked" : "played", play: Number(r.play), payload: r.payload,
  made: Number(r.made), tries: Number(r.tries), nextAt: Number(r.next_at), past: Number(r.past) !== 0,
});

export class LibraryDb {
  private db: DatabaseSync;
  private putTrack: StatementSync;
  private delTrack: StatementSync;
  private putSong: StatementSync;
  private putFileLink: StatementSync;
  private staleFileLinks: StatementSync;
  private delFileLink: StatementSync;
  private putPlaylist: StatementSync;
  private delPlaylist: StatementSync;
  private nextSeq = { tracks: 0, playlists: 0 };

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    try {
      if (path !== ":memory:")
        this.db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 2000;");
      const version = Number((this.db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version);
      if (version > SCHEMA) throw new Error(`library.db is schema ${version}; this build reads ${SCHEMA}`);
      if (version === 1) this.fromSchema1(path);
      if (version === 2) this.fromSchema2(path);
      this.tx(() => {
        const oldLinks = (this.db.prepare("PRAGMA table_info(artist_links)").all() as Array<{ name: string }>).some((c) => c.name === "why");
        if (oldLinks) this.db.exec("ALTER TABLE artist_links RENAME TO artist_links_why; DROP INDEX IF EXISTS artist_links_b;");
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS tracks (
            id TEXT PRIMARY KEY, seq INTEGER NOT NULL, added_at REAL NOT NULL, duration REAL NOT NULL,
            title_key TEXT NOT NULL, artist_key TEXT NOT NULL, hay TEXT NOT NULL, data TEXT NOT NULL,
            song_id TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS playlists (id TEXT PRIMARY KEY, seq INTEGER NOT NULL, data TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
          ${SONG_TABLES}
          ${IDENTITY_TABLES}
          ${PIECE_TABLES}
          ${SUGGESTION_TABLES}
          ${NAME_TABLES}
          ${ARTIST_TABLES}
          ${SEARCH_TABLES}
          ${RECORDING_TABLES}
          ${LEVEL_TABLES}
          ${PAIR_TABLES}
          ${PLAY_TABLES}
          ${CLAIM_TABLES}
          PRAGMA user_version = ${SCHEMA};`);
        if (oldLinks) this.db.exec(`INSERT OR IGNORE INTO artist_links (a, b, how, evidence, at)
          SELECT a, b, CASE why WHEN 'url' THEN 'mb-url' ELSE why END, '{}', at FROM artist_links_why; DROP TABLE artist_links_why;`);
        this.keyColumns();
        this.foldSoundChecked();
        if (this.getMeta("nameGivers") !== "1")
          this.tx(() => {
            this.db.exec("INSERT OR IGNORE INTO name_givers (owner, field, value, origin, copy) SELECT owner, field, value, origin, copy FROM names WHERE copy <> ''");
            this.setMeta("nameGivers", "1");
          });
        this.db.exec("DELETE FROM copies WHERE state = 'offered' AND json_extract(link, '$.why') = 'scan'");
        this.db.exec(`UPDATE copies SET link = json_set(link, '$.kind', 'own')
          WHERE json_extract(link, '$.kind') = 'key' AND json_extract(link, '$.why') = 'played'`);
        this.fileVideosOut();
        this.purgeVideoData();
        this.derived(true);
        const hasTracks = this.db.prepare("SELECT 1 AS y FROM tracks LIMIT 1").get() !== undefined;
        const hasRows = this.db.prepare("SELECT 1 AS y FROM name_search LIMIT 1").get() !== undefined;
        this.searchBuilt = this.getMeta(SEARCH_BUILT) === "1" && (hasRows || !hasTracks);
        if (!this.searchBuilt && !hasTracks) this.markSearchBuilt(true);
      });
      this.putTrack = this.db.prepare(`
        INSERT INTO tracks (id, seq, added_at, duration, title_key, artist_key, hay, data, song_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET added_at = excluded.added_at, duration = excluded.duration,
          title_key = excluded.title_key, artist_key = excluded.artist_key, hay = excluded.hay, data = excluded.data,
          song_id = excluded.song_id`);
      this.delTrack = this.db.prepare("DELETE FROM tracks WHERE id = ?");
      this.putSong = this.db.prepare("INSERT INTO songs (id, data) VALUES (?, '{}') ON CONFLICT(id) DO NOTHING");
      this.putFileLink = this.db.prepare(`
        INSERT INTO video_links (song_id, source, copy_id, map) VALUES (?, 'file', ?, ?)
        ON CONFLICT(song_id, source, copy_id) DO UPDATE SET map = excluded.map`);
      this.staleFileLinks = this.db.prepare(
        "SELECT copy_id FROM video_links WHERE song_id = ? AND source = 'file' AND copy_id IS NOT ?");
      this.delFileLink = this.db.prepare("DELETE FROM video_links WHERE song_id = ? AND source = 'file' AND copy_id = ?");
      this.putPlaylist = this.db.prepare(
        "INSERT INTO playlists (id, seq, data) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data");
      this.delPlaylist = this.db.prepare("DELETE FROM playlists WHERE id = ?");
      for (const t of ["tracks", "playlists"] as const) {
        const r = this.db.prepare(`SELECT COALESCE(MAX(seq), -1) AS m FROM ${t}`).get() as { m: number };
        this.nextSeq[t] = Number(r.m) + 1;
      }
    } catch (e) {
      this.db.close();
      throw e;
    }
  }

  loadAll(): LibraryData {
    const tracks = (this.db.prepare("SELECT data, song_id FROM tracks ORDER BY seq").all() as Array<{ data: string; song_id: string }>)
      .map((r) => ({ ...JSON.parse(r.data), songId: r.song_id }) as LibraryTrack);
    const playlists = (this.db.prepare("SELECT data FROM playlists ORDER BY seq").all() as Array<{ data: string }>)
      .map((r) => JSON.parse(r.data) as LibraryPlaylist);
    return { tracks, playlists };
  }

  songOf(trackId: string): string | undefined {
    const r = this.db.prepare("SELECT song_id FROM tracks WHERE id = ?").get(trackId) as { song_id: string } | undefined;
    return r?.song_id;
  }

  tracksOfSong(songId: string): string[] {
    return (this.db.prepare("SELECT id FROM tracks WHERE song_id = ? ORDER BY seq").all(songId) as Array<{ id: string }>)
      .map((r) => r.id);
  }

  addKey(songId: string, key: StoredKey): void {
    const copy = key.copy || songId;
    const held = this.q("SELECT how FROM key_claims WHERE kind = ? AND value = ? AND copy = ?").get(key.kind, key.value, copy) as
      { how: string } | undefined;
    if (!held)
      this.q("INSERT INTO key_claims (kind, value, copy, how, source, at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(key.kind, key.value, copy, key.how, claimSource(key.how, copy), Date.now());
    else if (HOW_RANK[key.how] > (HOW_RANK[held.how as KeyHow] ?? 0))
      this.q("UPDATE key_claims SET how = ?, source = ? WHERE kind = ? AND value = ? AND copy = ?")
        .run(key.how, claimSource(key.how, copy), key.kind, key.value, copy);
  }

  dropKey(key: SongKey, of?: string): void {
    if (of === undefined) { this.q("DELETE FROM key_claims WHERE kind = ? AND value = ?").run(key.kind, key.value); return; }
    const mine = new Set(this.memberKeys(of));
    for (const r of this.q("SELECT copy FROM key_claims WHERE kind = ? AND value = ?").all(key.kind, key.value) as Array<{ copy: string }>)
      if (mine.has(r.copy)) this.q("DELETE FROM key_claims WHERE kind = ? AND value = ? AND copy = ?").run(key.kind, key.value, r.copy);
  }

  private memberKeys(songId: string): string[] {
    return (this.q(`SELECT COALESCE(NULLIF(json_extract(data, '$.source'), ''), 'youtube') || ':' || id AS k FROM tracks WHERE song_id = ?1
      UNION ALL SELECT 'downloaded:' || id FROM tracks WHERE song_id = ?1
      UNION ALL SELECT source || ':' || id FROM copies WHERE song_id = ?1 AND state = 'merged'
      UNION ALL SELECT ?1`).all(songId) as Array<{ k: string }>).map((r) => r.k);
  }

  keyClaimsOfSong(songId: string): StoredKey[] {
    const members = this.memberKeys(songId);
    const rows = this.q(`SELECT kind, value, how, copy FROM key_claims WHERE copy IN (SELECT value FROM json_each(?)) ORDER BY rowid`)
      .all(JSON.stringify(members)) as Array<{ kind: string; value: string; how: string; copy: string }>;
    return rows.map((r) => ({ kind: r.kind as StoredKey["kind"], value: r.value, how: (r.how in HOW_RANK ? r.how : "inferred") as KeyHow,
                              copy: r.copy === songId ? "" : r.copy }));
  }

  keysOfSong(songId: string): StoredKey[] {
    const out = new Map<string, StoredKey>();
    for (const k of this.keyClaimsOfSong(songId)) {
      const id = `${k.kind}\n${k.value}`, was = out.get(id);
      if (!was) out.set(id, k);
      else if (HOW_RANK[k.how] > HOW_RANK[was.how]) out.set(id, { ...k });
    }
    return [...out.values()];
  }

  moveKeys(from: string, to: string, copy?: string): void {
    if (from === to) return;
    if (copy === undefined) this.moveClaims(from, to);
    else if (!this.claimantSong(copy)) this.moveClaims(copy, to);
  }

  private trackKeys(id: string): string[] {
    const r = this.q(`SELECT COALESCE(NULLIF(json_extract(data, '$.source'), ''), 'youtube') AS source FROM tracks WHERE id = ?`).get(id) as
      { source: string } | undefined;
    return r ? [`${r.source}:${id}`, `downloaded:${id}`] : [];
  }

  private moveClaims(from: string, to: string): void {
    this.q("UPDATE OR IGNORE key_claims SET copy = ? WHERE copy = ?").run(to, from);
    this.q("DELETE FROM key_claims WHERE copy = ?").run(from);
  }

  songsOfKey(key: SongKey): string[] {
    const out: string[] = [];
    for (const r of this.q("SELECT copy FROM key_claims WHERE kind = ? AND value = ? ORDER BY rowid").all(key.kind, key.value) as
      Array<{ copy: string }>) {
      const song = this.claimantSong(r.copy);
      if (song && !out.includes(song)) out.push(song);
    }
    return out;
  }

  private claimantSong(copy: string): string | undefined {
    if (copy.startsWith("song:")) return copy;
    const at = copy.indexOf(":");
    if (at < 0) return undefined;
    const source = copy.slice(0, at), id = copy.slice(at + 1);
    const track = this.songOfTrackCopy(source, id);
    if (track) return track;
    const c = this.q("SELECT song_id, state FROM copies WHERE source = ? AND id = ?").get(source, id) as
      { song_id: string; state: string } | undefined;
    return c?.state === "merged" ? c.song_id : undefined;
  }

  songOfCopy(source: string, id: string): string | undefined {
    const c = this.q("SELECT song_id FROM copies WHERE source = ? AND id = ?").get(source, id) as { song_id: string } | undefined;
    return this.songOfTrackCopy(source, id) ?? c?.song_id;
  }

  storedCopy(source: string, id: string): StoredCopy | undefined {
    const r = this.q("SELECT song_id, source, id, state, link, data, used FROM copies WHERE source = ? AND id = ?").get(source, id) as
      CopyRow | undefined;
    return r && copyOfRow(r);
  }

  putCopy(c: StoredCopy): void {
    this.db.prepare(`INSERT INTO copies (source, id, song_id, state, link, data, used) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(source, id) DO UPDATE SET song_id = excluded.song_id, state = excluded.state, link = excluded.link,
        data = excluded.data, used = excluded.used`)
      .run(c.source, c.id, c.songId, c.state, JSON.stringify(c.link), JSON.stringify(c.data), c.used);
  }

  dropCopy(source: string, id: string): void {
    this.q("DELETE FROM copies WHERE source = ? AND id = ?").run(source, id);
  }

  privateCopyPages(): string[] {
    return (this.q(`SELECT json_extract(data, '$.pageUrl') AS page FROM copies
                    WHERE json_extract(data, '$.privateLink') = 1 AND json_extract(data, '$.pageUrl') IS NOT NULL`)
      .all() as Array<{ page: string }>).map((r) => String(r.page));
  }

  heldSongs(): string[] {
    return (this.q(`SELECT DISTINCT song_id FROM copies WHERE state = 'offered' AND json_extract(link, '$.why') = 'checking'`)
      .all() as Array<{ song_id: string }>).map((r) => r.song_id);
  }

  guessedSongs(offers = false): string[] {
    return (this.q(`SELECT DISTINCT song_id FROM copies WHERE json_extract(link, '$.kind') = 'likely'
                    AND (state = 'merged' OR (? AND state = 'offered' AND json_extract(link, '$.why') != 'sound'))`)
      .all(offers ? 1 : 0) as Array<{ song_id: string }>).map((r) => r.song_id);
  }

  unheardLinkSongs(): string[] {
    return (this.q(`SELECT song_id FROM copies WHERE state = 'merged' AND json_extract(link, '$.kind') = 'user'
        AND json_extract(link, '$.sound') IS NULL
      UNION SELECT song_id FROM tracks WHERE json_extract(data, '$.songLink.kind') = 'user'
        AND json_extract(data, '$.songLink.sound') IS NULL`).all() as Array<{ song_id: string }>).map((r) => r.song_id);
  }

  soundLinkedSongs(): string[] {
    return (this.q(`SELECT song_id FROM copies WHERE json_extract(link, '$.kind') = 'sound'
      UNION SELECT song_id FROM tracks WHERE json_extract(data, '$.songLink.kind') = 'sound'`).all() as Array<{ song_id: string }>).map((r) => r.song_id);
  }

  copiesOfSong(songId: string): StoredCopy[] {
    return (this.q("SELECT song_id, source, id, state, link, data, used FROM copies WHERE song_id = ? ORDER BY rowid")
      .all(songId) as CopyRow[]).map(copyOfRow);
  }

  mergedCopies(songIds: Set<string>): Map<string, Array<{ source: string; id: string }>> {
    const out = new Map<string, Array<{ source: string; id: string }>>();
    type Row = { song_id: string; source: string; id: string };
    const add = (r: Row) => {
      const at = out.get(r.song_id);
      if (at) at.push({ source: r.source, id: r.id }); else out.set(r.song_id, [{ source: r.source, id: r.id }]);
    };
    if (songIds.size > 32) {
      for (const r of this.q("SELECT song_id, source, id FROM copies WHERE state = 'merged' ORDER BY rowid").all() as Row[])
        if (songIds.has(r.song_id)) add(r);
    } else {
      const one = this.q("SELECT song_id, source, id FROM copies WHERE song_id = ? AND state = 'merged' ORDER BY rowid");
      for (const s of songIds) for (const r of one.all(s) as Row[]) add(r);
    }
    return out;
  }

  touchSong(songId: string, at: number): void {
    this.db.prepare("UPDATE copies SET used = ? WHERE song_id = ?").run(at, songId);
  }

  touchCopy(source: string, id: string, at: number): void {
    this.db.prepare("UPDATE copies SET used = ? WHERE source = ? AND id = ?").run(at, source, id);
  }

  pruneCopies(before: number): number {
    let n = 0;
    this.tx(() => {
      const old = this.db.prepare(`SELECT source, id, song_id FROM copies WHERE used < ?
        AND NOT EXISTS (SELECT 1 FROM tracks WHERE tracks.song_id = copies.song_id)`).all(before) as
        Array<{ source: string; id: string; song_id: string }>;
      const delPrintRow = this.db.prepare("DELETE FROM prints WHERE copy = ?");
      const delPrint = { run: (copy: string) => { delPrintRow.run(copy); this.unindexPrint(copy); this.dropSoundChecks(copy); } };
      const delChecks = this.db.prepare("DELETE FROM checks WHERE copy = ?");
      const delOldChecks = this.db.prepare("DELETE FROM checks WHERE copy = ? AND at < ?");
      const known = (key: string) => this.songOfCopy(...splitCopyKey(key)) !== undefined;
      for (const r of old) {
        this.dropCopy(r.source, r.id);
        const key = `${r.source}:${r.id}`;
        if (!known(key)) { delPrint.run(key); delChecks.run(key); }
      }
      for (const { copy } of this.db.prepare("SELECT copy FROM prints WHERE at < ?").all(before) as Array<{ copy: string }>)
        if (!known(copy)) delPrint.run(copy);
      for (const { copy } of this.db.prepare("SELECT DISTINCT copy FROM checks WHERE at < ?").all(before) as Array<{ copy: string }>)
        if (!known(copy)) delOldChecks.run(copy, before);
      const held = (k: string) => k.startsWith("song:")
        ? this.db.prepare("SELECT 1 AS y FROM tracks WHERE song_id = ?1 UNION ALL SELECT 1 FROM copies WHERE song_id = ?1 LIMIT 1").get(k) !== undefined
        : known(k);
      for (const e of this.db.prepare("SELECT a, b FROM evidence WHERE at < ?").all(before) as Array<{ a: string; b: string }>)
        if (!held(e.a) || !held(e.b)) this.db.prepare("DELETE FROM evidence WHERE a = ? AND b = ?").run(e.a, e.b);
      this.db.exec(`DELETE FROM suggestions WHERE NOT EXISTS (SELECT 1 FROM tracks WHERE tracks.song_id = suggestions.song)
        OR NOT EXISTS (SELECT 1 FROM tracks WHERE tracks.id = suggestions.track)`);
      this.db.exec("DELETE FROM pairings WHERE NOT EXISTS (SELECT 1 FROM tracks WHERE tracks.id = pairings.track)");
      const delKeys = this.db.prepare(`DELETE FROM key_claims WHERE copy = ?
        AND NOT EXISTS (SELECT 1 FROM tracks WHERE tracks.song_id = ?1)
        AND NOT EXISTS (SELECT 1 FROM copies WHERE copies.song_id = ?1)`);
      for (const song of new Set(old.map((r) => r.song_id))) delKeys.run(song);
      const delClaims = this.db.prepare("DELETE FROM key_claims WHERE copy = ?");
      for (const r of old) if (!this.claimantSong(`${r.source}:${r.id}`)) delClaims.run(`${r.source}:${r.id}`);
      this.dropCopyClaims(old.map((r) => `${r.source}:${r.id}`));
      for (const { copy } of this.db.prepare("SELECT DISTINCT copy FROM key_claims WHERE at < ? AND copy NOT LIKE 'song:%'").all(before) as
        Array<{ copy: string }>)
        if (!this.claimantSong(copy)) delClaims.run(copy);
      this.purgeVideoData();
      n = old.length;
    });
    return n;
  }

  setTrackSong(trackId: string, songId: string, link?: SongLink | null): void {
    const was = this.q("SELECT song_id FROM tracks WHERE id = ?").get(trackId) as { song_id: string } | undefined;
    if (link === undefined) this.q("UPDATE tracks SET song_id = ? WHERE id = ?").run(songId, trackId);
    else if (link === null)
      this.q("UPDATE tracks SET song_id = ?, data = json_remove(data, '$.songLink') WHERE id = ?").run(songId, trackId);
    else this.q("UPDATE tracks SET song_id = ?, data = json_set(data, '$.songLink', json(?)) WHERE id = ?")
      .run(songId, JSON.stringify(link), trackId);
    this.putSong.run(songId);
    if (was && was.song_id !== songId) this.searchRow(was.song_id);
    this.searchRow(songId);
  }

  videoLinks(songId: string): StoredLink[] {
    return (this.q("SELECT source, copy_id, map, data FROM video_links WHERE song_id = ? ORDER BY rowid").all(songId) as
      Array<{ source: string; copy_id: string; map: string; data: string }>)
      .map((r) => ({ songId, source: r.source, id: r.copy_id, map: mapOf(r.map), data: linkDataOf(r.source, r.data) }));
  }

  putVideoLink(l: StoredLink): void {
    const data = l.data;
    this.q(`INSERT INTO video_links (song_id, source, copy_id, map, data) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(song_id, source, copy_id) DO UPDATE SET map = excluded.map, data = excluded.data`)
      .run(l.songId, l.source, l.id, JSON.stringify(l.map), JSON.stringify(data));
  }

  setVideoMap(songId: string, source: string, id: string, map: Segment[]): void {
    this.q("UPDATE video_links SET map = ? WHERE song_id = ? AND source = ? AND copy_id = ?")
      .run(JSON.stringify(map), songId, source, id);
  }

  dropVideoLink(songId: string, source: string, id: string): void {
    this.q("DELETE FROM video_links WHERE song_id = ? AND source = ? AND copy_id = ?").run(songId, source, id);
  }

  leads(songId: string): Map<string, { lead: number; how: string }> {
    const rows = this.q("SELECT copy, lead, how FROM copy_leads WHERE song_id = ? ORDER BY rowid").all(songId) as
      Array<{ copy: string; lead: number; how: string }>;
    return new Map(rows.map((r) => [r.copy, { lead: Number(r.lead), how: r.how }]));
  }

  putLead(songId: string, copy: string, lead: number, how: string): void {
    this.q(`INSERT INTO songs (id, data) VALUES (?, json_object('leadRef', ?)) ON CONFLICT(id) DO UPDATE
      SET data = json_set(data, '$.leadRef', excluded.data ->> '$.leadRef') WHERE data ->> '$.leadRef' IS NULL`).run(songId, copy);
    this.q(`INSERT INTO copy_leads (song_id, copy, lead, how, at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(song_id, copy) DO UPDATE SET lead = excluded.lead, how = excluded.how, at = excluded.at`)
      .run(songId, copy, lead, how, Date.now());
  }

  dropCopyLead(songId: string, copy: string): void {
    this.tx(() => {
      this.dropLeads(songId, [copy]);
      const data = this.songData(songId);
      if (data.leadRef !== copy) return;
      const { leadRef: _, ...rest } = data;
      const next = [...this.leads(songId).keys()][0];
      this.setSongData(songId, next ? { ...rest, leadRef: next } : rest);
    });
  }

  dropLeads(songId: string, copies?: string[]): void {
    if (!copies) { this.q("DELETE FROM copy_leads WHERE song_id = ?").run(songId); return; }
    for (const c of copies) this.q("DELETE FROM copy_leads WHERE song_id = ? AND copy = ?").run(songId, c);
  }

  moveVideoData(fromSong: string, intoSong: string, shift: number | undefined): void {
    this.tx(() => {
      const anchor = this.songData(fromSong).leadRef;
      const held = new Map(this.videoLinks(intoSong).map((l) => [`${l.source}:${l.id}`, l]));
      const byUser = (l: StoredLink) => l.map.some((g) => g.user);
      const dropped = (key: string, kept: string, n: number) => n > 0 &&
        process.stderr.write(`[video] merge ${fromSong} into ${intoSong}: ${key} keeps ${kept}'s map, drops ${n} segments\n`);
      for (const l of this.videoLinks(fromSong)) {
        this.dropVideoLink(fromSong, l.source, l.id);
        const key = `${l.source}:${l.id}`, mine = held.get(key);
        if (mine && (byUser(mine) || !byUser(l))) {
          dropped(key, intoSong, l.map.length);
          continue;
        }
        if (mine) dropped(key, fromSong, mine.map.length);
        let { map, data } = l;
        if (shift !== undefined) { map = map.map((g) => ({ ...g, from: g.from + shift, to: g.to + shift })); data = tailShifted(data, shift); }
        else {
          map = map.filter((g) => g.user);
          const { unmatchedFrom: _, ...rest } = data;
          data = rest;
          if (map.length) data = { ...data, reanchor: typeof anchor === "string" ? anchor : "" };
        }
        this.putVideoLink({ ...l, songId: intoSong, map, data });
      }
      if (shift !== undefined)
        this.q(`INSERT OR IGNORE INTO copy_leads (song_id, copy, lead, how, at)
          SELECT ?, copy, lead - ?, how, at FROM copy_leads WHERE song_id = ? ORDER BY rowid`).run(intoSong, shift, fromSong);
      this.dropLeads(fromSong);
    });
  }

  dropSongData(songId: string): void {
    this.q("DELETE FROM songs WHERE id = ?").run(songId);
  }

  logMerge(r: Omit<MergeRecord, "id">): number {
    const data = JSON.stringify({ tracks: r.tracks, copies: r.copies, keys: r.keys, fromData: r.fromData });
    const res = this.db.prepare("INSERT INTO merges (at, into_song, from_song, data) VALUES (?, ?, ?, ?)").run(r.at, r.into, r.from, data);
    return Number(res.lastInsertRowid);
  }

  lastMergeOf(songId: string, copyKey: string, before = Infinity): MergeRecord | undefined {
    const [source, id] = splitCopyKey(copyKey);
    const isTrack = this.songOfTrackCopy(source, id) !== undefined;
    const rows = this.db.prepare("SELECT id, at, into_song, from_song, data FROM merges WHERE into_song = ? ORDER BY id DESC")
      .all(songId) as Array<{ id: number; at: number; into_song: string; from_song: string; data: string }>;
    for (const r of rows) {
      if (Number(r.id) >= before) continue;
      const d = JSON.parse(r.data) as Pick<MergeRecord, "tracks" | "copies" | "keys" | "fromData">;
      if (d.copies.includes(copyKey) || (isTrack && d.tracks.some((t) => t.id === id)))
        return { id: Number(r.id), at: Number(r.at), into: r.into_song, from: r.from_song, ...d };
    }
    return undefined;
  }

  lastMergeFrom(songId: string): MergeRecord | undefined {
    const r = this.q("SELECT id, at, into_song, from_song, data FROM merges WHERE from_song = ? ORDER BY id DESC LIMIT 1")
      .get(songId) as { id: number; at: number; into_song: string; from_song: string; data: string } | undefined;
    if (!r) return undefined;
    const d = JSON.parse(r.data) as Pick<MergeRecord, "tracks" | "copies" | "keys" | "fromData">;
    return { id: Number(r.id), at: Number(r.at), into: r.into_song, from: r.from_song, ...d };
  }

  setApart(a: string, b: string, at: number): void {
    if (a === b) return;
    const [x, y] = a < b ? [a, b] : [b, a];
    this.db.prepare("INSERT INTO apart (a, b, at) VALUES (?, ?, ?) ON CONFLICT(a, b) DO UPDATE SET at = excluded.at").run(x, y, at);
  }

  clearApart(a: string, b: string): void {
    const [x, y] = a < b ? [a, b] : [b, a];
    this.db.prepare("DELETE FROM apart WHERE a = ? AND b = ?").run(x, y);
  }

  isApart(a: string, b: string): boolean {
    const [x, y] = a < b ? [a, b] : [b, a];
    return this.db.prepare("SELECT 1 AS y FROM apart WHERE a = ? AND b = ?").get(x, y) !== undefined;
  }

  apartOf(copyKey: string): string[] {
    return (this.db.prepare("SELECT b AS k FROM apart WHERE a = ? UNION SELECT a AS k FROM apart WHERE b = ?")
      .all(copyKey, copyKey) as Array<{ k: string }>).map((r) => r.k);
  }

  putClaim(c: Claim): number {
    const r = this.q(`INSERT INTO claims (subject, field, value, kind, lang, origin, copy, via, score, rules, at, folded)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(subject, field, value, origin, copy, lang) DO UPDATE SET via = excluded.via, score = excluded.score,
        rules = excluded.rules, at = excluded.at, kind = excluded.kind
      RETURNING id`).get(c.subject, c.field, c.value, c.kind ?? "", c.lang ?? "", c.origin, c.copy, c.via, c.score, c.rules, c.at,
                         c.value ? fold(c.value) : "") as { id: number };
    return Number(r.id);
  }

  dropAnswer(subject: string, origin: string, copy: string, keep: Array<[ClaimField, string]>, fields?: ClaimField[]): number {
    return Number(this.q(`DELETE FROM claims WHERE subject = ? AND origin = ? AND copy = ? AND via IN ('lookup', 'held', 'kept') AND value <> ''
      AND field || char(10) || value NOT IN (SELECT value FROM json_each(?)) AND id NOT IN (SELECT claim FROM choices)
      AND (? IS NULL OR field IN (SELECT value FROM json_each(?)))`)
      .run(subject, origin, copy, JSON.stringify(keep.map(([f, v]) => `${f}\n${v}`)), fields ? 1 : null, JSON.stringify(fields ?? [])).changes);
  }

  claimsOf(copies: string[], field: ClaimField): Claim[] {
    return (this.q(`SELECT * FROM claims WHERE copy IN (SELECT value FROM json_each(?)) AND field = ? AND via <> 'user'`)
      .all(JSON.stringify(copies), field) as ClaimRow[]).map(claimOfRow);
  }

  lookedUpAt(subject: string): number | undefined {
    const r = this.q("SELECT max(at) AS at FROM claims WHERE subject = ? AND via IN ('lookup', 'held') AND at > 0").get(subject) as { at: number | null };
    return r?.at ? Number(r.at) : undefined;
  }

  lookupClaimed(subject: string): boolean {
    return this.q("SELECT 1 AS y FROM claims WHERE subject = ? AND via <> 'user' AND origin NOT IN ('heuristic', 'file') LIMIT 1")
      .get(subject) !== undefined;
  }

  claimedSong(subject: string): boolean {
    return this.q("SELECT 1 AS y FROM claims WHERE subject = ? LIMIT 1").get(subject) !== undefined;
  }

  pruneLooseClaims(keep: number): number {
    let n = 0;
    this.tx(() => {
      const rows = this.q(`SELECT c.source, c.id, c.used FROM copies c WHERE c.state = 'merged'
        AND NOT EXISTS (SELECT 1 FROM tracks WHERE tracks.song_id = c.song_id)
        AND EXISTS (SELECT 1 FROM claims WHERE claims.copy = c.source || ':' || c.id AND claims.via <> 'user')
        ORDER BY c.used DESC`).all() as Array<{ source: string; id: string; used: number }>;
      const gone = rows.slice(Math.max(0, keep)).map((r) => `${r.source}:${r.id}`);
      if (gone.length) this.dropCopyClaims(gone, true);
      n = gone.length;
    });
    return n;
  }

  private dropCopyClaims(copies: string[], all = false): void {
    const subjects = this.q("SELECT DISTINCT subject FROM claims WHERE copy = ?");
    const drop = this.q("DELETE FROM claims WHERE copy = ? AND via <> 'user' AND NOT EXISTS (SELECT 1 FROM choices WHERE choices.claim = claims.id)");
    const songs = new Set<string>();
    for (const copy of copies) {
      if (!all && this.claimantSong(copy)) continue;
      for (const r of subjects.all(copy) as Array<{ subject: string }>) songs.add(r.subject);
      drop.run(copy);
      this.q("DELETE FROM source_pages WHERE copy = ?").run(copy);
      this.q("DELETE FROM checks WHERE copy = ? AND source = 'lookup'").run(copy);
    }
    const left = this.q(all ? "SELECT 1 AS y FROM tracks WHERE song_id = ?1 UNION ALL SELECT 1 FROM claims WHERE subject = ?1 LIMIT 1"
      : `SELECT 1 AS y FROM tracks WHERE song_id = ?1 UNION ALL SELECT 1 FROM copies WHERE song_id = ?1 AND state = 'merged'
      UNION ALL SELECT 1 FROM claims WHERE subject = ?1 LIMIT 1`);
    for (const song of songs) if (song.startsWith("song:") && !left.get(song)) this.dropNames(song);
  }

  hasClaims(copies: string[]): boolean {
    return this.q("SELECT 1 AS y FROM claims WHERE copy IN (SELECT value FROM json_each(?)) LIMIT 1").get(JSON.stringify(copies)) !== undefined;
  }

  chosen(subject: string, field: ClaimField, slot = ""): Claim | undefined {
    const r = this.q(`SELECT c.* FROM choices h JOIN claims c ON c.id = h.claim WHERE h.subject = ? AND h.field = ? AND h.slot = ?`)
      .get(subject, field, slot) as ClaimRow | undefined;
    return r && claimOfRow(r);
  }

  choose(subject: string, field: ClaimField, claim: number, at: number, slot = ""): void {
    this.q(`INSERT INTO choices (subject, field, slot, claim, at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(subject, field, slot) DO UPDATE SET claim = excluded.claim, at = excluded.at`).run(subject, field, slot, claim, at);
  }

  unchoose(subject: string, field: ClaimField, slot = ""): void {
    this.q("DELETE FROM choices WHERE subject = ? AND field = ? AND slot = ?").run(subject, field, slot);
  }

  claimById(id: number): Claim | undefined {
    const r = this.q("SELECT * FROM claims WHERE id = ?").get(id) as ClaimRow | undefined;
    return r && claimOfRow(r);
  }

  dropClaim(id: number): void {
    this.q("DELETE FROM choices WHERE claim = ?").run(id);
    this.q("DELETE FROM claims WHERE id = ?").run(id);
  }

  dropCustom(subject: string): void {
    this.q("DELETE FROM choices WHERE subject = ?").run(subject);
    this.q("DELETE FROM claims WHERE subject = ? AND via = 'user'").run(subject);
  }

  customOf(subject: string): Array<{ field: ClaimField; slot: string; claim: Claim; at: number }> {
    return (this.q(`SELECT h.field AS h_field, h.slot AS h_slot, h.at AS h_at, c.* FROM choices h JOIN claims c ON c.id = h.claim
      WHERE h.subject = ? ORDER BY h.field, h.slot`).all(subject) as Array<ClaimRow & { h_field: string; h_slot: string; h_at: number }>)
      .map((r) => ({ field: r.h_field as ClaimField, slot: r.h_slot, claim: claimOfRow(r), at: Number(r.h_at) }));
  }

  carryCustom(from: string, to: string, move: boolean): void {
    if (from === to) return;
    this.tx(() => {
      for (const x of this.customOf(from)) {
        if (this.chosen(to, x.field, x.slot)) continue;
        const id = this.putClaim({ ...x.claim, id: undefined, subject: to });
        this.choose(to, x.field, id, x.at, x.slot);
      }
      if (move) this.dropCustom(from);
    });
  }

  rowCount(table: "claims" | "choices"): number {
    return Number((this.q(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n);
  }

  claimsReady(): boolean {
    return this.getMeta("claims") === "1";
  }

  putEvidence(e: Evidence): void {
    const [a, b] = e.a < e.b ? [e.a, e.b] : [e.b, e.a];
    const sound = (this.evidenceOf(a, b)?.facts ?? []).filter((f) => f.field === "sound");
    const facts = [...e.facts.filter((f) => f.field !== "sound"), ...(e.facts.some((f) => f.field === "sound") ? e.facts.filter((f) => f.field === "sound") : sound)];
    this.q(`INSERT INTO evidence (a, b, rules, level, score, facts, at) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(a, b) DO UPDATE SET rules = excluded.rules, level = excluded.level, score = excluded.score, facts = excluded.facts,
        at = excluded.at`).run(a, b, e.rules, e.level, e.score, JSON.stringify(facts), e.at);
  }

  evidenceOf(x: string, y: string): Evidence | undefined {
    const [a, b] = x < y ? [x, y] : [y, x];
    const r = this.q("SELECT a, b, rules, level, score, facts, at FROM evidence WHERE a = ? AND b = ?").get(a, b) as EvidenceRow | undefined;
    return r && evidenceOfRow(r);
  }

  evidenceBefore(rules: number): Evidence[] {
    return (this.q("SELECT a, b, rules, level, score, facts, at FROM evidence WHERE rules < ?").all(rules) as EvidenceRow[]).map(evidenceOfRow);
  }

  evidenceWith(key: string): Evidence[] {
    return (this.q("SELECT a, b, rules, level, score, facts, at FROM evidence WHERE a = ?1 UNION ALL SELECT a, b, rules, level, score, facts, at FROM evidence WHERE b = ?1")
      .all(key) as EvidenceRow[]).map(evidenceOfRow);
  }

  soundChecked(a: string, b: string, at: number): void {
    const was = this.evidenceOf(a, b);
    const sound: Fact = { field: "sound", level: "checked", weight: 0 };
    if (was) this.putEvidence({ ...was, facts: [...was.facts.filter((f) => f.field !== "sound"), sound], at });
    else this.putEvidence({ a, b, rules: 0, level: "none", score: 0, facts: [sound], at });
  }

  wasSoundChecked(a: string, b: string): number | undefined {
    const e = this.evidenceOf(a, b);
    return e?.facts.some((f) => f.field === "sound") ? e.at : undefined;
  }

  private dropSoundChecks(copy: string): void {
    for (const e of this.evidenceWith(copy)) {
      const facts = e.facts.filter((f) => f.field !== "sound");
      if (facts.length === e.facts.length) continue;
      if (facts.length) this.q("UPDATE evidence SET facts = ? WHERE a = ? AND b = ?").run(JSON.stringify(facts), e.a, e.b);
      else this.q("DELETE FROM evidence WHERE a = ? AND b = ?").run(e.a, e.b);
    }
  }

  putPrint(copy: string, p: Print, at: number): void {
    this.tx(() => {
      const end = p.skipEnd && p.skipEnd > 0 ? p.skipEnd : 0;
      this.q(`INSERT INTO prints (copy, duration, raw, compressed, at, head, start, skip_end, skip_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(copy) DO UPDATE SET duration = excluded.duration, raw = excluded.raw, compressed = excluded.compressed,
          at = excluded.at, head = excluded.head, start = excluded.start, skip_end = excluded.skip_end, skip_at = excluded.skip_at`)
        .run(copy, p.duration, rawBlob(p.raw), p.compressed, at, p.head ? 1 : 0, p.from && p.from > 0 ? p.from : 0, end, end ? at : 0);
      this.indexPrint(copy, p.raw, at);
      this.dropSoundChecks(copy);
    });
  }

  private unindexPrint(copy: string): void {
    const r = this.q("SELECT id FROM print_ids WHERE copy = ?").get(copy) as { id: number } | undefined;
    if (!r) return;
    this.q("DELETE FROM pieces WHERE print = ?").run(r.id);
    this.q("DELETE FROM print_ids WHERE id = ?").run(r.id);
  }

  private indexPrint(copy: string, raw: number[], at: number): void {
    this.unindexPrint(copy);
    const id = this.q("INSERT INTO print_ids (copy, at) VALUES (?, ?)").run(copy, at).lastInsertRowid;
    const put = this.q("INSERT INTO pieces (key, print, pos) VALUES (?, ?, ?)");
    for (const [key, pos] of piecesOf(raw)) put.run(key, id, pos);
  }

  indexPrints(max: number): number {
    return this.tx(() => {
      const gone = this.q(`SELECT i.copy FROM print_ids i LEFT JOIN prints p ON p.copy = i.copy
          WHERE p.copy IS NULL LIMIT ?`).all(max) as Array<{ copy: string }>;
      for (const { copy } of gone) this.unindexPrint(copy);
      const due = this.q(`SELECT p.copy, p.at FROM prints p LEFT JOIN print_ids i ON i.copy = p.copy
          WHERE i.at IS NOT p.at LIMIT ?`).all(max) as Array<{ copy: string; at: number }>;
      const rawOfCopy = this.q("SELECT raw FROM prints WHERE copy = ?");
      for (const r of due) {
        const blob = (rawOfCopy.get(r.copy) as { raw: Uint8Array | null } | undefined)?.raw;
        this.indexPrint(r.copy, blob ? rawOf(blob) : [], Number(r.at));
      }
      return gone.length + due.length;
    });
  }

  soundCandidates(raw: number[], exclude?: string): SoundCandidate[] {
    const keys = lookupKeys(raw);
    const hits = this.q(`SELECT key, print, pos FROM pieces WHERE key IN (SELECT value FROM json_each(?))`)
      .all(JSON.stringify([...keys.keys()])) as Array<{ key: number; print: number; pos: number }>;
    const found = alignHits(keys, hits);
    if (!found.length) return [];
    const live = new Map((this.q(`SELECT i.id, i.copy FROM print_ids i JOIN prints p ON p.copy = i.copy AND p.at = i.at
        WHERE i.id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(found.map((c) => c.print))) as
      Array<{ id: number; copy: string }>).map((r) => [Number(r.id), r.copy]));
    const out: SoundCandidate[] = [];
    for (const c of found) {
      const copy = live.get(c.print);
      if (copy !== undefined && copy !== exclude) out.push({ copy, shared: c.shared, offsets: c.offsets });
    }
    return out;
  }

  storedPrint(copy: string): Print | undefined {
    const r = this.q("SELECT duration, raw, compressed, head, start, at, skip_end, skip_at FROM prints WHERE copy = ?").get(copy) as
      { duration: number; raw: Uint8Array | null; compressed: string; head: number; start: number; at: number;
        skip_end: number; skip_at: number } | undefined;
    if (!r) return undefined;
    const p: Print = { duration: Number(r.duration), raw: r.raw ? rawOf(r.raw) : [], compressed: r.compressed };
    if (Number(r.head) === 1) p.head = true;
    if (Number(r.start) > 0) p.from = Number(r.start);
    if (Number(r.skip_end) > 0 && Number(r.skip_at) === Number(r.at)) p.skipEnd = Number(r.skip_end);
    return p;
  }

  oweRecording(copy: string, mbid: string, at: number): void {
    this.q("INSERT INTO owed_recordings (copy, mbid, at) VALUES (?, ?, ?) ON CONFLICT(copy) DO UPDATE SET mbid = excluded.mbid, at = excluded.at")
      .run(copy, mbid, at);
  }

  owedRecordings(max: number): Array<{ copy: string; mbid: string }> {
    return (this.q("SELECT copy, mbid FROM owed_recordings ORDER BY at, copy LIMIT ?").all(max) as Array<{ copy: string; mbid: string }>)
      .map((r) => ({ copy: r.copy, mbid: r.mbid }));
  }

  paidRecording(copy: string): void {
    this.q("DELETE FROM owed_recordings WHERE copy = ?").run(copy);
  }

  putRecording(mbid: string, names: RecordingNames, at: number): void {
    this.q("INSERT INTO recordings (mbid, data, at) VALUES (?, ?, ?) ON CONFLICT(mbid) DO UPDATE SET data = excluded.data, at = excluded.at")
      .run(mbid, JSON.stringify(names), at);
  }

  copyLevels(copy: string): Measure | undefined {
    const r = this.q("SELECT loudness, peak, seconds, estimate FROM copy_levels WHERE copy = ?").get(copy) as
      { loudness: number; peak: number; seconds: number; estimate: number } | undefined;
    if (!r) return undefined;
    return { loudness: r.loudness, peak: r.peak, ...(r.estimate ? { seconds: r.seconds, estimate: true as const } : {}) };
  }

  putCopyLevels(copy: string, m: Measure, at: number): void {
    this.q(`INSERT INTO copy_levels (copy, loudness, peak, seconds, estimate, at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(copy) DO UPDATE SET loudness = excluded.loudness, peak = excluded.peak, seconds = excluded.seconds,
        estimate = excluded.estimate, at = excluded.at`)
      .run(copy, m.loudness, m.peak, m.estimate ? m.seconds ?? 0 : 0, m.estimate ? 1 : 0, at);
  }

  musicPair(copy: string): MusicPair | undefined {
    const r = this.q("SELECT type, pair, pair_type, pair_title, words, at FROM music_pairs WHERE copy = ?").get(copy) as
      { type: string; pair: string; pair_type: string; pair_title: string; words: string; at: number } | undefined;
    if (!r) return undefined;
    const words = wordsOf(r.words);
    return { type: r.type, ...(words ? { words } : {}),
             ...(r.pair ? { pair: { videoId: r.pair, type: r.pair_type, title: r.pair_title } } : {}), at: Number(r.at) };
  }

  musicWordsAll(): Array<{ copy: string; type: string; words: MusicWords }> {
    const rows = this.q("SELECT copy, type, words FROM music_pairs WHERE words <> ''").all() as Array<{ copy: string; type: string; words: string }>;
    return rows.flatMap((r) => { const words = wordsOf(r.words); return words ? [{ copy: r.copy, type: r.type, words }] : []; });
  }

  putMusicPair(copy: string, p: MusicPair): void {
    this.q(`INSERT INTO music_pairs (copy, type, pair, pair_type, pair_title, words, at) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(copy) DO UPDATE SET type = excluded.type, pair = excluded.pair, pair_type = excluded.pair_type,
        pair_title = excluded.pair_title, words = CASE WHEN excluded.words <> '' THEN excluded.words ELSE words END, at = excluded.at`)
      .run(copy, p.type, p.pair?.videoId ?? "", p.pair?.type ?? "", p.pair?.title ?? "", p.words?.title ? JSON.stringify(p.words) : "", p.at);
  }

  putMusicWords(copy: string, type: string, words: MusicWords): void {
    this.q(`INSERT INTO music_pairs (copy, type, words, at) VALUES (?, ?, ?, 0)
      ON CONFLICT(copy) DO UPDATE SET words = excluded.words`).run(copy, type, JSON.stringify(words));
  }

  pairSearched(copy: string): number | undefined {
    const r = this.q("SELECT at FROM music_searches WHERE copy = ?").get(copy) as { at: number } | undefined;
    return r ? Number(r.at) : undefined;
  }

  markPairSearched(copy: string, at: number): void {
    this.q("INSERT INTO music_searches (copy, at) VALUES (?, ?) ON CONFLICT(copy) DO UPDATE SET at = excluded.at").run(copy, at);
  }

  recordingsOf(mbids: string[]): Array<{ mbid: string; names: RecordingNames }> {
    if (!mbids.length) return [];
    const rows = this.q(`SELECT mbid, data FROM recordings WHERE mbid IN (${mbids.map(() => "?").join(", ")})`).all(...mbids) as Array<{ mbid: string; data: string }>;
    return rows.map((r) => ({ mbid: r.mbid, names: JSON.parse(r.data) as RecordingNames }));
  }

  putPairing(x: PendingPairing, at: number): void {
    this.q(`INSERT INTO pairings (track, copy, holders, at) VALUES (?, ?, ?, ?)
      ON CONFLICT(track) DO UPDATE SET copy = excluded.copy, holders = excluded.holders`).run(x.track, x.copy, JSON.stringify(x.holders), at);
  }

  pairings(): PendingPairing[] {
    return (this.q("SELECT track, copy, holders FROM pairings ORDER BY at, track").all() as
      Array<{ track: string; copy: string; holders: string }>).map((r) => {
      let holders: Record<string, string> = {};
      try { const h = JSON.parse(r.holders); if (h && typeof h === "object") holders = h; } catch { }
      return { track: r.track, copy: r.copy, holders };
    });
  }

  dropPairing(track: string): void {
    this.q("DELETE FROM pairings WHERE track = ?").run(track);
  }

  putSuggestion(x: Suggestion): void {
    this.q(`INSERT INTO suggestions (song, track, source, id, fine, at, cap) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(song, source, id) DO UPDATE SET track = excluded.track, fine = excluded.fine, at = excluded.at, cap = excluded.cap`)
      .run(x.song, x.track, x.source, x.id, x.fine, x.at, x.cap ?? "");
  }

  suggestionsOf(song: string): Suggestion[] {
    return this.suggestionRows(this.q("SELECT song, track, source, id, fine, at, cap FROM suggestions WHERE song = ? ORDER BY at, rowid").all(song));
  }

  suggestionsCappedBy(copy: string): Suggestion[] {
    return this.suggestionRows(this.q("SELECT song, track, source, id, fine, at, cap FROM suggestions WHERE cap = ? ORDER BY at, rowid").all(copy));
  }

  private suggestionRows(rows: unknown[]): Suggestion[] {
    return (rows as Array<{ song: string; track: string; source: string; id: string; fine: string; at: number; cap: string }>)
      .map(({ cap, ...r }) => ({ ...r, fine: r.fine === "same" || r.fine === "different" ? r.fine : "", at: Number(r.at), ...(cap ? { cap } : {}) }));
  }

  dropSuggestion(song: string, source: string, id: string): void {
    this.q("DELETE FROM suggestions WHERE song = ? AND source = ? AND id = ?").run(song, source, id);
  }

  moveSuggestions(from: string, into: string): void {
    this.q("DELETE FROM suggestions WHERE song = ? AND EXISTS (SELECT 1 FROM suggestions s WHERE s.song = ? AND s.source = suggestions.source AND s.id = suggestions.id)").run(from, into);
    this.q("UPDATE suggestions SET song = ? WHERE song = ?").run(into, from);
  }

  dropPrint(copy: string): void {
    this.tx(() => {
      this.db.prepare("DELETE FROM prints WHERE copy = ?").run(copy);
      this.unindexPrint(copy);
      this.dropSoundChecks(copy);
      this.db.prepare("DELETE FROM key_claims WHERE copy = ?").run(copy);
      this.db.prepare("DELETE FROM checks WHERE copy = ? AND source = 'acoustid'").run(copy);
    });
  }

  printedCopies(): Set<string> {
    return new Set((this.db.prepare("SELECT copy FROM prints").all() as Array<{ copy: string }>).map((r) => r.copy));
  }

  checksUnder(source: string, rules: number): string[] {
    return (this.q("SELECT copy FROM checks WHERE source = ? AND fails = 0 AND rules < ? ORDER BY at, copy").all(source, rules) as
      Array<{ copy: string }>).map((r) => r.copy);
  }

  checkedCopies(source: string): Set<string> {
    return new Set((this.db.prepare("SELECT copy FROM checks WHERE source = ? AND fails = 0").all(source) as Array<{ copy: string }>).map((r) => r.copy));
  }

  noteCheck(copy: string, source: string, found: boolean, at: number, rules = 0): void {
    this.db.prepare(`INSERT INTO checks (copy, source, at, found, rules, fails, misses) VALUES (?, ?, ?, ?, ?, 0, ?)
      ON CONFLICT(copy, source) DO UPDATE SET at = excluded.at, found = excluded.found, rules = excluded.rules, fails = 0,
        misses = CASE WHEN excluded.found = 1 THEN 0 ELSE checks.misses + 1 END`)
      .run(copy, source, at, found ? 1 : 0, rules, found ? 0 : 1);
  }

  missesOf(copy: string, source: string): number {
    const r = this.q("SELECT misses FROM checks WHERE copy = ? AND source = ?").get(copy, source) as { misses: number } | undefined;
    return Number(r?.misses ?? 0);
  }

  noteFailed(copy: string, source: string, at: number): void {
    this.db.prepare(`INSERT INTO checks (copy, source, at, found, rules, fails) VALUES (?, ?, ?, 0, 0, 1)
      ON CONFLICT(copy, source) DO UPDATE SET at = excluded.at, found = 0, rules = 0, fails = checks.fails + 1`).run(copy, source, at);
  }

  noteRequest(source: string, at: number): void {
    this.q("INSERT INTO requests (source, at) VALUES (?, ?)").run(source, at);
  }

  requestsSince(at: number): Array<{ source: string; at: number }> {
    this.q("DELETE FROM requests WHERE at < ?").run(at);
    return (this.q("SELECT source, at FROM requests ORDER BY at").all() as Array<{ source: string; at: number }>)
      .map((r) => ({ source: r.source, at: Number(r.at) }));
  }

  pruneRequests(at: number): void {
    this.q("DELETE FROM requests WHERE at < ?").run(at);
  }

  checksSince(at: number): Array<{ source: string; at: number }> {
    return (this.db.prepare("SELECT source, at FROM checks WHERE at >= ? AND source != 'acoustid' AND fails = 0 ORDER BY at").all(at) as
      Array<{ source: string; at: number }>).map((r) => ({ source: r.source, at: Number(r.at) }));
  }

  checkOf(copy: string, source: string): Check | undefined {
    const r = this.q("SELECT at, found, rules, fails FROM checks WHERE copy = ? AND source = ?").get(copy, source) as CheckRow | undefined;
    return r && checkOfRow(r);
  }

  checksOf(copy: string): Array<Check & { source: string }> {
    return (this.q("SELECT source, at, found, rules, fails FROM checks WHERE copy = ? ORDER BY rowid").all(copy) as Array<CheckRow & { source: string }>)
      .map((r) => ({ source: r.source, ...checkOfRow(r) }));
  }

  addPlay(r: Omit<PlayRow, "id" | "ended">): { id: number; added: boolean } {
    return this.tx(() => {
      const fresh = this.q(`INSERT INTO plays (key, at, song_id, copy, profile, seconds, duration, track)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(key) DO NOTHING RETURNING id`)
        .get(r.key, r.at, r.songId, r.copy, r.profile, r.seconds, r.duration, JSON.stringify(r.track)) as { id: number } | undefined;
      if (fresh) return { id: Number(fresh.id), added: true };
      const was = this.q(`UPDATE plays SET copy = CASE WHEN ? > seconds THEN ? ELSE copy END, seconds = MAX(seconds, ?),
        ended = 0 WHERE key = ? RETURNING id`).get(r.seconds, r.copy, r.seconds, r.key) as { id: number };
      return { id: Number(was.id), added: false };
    });
  }

  playSeconds(key: string, seconds: number, copy: string): void {
    this.q("UPDATE plays SET seconds = ?, copy = ? WHERE key = ? AND ended = 0").run(seconds, copy, key);
  }

  endPlay(key: string, seconds: number, copy: string): PlayRow | undefined {
    const r = this.q(`UPDATE plays SET seconds = ?, copy = ?, ended = 1 WHERE key = ? AND ended = 0 RETURNING ${PLAY_COLUMNS}`)
      .get(seconds, copy, key) as PlaySqlRow | undefined;
    return r && playOfRow(r);
  }

  openPlays(): PlayRow[] {
    return (this.q(`SELECT ${PLAY_COLUMNS} FROM plays WHERE ended = 0 ORDER BY at, id`).all() as
      PlaySqlRow[]).map(playOfRow);
  }

  playsPage(o: { before?: { at: number; id: number }; profile?: string; limit: number }): PlayRow[] {
    const where: string[] = [], args: Array<string | number> = [];
    if (o.profile !== undefined) { where.push("profile = ?"); args.push(o.profile); }
    if (o.before) { where.push("(at, id) < (?, ?)"); args.push(o.before.at, o.before.id); }
    const sql = `SELECT ${PLAY_COLUMNS} FROM plays ${where.length ? "WHERE " + where.join(" AND ") : ""}
      ORDER BY at DESC, id DESC LIMIT ?`;
    return (this.q(sql).all(...args, Math.max(0, Math.floor(o.limit))) as PlaySqlRow[]).map(playOfRow);
  }

  playProfiles(): string[] {
    return (this.q("SELECT DISTINCT profile FROM plays ORDER BY profile").all() as Array<{ profile: string }>).map((r) => r.profile);
  }

  removePlay(id: number): boolean {
    return this.erasing(() => this.tx(() => {
      this.q("DELETE FROM scrobble_sent WHERE play = ?").run(id);
      this.q("DELETE FROM scrobble_queue WHERE play = ? AND past = 1").run(id);
      return Number(this.q("DELETE FROM plays WHERE id = ?").run(id).changes) > 0;
    }));
  }

  clearPlays(): number {
    return this.erasing(() => this.tx(() => {
      this.q("DELETE FROM scrobble_sent").run();
      this.q("DELETE FROM scrobble_queue WHERE past = 1").run();
      return Number(this.q("DELETE FROM plays").run().changes);
    }));
  }

  private erasing<T>(f: () => T): T {
    const was = Number((this.db.prepare("PRAGMA secure_delete").get() as { secure_delete: number }).secure_delete);
    this.db.exec("PRAGMA secure_delete = ON");
    let r: T;
    try { r = f(); } finally { this.db.exec(`PRAGMA secure_delete = ${was ? "ON" : "OFF"}`); }
    this.afterCommit(() => this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)"));
    return r;
  }

  playCount(): number {
    return Number((this.q("SELECT COUNT(*) AS n FROM plays").get() as { n: number }).n);
  }

  setLike(copy: string, profile: string, songId: string, rating: Rating, at: number): void {
    if (rating === "none") { this.q("DELETE FROM likes WHERE copy = ? AND profile = ?").run(copy, profile); return; }
    this.q(`INSERT INTO likes (copy, profile, song_id, rating, at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(copy, profile) DO UPDATE SET song_id = excluded.song_id, rating = excluded.rating, at = excluded.at`)
      .run(copy, profile, songId, rating, at);
  }

  likeOf(copy: string, profile: string): { songId: string; rating: "like" | "dislike"; at: number } | undefined {
    const r = this.q("SELECT song_id, rating, at FROM likes WHERE copy = ? AND profile = ?").get(copy, profile) as
      { song_id: string; rating: string; at: number } | undefined;
    return r && { songId: r.song_id, rating: r.rating === "dislike" ? "dislike" : "like", at: Number(r.at) };
  }

  likesOf(profile: string): { copy: string; songId: string; rating: "like" | "dislike"; at: number }[] {
    return (this.q("SELECT copy, song_id, rating, at FROM likes WHERE profile = ?").all(profile) as
      { copy: string; song_id: string; rating: string; at: number }[])
      .map((r) => ({ copy: r.copy, songId: r.song_id, rating: r.rating === "dislike" ? "dislike" : "like", at: Number(r.at) }));
  }

  enqueueScrobble(target: string, kind: QueueRow["kind"], payload: string, made: number, play = 0, past = false): number {
    if (play > 0 && this.q(`SELECT 1 FROM scrobble_sent WHERE target = ? AND play = ?
        UNION ALL SELECT 1 FROM scrobble_queue WHERE target = ? AND play = ? LIMIT 1`).get(target, play, target, play))
      return 0;
    return Number(this.q(`INSERT INTO scrobble_queue (target, kind, play, payload, made, next_at, past) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(target, kind, play, payload, made, made, past ? 1 : 0).lastInsertRowid);
  }

  dueScrobbles(target: string, now: number, limit: number): QueueRow[] {
    return (this.q("SELECT * FROM scrobble_queue WHERE target = ? AND next_at <= ? ORDER BY next_at, id LIMIT ?")
      .all(target, now, Math.max(0, Math.floor(limit))) as QueueSqlRow[]).map(queueOfRow);
  }

  firstScrobble(target: string, after = 0): QueueRow | undefined {
    const r = this.q("SELECT * FROM scrobble_queue WHERE target = ? AND id > ? ORDER BY id LIMIT 1").get(target, after) as
      QueueSqlRow | undefined;
    return r && queueOfRow(r);
  }

  scrobblesFrom(target: string, from: number, limit: number): QueueRow[] {
    return (this.q("SELECT * FROM scrobble_queue WHERE target = ? AND id >= ? ORDER BY id LIMIT ?")
      .all(target, from, Math.max(0, Math.floor(limit))) as QueueSqlRow[]).map(queueOfRow);
  }

  removeScrobble(id: number): void {
    this.q("DELETE FROM scrobble_queue WHERE id = ?").run(id);
  }

  scrobbleTargets(): string[] {
    return (this.q("SELECT DISTINCT target FROM scrobble_queue ORDER BY target").all() as Array<{ target: string }>).map((r) => r.target);
  }

  retryScrobble(id: number, tries: number, nextAt: number): void {
    this.q("UPDATE scrobble_queue SET tries = ?, next_at = ? WHERE id = ?").run(tries, nextAt, id);
  }

  settleScrobble(id: number, target: string, play: number, at: number): void {
    this.tx(() => {
      this.q("DELETE FROM scrobble_queue WHERE id = ?").run(id);
      if (play > 0)
        this.q(`INSERT INTO scrobble_sent (target, play, at) VALUES (?, ?, ?)
          ON CONFLICT(target, play) DO UPDATE SET at = excluded.at`).run(target, play, at);
    });
  }

  renameProfile(from: string, to: string): void {
    if (from === to) return;
    this.tx(() => {
      this.q("UPDATE plays SET profile = ? WHERE profile = ?").run(to, from);
      this.q("UPDATE OR REPLACE likes SET profile = ? WHERE profile = ?").run(to, from);
      for (const t of ["scrobble_queue", "scrobble_sent"])
        this.q(`UPDATE ${t} SET target = substr(target, 1, instr(target, '@')) || ?
                WHERE instr(target, '@') > 0 AND substr(target, instr(target, '@') + 1) = ?`).run(to, from);
      const job = "scrobblePast:";
      for (const key of this.metaKeys(job)) {
        const target = key.slice(job.length), at = target.indexOf("@");
        if (at < 0 || target.slice(at + 1) !== from) continue;
        const value = this.getMeta(key);
        this.dropMeta(key);
        if (value !== undefined) this.setMeta(job + target.slice(0, at + 1) + to, value);
      }
    });
  }

  dropScrobbles(target: string, kind?: QueueRow["kind"]): number {
    return kind === undefined ? Number(this.q("DELETE FROM scrobble_queue WHERE target = ?").run(target).changes)
      : Number(this.q("DELETE FROM scrobble_queue WHERE target = ? AND kind = ?").run(target, kind).changes);
  }

  trimScrobbles(target: string, max: number): number {
    return Number(this.q(`DELETE FROM scrobble_queue WHERE id IN (SELECT id FROM scrobble_queue WHERE target = ?
      ORDER BY made DESC, id DESC LIMIT -1 OFFSET ?)`).run(target, Math.max(0, Math.floor(max))).changes);
  }

  copyPlaysTo(path: string): void {
    this.db.prepare("ATTACH DATABASE ? AS dest").run(path);
    try {
      this.tx(() => {
        for (const table of ["plays", "likes", "scrobble_queue", "scrobble_sent"])
          this.db.exec(`INSERT INTO dest.${table} SELECT * FROM main.${table}`);
        this.db.exec(`DELETE FROM dest.sqlite_sequence WHERE name = 'plays';
          INSERT INTO dest.sqlite_sequence SELECT * FROM main.sqlite_sequence WHERE name = 'plays';`);
      });
    } finally { this.db.exec("DETACH DATABASE dest"); }
  }

  mergeFrom(path: string, o: MergeOptions = {}): MergeCounts {
    const counts: MergeCounts = { tracks: 0, songs: 0, playlists: 0, playlistTracks: 0, plays: 0, likes: 0 };
    this.db.prepare("ATTACH DATABASE ? AS src").run(path);
    try {
      this.tx(() => {
        const all = <T>(sql: string, ...p: Array<string | number>) => this.db.prepare(sql).all(...p) as T[];
        const run = (sql: string) => Number(this.db.prepare(sql).run().changes);
        const M = (x: string) => `COALESCE((SELECT dst FROM temp.merge_songs WHERE src = ${x}), ${x})`;
        const columns = (table: string) => {
          const theirs = new Set(all<{ name: string }>(`PRAGMA src.table_info(${table})`).map((c) => c.name));
          return all<{ name: string }>(`PRAGMA main.table_info(${table})`).map((c) => c.name).filter((c) => theirs.has(c));
        };
        const rows = (table: string, map: Record<string, string> = {}, where = "") => {
          const cols = columns(table).filter((c) => map[c] !== "");
          if (!cols.length) return 0;
          return run(`INSERT OR IGNORE INTO main.${table} (${cols.join(", ")})
            SELECT ${cols.map((c) => map[c] ?? `s.${c}`).join(", ")} FROM src.${table} s ${where}`);
        };

        this.db.exec(`DROP TABLE IF EXISTS temp.merge_songs;
          CREATE TEMP TABLE merge_songs (src TEXT PRIMARY KEY, dst TEXT NOT NULL, fresh INTEGER NOT NULL);`);
        const songMap = new Map<string, string>();
        const theirTracks = all<{ id: string; song_id: string; data: string }>("SELECT id, song_id, data FROM src.tracks ORDER BY seq");
        const ourSong = this.db.prepare("SELECT song_id FROM main.tracks WHERE id = ?");
        for (const r of theirTracks) {
          const here = ourSong.get(r.id) as { song_id: string } | undefined;
          if (here && !songMap.has(r.song_id)) songMap.set(r.song_id, here.song_id);
        }
        const ourCopy = this.db.prepare("SELECT song_id FROM main.copies WHERE source = ? AND id = ? AND state = 'merged'");
        for (const c of all<{ source: string; id: string; song_id: string }>(
          "SELECT source, id, song_id FROM src.copies WHERE state = 'merged' ORDER BY rowid")) {
          if (songMap.has(c.song_id)) continue;
          const here = (ourCopy.get(c.source, c.id) ?? ourSong.get(c.id)) as { song_id: string } | undefined;
          if (here) songMap.set(c.song_id, here.song_id);
        }
        const hasSong = this.db.prepare("SELECT 1 AS y FROM main.songs WHERE id = ?");
        const putMap = this.db.prepare("INSERT OR IGNORE INTO temp.merge_songs (src, dst, fresh) VALUES (?, ?, ?)");
        for (const { id } of all<{ id: string }>(
          "SELECT id FROM src.songs UNION SELECT song_id FROM src.tracks UNION SELECT song_id FROM src.copies")) {
          const dst = songMap.get(id) ?? id;
          putMap.run(id, dst, !songMap.has(id) && !hasSong.get(id) ? 1 : 0);
        }
        const FRESH = "(SELECT src FROM temp.merge_songs WHERE fresh = 1)";

        for (const t of ["names", "name_givers"]) {
          rows(t, { owner: M("s.owner") }, t === "names" ? `WHERE NOT (s.origin = 'user' AND EXISTS (SELECT 1 FROM main.names n
            WHERE n.owner = ${M("s.owner")} AND n.field = s.field AND n.origin = 'user'))` : "");
        }
        for (const t of ["work_langs", "speech_langs"]) rows(t, { owner: M("s.owner") });
        rows("claims", { id: "", subject: M("s.subject") }, "WHERE s.via <> 'user'");
        const claimOf = this.db.prepare(`SELECT id FROM main.claims WHERE subject = ? AND field = ? AND value = ? AND origin = ?
          AND copy = ? AND lang = ?`);
        const chosenHere = this.db.prepare("SELECT 1 AS y FROM main.choices WHERE subject = ? AND field = ? AND slot = ?");
        for (const h of all<ClaimRow & { h_subject: string; h_field: string; h_slot: string; h_at: number }>(
          `SELECT h.subject AS h_subject, h.field AS h_field, h.slot AS h_slot, h.at AS h_at, c.*
           FROM src.choices h JOIN src.claims c ON c.id = h.claim`)) {
          const subject = songMap.get(h.h_subject) ?? h.h_subject;
          if (chosenHere.get(subject, h.h_field, h.h_slot)) continue;
          const c = claimOfRow(h);
          const held = claimOf.get(subject, c.field, c.value, c.origin, c.copy, c.lang ?? "") as { id: number } | undefined;
          const id = held ? Number(held.id) : this.putClaim({ ...c, id: undefined, subject });
          this.choose(subject, h.h_field as ClaimField, id, Number(h.h_at), h.h_slot);
        }

        rows("songs", {}, `WHERE s.id IN ${FRESH}`);
        for (const t of ["video_links", "copy_leads"]) rows(t, {}, `WHERE s.song_id IN ${FRESH}`);
        rows("merges", { id: "" }, `WHERE s.into_song IN ${FRESH}`);
        const fresh = new Set(all<{ src: string }>("SELECT src FROM temp.merge_songs WHERE fresh = 1").map((r) => r.src));
        const newSongs = new Set<string>();

        const ourData = this.db.prepare("SELECT data, song_id FROM main.tracks WHERE id = ?");
        this.bulk = true;
        try {
          for (const r of theirTracks) {
            const theirs = { ...JSON.parse(r.data), songId: songMap.get(r.song_id) ?? r.song_id } as LibraryTrack;
            const here = ourData.get(r.id) as { data: string; song_id: string } | undefined;
            if (here) {
              const filled = o.fill?.({ ...JSON.parse(here.data), songId: here.song_id }, theirs);
              if (filled) this.track(filled);
              continue;
            }
            const t = o.adopt ? o.adopt(theirs) : theirs;
            if (!t) continue;
            this.track(t);
            counts.tracks++;
            if (fresh.has(t.songId ?? "")) newSongs.add(t.songId!);
          }
        } finally { this.bulk = false; }

        counts.songs = newSongs.size;
        rows("key_claims", { copy: M("s.copy") });
        rows("copies", { song_id: M("s.song_id") }, "WHERE NOT EXISTS (SELECT 1 FROM main.tracks t WHERE t.id = s.id)");
        for (const t of ["apart", "evidence", "prints", "checks", "recordings", "source_pages", "copy_levels", "music_pairs",
                         "music_searches", "mb_artists", "rejected_recordings", "owed_recordings", "artist_links", "artist_apart"])
          rows(t);

        const ourList = this.db.prepare("SELECT data FROM main.playlists WHERE id = ?");
        for (const r of all<{ id: string; data: string }>("SELECT id, data FROM src.playlists ORDER BY seq")) {
          const theirs = JSON.parse(r.data) as LibraryPlaylist;
          const here = ourList.get(r.id) as { data: string } | undefined;
          if (!here) {
            this.putPlaylist.run(r.id, this.nextSeq.playlists++, r.data);
            counts.playlists++;
            continue;
          }
          const mine = JSON.parse(here.data) as LibraryPlaylist;
          const have = new Set(mine.trackIds ?? []);
          const more = (theirs.trackIds ?? []).filter((id) => !have.has(id) && !!have.add(id));
          if (!more.length) continue;
          this.putPlaylist.run(r.id, 0, JSON.stringify({ ...mine, trackIds: [...(mine.trackIds ?? []), ...more] }));
          counts.playlistTracks += more.length;
        }

        counts.plays = run(`INSERT INTO main.plays (key, at, song_id, copy, profile, seconds, duration, ended, track)
          SELECT s.key, s.at, ${M("s.song_id")}, s.copy, s.profile, s.seconds, s.duration, 1, s.track FROM src.plays s
          WHERE NOT EXISTS (SELECT 1 FROM main.plays p WHERE p.key = s.key)
            AND NOT EXISTS (SELECT 1 FROM main.plays p WHERE p.at = s.at AND p.song_id = ${M("s.song_id")})
          ORDER BY s.at, s.id`);
        run(`INSERT OR IGNORE INTO main.scrobble_sent (target, play, at)
          SELECT x.target, p.id, x.at FROM src.scrobble_sent x JOIN src.plays sp ON sp.id = x.play
          JOIN main.plays p ON p.key = sp.key`);
        counts.likes = rows("likes", { song_id: M("s.song_id") });
        this.db.exec("DROP TABLE temp.merge_songs");
      });
    } finally { this.db.exec("DETACH DATABASE src"); }
    if (counts.tracks || counts.plays) this.namesChanged(null);
    return counts;
  }

  missedPlays(target: string, since: number, limit: number, after?: number | { at: number; id: number },
              profiles?: readonly string[], until?: number, except: readonly number[] = [], minSeconds = 0): PlayRow[] {
    const m = this.missedWhere(target, since, after, profiles, until, except, minSeconds);
    if (!m) return [];
    return (this.db.prepare(`SELECT ${PLAY_COLUMNS} FROM plays WHERE ${m.where} ORDER BY at, id LIMIT ?`)
      .all(...m.args, Math.max(0, Math.floor(limit))) as PlaySqlRow[]).map(playOfRow);
  }

  missedCount(target: string, since: number, after?: number | { at: number; id: number }, profiles?: readonly string[],
              until?: number, except: readonly number[] = [], minSeconds = 0): number {
    const m = this.missedWhere(target, since, after, profiles, until, except, minSeconds);
    return m ? Number((this.db.prepare(`SELECT COUNT(*) AS n FROM plays WHERE ${m.where}`).get(...m.args) as { n: number }).n) : 0;
  }

  private missedWhere(target: string, since: number, after?: number | { at: number; id: number },
                      profiles?: readonly string[], until?: number, except: readonly number[] = [], minSeconds = 0):
                      { where: string; args: Array<string | number> } | undefined {
    if (profiles && !profiles.length) return undefined;
    const where = ["ended = 1", "at >= ?", "id NOT IN (SELECT play FROM scrobble_sent WHERE target = ?)",
                   "id NOT IN (SELECT play FROM scrobble_queue WHERE target = ?)"];
    const args: Array<string | number> = [since, target, target];
    const from = typeof after === "number" ? this.q("SELECT at, id FROM plays WHERE id = ?").get(after) as
      { at: number; id: number } | undefined : after;
    if (from) { where.push("(at, id) > (?, ?)"); args.push(from.at, from.id); }
    if (profiles) { where.push(`profile IN (${profiles.map(() => "?").join(", ")})`); args.push(...profiles); }
    if (until !== undefined) { where.push("at <= ?"); args.push(until); }
    if (except.length) { where.push(`id NOT IN (${except.map(() => "?").join(", ")})`); args.push(...except); }
    if (minSeconds > 0) { where.push("(CASE WHEN duration > 0 THEN duration ELSE seconds END) >= ?"); args.push(minSeconds); }
    return { where: where.join(" AND "), args };
  }

  pastQueued(target: string): number {
    return Number((this.q("SELECT COUNT(*) AS n FROM scrobble_queue WHERE target = ? AND past = 1").get(target) as { n: number }).n);
  }

  dropPastScrobbles(target: string): number {
    return Number(this.q("DELETE FROM scrobble_queue WHERE target = ? AND past = 1").run(target).changes);
  }

  songOfKey(key: SongKey): string | undefined {
    return this.songsOfKey(key)[0];
  }

  songData(songId: string): Record<string, unknown> {
    const r = this.db.prepare("SELECT data FROM songs WHERE id = ?").get(songId) as { data: string } | undefined;
    try {
      const d = r ? JSON.parse(r.data) : {};
      return d && typeof d === "object" && !Array.isArray(d) ? d : {};
    } catch { return {}; }
  }

  setSongData(songId: string, data: Record<string, unknown>): void {
    this.db.prepare("INSERT INTO songs (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data")
      .run(songId, JSON.stringify(data));
  }

  write(c: LibraryChanges): void {
    if (!c.tracks.length && !c.dropTracks.length && !c.playlists.length && !c.dropPlaylists.length) return;
    this.tx(() => {
      const left = new Set<string>();
      for (const id of c.dropTracks) {
        const song = this.songOf(id);
        if (song !== undefined) for (const k of this.trackKeys(id)) this.moveClaims(k, song);
        this.delTrack.run(id);
        this.dropTrackSearch(id);
        if (song !== undefined) left.add(song);
      }
      for (const t of c.tracks) this.track(t);
      for (const song of left) {
        if (!this.tracksOfSong(song).length) this.dropSong(song);
        this.searchRow(song);
      }
      for (const id of c.dropPlaylists) this.delPlaylist.run(id);
      for (const p of c.playlists) this.putPlaylist.run(p.playlistId, this.nextSeq.playlists++, JSON.stringify(p));
    });
  }

  replaceAll(data: LibraryData): void {
    this.tx(() => {
      this.derived(false);
      this.db.exec(`DELETE FROM tracks; DELETE FROM playlists; DELETE FROM songs; DELETE FROM key_claims; DELETE FROM video_links;
        DELETE FROM copy_leads; DELETE FROM copies; DELETE FROM merges; DELETE FROM apart; DELETE FROM evidence; DELETE FROM claims; DELETE FROM choices; DELETE FROM prints; DELETE FROM checks;
        DELETE FROM pieces; DELETE FROM print_ids; DELETE FROM suggestions; DELETE FROM owed_recordings;
        DELETE FROM pairings; DELETE FROM names; DELETE FROM name_givers; DELETE FROM name_search; DELETE FROM name_grams;
        DELETE FROM track_search; DELETE FROM owned_search; DELETE FROM search_due; DELETE FROM rejected_recordings;`);
      this.markSearchBuilt(false);
      this.vocab = null;
      this.nextSeq = { tracks: 0, playlists: 0 };
      this.bulk = true;
      try { for (const t of data.tracks) this.track(t); } finally { this.bulk = false; }
      for (const p of data.playlists) this.putPlaylist.run(p.playlistId, this.nextSeq.playlists++, JSON.stringify(p));
      this.derived(true);
      this.db.exec("INSERT INTO tracks_fts (tracks_fts) VALUES ('rebuild')");
      this.namesChanged(null);
    });
  }

  rekey(rows: Array<[string, string, string]>): string[] {
    const set = this.q("UPDATE tracks SET title_key = ?, artist_key = ? WHERE id = ? AND (title_key <> ? OR artist_key <> ?)");
    return this.tx(() => rows.filter(([id, title, artist]) => Number(set.run(title, artist, id, title, artist).changes) > 0)
      .map(([id]) => id));
  }

  putNames(owner: string, names: StoredName[]): number {
    if (!names.length) return 0;
    return this.tx(() => {
      const count = this.q("SELECT COUNT(*) AS n FROM names WHERE owner = ?");
      const before = Number((count.get(owner) as { n: number }).n);
      const was = owner.startsWith("song:") ? "" : JSON.stringify(this.namesOf(owner));
      this.putRows(owner, names);
      const added = Number((count.get(owner) as { n: number }).n) - before;
      if (owner.startsWith("song:") || JSON.stringify(this.namesOf(owner)) !== was) this.ownerChanged(owner);
      return added;
    });
  }

  refileVocadbAliases(): string[] {
    return this.tx(() => {
      const where = "origin = 'vocadb' AND field = 'title' AND role = '' AND lang LIKE 'und%'";
      const owners = (this.db.prepare(`SELECT DISTINCT owner FROM names WHERE ${where}`).all() as Array<{ owner: string }>).map((r) => r.owner);
      this.db.prepare(`UPDATE names SET role = 'hint' WHERE ${where}`).run();
      for (const o of owners) this.ownerChanged(o);
      return owners;
    });
  }

  refileMbSortNames(romanised: (a: MbArtist) => StoredName[]): string[] {
    return this.tx(() => {
      const changed: string[] = [];
      for (const a of this.mbArtists()) {
        const owner = `artist:mb:${a.mbid}`, was = JSON.stringify(this.namesOf(owner));
        const where = "owner = ? AND field = 'artist' AND origin = 'mb' AND role = 'romanised'";
        this.q(`DELETE FROM name_givers WHERE owner = ? AND field = 'artist' AND origin = 'mb' AND value IN (SELECT value FROM names WHERE ${where})`).run(owner, owner);
        this.q(`DELETE FROM names WHERE ${where}`).run(owner);
        this.putRows(owner, romanised(a));
        if (JSON.stringify(this.namesOf(owner)) !== was) { this.ownerChanged(owner); changed.push(owner); }
      }
      return changed;
    });
  }

  refileMbTitles(again: (stale: StoredName[], recordings: Array<{ copy: string; names: RecordingNames }>, workLangs: string[]) => StoredName[]): string[] {
    return this.tx(() => {
      const changed: string[] = [];
      const songs = (this.db.prepare("SELECT DISTINCT owner FROM names WHERE owner LIKE 'song:%' AND field = 'title' AND origin = 'mb' AND role = ''")
        .all() as Array<{ owner: string }>).map((r) => r.owner);
      for (const song of songs) {
        const was = this.namesOf(song), stale = was.filter((n) => n.field === "title" && n.origin === "mb" && n.role === "");
        const keys = this.keysOfSong(song).filter((k) => k.kind === "mbid" && trustedHow(k.how));
        const copyOf = new Map(keys.map((k) => [k.value.toLowerCase(), k.copy]));
        const recordings = this.recordingsOf([...copyOf.keys()]).map((r) => ({ copy: copyOf.get(r.mbid) || stale[0].copy, names: r.names }));
        const names = again(stale, recordings, this.workLangsOf(song));
        if (!names.length) continue;
        this.putRows(song, names);
        if (JSON.stringify(this.namesOf(song)) !== JSON.stringify(was)) { this.ownerChanged(song); changed.push(song); }
      }
      return changed;
    });
  }

  putNamesMany(owners: Iterable<[string, StoredName[]]>): void {
    this.tx(() => {
      const songs: string[] = [], rows: Array<[string, StoredName]> = [];
      for (const [owner, names] of owners) {
        if (!names.length) continue;
        if (owner.startsWith("song:")) { songs.push(owner); for (const n of names) rows.push([owner, n]); continue; }
        const was = JSON.stringify(this.namesOf(owner));
        this.putRows(owner, names);
        if (JSON.stringify(this.namesOf(owner)) !== was) this.ownerChanged(owner);
      }
      this.putRowsMany(rows);
      for (const song of songs) this.ownerChanged(song);
    });
  }

  private putRows(owner: string, names: StoredName[]): void {
    this.putRowsMany(names.map((n) => [owner, n]));
  }

  private putRowsMany(rows: Array<[string, StoredName]>): void {
    const kept = rows.filter(([, n]) => n.value);
    if (!kept.length) return;
    const keyOf = (owner: string, field: string, value: string, origin: string) => `${owner}\u0000${field}\u0000${value}\u0000${origin}`;
    const copies = new Map<string, { at: string[]; set: Set<string> }>();
    const add = (at: string[], copy: string) => {
      const k = keyOf(at[0], at[1], at[2], at[3]), c = copies.get(k);
      if (c) c.set.add(copy); else copies.set(k, { at, set: new Set([copy]) });
    };
    const owners = [...new Set(kept.map(([owner]) => owner))];
    for (const r of this.q("SELECT owner, field, value, origin, copy FROM names WHERE owner IN (SELECT value FROM json_each(?)) AND copy <> ''")
      .all(JSON.stringify(owners)) as Array<{ owner: string; field: string; value: string; origin: string; copy: string }>)
      add([r.owner, r.field, r.value, r.origin], r.copy);
    for (const [owner, n] of kept) if (n.copy) add([owner, n.field, n.value, n.origin], n.copy);
    const giver = this.q("INSERT OR IGNORE INTO name_givers (owner, field, value, origin, copy) VALUES (?, ?, ?, ?, ?)");
    for (const { at, set } of copies.values()) if (set.size > 1) for (const copy of set) giver.run(at[0], at[1], at[2], at[3], copy);
    const args = (owner: string, n: StoredName) =>
      [owner, n.field, n.value, n.origin, n.lang ?? "", n.role ?? "", n.copy ?? "", fold(n.value), n.at];
    let i = 0;
    for (; i + NAMES_CHUNK <= kept.length; i += NAMES_CHUNK)
      this.q(namesUpsert(NAMES_CHUNK)).run(...kept.slice(i, i + NAMES_CHUNK).flatMap(([owner, n]) => args(owner, n)));
    const one = this.q(namesUpsert(1));
    for (; i < kept.length; i++) one.run(...args(kept[i][0], kept[i][1]));
  }

  private sharedNames(owner: string, copy: string): Array<{ field: string; value: string; origin: string; other: string }> {
    return this.q(`WITH g AS (SELECT field, value, origin, copy FROM names WHERE owner = ? AND copy <> ''
                              UNION SELECT field, value, origin, copy FROM name_givers WHERE owner = ?)
      SELECT a.field, a.value, a.origin, MIN(b.copy) AS other FROM g a
      JOIN g b ON b.field = a.field AND b.value = a.value AND b.origin = a.origin AND b.copy <> a.copy
      WHERE a.copy = ? GROUP BY a.field, a.value, a.origin`).all(owner, owner, copy) as
      Array<{ field: string; value: string; origin: string; other: string }>;
  }

  namesOf(owner: string): StoredName[] {
    return (this.q("SELECT field, value, lang, origin, role, copy, at FROM names WHERE owner = ? ORDER BY at, field, value, origin")
      .all(owner) as NameRow[]).map(nameOf);
  }

  ownersNamed(field: NameField, folded: string, prefix: "song:" | "artist:"): string[] {
    return (this.q("SELECT DISTINCT owner FROM names WHERE field = ? AND folded = ? AND substr(owner, 1, ?) = ? ORDER BY owner")
      .all(field, folded, prefix.length, prefix) as Array<{ owner: string }>).map((r) => r.owner);
  }

  mbArtistNamesFor(folded: string): string[] {
    return (this.q(`SELECT DISTINCT b.value FROM names a JOIN names b ON b.owner = a.owner AND b.field = 'artist'
                    WHERE a.field = 'artist' AND a.folded = ? AND substr(a.owner, 1, 10) = 'artist:mb:' AND a.role IN ('', 'original')
                      AND b.role IN ('', 'original')`).all(folded) as Array<{ value: string }>).map((r) => r.value);
  }

  moveNames(from: string, to: string, copy?: string): void {
    if (from === to) return;
    this.tx(() => {
      const shared = copy === undefined ? [] : this.sharedNames(from, copy);
      for (const n of shared) {
        const row = this.q("SELECT field, value, lang, origin, role, copy, at FROM names WHERE owner = ? AND field = ? AND value = ? AND origin = ?")
          .get(from, n.field, n.value, n.origin) as NameRow | undefined;
        if (!row) continue;
        this.putRows(to, [{ ...nameOf({ ...row, owner: to }), copy: copy! }]);
        this.q("UPDATE names SET copy = ? WHERE owner = ? AND field = ? AND value = ? AND origin = ? AND copy = ?")
          .run(n.other, from, n.field, n.value, n.origin, copy!);
        this.q("DELETE FROM name_givers WHERE owner = ? AND field = ? AND value = ? AND origin = ? AND copy = ?").run(from, n.field, n.value, n.origin, copy!);
      }
      const mine = copy === undefined ? "owner = ?" : "owner = ? AND copy = ?";
      const args = copy === undefined ? [from] : [from, copy];
      this.q(`INSERT OR IGNORE INTO name_givers (owner, field, value, origin, copy)
        SELECT owner, field, value, origin, copy FROM names WHERE ${mine} AND copy <> ''`).run(...args);
      for (const table of ["names", "work_langs", "speech_langs", "name_givers"]) {
        this.q(`UPDATE OR IGNORE ${table} SET owner = ? WHERE ${mine}`).run(to, ...args);
        this.q(`DELETE FROM ${table} WHERE ${mine}`).run(...args);
      }
      this.ownerChanged(from);
      this.ownerChanged(to);
    });
  }

  dropNames(owner: string, origin?: NameOrigin, copy?: string, keepRole?: NameRole): void {
    this.tx(() => {
      if (origin === undefined) {
        this.q("DELETE FROM names WHERE owner = ?").run(owner);
        this.q("DELETE FROM name_givers WHERE owner = ?").run(owner);
        this.q("DELETE FROM work_langs WHERE owner = ?").run(owner);
        this.q("DELETE FROM speech_langs WHERE owner = ?").run(owner);
      }
      else if (copy === undefined) this.q("DELETE FROM names WHERE owner = ? AND origin = ?").run(owner, origin);
      else if (keepRole === undefined) {
        for (const n of this.sharedNames(owner, copy).filter((x) => x.origin === origin))
          this.q("UPDATE names SET copy = ? WHERE owner = ? AND field = ? AND value = ? AND origin = ? AND copy = ?").run(n.other, owner, n.field, n.value, n.origin, copy);
        this.q("DELETE FROM names WHERE owner = ? AND origin = ? AND copy = ?").run(owner, origin, copy);
        this.q("DELETE FROM name_givers WHERE owner = ? AND origin = ? AND copy = ?").run(owner, origin, copy);
      }
      else this.q("DELETE FROM names WHERE owner = ? AND origin = ? AND copy = ? AND role <> ?").run(owner, origin, copy, keepRole);
      this.ownerChanged(owner);
    });
  }

  dropGenerated(lang: string): string[] {
    const owners = (this.q("SELECT DISTINCT owner FROM names WHERE origin = 'generated' AND lang = ?").all(lang) as Array<{ owner: string }>)
      .map((r) => r.owner);
    this.tx(() => {
      this.q("DELETE FROM name_givers WHERE origin = 'generated' AND EXISTS (SELECT 1 FROM names n WHERE n.owner = name_givers.owner AND n.field = name_givers.field AND n.value = name_givers.value AND n.origin = 'generated' AND n.lang = ?)").run(lang);
      this.q("DELETE FROM names WHERE origin = 'generated' AND lang = ?").run(lang);
      for (const o of owners) this.ownerChanged(o);
    });
    return owners;
  }

  retidyGenerated(tidy: (s: string) => string): number {
    const rows = this.q("SELECT owner, field, value, lang, origin, role, copy, at FROM names WHERE origin = 'generated'").all() as NameRow[];
    let n = 0;
    this.tx(() => {
      for (const r of rows) {
        const value = tidy(r.value);
        if (value === r.value || !value) continue;
        this.q("DELETE FROM names WHERE owner = ? AND field = ? AND value = ? AND origin = 'generated'").run(r.owner, r.field, r.value);
        this.putRows(r.owner, [{ ...nameOf(r), value }]);
        this.ownerChanged(r.owner);
        n++;
      }
    });
    return n;
  }

  putWorkLang(owner: string, copy: string, lang: string, at: number): void {
    this.q(`INSERT INTO work_langs (owner, copy, lang, at) VALUES (?, ?, ?, ?)
      ON CONFLICT(owner, copy) DO UPDATE SET lang = excluded.lang, at = excluded.at`).run(owner, copy, lang, at);
    this.ownerChanged(owner);
  }

  putMbArtist(mbid: string, a: MbArtist | null, at: number): void {
    this.q(`INSERT INTO mb_artists (mbid, data, at) VALUES (?, ?, ?)
      ON CONFLICT(mbid) DO UPDATE SET data = excluded.data, at = excluded.at`).run(mbid, a ? JSON.stringify(a) : "", at);
    if (a) new ArtistLinks(this).noteMbArtist(a, at);
  }

  linkArtists(x: string, y: string, why: string, at: number): void {
    new ArtistLinks(this).link(x, y, (why === "url" ? "mb-url" : why) as LinkHow, {}, at);
  }

  linkedOwners(owner: string): string[] {
    return new ArtistLinks(this).group(owner).sort();
  }

  mbArtists(): MbArtist[] {
    return (this.q("SELECT data FROM mb_artists WHERE data <> ''").all() as Array<{ data: string }>)
      .map((r) => JSON.parse(r.data) as MbArtist);
  }

  putArtistLink(l: ArtistLinkRow): boolean {
    const made = Number(this.q(`INSERT INTO artist_links (a, b, how, evidence, at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(a, b, how) DO NOTHING`).run(l.a, l.b, l.how, JSON.stringify(l.evidence), l.at).changes) > 0;
    if (made) { this.ownerChanged(l.a); this.ownerChanged(l.b); }
    return made;
  }
  dropArtistLinks(a: string, b: string, how: string): void {
    if (Number(this.q("DELETE FROM artist_links WHERE a = ? AND b = ? AND how = ?").run(a, b, how).changes) === 0) return;
    this.ownerChanged(a); this.ownerChanged(b);
  }
  artistLinksOf(owners: string[]): ArtistLinkRow[] {
    const out = new Map<string, ArtistLinkRow>();
    for (const o of owners)
      for (const r of this.q("SELECT a, b, how, evidence, at FROM artist_links WHERE a = ? UNION SELECT a, b, how, evidence, at FROM artist_links WHERE b = ?")
        .all(o, o) as Array<{ a: string; b: string; how: string; evidence: string; at: number }>)
        out.set(`${r.a}\n${r.b}\n${r.how}`, { a: r.a, b: r.b, how: r.how, evidence: JSON.parse(r.evidence || "{}"), at: Number(r.at) });
    return [...out.values()];
  }
  putArtistApart(a: string, b: string, at: number): void {
    this.q("INSERT INTO artist_apart (a, b, at) VALUES (?, ?, ?) ON CONFLICT(a, b) DO UPDATE SET at = excluded.at").run(a, b, at);
    this.ownerChanged(a); this.ownerChanged(b);
  }
  dropArtistApart(a: string, b: string): void {
    if (Number(this.q("DELETE FROM artist_apart WHERE a = ? AND b = ?").run(a, b).changes) === 0) return;
    this.ownerChanged(a); this.ownerChanged(b);
  }
  artistApartOf(owners: string[]): Array<{ a: string; b: string }> {
    const out = new Map<string, { a: string; b: string }>();
    for (const o of owners)
      for (const r of this.q("SELECT a, b FROM artist_apart WHERE a = ? UNION SELECT a, b FROM artist_apart WHERE b = ?")
        .all(o, o) as Array<{ a: string; b: string }>) out.set(`${r.a}\n${r.b}`, { a: r.a, b: r.b });
    return [...out.values()];
  }

  mbArtistOf(mbid: string): MbArtist | null | undefined {
    const row = this.q("SELECT data FROM mb_artists WHERE mbid = ?").get(mbid) as { data: string } | undefined;
    return row === undefined ? undefined : row.data ? JSON.parse(row.data) as MbArtist : null;
  }

  putSpeechLang(owner: string, copy: string, lang: string, at: number): boolean {
    return this.q(`INSERT INTO speech_langs (owner, copy, lang, at) VALUES (?, ?, ?, ?)
      ON CONFLICT(owner, copy) DO UPDATE SET lang = excluded.lang, at = excluded.at WHERE lang IS NOT excluded.lang`)
      .run(owner, copy, lang, at).changes > 0;
  }

  speechLangsOf(owner: string): string[] {
    return (this.q("SELECT DISTINCT lang FROM speech_langs WHERE owner = ? ORDER BY lang").all(owner) as Array<{ lang: string }>)
      .map((r) => r.lang);
  }

  workLangsOf(owner: string): string[] {
    return (this.q("SELECT DISTINCT lang FROM work_langs WHERE owner = ? ORDER BY lang").all(owner) as Array<{ lang: string }>)
      .map((r) => r.lang);
  }

  namesOfOwners(owners: string[]): Map<string, StoredName[]> {
    const out = new Map<string, StoredName[]>(owners.map((o) => [o, []]));
    const add = (rows: NameRow[]) => { for (const r of rows) out.get(r.owner)?.push(nameOf(r)); };
    const cols = "SELECT owner, field, value, lang, origin, role, copy, at FROM names";
    if (owners.length > 2000 && owners.every((o) => o.startsWith("song:")))
      add(this.q(`${cols} WHERE owner >= 'song:' AND owner < 'song;' ORDER BY owner, at, field, value, origin`).all() as NameRow[]);
    else for (let i = 0; i < owners.length; i += 500) {
      const part = owners.slice(i, i + 500);
      add(this.db.prepare(`${cols} WHERE owner IN (${part.map(() => "?").join(",")}) ORDER BY owner, at, field, value, origin`)
        .all(...part) as NameRow[]);
    }
    return out;
  }

  songsNamed(origin: NameOrigin): Set<string> {
    return new Set((this.q(`SELECT DISTINCT owner FROM names WHERE owner >= 'song:' AND owner < 'song;' AND origin = ?`)
      .all(origin) as Array<{ owner: string }>).map((r) => r.owner));
  }

  searchLater<T>(f: () => T): T {
    this.searchDeferred = true;
    try { return f(); } finally { this.searchDeferred = false; }
  }
  private searchDeferred = false;

  hasArtistNames(): boolean {
    return this.q("SELECT 1 AS y FROM names WHERE owner >= 'artist:' AND owner < 'artist;' LIMIT 1").get() !== undefined;
  }

  watchNames(f: (owner: string | null) => void): void { this.nameWatchers.push(f); }
  private nameWatchers: Array<(owner: string | null) => void> = [];
  private namesInTx = false;
  private namesChanged(owner: string | null): void {
    if (owner === null || !owner.startsWith("song:")) this.ownedMemo = null;
    if (this.db.isTransaction) this.namesInTx = true;
    for (const f of this.nameWatchers) f(owner);
  }

  private ownerChanged(owner: string): void {
    this.namesChanged(owner);
    if (this.searchDeferred) return;
    if (owner.startsWith("song:")) this.searchRow(owner);
    else if (owner.startsWith("artist:") || owner.startsWith("album:")) {
      const songs = this.songsOwnedBy(owner);
      if (songs.length <= SEARCH_NOW) for (const song of songs) this.searchRow(song);
      else this.searchSoon(songs);
    }
  }

  private searchSoon(songs: string[]): void {
    this.q("INSERT OR IGNORE INTO search_due (song) SELECT value FROM json_each(?)").run(JSON.stringify(songs));
    this.dueSoon();
  }
  private dueSoon(): void {
    if (this.dueTimer) return;
    this.dueTimer = setImmediate(() => {
      this.dueTimer = null;
      try { if (this.buildDue(SEARCH_BATCH)) this.dueSoon(); }
      catch (e) { console.error("[library] queued search rows:", e); }
    });
  }
  private dueTimer: ReturnType<typeof setImmediate> | null = null;

  buildDue(max = Infinity): boolean {
    return this.tx(() => {
      const songs = (this.q("SELECT song FROM search_due LIMIT ?").all(Number.isFinite(max) ? max : -1) as
        Array<{ song: string }>).map((r) => r.song);
      const drop = this.q("DELETE FROM search_due WHERE song = ?");
      for (const song of songs) { this.searchRow(song); drop.run(song); }
      return this.q("SELECT 1 AS y FROM search_due LIMIT 1").get() !== undefined;
    });
  }

  private songsOwnedBy(owner: string): string[] {
    if (owner.startsWith("album:"))
      return [...new Set((this.q("SELECT song_id, data FROM tracks").all() as Array<{ song_id: string; data: string }>)
        .filter((r) => { try { const m = (JSON.parse(r.data) as LibraryTrack).metadata; return albumOwner(m?.album, m?.albumArtist || m?.artist) === owner; } catch { return false; } })
        .map((r) => r.song_id))];
    const folded = new Set<string>();
    for (const o of this.linkedOwners(owner))
      for (const r of this.q("SELECT folded FROM names WHERE owner = ? AND +field = 'artist'").all(o) as Array<{ folded: string }>) folded.add(r.folded);
    const out = new Set<string>();
    for (const f of folded)
      for (const r of this.q("SELECT DISTINCT owner FROM names WHERE field = 'artist' AND folded = ? AND owner >= 'song:' AND owner < 'song;'").all(f) as
        Array<{ owner: string }>) out.add(r.owner);
    return [...out];
  }

  private ownedNamesOf(song: string, tracks: SearchTrack[]): Array<{ value: string; lang: string; at: number }> {
    const memo = this.ownedMemo ??= { byName: new Map(), byOwner: new Map() };
    const owners = new Set<string>();
    for (const r of this.q("SELECT DISTINCT folded FROM names WHERE owner = ? AND +field = 'artist'").all(song) as Array<{ folded: string }>) {
      let os = memo.byName.get(r.folded);
      if (!os) memo.byName.set(r.folded, os = [...new Set(this.ownersNamed("artist", r.folded, "artist:").flatMap((o) => this.linkedOwners(o)))]);
      for (const o of os) owners.add(o);
    }
    for (const t of tracks) {
      try { const m = (JSON.parse(t.data) as LibraryTrack).metadata; const a = albumOwner(m?.album, m?.albumArtist || m?.artist); if (a) owners.add(a); }
      catch { }
    }
    const out: Array<{ value: string; lang: string; at: number }> = [];
    for (const o of owners) {
      let ns = memo.byOwner.get(o);
      if (!ns) memo.byOwner.set(o, ns = this.q("SELECT value, lang, at FROM names WHERE owner = ? AND role <> 'sort'").all(o) as Array<{ value: string; lang: string; at: number }>);
      out.push(...ns);
    }
    return out;
  }
  private ownedMemo: { byName: Map<string, string[]>; byOwner: Map<string, Array<{ value: string; lang: string; at: number }>> } | null = null;

  searchRow(songId: string): void {
    if (this.searchBroken) {
      try { this.buildSearchRow(songId); } catch { }
      return;
    }
    this.buildSearchRow(songId);
  }

  private buildSearchRow(songId: string): void {
    this.tx(() => {
      const tracks = this.q("SELECT id, data FROM tracks WHERE song_id = ? ORDER BY seq").all(songId) as SearchTrack[];
      const names = this.q("SELECT value, lang, at FROM names WHERE owner = ? ORDER BY at, field, value, origin").all(songId) as
        Array<{ value: string; lang: string; at: number }>;
      this.writeSearchRow(songId, tracks, names);
    });
  }

  private writeSearchRow(song: string, tracks: SearchTrack[], names: Array<{ value: string; lang: string; at: number }>): void {
    const old = this.q("SELECT hay, digest FROM name_search WHERE song = ?").get(song) as { hay: string; digest: string } | undefined;
    const dropGrams = this.q("DELETE FROM name_grams WHERE gram = ? AND song = ?");
    if (!tracks.length) {
      if (!old) return;
      for (const g of gramsOf(old.hay)) dropGrams.run(g, song);
      this.q("DELETE FROM name_search WHERE song = ?").run(song);
      return;
    }
    const mine = names.flatMap((n) => searchForms(n.value, n.lang));
    const owned = looseLines([...mine, ...this.ownedNamesOf(song, tracks).flatMap((n) => searchForms(n.value, n.lang))]).join("\n");
    if (owned) this.q("INSERT INTO owned_search (song, hay) VALUES (?, ?) ON CONFLICT(song) DO UPDATE SET hay = excluded.hay").run(song, owned);
    else this.q("DELETE FROM owned_search WHERE song = ?").run(song);
    const lines: string[] = owned ? owned.split("\n") : [];
    const putOwn = this.q(`INSERT INTO track_search (track, hay) VALUES (?, ?)
      ON CONFLICT(track) DO UPDATE SET hay = excluded.hay WHERE hay <> excluded.hay`);
    for (const r of tracks) {
      let own = "";
      try { own = trackHay(JSON.parse(r.data) as LibraryTrack); } catch { }
      putOwn.run(r.id, own);
      lines.push(...own.split("\n"));
    }
    const hay = [...new Set(lines.filter(Boolean))].join("\n");
    if (this.vocab && (!old || old.hay !== hay)) { hayWords([hay], this.vocab); this.vocabGen++; }
    const digest = digestOf(tracks.map((r) => r.data).join("\n"), names.length, names.reduce((m, n) => Math.max(m, Number(n.at)), 0));
    if (old && old.hay === hay) {
      if (old.digest !== digest) this.q("UPDATE name_search SET digest = ? WHERE song = ?").run(digest, song);
      return;
    }
    const was = old ? gramsOf(old.hay) : new Set<string>(), now = gramsOf(hay);
    for (const g of was) if (!now.has(g)) dropGrams.run(g, song);
    const putGram = this.q("INSERT OR IGNORE INTO name_grams (gram, song) VALUES (?, ?)");
    for (const g of now) if (!was.has(g)) putGram.run(g, song);
    this.q(`INSERT INTO name_search (song, hay, digest) VALUES (?, ?, ?)
      ON CONFLICT(song) DO UPDATE SET hay = excluded.hay, digest = excluded.digest`).run(song, hay, digest);
  }

  private digests(): Array<{ song: string; hays: string; c: number; m: number; digest: string | null }> {
    return this.q(`SELECT g.song, g.hays, COALESCE(n.c, 0) AS c, COALESCE(n.m, 0) AS m, s.digest
      FROM (SELECT song_id AS song, group_concat(data, char(10)) AS hays
            FROM (SELECT song_id, data FROM tracks ORDER BY song_id, seq) GROUP BY song_id) g
      LEFT JOIN (SELECT owner, COUNT(*) AS c, MAX(at) AS m FROM names WHERE owner >= 'song:' AND owner < 'song;'
                 GROUP BY owner) n ON n.owner = g.song
      LEFT JOIN name_search s ON s.song = g.song`).all() as
      Array<{ song: string; hays: string; c: number; m: number; digest: string | null }>;
  }

  staleSongs(): Set<string> {
    return new Set(this.digests().filter((r) => r.digest !== null && r.digest !== digestOf(r.hays, Number(r.c), Number(r.m)))
      .map((r) => r.song));
  }

  reconcileSearch(): number {
    return this.tx(() => {
      const { due, gone, reform } = this.searchDue();
      this.q("DELETE FROM search_due").run();
      if (due.length > 64) {
        const tracks = new Map<string, SearchTrack[]>();
        for (const r of this.q("SELECT id, song_id, data FROM tracks ORDER BY song_id, seq").all() as
          Array<SearchTrack & { song_id: string }>) {
          const at = tracks.get(r.song_id);
          if (at) at.push(r); else tracks.set(r.song_id, [r]);
        }
        const names = new Map<string, Array<{ value: string; lang: string; at: number }>>();
        for (const r of this.q(`SELECT owner, value, lang, at FROM names WHERE owner >= 'song:' AND owner < 'song;'
                                ORDER BY owner, at, field, value, origin`)
          .all() as Array<{ owner: string; value: string; lang: string; at: number }>) {
          const at = names.get(r.owner);
          if (at) at.push(r); else names.set(r.owner, [r]);
        }
        this.db.exec("DROP TRIGGER IF EXISTS name_search_ai; DROP TRIGGER IF EXISTS name_search_ad; DROP TRIGGER IF EXISTS name_search_au;");
        for (const song of due) this.writeSearchRow(song, tracks.get(song) ?? [], names.get(song) ?? []);
        this.db.exec(`INSERT INTO names_fts (names_fts) VALUES ('rebuild'); ${NAME_TRIGGERS}`);
      } else for (const song of due) this.searchRow(song);
      if (reform) this.setMeta(SEARCH_FORMS, SEARCH_FORMS_NOW);
      return due.length + gone;
    });
  }

  private searchDue(): { due: string[]; gone: number; reform: boolean } {
    return this.tx(() => {
      this.q(`DELETE FROM names WHERE owner IN (SELECT DISTINCT owner FROM names WHERE owner >= 'song:' AND owner < 'song;'
        AND NOT EXISTS (SELECT 1 FROM tracks WHERE song_id = owner) AND NOT EXISTS (SELECT 1 FROM copies WHERE song_id = owner)
        AND NOT EXISTS (SELECT 1 FROM songs WHERE id = owner) AND NOT EXISTS (SELECT 1 FROM key_claims WHERE copy = owner))`).run();
      for (const table of ["work_langs", "speech_langs"])
        this.q(`DELETE FROM ${table} WHERE NOT EXISTS (SELECT 1 FROM tracks WHERE song_id = owner)
          AND NOT EXISTS (SELECT 1 FROM copies WHERE song_id = owner) AND NOT EXISTS (SELECT 1 FROM songs WHERE id = owner)
          AND NOT EXISTS (SELECT 1 FROM key_claims WHERE copy = owner)`).run();
      this.namesChanged(null);
      const rows = this.digests();
      const bare = new Set((this.q(`SELECT DISTINCT t.song_id AS song FROM tracks t
        WHERE NOT EXISTS (SELECT 1 FROM track_search s WHERE s.track = t.id)`).all() as Array<{ song: string }>).map((r) => r.song));
      const reform = this.getMeta(SEARCH_FORMS) !== SEARCH_FORMS_NOW;
      const queued = new Set((this.q("SELECT song FROM search_due").all() as Array<{ song: string }>).map((r) => r.song));
      const due = rows.filter((r) => reform || bare.has(r.song) || queued.has(r.song) ||
        r.digest !== digestOf(r.hays, Number(r.c), Number(r.m))).map((r) => r.song);
      this.q("DELETE FROM track_search WHERE track NOT IN (SELECT id FROM tracks)").run();
      const gone = (this.q("SELECT song FROM name_search WHERE song NOT IN (SELECT song_id FROM tracks)").all() as
        Array<{ song: string }>).map((r) => r.song);
      for (const song of gone) this.writeSearchRow(song, [], []);
      return { due, gone: gone.length, reform };
    });
  }

  settleSearch(): boolean {
    try {
      this.reconcileSearch();
    } catch (e) {
      console.error("[library] search rows will not update, building them again:", e);
      try {
        this.tx(() => {
          this.db.exec(SEARCH_DROP + SEARCH_TABLES);
          this.vocab = null;
          this.reconcileSearch();
        });
      } catch (e2) {
        console.error("[library] search rows will not build; searching tracks only:", e2);
        try { this.markSearchBuilt(false); } catch { }
        this.searchBuilt = false;
        this.searchBroken = true;
        return false;
      }
    }
    try { this.markSearchBuilt(true); } catch (e) { console.error("[library] search flag:", e); this.searchBuilt = true; }
    return true;
  }

  *settleSearchSteps(): Generator<void, boolean> {
    let due: string[] = [], reform = false;
    const atOnce = (e: unknown) => { console.error("[library] search rows, all at once:", e); return this.settleSearch(); };
    try { ({ due, reform } = this.searchDue()); }
    catch (e) { return atOnce(e); }
    const drop = () => this.q("DELETE FROM search_due WHERE song = ?");
    for (let i = 0; i < due.length; i += SEARCH_SLICE) {
      yield;
      const part = due.slice(i, i + SEARCH_SLICE);
      try { this.tx(() => { const d = drop(); for (const song of part) { this.buildSearchRow(song); d.run(song); } }); }
      catch (e) { return atOnce(e); }
    }
    yield;
    try {
      if (reform) this.setMeta(SEARCH_FORMS, SEARCH_FORMS_NOW);
      this.markSearchBuilt(true);
    } catch (e) { return atOnce(e); }
    return true;
  }

  private dropTrackSearch(track: string): void {
    try { this.q("DELETE FROM track_search WHERE track = ?").run(track); }
    catch (e) { if (!this.searchBroken) throw e; }
  }

  private markSearchBuilt(on: boolean): void {
    if (on) { this.setMeta(SEARCH_BUILT, "1"); this.setMeta(SEARCH_FORMS, SEARCH_FORMS_NOW); } else this.q("DELETE FROM meta WHERE key = ?").run(SEARCH_BUILT);
    this.searchBuilt = on;
  }

  putSourcePage(copy: string, origin: string, url: string, at: number): void {
    this.q(`INSERT INTO source_pages (copy, origin, url, at) VALUES (?, ?, ?, ?)
      ON CONFLICT(copy, origin) DO UPDATE SET url = excluded.url, at = excluded.at`).run(copy, origin, url, at);
  }

  sourcePagesOf(copies: string[]): Array<{ origin: string; url: string }> {
    if (!copies.length) return [];
    const rows = this.q(`SELECT origin, url FROM source_pages WHERE copy IN (${copies.map(() => "?").join(", ")})
      ORDER BY at, origin`).all(...copies) as Array<{ origin: string; url: string }>;
    const seen = new Set<string>();
    return rows.filter((r) => !seen.has(`${r.origin} ${r.url}`) && !!seen.add(`${r.origin} ${r.url}`))
      .map((r) => ({ origin: r.origin, url: r.url }));
  }

  rejectRecording(copy: string, mbid: string, why: string, at: number): void {
    this.q(`INSERT INTO rejected_recordings (copy, mbid, why, at) VALUES (?, ?, ?, ?)
      ON CONFLICT(copy) DO UPDATE SET mbid = excluded.mbid, why = excluded.why, at = excluded.at`).run(copy, mbid, why, at);
  }

  rejectedRecordings(songId?: string): Array<{ copy: string; mbid: string; why: string }> {
    const rows = songId === undefined
      ? this.q("SELECT copy, mbid, why FROM rejected_recordings ORDER BY at, copy").all()
      : this.q(`SELECT copy, mbid, why FROM (SELECT r.*, substr(r.copy, 1, instr(r.copy, ':') - 1) AS src,
            substr(r.copy, instr(r.copy, ':') + 1) AS cid FROM rejected_recordings r) x
          WHERE COALESCE((SELECT t.song_id FROM tracks t WHERE t.id = x.cid
              AND x.src IN ('downloaded', COALESCE(NULLIF(json_extract(t.data, '$.source'), ''), 'youtube'))),
            (SELECT c.song_id FROM copies c WHERE c.source = x.src AND c.id = x.cid)) = ?
          ORDER BY at, copy`).all(songId);
    return (rows as Array<{ copy: string; mbid: string; why: string }>).map((r) => ({ copy: r.copy, mbid: r.mbid, why: r.why }));
  }

  clearRejected(copy: string): void {
    this.q("DELETE FROM rejected_recordings WHERE copy = ?").run(copy);
  }

  query(sort: SortKey, asc: boolean, filter: string, perSong = false): string {
    const col = SORT_SQL[sort] ?? "added_at";
    const order = `ORDER BY t.${col} ${asc ? "ASC" : "DESC"}, t.seq ASC`;
    const f = this.filterSql(String(filter ?? ""), perSong);
    const ids = (this.q(`SELECT group_concat(id, char(10)) AS ids FROM (SELECT t.id FROM tracks t WHERE ${f.where} ${order})`)
      .get(...f.args) as { ids: string | null }).ids ?? "";
    if (ids || !this.searchBuilt) return ids;
    const near = this.nearSql(String(filter ?? ""), perSong);
    if (!near) return "";
    const rows = this.q(`SELECT t.id, t.song_id AS song FROM tracks t WHERE ${near.where} ${order}`).all(...near.args) as
      Array<{ id: string; song: string }>;
    const score = this.nearScores(near.plans, [...new Set(rows.map((r) => r.song))]);
    return rows.map((r, i) => ({ id: r.id, s: score.get(r.song) ?? 99, i })).sort((a, b) => a.s - b.s || a.i - b.i)
      .map((r) => r.id).join("\n");
  }

  private filterSql(filter: string, perSong: boolean): { where: string; args: string[] } {
    if (!this.searchBuilt) return this.trackFilterSql(filter, perSong);
    if (filter.trim() && this.dueTimer) this.buildDue();
    const words = [...new Set(fold(filter).split(" ").filter(Boolean))];
    const f = this.groupsSql(words.map((w) => [w]), perSong);
    return { where: [...perSong ? [FIRST_OF_SONG] : [], ...f.where ? [f.where] : []].join(" AND ") || "1", args: f.args };
  }

  private groupsSql(groups: string[][], perSong: boolean): { where: string; args: string[] } {
    const where: string[] = [], args: string[] = [];
    const quote = (w: string) => `"${w.replace(/"/g, '""')}"`;
    const long = groups.filter((g) => g.every((w) => [...w].length >= 3));
    if (long.length) {
      where.push("t.song_id IN (SELECT s.song FROM names_fts f JOIN name_search s ON s.id = f.rowid WHERE names_fts MATCH ?)");
      args.push(long.map((g) => g.length === 1 ? quote(g[0]) : `(${g.map(quote).join(" OR ")})`).join(" AND "));
    }
    for (const g of groups) {
      if (long.includes(g)) continue;
      const w = g[0];
      where.push(!ASCII_ONLY.test(w) && [...w].length === 2 ? "t.song_id IN (SELECT song FROM name_grams WHERE gram = ?)"
        : "t.song_id IN (SELECT song FROM name_search WHERE instr(hay, ?) > 0)");
      args.push(w);
    }
    if (!perSong) for (const g of groups) {
      const any = (col: string) => g.map(() => `instr(${col}, ?) > 0`).join(" OR ");
      where.push(`(EXISTS (SELECT 1 FROM track_search s WHERE s.track = t.id AND (${any("s.hay")}))
        OR EXISTS (SELECT 1 FROM names n WHERE n.owner = t.song_id AND (${any("n.folded")}))
        OR EXISTS (SELECT 1 FROM owned_search o WHERE o.song = t.song_id AND (${any("o.hay")})))`);
      args.push(...g, ...g, ...g);
    }
    return { where: where.join(" AND "), args };
  }

  private nearSql(filter: string, perSong: boolean):
    { where: string; args: string[]; plans: Array<Array<Array<{ text: string; d: number }>>> } | undefined {
    const words = [...new Set(fold(filter).split(" ").filter(Boolean))];
    if (!words.length) return undefined;
    const vocab = this.vocabList();
    const key = `${this.vocabGen}\u0000${words.join(" ")}`;
    let plans = this.nearMemo?.key === key ? this.nearMemo.plans : undefined;
    if (!plans) {
      const each = words.map((w) => standIns(w, vocab));
      plans = [];
      if (each.some((g) => g.length > 1)) plans.push(each);
      if (words.length > 1) {
        const joined = standIns(words.join(""), vocab);
        if (joined.length > 1) plans.push([joined]);
      }
      this.nearMemo = { key, plans };
    }
    if (!plans.length) return undefined;
    const parts = plans.map((p) => this.groupsSql(p.map((g) => g.map((x) => x.text)), perSong));
    const any = parts.map((p) => `(${p.where})`).join(" OR ");
    return { where: perSong ? `${FIRST_OF_SONG} AND (${any})` : any, args: parts.flatMap((p) => p.args), plans };
  }

  private nearScores(plans: Array<Array<Array<{ text: string; d: number }>>>, songs: string[]): Map<string, number> {
    const out = new Map<string, number>();
    const get = this.q("SELECT hay FROM name_search WHERE song = ?");
    for (const song of songs) {
      const hay = (get.get(song) as { hay: string } | undefined)?.hay ?? "";
      let best = 99;
      for (const plan of plans) {
        let sum = 0;
        for (const g of plan) sum += g.find((x) => hay.includes(x.text))?.d ?? 99;
        best = Math.min(best, sum);
      }
      out.set(song, best);
    }
    return out;
  }

  nearWords(open: boolean): void {
    if (!open) { this.vocab = null; this.vocabArr = null; this.nearMemo = null; }
    else if (this.searchBuilt) this.vocabList();
  }

  private vocab: Set<string> | null = null;
  private vocabArr: string[] | null = null;
  private vocabGen = 0;
  private nearMemo: { key: string; plans: Array<Array<Array<{ text: string; d: number }>>> } | null = null;
  private vocabList(): string[] {
    if (!this.vocab) {
      this.vocab = hayWords((this.q("SELECT hay FROM name_search").all() as Array<{ hay: string }>).map((r) => r.hay));
      this.vocabArr = null;
      this.vocabGen++;
    }
    if (!this.vocabArr || this.vocabArr.length !== this.vocab.size) this.vocabArr = sortedWords(this.vocab);
    return this.vocabArr;
  }

  private trackFilterSql(filter: string, perSong: boolean): { where: string; args: string[] } {
    const needle = lower(filter);
    if (!needle) return { where: perSong ? FIRST_OF_SONG : "1", args: [] };
    const long = [...needle].length >= 3, arg = long ? `"${needle.replace(/"/g, '""')}"` : needle;
    if (perSong) return { where: `${FIRST_OF_SONG} AND t.song_id IN (${long
      ? "SELECT m.song_id FROM tracks_fts f JOIN tracks m ON m.rowid = f.rowid WHERE tracks_fts MATCH ?"
      : "SELECT song_id FROM tracks WHERE instr(hay, ?) > 0"})`, args: [arg] };
    return { where: long ? "t.rowid IN (SELECT rowid FROM tracks_fts WHERE tracks_fts MATCH ?)" : "instr(t.hay, ?) > 0", args: [arg] };
  }

  renamePlaylist(oldId: string, p: LibraryPlaylist): void {
    this.db.prepare("UPDATE playlists SET id = ?, data = ? WHERE id = ?").run(p.playlistId, JSON.stringify(p), oldId);
  }

  position(id: string, sort: SortKey, asc: boolean, filter: string, perSong = false): number {
    const col = SORT_SQL[sort] ?? "added_at";
    const f = this.filterSql(String(filter ?? ""), perSong);
    const me = this.q(`SELECT t.${col} AS k, t.seq FROM tracks t WHERE t.id = ? AND ${f.where}`).get(id, ...f.args) as
      { k: number | string; seq: number } | undefined;
    if (!me) {
      if (!this.searchBuilt || !fold(String(filter ?? "")) || this.q(`SELECT 1 AS y FROM tracks t WHERE ${f.where} LIMIT 1`).get(...f.args)) return -1;
      const ids = this.query(sort, asc, filter, perSong);
      return ids ? ids.split("\n").indexOf(id) : -1;
    }
    const ahead = `(t.${col} ${asc ? "<" : ">"} ? OR (t.${col} = ? AND t.seq < ?))`;
    return Number((this.q(`SELECT COUNT(*) AS n FROM tracks t WHERE ${f.where} AND ${ahead}`)
      .get(...f.args, me.k, me.k, me.seq) as { n: number }).n);
  }

  getMeta(key: string): string | undefined {
    const r = this.db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined;
    return r?.value;
  }

  setMeta(key: string, value: string): void {
    this.db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(key, value);
  }

  dropMeta(key: string): void {
    this.db.prepare("DELETE FROM meta WHERE key = ?").run(key);
  }

  metaKeys(prefix: string): string[] {
    return (this.db.prepare("SELECT key FROM meta WHERE substr(key, 1, ?) = ? ORDER BY key").all(prefix.length, prefix) as
      Array<{ key: string }>).map((r) => r.key);
  }

  close(): void {
    if (this.dueTimer) { clearImmediate(this.dueTimer); this.dueTimer = null; }
    try { this.db.close(); } catch { }
  }

  private track(t: LibraryTrack): void {
    const title = displayTitle(t), artist = displayArtist(t);
    const song = t.songId || ownSong(t.id);
    const { songId: _song, localVideo: _v, videoOffsetMs: _o, localVideoQuality: _q, ...row } = t;
    const keys = !sortKeysOf ? { title: lower(title), artist: lower(artist) }
      : this.bulk ? { title: fold(title), artist: fold(artist) } : sortKeysOf(this, t);
    this.putTrack.run(t.id, this.nextSeq.tracks++, Number(t.addedAt) || 0, Number(t.duration) || 0,
      keys.title, keys.artist, lower(`${title} ${artist} ${t.metadata?.album ?? ""}`), JSON.stringify(row), song);
    this.putSong.run(song);
    if (t.localVideo) this.fileVideo(song, t);
    if (!this.bulk) this.searchRow(song);
  }

  private fileVideo(song: string, t: LibraryTrack, rewrite = false): void {
    const path = t.localVideo!;
    const row = this.q("SELECT map, data FROM video_links WHERE song_id = ? AND source = 'file' AND copy_id = ?").get(song, path) as
      { map: string; data: string } | undefined;
    if (row && !rewrite) return;
    const data = objectOf(row?.data);
    const key = streamKey(t) ?? `downloaded:${t.id}`, leads = this.leads(song);
    let map: Segment[];
    if (row) {
      map = mapOf(row.map);
      if (Array.isArray(data.made) && plainFor(map, t)) map = mapOf(JSON.stringify(data.made));
    } else {
      const lead = leads.get(key)?.lead ?? (!t.fileFrom || t.fileFrom === streamKey(t) ? leads.get(`downloaded:${t.id}`)?.lead : undefined);
      const plain = JSON.parse(fileLinkMap(t)) as Segment[];
      map = lead === undefined ? plain : toRecording(plain, lead);
      if (lead !== undefined) data.placed = true;
    }
    const { made: _m, offsetMs: _o, placed, ...rest } = data;
    const anchor = rest.reanchor === undefined && !placed && (!row || typeof this.songData(song).leadRef !== "string") ? { reanchor: key } : {};
    const height = t.localVideoQuality?.height;
    this.putFileRow(song, path, map, { ...rest, how: "file", state: rest.state ?? "linked", at: num(rest.at) ? rest.at : Number(t.addedAt) || 0,
                                       ...anchor, ...(num(height) && !num(rest.height) ? { height } : {}) });
  }

  private putFileRow(song: string, path: string, map: Segment[], data: Record<string, unknown>): void {
    this.q(`INSERT INTO video_links (song_id, source, copy_id, map, data) VALUES (?, 'file', ?, ?, ?)
      ON CONFLICT(song_id, source, copy_id) DO UPDATE SET map = excluded.map, data = excluded.data`)
      .run(song, path, JSON.stringify(map), JSON.stringify(data));
  }

  private fileVideosOut(): void {
    const rows = this.db.prepare(`SELECT data, song_id FROM tracks WHERE json_extract(data, '$.localVideo') IS NOT NULL
      OR json_extract(data, '$.videoOffsetMs') IS NOT NULL OR json_extract(data, '$.localVideoQuality') IS NOT NULL`).all() as
      Array<{ data: string; song_id: string }>;
    if (!rows.length) return;
    this.tx(() => {
      for (const r of rows) {
        const t = JSON.parse(r.data) as LibraryTrack;
        if (typeof t.localVideo === "string" && t.localVideo) this.fileVideo(r.song_id, t, true);
        this.q("UPDATE tracks SET data = json_remove(data, '$.localVideo', '$.videoOffsetMs', '$.localVideoQuality') WHERE id = ?").run(t.id);
      }
    });
    process.stderr.write(`[video] ${rows.length} tracks' linked videos are their songs' video links\n`);
  }

  private songOfTrackCopy(source: string, id: string): string | undefined {
    const t = this.q(`SELECT song_id, COALESCE(NULLIF(json_extract(data, '$.source'), ''), 'youtube') AS source
      FROM tracks WHERE id = ?`).get(id) as { song_id: string; source: string } | undefined;
    return t && (source === t.source || source === "downloaded") ? t.song_id : undefined;
  }

  private stmts = new Map<string, StatementSync>();
  private bulk = false;
  private searchBuilt = false;
  private searchBroken = false;
  private q(sql: string): StatementSync {
    let s = this.stmts.get(sql);
    if (!s) this.stmts.set(sql, s = this.db.prepare(sql));
    return s;
  }

  private purgeVideoData(): void {
    const held = (t: string) => `(EXISTS (SELECT 1 FROM tracks WHERE tracks.song_id = ${t}.song_id)
      OR EXISTS (SELECT 1 FROM copies WHERE copies.song_id = ${t}.song_id))`;
    this.db.exec(`DELETE FROM copy_leads WHERE song_id NOT IN (SELECT id FROM songs WHERE CASE WHEN json_valid(data) THEN data ->> '$.leadRef' END IS NOT NULL)
        OR NOT ${held("copy_leads")};
      DELETE FROM video_links WHERE source <> 'file' AND NOT ${held("video_links")};`);
  }

  private dropSong(song: string): void {
    for (const sql of ["DELETE FROM songs WHERE id = ?", "DELETE FROM video_links WHERE song_id = ?",
                       "DELETE FROM copy_leads WHERE song_id = ?"])
      this.db.prepare(sql).run(song);
  }

  private keyColumns(): void {
    const linkCols = new Set((this.db.prepare("PRAGMA table_info(video_links)").all() as Array<{ name: string }>).map((c) => c.name));
    for (const [name, type] of LINK_COLUMNS)
      if (!linkCols.has(name)) this.db.exec(`ALTER TABLE video_links ADD COLUMN ${name} ${type}`);
    const printCols = new Set((this.db.prepare("PRAGMA table_info(prints)").all() as Array<{ name: string }>).map((c) => c.name));
    if (!printCols.has("head")) this.db.exec("ALTER TABLE prints ADD COLUMN head INTEGER NOT NULL DEFAULT 0");
    if (!printCols.has("start")) this.db.exec("ALTER TABLE prints ADD COLUMN start REAL NOT NULL DEFAULT 0");
    if (!printCols.has("skip_end")) this.db.exec("ALTER TABLE prints ADD COLUMN skip_end REAL NOT NULL DEFAULT 0");
    if (!printCols.has("skip_at")) this.db.exec("ALTER TABLE prints ADD COLUMN skip_at REAL NOT NULL DEFAULT 0");
    const checkCols = new Set((this.db.prepare("PRAGMA table_info(checks)").all() as Array<{ name: string }>).map((c) => c.name));
    if (!checkCols.has("rules")) this.db.exec("ALTER TABLE checks ADD COLUMN rules INTEGER NOT NULL DEFAULT 0");
    if (!checkCols.has("fails")) this.db.exec("ALTER TABLE checks ADD COLUMN fails INTEGER NOT NULL DEFAULT 0");
    if (!checkCols.has("misses")) this.db.exec("ALTER TABLE checks ADD COLUMN misses INTEGER NOT NULL DEFAULT 0");
    const suggestionCols = new Set((this.db.prepare("PRAGMA table_info(suggestions)").all() as Array<{ name: string }>).map((c) => c.name));
    if (!suggestionCols.has("cap")) this.db.exec("ALTER TABLE suggestions ADD COLUMN cap TEXT NOT NULL DEFAULT ''");
    const pairCols = new Set((this.db.prepare("PRAGMA table_info(music_pairs)").all() as Array<{ name: string }>).map((c) => c.name));
    if (!pairCols.has("words")) this.db.exec("ALTER TABLE music_pairs ADD COLUMN words TEXT NOT NULL DEFAULT ''");
  }

  private fromSchema2(path: string): void {
    if (path !== ":memory:") {
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      const bak = `${path}.schema2.bak`;
      copyFileSync(path, `${bak}.tmp`);
      renameSync(`${bak}.tmp`, bak);
    }
    this.tx(() => {
      this.db.exec(KEY_CLAIMS);
      const hasKeys = this.db.prepare("SELECT 1 AS y FROM sqlite_master WHERE type = 'table' AND name = 'song_keys'").get();
      if (hasKeys) {
        const have = new Set((this.db.prepare("PRAGMA table_info(song_keys)").all() as Array<{ name: string }>).map((c) => c.name));
        for (const [name, type] of KEY_COLUMNS)
          if (!have.has(name)) this.db.exec(`ALTER TABLE song_keys ADD COLUMN ${name} ${type}`);
        const hasCopies = this.db.prepare("SELECT 1 AS y FROM sqlite_master WHERE type = 'table' AND name = 'copies'").get();
        const rows = this.db.prepare("SELECT kind, value, song_id, how, copy FROM song_keys ORDER BY rowid").all() as
          Array<{ kind: string; value: string; song_id: string; how: string; copy: string }>;
        const put = this.db.prepare("INSERT OR IGNORE INTO key_claims (kind, value, copy, how, source, at) VALUES (?, ?, ?, ?, ?, ?)");
        const tracks = this.db.prepare(`SELECT id, COALESCE(NULLIF(json_extract(data, '$.source'), ''), 'youtube') AS source,
          json_extract(data, '$.addedAt') AS added FROM tracks WHERE song_id = ? ORDER BY seq`);
        const rowsOf = hasCopies ? this.db.prepare("SELECT source, id, state FROM copies WHERE song_id = ? ORDER BY rowid") : undefined;
        const at = Date.now();
        for (const r of rows) {
          const ts = tracks.all(r.song_id) as Array<{ id: string; source: string; added: number | null }>;
          const cs = (rowsOf?.all(r.song_id) ?? []) as Array<{ source: string; id: string; state: string }>;
          const members = new Set([...ts.flatMap((t) => [`${t.source}:${t.id}`, `downloaded:${t.id}`]),
                                   ...cs.filter((c) => c.state === "merged").map((c) => `${c.source}:${c.id}`)]);
          const first = [...ts].sort((a, b) => (Number(a.added) || 0) - (Number(b.added) || 0))[0];
          const fallback = first ? `${first.source}:${first.id}` : cs[0] ? `${cs[0].source}:${cs[0].id}` : r.song_id;
          const how = (r.how in HOW_RANK ? r.how : "inferred") as KeyHow;
          const kept = r.copy && members.has(r.copy);
          const copy = kept ? r.copy : fallback;
          const lowered = r.copy && !kept ? "inferred" : how;
          put.run(r.kind, r.value, copy, lowered, claimSource(lowered, copy), at);
        }
        this.db.exec("DROP TABLE song_keys");
      }
      this.db.exec(`PRAGMA user_version = ${SCHEMA}`);
    });
  }

  private foldSoundChecked(): void {
    if (!this.db.prepare("SELECT 1 AS y FROM sqlite_master WHERE type = 'table' AND name = 'sound_checked'").get()) return;
    this.tx(() => {
      this.db.exec(`INSERT OR IGNORE INTO evidence (a, b, rules, level, score, facts, at)
        SELECT a, b, 0, 'none', 0, '[{"field":"sound","level":"checked","weight":0}]', at FROM sound_checked;
        DROP TABLE sound_checked;`);
    });
  }

  private fromSchema1(path: string): void {
    if (path !== ":memory:") {
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      const bak = `${path}.schema1.bak`;
      copyFileSync(path, `${bak}.tmp`);
      renameSync(`${bak}.tmp`, bak);
    }
    this.tx(() => {
      this.derived(false);
      this.db.exec(`
        ALTER TABLE tracks ADD COLUMN song_id TEXT NOT NULL DEFAULT '';
        UPDATE tracks SET song_id = 'song:' || id;
        ${SONG_TABLES}
        INSERT INTO songs (id, data) SELECT song_id, '{}' FROM tracks;`);
      const link = this.db.prepare("INSERT INTO video_links (song_id, source, copy_id, map) VALUES (?, 'file', ?, ?)");
      const linked = this.db.prepare("SELECT song_id, data FROM tracks WHERE instr(data, '\"localVideo\"') > 0").all() as
        Array<{ song_id: string; data: string }>;
      for (const r of linked) {
        const t = JSON.parse(r.data) as LibraryTrack;
        if (typeof t.localVideo === "string" && t.localVideo) link.run(r.song_id, t.localVideo, fileLinkMap(t));
      }
      this.db.exec(`PRAGMA user_version = ${SCHEMA}`);
    });
  }

  private derived(on: boolean): void {
    if (!on) {
      this.db.exec(`DROP TRIGGER IF EXISTS tracks_ai; DROP TRIGGER IF EXISTS tracks_ad; DROP TRIGGER IF EXISTS tracks_au;
        DROP INDEX IF EXISTS tracks_added; DROP INDEX IF EXISTS tracks_title; DROP INDEX IF EXISTS tracks_artist;
        DROP INDEX IF EXISTS tracks_duration; DROP INDEX IF EXISTS tracks_song; DROP INDEX IF EXISTS tracks_song_seq;`);
      return;
    }
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS tracks_added ON tracks (added_at, seq);
      CREATE INDEX IF NOT EXISTS tracks_title ON tracks (title_key, seq);
      CREATE INDEX IF NOT EXISTS tracks_artist ON tracks (artist_key, seq);
      CREATE INDEX IF NOT EXISTS tracks_duration ON tracks (duration, seq);
      -- a song's tracks in order: its row is the first (an older build's tracks_song goes)
      DROP INDEX IF EXISTS tracks_song;
      CREATE INDEX IF NOT EXISTS tracks_song_seq ON tracks (song_id, seq);
      -- substring search, as the page always matched: trigrams over title, artist and album
      CREATE VIRTUAL TABLE IF NOT EXISTS tracks_fts USING fts5 (hay, content = 'tracks', tokenize = 'trigram');
      CREATE TRIGGER IF NOT EXISTS tracks_ai AFTER INSERT ON tracks BEGIN
        INSERT INTO tracks_fts (rowid, hay) VALUES (new.rowid, new.hay); END;
      CREATE TRIGGER IF NOT EXISTS tracks_ad AFTER DELETE ON tracks BEGIN
        INSERT INTO tracks_fts (tracks_fts, rowid, hay) VALUES ('delete', old.rowid, old.hay); END;
      -- only a hay change moves the index; an older build's bulk load makes it broad again, which stays correct
      DROP TRIGGER IF EXISTS tracks_au;
      CREATE TRIGGER tracks_au AFTER UPDATE OF hay ON tracks BEGIN
        INSERT INTO tracks_fts (tracks_fts, rowid, hay) VALUES ('delete', old.rowid, old.hay);
        INSERT INTO tracks_fts (rowid, hay) VALUES (new.rowid, new.hay); END;`);
  }

  tx<T>(f: () => T): T {
    if (this.db.isTransaction) return f();
    this.db.exec("BEGIN IMMEDIATE");
    let r: T;
    this.namesInTx = false;
    try { r = f(); this.db.exec("COMMIT"); }
    catch (e) {
      this.committed = [];
      try { this.db.exec("ROLLBACK"); } catch { }
      if (this.namesInTx) { this.namesInTx = false; this.namesChanged(null); }
      throw e;
    }
    const after = this.committed;
    this.committed = [];
    for (const g of after) g();
    return r;
  }

  afterCommit(g: () => void): void {
    if (this.db.isTransaction) this.committed.push(g); else g();
  }
  private committed: Array<() => void> = [];
}
